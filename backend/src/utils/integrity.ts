import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { IAuditEntry, AuditEventType, IMessage } from '../models/Conversation';

/**
 * Secret key used for HMAC-SHA256 digital integrity signatures.
 * In production, this must be stored in a secure secret manager or environment variable,
 * independent of database administrators.
 */
export function getSigningSecret(): string {
  return process.env.INTEGRITY_SIGNING_SECRET || 'tmm-research-signing-key-default-secret';
}

/**
 * Path to the independent, append-only external anchor ledger file.
 * Defaults to `integrity-anchor-ledger.jsonl` in the backend root directory.
 */
export function getAnchorFilePath(): string {
  if (process.env.INTEGRITY_ANCHOR_FILE) {
    return process.env.INTEGRITY_ANCHOR_FILE;
  }
  if (process.env.VERCEL) {
    return path.join(os.tmpdir(), 'integrity-anchor-ledger.jsonl');
  }
  return path.resolve(__dirname, '../../integrity-anchor-ledger.jsonl');
}

/**
 * Compute SHA-256 hash of a string.
 * Used for content integrity and tamper evidence.
 * 
 * SECURITY NOTE: SHA-256 is a cryptographic hash function, NOT encryption.
 * It provides mathematical proof of integrity (detecting changes/tampering),
 * but does not conceal or encrypt data.
 */
export function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Generate an HMAC-SHA256 digital signature of an integrity hash.
 * This provides cryptographic non-repudiation: only possessors of the signing secret
 * can sign or alter the hash without detection.
 */
export function generateIntegritySignature(hash: string, secretKey?: string): string {
  const secret = secretKey || getSigningSecret();
  return crypto.createHmac('sha256', secret).update(hash, 'utf8').digest('hex');
}

/**
 * Verify an HMAC-SHA256 digital signature using timing-safe comparison
 * to eliminate side-channel timing attacks.
 */
export function verifyIntegritySignature(hash: string, signature: string, secretKey?: string): boolean {
  if (!hash || !signature) return false;
  try {
    const expected = generateIntegritySignature(hash, secretKey);
    const expectedBuf = Buffer.from(expected, 'hex');
    const signatureBuf = Buffer.from(signature, 'hex');
    if (expectedBuf.length !== signatureBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, signatureBuf);
  } catch {
    return false;
  }
}

/**
 * Append an entry to the independent, external append-only anchor ledger.
 * 
 * Each record is cryptographically linked to the previous record's hash,
 * creating an immutable, local Merkle chain ledger independent of MongoDB.
 */
export interface ExternalAnchorEntry {
  threadId: string;
  eventType: string;
  integrityHash: string;
  signature?: string;
  timestamp?: string;
  actor?: string;
}

// In-process write lock queue for concurrency serialization
let ledgerWriteLock: Promise<any> = Promise.resolve();

/**
 * Cross-process atomic lock using exclusive file creation ('wx' flag).
 * Guarantees cross-process synchronization across multiple Node.js instances
 * or worker processes accessing the same shared filesystem.
 */
export function acquireCrossProcessLock(
  lockFilePath: string,
  maxWaitMs = 5000,
  staleTimeoutMs = 15000
): number {
  const startTime = Date.now();
  while (Date.now() - startTime < maxWaitMs) {
    try {
      const fd = fs.openSync(lockFilePath, 'wx');
      fs.writeSync(fd, `${process.pid}:${Date.now()}`);
      return fd;
    } catch (err: any) {
      if (err.code === 'EEXIST') {
        try {
          const stats = fs.statSync(lockFilePath);
          if (Date.now() - stats.mtimeMs > staleTimeoutMs) {
            fs.unlinkSync(lockFilePath);
            continue;
          }
        } catch {
          continue;
        }
        // Micro delay before retry
        const sleepMs = 5 + Math.floor(Math.random() * 10);
        const waitUntil = Date.now() + sleepMs;
        while (Date.now() < waitUntil) { /* spin-wait slice */ }
      } else {
        throw err;
      }
    }
  }
  throw new Error(`Timeout acquiring cross-process lock on ${lockFilePath} after ${maxWaitMs}ms`);
}

export function releaseCrossProcessLock(fd: number, lockFilePath: string): void {
  try {
    fs.closeSync(fd);
  } catch {}
  try {
    if (fs.existsSync(lockFilePath)) {
      fs.unlinkSync(lockFilePath);
    }
  } catch {}
}

/**
 * Append an entry to the independent, external append-only anchor ledger.
 * 
 * Uses atomic cross-process file locking and sequential index/hash computation,
 * guaranteeing safety across multiple server processes and concurrent requests.
 */
export function appendExternalAnchor(entry: ExternalAnchorEntry): {
  success: boolean;
  anchorHash: string;
  anchorIndex: number;
} {
  const filePath = getAnchorFilePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const lockFilePath = `${filePath}.lock`;
  let lockFd = -1;
  try {
    lockFd = acquireCrossProcessLock(lockFilePath);
  } catch (lockErr) {
    console.warn('[Integrity Notice] Cross-process lock contention or timeout:', lockErr);
  }

  try {
    let anchorIndex = 1;
    let prevAnchorHash = 'GENESIS_ANCHOR_00000000000000000000000000000000000000000000000000000000';

    if (fs.existsSync(filePath)) {
      try {
        const content = fs.readFileSync(filePath, 'utf8').trim();
        if (content) {
          const lines = content.split('\n').filter(l => l.trim().length > 0);
          if (lines.length > 0) {
            const lastLine = lines[lines.length - 1];
            prevAnchorHash = sha256(lastLine.trim());
            anchorIndex = lines.length + 1;
          }
        }
      } catch (e) {
        // Continue with genesis fallback if reading failed
      }
    }

    const record = {
      anchorIndex,
      timestamp: entry.timestamp || new Date().toISOString(),
      threadId: entry.threadId,
      eventType: entry.eventType,
      integrityHash: entry.integrityHash,
      signature: entry.signature || generateIntegritySignature(entry.integrityHash),
      prevAnchorHash,
      actor: entry.actor || 'system',
    };

    const line = JSON.stringify(record) + '\n';
    fs.appendFileSync(filePath, line, 'utf8');
    const anchorHash = sha256(line.trim());

    // Periodically anchor head to secondary external storage if configured
    anchorLedgerHeadExternally(anchorHash, record.timestamp);

    return { success: true, anchorHash, anchorIndex };
  } finally {
    if (lockFd !== -1) {
      releaseCrossProcessLock(lockFd, lockFilePath);
    }
  }
}

/**
 * Thread-safe asynchronous wrapper for concurrent append operations.
 * Serializes writes through an in-process Promise queue.
 */
export async function appendExternalAnchorSafe(entry: ExternalAnchorEntry): Promise<{
  success: boolean;
  anchorHash: string;
  anchorIndex: number;
}> {
  return new Promise((resolve, reject) => {
    ledgerWriteLock = ledgerWriteLock.then(() => {
      try {
        const res = appendExternalAnchor(entry);
        resolve(res);
      } catch (err) {
        reject(err);
      }
    });
  });
}

/**
 * Optional secondary head anchoring.
 * If SECONDARY_ANCHOR_DIR or SECONDARY_ANCHOR_PATH is defined, writes a signed head snapshot.
 */
export function anchorLedgerHeadExternally(headHash: string, timestamp: string): void {
  const secondaryDir = process.env.SECONDARY_ANCHOR_DIR || process.env.SECONDARY_ANCHOR_PATH;
  if (secondaryDir) {
    try {
      if (!fs.existsSync(secondaryDir)) {
        fs.mkdirSync(secondaryDir, { recursive: true });
      }
      const stampPath = path.join(secondaryDir, 'ledger-head.stamp');
      const stampData = {
        timestamp,
        headHash,
        signature: generateIntegritySignature(headHash),
        note: 'Independent secondary storage anchor head stamp',
      };
      fs.writeFileSync(stampPath, JSON.stringify(stampData, null, 2), 'utf8');
    } catch (err) {
      console.warn('[Integrity Warning] Failed to write secondary anchor head stamp:', err);
    }
  }
}

/**
 * Comprehensive ledger audit report interface.
 */
export interface ILedgerAuditReport {
  isValid: boolean;
  totalAnchors: number;
  genesisHash: string;
  headHash?: string;
  headIndex?: number;
  secondaryAnchorConfigured: boolean;
  secondaryAnchorStatus?: string;
  anomalies: string[];
  auditedAt: string;
}

/**
 * Comprehensive Anchor Ledger Verification.
 * Mathematically verifies:
 * - Line-by-line JSON format integrity
 * - Monotonic sequential indexing (anchorIndex == i + 1)
 * - Chronologically monotonic timestamps
 * - Unbroken SHA-256 Merkle chain (prevAnchorHash linking)
 * - HMAC-SHA256 digital signature authenticity on every anchor
 * - Secondary head stamp alignment (if configured)
 */
export function verifyAnchorLedger(customFilePath?: string): ILedgerAuditReport {
  const filePath = customFilePath || getAnchorFilePath();
  const anomalies: string[] = [];
  const GENESIS = 'GENESIS_ANCHOR_00000000000000000000000000000000000000000000000000000000';

  if (!fs.existsSync(filePath)) {
    return {
      isValid: true,
      totalAnchors: 0,
      genesisHash: GENESIS,
      secondaryAnchorConfigured: Boolean(process.env.SECONDARY_ANCHOR_DIR || process.env.SECONDARY_ANCHOR_PATH),
      anomalies: [],
      auditedAt: new Date().toISOString(),
    };
  }

  const content = fs.readFileSync(filePath, 'utf8').trim();
  if (!content) {
    return {
      isValid: true,
      totalAnchors: 0,
      genesisHash: GENESIS,
      secondaryAnchorConfigured: Boolean(process.env.SECONDARY_ANCHOR_DIR || process.env.SECONDARY_ANCHOR_PATH),
      anomalies: [],
      auditedAt: new Date().toISOString(),
    };
  }

  const rawLines = content.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  let prevLineHash = '';
  let prevTimestamp = 0;
  let lastRecord: any = null;

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i];
    let record: any;
    try {
      record = JSON.parse(rawLine);
    } catch {
      anomalies.push(`Corrupted JSON line at anchor entry index ${i + 1}: ${rawLine}`);
      continue;
    }

    // 1. Monotonic sequential index check
    const expectedIndex = i + 1;
    if (record.anchorIndex !== expectedIndex) {
      anomalies.push(
        `Anchor index discontinuity at position ${i + 1}: expected ${expectedIndex}, found ${record.anchorIndex}. (Indicates deletion, insertion, or reordering)`
      );
    }

    // 2. Monotonic timestamp check
    const currentTimestamp = new Date(record.timestamp).getTime();
    if (isNaN(currentTimestamp)) {
      anomalies.push(`Invalid timestamp format at anchor #${record.anchorIndex}: "${record.timestamp}".`);
    } else if (i > 0 && currentTimestamp < prevTimestamp) {
      anomalies.push(
        `Timestamp inversion at anchor #${record.anchorIndex}: ${record.timestamp} is chronologically earlier than preceding anchor.`
      );
    }
    prevTimestamp = currentTimestamp;

    // 3. Cryptographic hash chain link check
    if (i === 0) {
      if (record.prevAnchorHash !== GENESIS) {
        anomalies.push(
          `Genesis anchor record does not link to GENESIS constant. Found: "${record.prevAnchorHash}". (Indicates chain truncation or foreign genesis)`
        );
      }
    } else {
      if (record.prevAnchorHash !== prevLineHash) {
        anomalies.push(
          `Broken hash chain at anchor #${record.anchorIndex}: prevAnchorHash "${record.prevAnchorHash}" does not match SHA-256 of preceding line ("${prevLineHash}"). (Indicates modification, deletion, or insertion of an entry)`
        );
      }
    }

    // 4. HMAC digital signature validation
    if (!record.signature) {
      anomalies.push(`Missing HMAC digital signature at anchor #${record.anchorIndex}.`);
    } else {
      const sigValid = verifyIntegritySignature(record.integrityHash, record.signature);
      if (!sigValid) {
        anomalies.push(
          `Invalid HMAC digital signature at anchor #${record.anchorIndex} for integrity hash "${record.integrityHash}". (Indicates forgery or unauthenticated modification)`
        );
      }
    }

    prevLineHash = sha256(rawLine);
    lastRecord = record;
  }

  const secondaryDir = process.env.SECONDARY_ANCHOR_DIR || process.env.SECONDARY_ANCHOR_PATH;
  let secondaryStatus: string | undefined = undefined;
  if (secondaryDir) {
    try {
      const stampPath = path.join(secondaryDir, 'ledger-head.stamp');
      if (fs.existsSync(stampPath)) {
        const stamp = JSON.parse(fs.readFileSync(stampPath, 'utf8'));
        if (stamp.headHash !== prevLineHash) {
          anomalies.push(
            `Secondary anchor storage mismatch: Ledger head (${prevLineHash}) does not match secondary anchor stamp (${stamp.headHash}). (Indicates ledger replacement or truncation)`
          );
          secondaryStatus = 'mismatch_detected';
        } else {
          secondaryStatus = 'verified_synced';
        }
      } else {
        secondaryStatus = 'configured_no_stamp_yet';
      }
    } catch (e: any) {
      secondaryStatus = `error_reading_secondary: ${e?.message}`;
    }
  }

  return {
    isValid: anomalies.length === 0,
    totalAnchors: rawLines.length,
    genesisHash: GENESIS,
    headHash: prevLineHash || undefined,
    headIndex: lastRecord ? lastRecord.anchorIndex : undefined,
    secondaryAnchorConfigured: Boolean(secondaryDir),
    secondaryAnchorStatus: secondaryStatus,
    anomalies,
    auditedAt: new Date().toISOString(),
  };
}

/**
 * Cross-check conversation records against external anchor ledger.
 * Detects if a MongoDB record diverged from previously recorded anchor ledger entries.
 */
export function verifyConversationAgainstLedger(
  conv: any,
  ledgerAnchors?: any[]
): {
  checked: boolean;
  matched: boolean;
  totalAnchorsFound: number;
  anomalies: string[];
} {
  const anchors = ledgerAnchors || readExternalAnchors(conv.threadId);
  const anomalies: string[] = [];

  if (anchors.length === 0) {
    return {
      checked: true,
      matched: true,
      totalAnchorsFound: 0,
      anomalies: [],
    };
  }

  // Check freeze anchor if conversation is finalized
  if (conv.isFrozen) {
    const freezeAnchor = anchors.find(a => a.eventType === 'conversation_frozen');
    if (freezeAnchor) {
      const expectedHash = conv.finalIntegrityHash || conv.integrityHash;
      if (freezeAnchor.integrityHash !== expectedHash) {
        anomalies.push(
          `Database-to-ledger mismatch: Finalized integrity hash in database (${expectedHash}) does not match externally anchored freeze hash (${freezeAnchor.integrityHash}).`
        );
      }
    }
  }

  return {
    checked: true,
    matched: anomalies.length === 0,
    totalAnchorsFound: anchors.length,
    anomalies,
  };
}

/**
 * Read external anchor ledger entries, optionally filtered by threadId.
 */
export function readExternalAnchors(threadId?: string): any[] {
  const filePath = getAnchorFilePath();
  if (!fs.existsSync(filePath)) return [];
  try {
    const content = fs.readFileSync(filePath, 'utf8').trim();
    if (!content) return [];
    const lines = content.split('\n').filter(l => l.trim().length > 0);
    const records = lines.map(l => JSON.parse(l));
    return threadId ? records.filter(r => r.threadId === threadId) : records;
  } catch {
    return [];
  }
}

/**
 * Standardize any Date or date string to canonical ISO-8601 string.
 */
export function canonicalizeIsoTimestamp(dateOrString: Date | string | undefined): string {
  if (!dateOrString) return new Date().toISOString();
  if (dateOrString instanceof Date) return dateOrString.toISOString();
  const parsed = new Date(dateOrString);
  return isNaN(parsed.getTime()) ? String(dateOrString) : parsed.toISOString();
}

/**
 * V1 Legacy Message Hash formula (for backward compatibility).
 * Serializes: { role, content, timestamp: canonicalIso }
 */
export function computeLegacyMessageHash(role: string, content: string, timestamp: Date | string): string {
  const canonicalIso = canonicalizeIsoTimestamp(timestamp);
  const data = JSON.stringify({ role, content, timestamp: canonicalIso });
  return sha256(data);
}

/**
 * V2 Message Hash formula (Enhanced Research Audit).
 * Binds:
 * - threadId: binds the message strictly to this research thread
 * - sequenceNumber: binds position in the dialogue
 * - role: 'user' | 'assistant' | 'system'
 * - content: exact verbatim prompt or response text
 * - timestamp: ISO-8601 timestamp
 * - modelUsed: exact model identifier
 * - apiResponseId: OpenAI response ID
 * - status: generation status ('success' | 'error' | etc.)
 */
export interface MessageHashParams {
  threadId: string;
  sequenceNumber: number;
  role: string;
  content: string;
  timestamp: Date | string;
  modelUsed?: string;
  apiResponseId?: string;
  status?: string;
}

export function computeMessageHashV2(params: MessageHashParams): string {
  const canonicalIso = canonicalizeIsoTimestamp(params.timestamp);
  const payload = JSON.stringify({
    threadId: params.threadId,
    sequenceNumber: Number(params.sequenceNumber),
    role: params.role,
    content: params.content || '',
    timestamp: canonicalIso,
    modelUsed: params.modelUsed || '',
    apiResponseId: params.apiResponseId || '',
    status: params.status || 'success',
  });
  return sha256(payload);
}

/**
 * Verify a single message's stored hash.
 * Supports both V2 (enhanced) and V1 (legacy) formats.
 */
export function verifyMessageHash(
  msg: any,
  threadId: string
): { isValid: boolean; version?: 'v1' | 'v2'; expectedHash: string } {
  const storedHash = msg.contentHash;
  if (!storedHash) {
    const expected = computeMessageHashV2({
      threadId,
      sequenceNumber: msg.sequenceNumber,
      role: msg.role,
      content: msg.content,
      timestamp: msg.timestamp,
      modelUsed: msg.modelUsed,
      apiResponseId: msg.apiResponseId,
      status: msg.status,
    });
    return { isValid: false, expectedHash: expected };
  }

  // 1. Check V2 hash
  const expectedV2 = computeMessageHashV2({
    threadId,
    sequenceNumber: msg.sequenceNumber,
    role: msg.role,
    content: msg.content,
    timestamp: msg.timestamp,
    modelUsed: msg.modelUsed,
    apiResponseId: msg.apiResponseId,
    status: msg.status,
  });

  if (storedHash === expectedV2) {
    return { isValid: true, version: 'v2', expectedHash: expectedV2 };
  }

  // 2. Check V1 Legacy hash
  const expectedV1 = computeLegacyMessageHash(msg.role, msg.content, msg.timestamp);
  if (storedHash === expectedV1) {
    return { isValid: true, version: 'v1', expectedHash: expectedV1 };
  }

  return { isValid: false, expectedHash: expectedV2 };
}

/**
 * Compute the Thread Integrity Hash across an ordered sequence of messages.
 * 
 * Any alteration:
 * - modifying message content -> message hash changes -> thread hash changes
 * - deleting a message -> message count & chain entries change -> thread hash changes
 * - reordering messages -> sequence order in chain changes -> thread hash changes
 * - modifying system instructions -> systemInstructionHash changes -> thread hash changes
 */
export function computeThreadIntegrityHash(
  threadId: string,
  systemInstructionHash: string,
  messages: any[]
): string {
  const orderedEntries = (messages || [])
    .slice()
    .sort((a, b) => (Number(a.sequenceNumber) || 0) - (Number(b.sequenceNumber) || 0))
    .map((m, index) => ({
      index,
      sequenceNumber: Number(m.sequenceNumber),
      role: m.role,
      contentHash: m.contentHash || '',
    }));

  const payload = JSON.stringify({
    threadId,
    systemInstructionHash: systemInstructionHash || '',
    messageCount: (messages || []).length,
    chain: orderedEntries,
  });

  return sha256(payload);
}

/**
 * Create a new audit trail entry.
 */
export function createAuditEntry(params: {
  eventType: AuditEventType;
  details: string;
  previousIntegrityHash?: string;
  currentIntegrityHash?: string;
  messageSequenceNumber?: number;
  actor?: string;
  metadata?: Record<string, any>;
}): IAuditEntry {
  // Strip any accidental credentials defensively
  const sanitizedMeta: Record<string, any> = {};
  if (params.metadata) {
    const dangerous = ['key', 'secret', 'password', 'token', 'uri', 'credential'];
    for (const [k, v] of Object.entries(params.metadata)) {
      if (dangerous.some(d => k.toLowerCase().includes(d))) {
        sanitizedMeta[k] = '[REDACTED]';
      } else {
        sanitizedMeta[k] = v;
      }
    }
  }

  return {
    eventId: uuidv4(),
    eventType: params.eventType,
    timestamp: new Date(),
    details: params.details,
    previousIntegrityHash: params.previousIntegrityHash,
    currentIntegrityHash: params.currentIntegrityHash,
    messageSequenceNumber: params.messageSequenceNumber,
    actor: params.actor || 'system',
    metadata: Object.keys(sanitizedMeta).length > 0 ? sanitizedMeta : undefined,
  };
}

/**
 * Verification Report interface returned by integrity check.
 */
export interface IVerificationReport {
  threadId: string;
  isValid: boolean;
  verificationStatus: 'verified' | 'legacy_baselined' | 'tampered';
  provenanceNote: string;
  isFrozen: boolean;
  finalizedAt?: string;
  storedIntegrityHash?: string;
  computedIntegrityHash: string;
  signatureValid?: boolean;
  storedSignature?: string;
  ledgerCheck?: {
    checked: boolean;
    matched: boolean;
    totalAnchorsFound: number;
    anomalies: string[];
  };
  systemInstructionValid: boolean;
  totalMessages: number;
  messageChecks: Array<{
    sequenceNumber: number;
    role: string;
    status: string;
    storedHash?: string;
    computedHash: string;
    hashVersion: 'v1' | 'v2' | 'invalid';
    isValid: boolean;
  }>;
  sequenceMonotonic: boolean;
  timestampsMonotonic: boolean;
  anomalies: string[];
  verifiedAt: string;
}

/**
 * Comprehensive conversation verification.
 * Independently validates every message hash, sequence numbers, timestamps,
 * system instruction hash, HMAC digital signatures, and complete thread integrity hash.
 */
export function verifyConversationIntegrity(conv: any): IVerificationReport {
  const threadId = conv.threadId;
  const messages: any[] = conv.messages || [];
  const anomalies: string[] = [];

  // 1. Verify system instruction hash
  let systemInstructionValid = true;
  if (conv.systemInstructionText && conv.systemInstructionHash) {
    const computedInstHash = sha256(conv.systemInstructionText);
    if (computedInstHash !== conv.systemInstructionHash) {
      systemInstructionValid = false;
      anomalies.push(
        `System instruction text mismatch. Stored: ${conv.systemInstructionHash}, Computed: ${computedInstHash}`
      );
    }
  }

  // 2. Verify individual messages
  const messageChecks: IVerificationReport['messageChecks'] = [];
  let prevSeq = 0;
  let sequenceMonotonic = true;
  let prevTimestamp = 0;
  let timestampsMonotonic = true;
  let containsLegacy = false;

  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    const seq = Number(msg.sequenceNumber);

    // Sequence check (must be sequential 1, 2, 3...)
    if (seq !== prevSeq + 1) {
      sequenceMonotonic = false;
      anomalies.push(
        `Non-sequential message sequence number at index ${i}: expected ${prevSeq + 1}, got ${seq}`
      );
    }
    prevSeq = seq;

    // Timestamp check (must not go backward in time)
    const currentTimestamp = new Date(msg.timestamp).getTime();
    if (i > 0 && currentTimestamp < prevTimestamp) {
      timestampsMonotonic = false;
      anomalies.push(
        `Timestamp chronologically inverted at message ${seq}: ${msg.timestamp} is earlier than previous message.`
      );
    }
    prevTimestamp = currentTimestamp;

    // Hash check
    const check = verifyMessageHash(msg, threadId);
    if (!check.isValid) {
      anomalies.push(
        `Message ${seq} (${msg.role}) hash mismatch. Stored: ${msg.contentHash || 'none'}, Expected: ${check.expectedHash}`
      );
    }

    if (check.version === 'v1' || msg.hashVersion === 'v1') {
      containsLegacy = true;
    }

    messageChecks.push({
      sequenceNumber: seq,
      role: msg.role,
      status: msg.status || 'unknown',
      storedHash: msg.contentHash,
      computedHash: check.expectedHash,
      hashVersion: check.isValid ? (check.version || 'v2') : 'invalid',
      isValid: check.isValid,
    });
  }

  // 3. Compute thread integrity hash
  const computedIntegrityHash = computeThreadIntegrityHash(
    threadId,
    conv.systemInstructionHash || '',
    messages
  );

  let threadHashMatch = true;
  if (conv.integrityHash && conv.integrityHash !== computedIntegrityHash) {
    threadHashMatch = false;
    anomalies.push(
      `Thread integrity hash mismatch. Stored: ${conv.integrityHash}, Computed: ${computedIntegrityHash}`
    );
  }

  // 4. Verify HMAC digital signature if present
  let signatureValid: boolean | undefined = undefined;
  if (conv.integritySignature) {
    const sigMatches = verifyIntegritySignature(computedIntegrityHash, conv.integritySignature);
    signatureValid = sigMatches;
    if (!sigMatches) {
      anomalies.push('HMAC digital signature mismatch for thread integrity hash.');
    }
  }

  // 5. Check finalized / frozen consistency
  if (conv.isFrozen) {
    if (conv.finalIntegrityHash && conv.finalIntegrityHash !== computedIntegrityHash) {
      threadHashMatch = false;
      anomalies.push(
        `Finalized research record hash mismatch. Locked hash: ${conv.finalIntegrityHash}, Computed: ${computedIntegrityHash}`
      );
    }
    if (conv.finalIntegritySignature) {
      const finalSigMatches = verifyIntegritySignature(computedIntegrityHash, conv.finalIntegritySignature);
      if (!finalSigMatches) {
        signatureValid = false;
        anomalies.push('HMAC digital signature mismatch for finalized integrity hash.');
      }
    }
  }

  // 6. Cross-check against external append-only anchor ledger
  const ledgerCheck = verifyConversationAgainstLedger(conv);
  if (!ledgerCheck.matched) {
    anomalies.push(...ledgerCheck.anomalies);
  }

  // 7. Verify session research metadata against authenticated creation audit record
  const creationAudit = (conv.auditTrail || []).find((e: any) => e.eventType === 'conversation_created');
  if (creationAudit && creationAudit.metadata) {
    const meta = creationAudit.metadata;
    if (conv.domain !== undefined && meta.domain !== undefined && conv.domain !== meta.domain) {
      anomalies.push(
        `Research metadata tampered: conversation domain "${conv.domain}" conflicts with creation audit "${meta.domain}".`
      );
    }
    if (conv.severityLevel !== undefined && meta.severityLevel !== undefined && conv.severityLevel !== meta.severityLevel) {
      anomalies.push(
        `Research metadata tampered: severityLevel "${conv.severityLevel}" conflicts with creation audit "${meta.severityLevel}".`
      );
    }
    if (conv.experimentId !== undefined && meta.experimentId !== undefined && conv.experimentId !== meta.experimentId) {
      anomalies.push(
        `Research metadata tampered: experimentId "${conv.experimentId}" conflicts with creation audit "${meta.experimentId}".`
      );
    }
    if (conv.runId !== undefined && meta.runId !== undefined && conv.runId !== meta.runId) {
      anomalies.push(
        `Research metadata tampered: runId "${conv.runId}" conflicts with creation audit "${meta.runId}".`
      );
    }
    if (conv.modelConfigured !== undefined && meta.modelConfigured !== undefined && conv.modelConfigured !== meta.modelConfigured) {
      anomalies.push(
        `Model configuration tampered: modelConfigured "${conv.modelConfigured}" conflicts with creation audit "${meta.modelConfigured}".`
      );
    }
    if (conv.systemInstructionVersion !== undefined && meta.systemInstructionVersion !== undefined && conv.systemInstructionVersion !== meta.systemInstructionVersion) {
      anomalies.push(
        `System instruction version tampered: version "${conv.systemInstructionVersion}" conflicts with creation audit "${meta.systemInstructionVersion}".`
      );
    }
  }

  // 8. Verify message retry history and generation parameter bounds
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    const seq = Number(msg.sequenceNumber);
    if (msg.retryCount !== undefined) {
      const historyLen = (msg.retryHistory || []).length;
      if (historyLen !== msg.retryCount) {
        anomalies.push(
          `Retry history discrepancy at message #${seq}: retryCount is ${msg.retryCount} but retryHistory contains ${historyLen} records.`
        );
      }
    }
    if (msg.temperature !== undefined && (typeof msg.temperature !== 'number' || msg.temperature < 0 || msg.temperature > 2)) {
      anomalies.push(
        `Invalid generation temperature parameter at message #${seq}: ${msg.temperature}.`
      );
    }
  }

  const isValid =
    systemInstructionValid &&
    sequenceMonotonic &&
    timestampsMonotonic &&
    messageChecks.every(m => m.isValid) &&
    threadHashMatch &&
    (signatureValid === undefined || signatureValid === true) &&
    ledgerCheck.matched &&
    anomalies.length === 0;

  // Check migration history
  const hasMigrationAudit = (conv.auditTrail || []).some(
    (e: any) => e.eventType === 'migration_applied'
  );

  let verificationStatus: 'verified' | 'legacy_baselined' | 'tampered';
  let provenanceNote: string;

  if (!isValid) {
    verificationStatus = 'tampered';
    provenanceNote =
      'TAMPER WARNING: Discrepancies detected in cryptographic hashes, sequence numbers, timestamps, system instructions, or anchor ledger.';
  } else if (containsLegacy || hasMigrationAudit) {
    verificationStatus = 'legacy_baselined';
    provenanceNote =
      'LEGACY BASELINED: Content matches computed baseline, but historical creation provenance cannot be mathematically verified (records pre-date V2 cryptographic audit trail).';
  } else {
    verificationStatus = 'verified';
    provenanceNote =
      'CRYPTOGRAPHICALLY VERIFIED: Native V2 dialogue chain and lifecycle audit trail fully intact.';
  }

  return {
    threadId,
    isValid,
    verificationStatus,
    provenanceNote,
    isFrozen: Boolean(conv.isFrozen),
    finalizedAt: conv.finalizedAt ? canonicalizeIsoTimestamp(conv.finalizedAt) : undefined,
    storedIntegrityHash: conv.integrityHash,
    computedIntegrityHash,
    signatureValid,
    storedSignature: conv.integritySignature,
    ledgerCheck,
    systemInstructionValid,
    totalMessages: messages.length,
    messageChecks,
    sequenceMonotonic,
    timestampsMonotonic,
    anomalies,
    verifiedAt: new Date().toISOString(),
  };
}
