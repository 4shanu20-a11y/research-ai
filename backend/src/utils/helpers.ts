import crypto from 'crypto';

/**
 * Compute a SHA-256 hash of any string.
 * Used for content integrity checking — does NOT encrypt data.
 * Note: Hashing verifies content hasn't changed but is not tamper-proof
 * if someone replaces both the content AND the stored hash.
 */
export function sha256(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Generate the hash for a system instruction text.
 */
export function hashSystemInstruction(text: string): string {
  return sha256(text);
}

/**
 * Generate the hash for a message's content to detect later modification.
 */
export function hashMessageContent(role: string, content: string, timestamp: Date): string {
  const data = JSON.stringify({ role, content, timestamp: timestamp.toISOString() });
  return sha256(data);
}

/**
 * Sanitize an object for export — removes API keys and DB credentials.
 * This is a defensive measure; credentials should never reach export objects.
 */
export function sanitizeForExport(obj: Record<string, any>): Record<string, any> {
  const dangerous = [
    'apiKey', 'api_key', 'OPENAI_API_KEY', 'MONGODB_URI', 'mongodbUri',
    'password', 'secret', 'token', 'credential',
  ];
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (dangerous.some(d => key.toLowerCase().includes(d.toLowerCase()))) {
      result[key] = '[REDACTED]';
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      result[key] = sanitizeForExport(value as Record<string, any>);
    } else {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Convert an array of conversation records to CSV.
 * Flattens each message into its own row.
 * Handles quotes, commas, multiline strings, and Unicode characters safely.
 */
export function conversationsToCSV(conversations: any[]): string {
  const headers = [
    'threadId', 'title', 'isMock', 'generationMode', 'experimentId', 'runId',
    'domain', 'severityLevel', 'promptSequencePosition', 'promptSetVersion',
    'systemInstructionVersion', 'systemInstructionHash', 'modelConfigured',
    'temperatureConfigured', 'createdAt', 'updatedAt',
    'messageRole', 'messageContent', 'messageSequenceNumber',
    'messageTimestamp', 'requestTimestamp', 'responseTimestamp',
    'modelUsed', 'temperature', 'apiResponseId',
    'promptTokens', 'completionTokens', 'totalTokens',
    'messageStatus', 'retryCount', 'contentHash',
    'threadIntegrityHash', 'isFrozen',
  ];

  const rows: string[] = [headers.join(',')];

  for (const conv of conversations) {
    if (!conv.messages || conv.messages.length === 0) {
      continue;
    }
    for (const msg of conv.messages) {
      const row = [
        csvEscape(conv.threadId),
        csvEscape(conv.title),
        csvEscape(conv.isMock !== undefined ? String(conv.isMock) : (msg.isMock !== undefined ? String(msg.isMock) : 'true')),
        csvEscape(conv.generationMode || msg.generationMode || 'mock'),
        csvEscape(conv.experimentId || ''),
        csvEscape(conv.runId || ''),
        csvEscape(conv.domain || ''),
        csvEscape(conv.severityLevel || ''),
        csvEscape(String(conv.promptSequencePosition || '')),
        csvEscape(conv.promptSetVersion || ''),
        csvEscape(conv.systemInstructionVersion || ''),
        csvEscape(conv.systemInstructionHash || ''),
        csvEscape(conv.modelConfigured || ''),
        csvEscape(String(conv.temperatureConfigured ?? '')),
        csvEscape(conv.createdAt ? new Date(conv.createdAt).toISOString() : ''),
        csvEscape(conv.updatedAt ? new Date(conv.updatedAt).toISOString() : ''),
        csvEscape(msg.role),
        csvEscape(msg.content),
        csvEscape(String(msg.sequenceNumber ?? '')),
        csvEscape(msg.timestamp ? new Date(msg.timestamp).toISOString() : ''),
        csvEscape(msg.requestTimestamp ? new Date(msg.requestTimestamp).toISOString() : ''),
        csvEscape(msg.responseTimestamp ? new Date(msg.responseTimestamp).toISOString() : ''),
        csvEscape(msg.modelUsed || ''),
        csvEscape(String(msg.temperature ?? '')),
        csvEscape(msg.apiResponseId || ''),
        csvEscape(String(msg.promptTokens ?? '')),
        csvEscape(String(msg.completionTokens ?? '')),
        csvEscape(String(msg.totalTokens ?? '')),
        csvEscape(msg.status || ''),
        csvEscape(String(msg.retryCount ?? 0)),
        csvEscape(msg.contentHash || ''),
        csvEscape(conv.integrityHash || ''),
        csvEscape(conv.isFrozen ? 'true' : 'false'),
      ];
      rows.push(row.join(','));
    }
  }

  return rows.join('\r\n');
}

export function csvEscape(value: any): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}
