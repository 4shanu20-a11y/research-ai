# TMM Research Paper: Data Integrity, Hashing & Tamper-Evident Audit System

## Technical Architecture & Assessment: Aligning Medical AI Dialogue Logging with 21 CFR Part 11 & GCP Audit Trail Principles

This document provides a comprehensive technical overview, security threat assessment, and audit guide for the Therapeutic Fidelity Matrix (TMM) research platform.

---

## 1. Executive Summary & Regulatory Scope Boundaries

### 1.1 Technical Alignment vs. Formal Regulatory Certification
In peer-reviewed medical publications and regulatory inquiries, software capabilities must not be overstated. This system implements technical controls designed in alignment with Good Clinical Practice (GCP) and FDA 21 CFR Part 11 audit trail principles, but is not a substitute for institutional governance:

- **What the Software Provides (Technical Controls):**
  1. **Message-Level Cryptographic Hashing:** Verbatim prompt and AI response text, provider-confirmed model identifiers, sequence numbers, ISO-8601 timestamps, and API response IDs are digested via SHA-256.
  2. **Thread-Level Merkle-Chain Hashing:** Deterministic conversation-level digest binding ordered message hashes and system instruction hash into a single thread integrity hash.
  3. **Irreversible Finalization (Freezing):** Once finalized, conversations are permanently locked against modifications, new messages, deletions, retries, and migration overwrites (HTTP 403 Forbidden).
  4. **HMAC-SHA256 Digital Signatures:** Thread and finalization hashes are signed using an independent secret key (`INTEGRITY_SIGNING_SECRET`) with constant-time verification.
  5. **External Append-Only Anchor Ledger (`integrity-anchor-ledger.jsonl`):** Chronological log of integrity state stored independently of MongoDB, with inter-entry SHA-256 hash chaining and optional secondary offsite head stamping.
  6. **Transparent Provenance Taxonomy:** Transparently classifies records as `'verified'` (native V2 chain), `'legacy_baselined'` (historical records baselined to current formula), or `'tampered'`.
  7. **Credential Protection:** Automatic redaction preventing database URIs, OpenAI API keys, or HMAC signing secrets from appearing in exports, logs, or API responses.

- **What Requires Institutional Governance (Beyond Software Scope):**
  - Institutional Standard Operating Procedures (SOPs) and clinical study protocols.
  - Formal Computerized System Validation (IQ/OQ/PQ) in the target operating environment.
  - Organization-wide user access management, single sign-on (SSO), and individual digital certificates.
  - Physical hosting security, OS-level file permissions, and off-site backup redundancy.
  - **Publication Formulation:** Describe the platform as *"a verifiable, tamper-evident cryptographic logging and audit architecture aligned with 21 CFR Part 11 and GCP audit trail principles"*.

---

## 2. Cryptographic Architecture

```
[System Instruction Text] ────────► SHA-256 ─────────────┐
                                                        │
[User Prompt M1] ────────────────► SHA-256 (M1) ────────┼──► [Thread Integrity Hash]
                                   ▲                    │    (Merkle Chain Digest)
[Assistant Response M2] ─────────┼─► SHA-256 (M2) ─────┤             │
                                   │                    │             ├─► HMAC-SHA256 Digital Signature
[User Prompt M3] ────────────────┼─► SHA-256 (M3) ─────┤             │   (Independent Secret)
                                   │                    │             ▼
[Assistant Response M4] ─────────┴─► SHA-256 (M4) ─────┘    [Append-Only Anchor Ledger]
                                                            (External .jsonl hash chain)
                                                                      │
                                                                      ▼
                                                            [Optional Secondary Anchor]
                                                            (Offsite WORM / Secondary Dir)
```

### 2.1 Hashing vs. Encryption
- **SHA-256 is a Cryptographic Hash Function, NOT Encryption:**
  - Hashing produces a 256-bit summary that mathematically proves data has not been altered.
  - It does not conceal or encrypt text.
- **Scientific Necessity:** Verbatim clinical dialogue must remain human-readable for peer-review scrutiny, qualitative analysis, and clinical auditing, while cryptographic hashing mathematically guarantees that no turn has been altered, added, deleted, or reordered.

---

## 3. Specifications of Protected Fields & Hashing Formulas

### 3.1 Message-Level Payload Format (V2 Enhanced)
Every message $M_i$ serializes the following fields into canonical JSON before hashing:

```json
{
  "threadId": "84efb29f-b1eb-468f-994d-c5d00aff4548",
  "sequenceNumber": 2,
  "role": "assistant",
  "content": "Hello! How can I help you today?",
  "timestamp": "2026-11-12T02:20:46.550Z",
  "modelUsed": "gpt-5.6-luna",
  "apiResponseId": "chatcmpl-EjEid1qaOnGupWzie1DtUaafsRoMj",
  "status": "success"
}
```

$$\text{contentHash} = \text{SHA-256}(\text{CanonicalPayload})$$

- **Exact Fields Protected by Message Hash:**
  1. `threadId`: Binds message strictly to this research thread (prevents message transplantation between sessions).
  2. `sequenceNumber`: Binds sequential turn position ($1, 2, 3 \dots$).
  3. `role`: `'user' | 'assistant' | 'system'`.
  4. `content`: Verbatim text preserving whitespace, punctuation, quotes, and Unicode.
  5. `timestamp`: Standardized ISO-8601 string (`YYYY-MM-DDTHH:mm:ss.sssZ`).
  6. `modelUsed`: Provider-confirmed model identifier returned by OpenAI (e.g. `gpt-5.6-luna`), distinct from display label.
  7. `apiResponseId`: Provider-confirmed completion ID.
  8. `status`: `'success' | 'error'`.
- **Parent Hash Chaining:** Each message subdocument additionally records `parentHash` (the hash of $M_{i-1}$), forming an internal cryptographic chain.

### 3.2 Thread Integrity Hash (Conversation-Level Digest)
The conversation digest is computed over all ordered messages:

```json
{
  "threadId": "84efb29f-b1eb-468f-994d-c5d00aff4548",
  "systemInstructionHash": "426bcc51f196ef6dafbe1f333431414a2e948cccebf2b2cdb4d16e98f6bf45ee",
  "messageCount": 2,
  "chain": [
    { "index": 0, "sequenceNumber": 1, "role": "user", "contentHash": "a429c97c..." },
    { "index": 1, "sequenceNumber": 2, "role": "assistant", "contentHash": "13477f9f..." }
  ]
}
```

$$\text{integrityHash} = \text{SHA-256}(\text{ChainPayload})$$

- **Fields Protected by Thread Integrity Hash:**
  1. `threadId`: Thread UUID.
  2. `systemInstructionHash`: SHA-256 of the exact prompt instructions governing model behavior.
  3. `messageCount`: Total number of messages (detects deletions or insertions).
  4. `chain`: Array of ordered `{ index, sequenceNumber, role, contentHash }` tuples (detects reordering).

---

## 4. Frozen-Conversation Lifecycle & Discrepancy Resolution

### 4.1 Root Cause of the Earlier Frozen-State Discrepancy
In an earlier audit report, conversation `84efb29f-b1eb-468f-994d-c5d00aff4548` appeared with `isFrozen: true` and a `finalizedAt` timestamp in documentation, whereas a subsequent live database check showed `isFrozen: false`.

**Investigation Findings:**
1. **Actual Database Record:** The genuine MongoDB Atlas record for `84efb29f-b1eb-468f-994d-c5d00aff4548` has **always been `isFrozen: false`**. It was an active dialogue created during initial testing and was never finalized by the user or an API call.
2. **Documentation Origin:** In an earlier iteration of the technical guide, the sample JSON in section 6.2 manually combined the real thread's ID with a hypothetical finalized response (`isFrozen: true, finalizedAt: ...`) to illustrate what a finalized report looks like. This created a discrepancy between documentation and live database state.
3. **Remediation:** The documentation now explicitly separates the live un-finalized report from a finalized sample report. Furthermore, strict backend guards ensure finalization is a one-way irreversible transition.

### 4.2 The Irreversible Finalization Lifecycle

```
[ Active Dialogue ] ──(POST /messages)──► [ Continues Data Collection ]
         │
         ▼
[ POST /api/conversations/:threadId/finalize ]
         │
         ├─► Computes locked finalIntegrityHash
         ├─► Generates finalIntegritySignature (HMAC-SHA256)
         ├─► Appends conversation_frozen anchor to external ledger
         ├─► Appends conversation_frozen event to auditTrail
         └─► Sets isFrozen = true, finalizedAt = now
         │
         ▼
[ Permanently Immutable Research Record ]
         ├─► POST /messages          ──► HTTP 403 Forbidden
         ├─► PATCH /:threadId        ──► HTTP 403 Forbidden
         ├─► DELETE /:threadId       ──► HTTP 403 Forbidden
         ├─► POST /migrate-integrity ──► HTTP 403 Forbidden
         └─► POST /retry             ──► HTTP 403 Forbidden
```

- **No Unfreeze Mechanism:** `UpdateConversationSchema` restricts `isFrozen` to `z.literal(true).optional()`. Passing `isFrozen: false` is rejected with `HTTP 400 Bad Request` (`"Cannot unfreeze a conversation. Finalization is permanent and irreversible."`).

---

## 5. External Anchor Ledger Architecture & Auditing

### 5.1 Ledger Structure (`integrity-anchor-ledger.jsonl`)
Stored in `backend/integrity-anchor-ledger.jsonl` (configurable via `INTEGRITY_ANCHOR_FILE`). Each line is an independent JSON object:

```json
{
  "anchorIndex": 1,
  "timestamp": "2026-11-12T03:01:33.069Z",
  "threadId": "a50aab0e-f82d-4fc4-a84a-f58572b07f86",
  "eventType": "conversation_frozen",
  "integrityHash": "498d49e1cf61aee9576e64d63044e9828d3fbb256b4e922a3b233cf97adf93ce",
  "signature": "e1dde912afd1d3b03b20024d92e628737148328e2accb22cb03ce3f962499064",
  "prevAnchorHash": "GENESIS_ANCHOR_00000000000000000000000000000000000000000000000000000000",
  "actor": "researcher"
}
```

### 5.2 Tamper Vectors Detected by `verifyAnchorLedger()`
The audit engine (`GET /api/conversations/integrity/ledger-audit`) validates the complete ledger from genesis to head:
1. **Entry Modification:** Changing 1 character in `integrityHash`, `threadId`, or `timestamp` breaks the `prevAnchorHash` of the next entry and fails the HMAC digital signature.
2. **Entry Deletion:** Omitting a line creates an index discontinuity (`anchorIndex !== i + 1`) and breaks the hash chain.
3. **Entry Reordering:** Swapping lines fails monotonic index, chronological timestamp, and hash chaining checks.
4. **Ledger Truncation / Replacement:** Detected when compared against secondary offsite storage head stamps or against MongoDB conversation records.
5. **Database-to-Ledger Divergence:** `verifyConversationAgainstLedger()` cross-verifies database records against anchor ledger entries. If a DBA modifies a finalized hash in MongoDB, verification fails with `'tampered'`.
6. **Concurrent Write Safety:** Serialized in-process write lock queue (`appendExternalAnchorSafe`) guarantees monotonic sequential indices and unbroken chains even under parallel load.

### 5.3 Storage Boundaries & Secondary Head Anchoring
- **Exact Configuration Required for True Secondary WORM Anchoring:**
  To achieve administrative independence from the primary application server, the secondary anchor must reside in a separately administered append-only or WORM (Write Once Read Many) destination:
  1. **AWS S3 Object Lock in Compliance Mode:** An S3 bucket configured with Object Lock in Compliance Mode prevents any user—including the AWS root account—from deleting or overwriting objects until the retention period expires.
  2. **Azure Immutable Blob Storage:** Configured with legal hold or time-based immutability policies.
  3. **Dedicated Remote Audit Server:** A hardened, forward-only syslog/SFTP server with separate credentials where application server administrators cannot log in or alter files.
  4. **Mounted WORM Volume:** A network-attached WORM volume configured via `SECONDARY_ANCHOR_DIR` (e.g. `SECONDARY_ANCHOR_DIR=/mnt/worm_storage`).
- **Current Operational Status (`secondaryAnchorConfigured: false`):**
  - In this local development / audit environment, no separate WORM storage appliance or external volume is mounted.
  - The live ledger audit truthfully reports `secondaryAnchorConfigured: false`.
  - **Remaining Risk:** While MongoDB Atlas data is cross-verified against the local anchor ledger `integrity-anchor-ledger.jsonl`, an adversary with root/administrator access to the application host operating system could theoretically modify local files. Production deployments must mount an independently administered volume to close this boundary.

### 5.4 Cross-Process Concurrency & Multi-Instance Strategy
- **In-Process vs. Cross-Process Synchronization:**
  - In-process Promise locks (`ledgerWriteLock`) protect against async interleaving within a single Node.js thread.
  - Cross-process safety across multiple Node.js worker processes (e.g. PM2 cluster mode) is guaranteed via an **Atomic Lockfile (`acquireCrossProcessLock`)** utilizing the OS-level `fs.openSync(path, 'wx')` primitive (guaranteed atomic by OS kernels across Windows, Linux, and macOS).
  - Each process atomically acquires `<filePath>.lock`, performs sequential index computation, appends the entry, flushes data to disk, and releases the lockfile.
- **Multi-Server Instance Architecture:**
  - For multi-server clusters without a shared POSIX volume, each backend instance must either stream anchor events to a centralized append-only audit microservice or log to a distributed append-only ledger with partition key on `threadId`.

---

## 6. Provenance Taxonomy & Honest Labelling

| Status (`verificationStatus`) | Condition | Meaning & Provenance Note |
|---|---|---|
| `'verified'` | All messages are native V2 with parent hashes, monotonic sequence/time, uninterrupted audit trail, matching anchor ledger. | **`CRYPTOGRAPHICALLY VERIFIED: Native V2 dialogue chain and lifecycle audit trail fully intact.`** |
| `'legacy_baselined'` | Hashes match current calculation, but contains legacy V1 messages or `migration_applied` audit entry. | **`LEGACY BASELINED: Content matches computed baseline, but historical creation provenance cannot be mathematically verified (records pre-date V2 cryptographic audit trail).`** |
| `'tampered'` | Discrepancy detected in prompt text, AI response, sequence numbering, timestamps, system prompt, HMAC signature, or anchor ledger. | **`TAMPER WARNING: Discrepancies detected in cryptographic hashes, sequence numbers, timestamps, system instructions, or anchor ledger.`** |

---

## 7. API Reference

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/conversations/:threadId/verify` | `GET` | Validates message hashes, thread hash, HMAC signature, and ledger alignment |
| `/api/conversations/:threadId/finalize` | `POST` | Irreversibly freezes dialogue into immutable research state |
| `/api/conversations/integrity/ledger-audit` | `GET` | Audits the complete external anchor ledger and reports anomalies |
| `/api/conversations/:threadId/audit-trail` | `GET` | Returns chronological lifecycle event log |
| `/api/conversations/:threadId/migrate-integrity` | `POST` | Non-destructive baseline initialization for legacy conversations (rejected on frozen) |
| `/api/conversations/:threadId/export?format=json\|csv` | `GET` | Exports complete research session with hashes; credentials stripped |

### Live Verification Report on Genuine Thread (`84efb29f-b1eb-468f-994d-c5d00aff4548`):
```json
{
  "success": true,
  "report": {
    "threadId": "84efb29f-b1eb-468f-994d-c5d00aff4548",
    "isValid": true,
    "verificationStatus": "legacy_baselined",
    "provenanceNote": "LEGACY BASELINED: Content matches computed baseline, but historical creation provenance cannot be mathematically verified (records pre-date V2 cryptographic audit trail).",
    "isFrozen": false,
    "storedIntegrityHash": "110a349ae9a7d2d85c4fca34027e40b0188a11812df9a33bd59fea68132d0b89",
    "computedIntegrityHash": "110a349ae9a7d2d85c4fca34027e40b0188a11812df9a33bd59fea68132d0b89",
    "signatureValid": true,
    "storedSignature": "572ca8bdf8faa1a49d811d7e79a2685661bc81fddcbc8471c4969c2e9b6ca822",
    "ledgerCheck": {
      "checked": true,
      "matched": true,
      "totalAnchorsFound": 2,
      "anomalies": []
    },
    "systemInstructionValid": true,
    "totalMessages": 4,
    "sequenceMonotonic": true,
    "timestampsMonotonic": true,
    "anomalies": []
  }
}
```

---

## 8. Verification & Test Evidence

### Backend Test Execution (58 Tests in 12 Suites)
```text
PASS tests/api.test.ts (12.471 s)
  1. Startup Without Credentials (Beginner Validation) - 3 passed
  2. Mock Mode Simulated Responses (Zero API Credits Spent) - 4 passed
  3. CRITICAL AUDIT: Strict Thread Isolation - 3 passed
  4. Research Workflow: 45-Prompt Study Matrix - 4 passed
  5. Exact Research Data Preservation - 3 passed
  6. Traceable Retries & Overwrite Protection - 2 passed
  7. Test Data Separation & Clearing - 2 passed
  8. Export Correctness & Secret Protection - 3 passed
  9. Real API Mode Configuration & Parameter Guards - 5 passed
  10. Medical Research Integrity, Hashing & Tamper-Evident Audit - 14 passed
  11. Frozen-State Immutability, Anchor Ledger Auditing & Tamper Vectors - 8 passed
  12. Research Metadata Integrity, Cross-Process Concurrency & Recovery Failure Modes - 7 passed

Test Suites: 1 passed, 1 total
Tests:       58 passed, 58 total
Snapshots:   0 total
Time:        12.471 s
Ran all test suites.
```

### Frontend Production Build Execution
```text
> tmm-frontend@1.0.0 build
> react-scripts build

Creating an optimized production build...
Compiled successfully.

File sizes after gzip:
  75.69 kB  build\static\js\main.7dbdaf40.js
  3.89 kB   build\static\css\main.faa7f36d.css
```
