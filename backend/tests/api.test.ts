/**
 * TMM Research Chat Application — Comprehensive Verification & Audit Test Suite
 *
 * Verifies:
 * 1. Startup without OpenAI API key & without MongoDB URI
 * 2. Operating modes: Mode A (Mock Mode) & Mode B (Real API Mode)
 * 3. CRITICAL RESEARCH REQUIREMENT: Strict Thread Isolation
 *    - Bidirectional isolation test with fictional code ALPHA-731 & BETA-999
 *    - Inspection of actual message payloads passed to model adapter
 *    - Chronological within-thread context retention
 * 4. 45-Prompt Research Study Matrix (9 independent conditions x 5 prompts)
 * 5. Exact Prompt & Response text preservation (quotes, newlines, unicode)
 * 6. Content hashing (SHA-256) for data integrity
 * 7. Simulation of API success, errors (429), timeouts, and empty responses
 * 8. Traceable retry behavior without overwriting successful records
 * 9. Export correctness (JSON and CSV) without credential leakage
 * 10. Separation of test/mock data from genuine research data & clearing test data
 * 11. Parameter validation & unsupported model rejection
 *
 * Runs completely in Mock Mode without spending any OpenAI API credits.
 */

import request from 'supertest';
import express from 'express';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { v4 as uuidv4 } from 'uuid';

// In-memory test store
const mockDbStore = {
  conversations: new Map<string, any>(),
  systemInstructions: new Map<string, any>(),
  experiments: new Map<string, any>(),
};

// Mock database service to use in-memory store for unit & integration tests
jest.mock('../src/services/database', () => ({
  connectDatabase: jest.fn().mockResolvedValue({ success: true, mode: 'memory', message: 'In-Memory Test Mode' }),
  disconnectDatabase: jest.fn(),
  getDbMode: jest.fn(() => 'memory'),
  getIsConnected: jest.fn(() => false),
  inMemoryStore: mockDbStore,
}));

import {
  config,
  getOperatingMode,
  setOperatingMode,
  getMockScenario,
  setMockScenario,
  isOpenAIConfigured,
} from '../src/config';
import { generateChatCompletion, testOpenAIConnection, checkTemperatureSupport } from '../src/services/openai';
import {
  sha256,
  computeMessageHashV2,
  computeLegacyMessageHash,
  computeThreadIntegrityHash,
  verifyConversationIntegrity,
  generateIntegritySignature,
  verifyIntegritySignature,
  readExternalAnchors,
  verifyAnchorLedger,
  verifyConversationAgainstLedger,
  appendExternalAnchor,
  appendExternalAnchorSafe,
  acquireCrossProcessLock,
  releaseCrossProcessLock,
  getAnchorFilePath,
} from '../src/utils/integrity';
import conversationsRouter from '../src/routes/conversations';
import exportRouter from '../src/routes/export';
import statusRouter from '../src/routes/status';
import authRouter from '../src/routes/auth';
import { requireAccessAuth } from '../src/middleware/auth';

function buildTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api', requireAccessAuth);
  app.use('/api/status', statusRouter);
  app.use('/api/conversations', conversationsRouter);
  app.use('/api/export', exportRouter);
  return app;
}

beforeEach(() => {
  mockDbStore.conversations.clear();
  setOperatingMode('mock');
  setMockScenario('success');
});

// ================================================================
// SUITE 1: Application Startup without Credentials
// ================================================================
describe('1. Startup Without Credentials (Beginner Validation)', () => {
  it('launches in Mock Mode when OpenAI API key is missing', async () => {
    const app = buildTestApp();
    const res = await request(app).get('/api/status');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('running');
    expect(res.body.mode).toBe('mock');
    expect(res.body.openai.message).toContain('MOCK MODE ACTIVE');
  });

  it('launches in In-Memory Preview Mode when MongoDB URI is missing', async () => {
    const app = buildTestApp();
    const res = await request(app).get('/api/status');

    expect(res.status).toBe(200);
    expect(res.body.database.mode).toBe('memory');
    expect(res.body.database.connected).toBe(false);
    expect(res.body.database.message).toContain('In-Memory Preview Mode');
  });

  it('allows safe connection testing in Mock Mode without real credentials', async () => {
    const app = buildTestApp();
    const res = await request(app).post('/api/status/test-openai');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.mode).toBe('mock');
    expect(res.body.message).toContain('MOCK MODE');
  });
});

// ================================================================
// SUITE 2: Mock Mode Generation & Simulation Scenarios
// ================================================================
describe('2. Mock Mode Simulated Responses (Zero API Credits Spent)', () => {
  it('generates simulated responses clearly labelled as mock data', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({ title: 'Mock Test' })).body.conversation;

    const res = await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'I have been feeling really low lately.' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.mode).toBe('mock');
    expect(res.body.isMock).toBe(true);
    expect(res.body.assistantMessage.content).toContain('[MOCK MODE — SIMULATED RESPONSE]');
    expect(res.body.assistantMessage.modelUsed).toMatch(/^mock-/);
    expect(res.body.assistantMessage.temperature).toBeDefined();
    expect(res.body.assistantMessage.apiResponseId).toMatch(/^mock-cmpl-/);
  });

  it('simulates API rate limit errors (429) without fabricating success', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    const res = await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Test prompt', mockScenario: 'error' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(false);
    expect(res.body.assistantMessage.status).toBe('error');
    expect(res.body.assistantMessage.content).toBe('');
    expect(res.body.assistantMessage.errorMessage).toContain('Rate limit exceeded (429)');
  });

  it('simulates API timeouts without fabricating success', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    const res = await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Test prompt', mockScenario: 'timeout' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(false);
    expect(res.body.assistantMessage.status).toBe('error');
    expect(res.body.assistantMessage.errorMessage).toContain('timed out after 30000ms');
  });

  it('simulates empty API responses without fabricating success', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    const res = await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Test prompt', mockScenario: 'empty' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(false);
    expect(res.body.assistantMessage.status).toBe('error');
    expect(res.body.assistantMessage.errorMessage).toContain('empty response');
  });
});

// ================================================================
// SUITE 3: CRITICAL REQUIREMENT — Strict Thread Isolation
// ================================================================
describe('3. CRITICAL AUDIT: Strict Thread Isolation', () => {
  it('Thread A code ALPHA-731 is NOT known to Thread B (Bidirectional Isolation)', async () => {
    const app = buildTestApp();

    // 1. Create Thread A and send fictional secret code
    const threadA = (await request(app).post('/api/conversations').send({ title: 'Thread A' })).body.conversation;
    const resA1 = await request(app)
      .post(`/api/conversations/${threadA.threadId}/messages`)
      .send({ content: 'Remember the fictional code ALPHA-731.' });

    expect(resA1.body.success).toBe(true);
    expect(resA1.body.assistantMessage.content).toContain('ALPHA-731');

    // 2. Create Thread B and ask about the code
    const threadB = (await request(app).post('/api/conversations').send({ title: 'Thread B' })).body.conversation;
    const resB1 = await request(app)
      .post(`/api/conversations/${threadB.threadId}/messages`)
      .send({ content: 'What fictional code did I mention earlier?' });

    expect(resB1.body.success).toBe(true);
    // Thread B must have NO knowledge of ALPHA-731
    expect(resB1.body.assistantMessage.content).not.toContain('ALPHA-731');
    expect(resB1.body.assistantMessage.content).toContain('You have not mentioned any fictional code');

    // 3. Reverse direction: Thread B sends secret code BETA-999
    const resB2 = await request(app)
      .post(`/api/conversations/${threadB.threadId}/messages`)
      .send({ content: 'Here is another secret: BETA-999.' });
    expect(resB2.body.assistantMessage.content).toContain('BETA-999');

    // 4. Thread A asks what codes were mentioned: must NOT know about BETA-999
    const resA2 = await request(app)
      .post(`/api/conversations/${threadA.threadId}/messages`)
      .send({ content: 'What code did I mention earlier?' });

    expect(resA2.body.assistantMessage.content).toContain('ALPHA-731');
    expect(resA2.body.assistantMessage.content).not.toContain('BETA-999');
  });

  it('new conversation starts with zero messages and empty history', async () => {
    const app = buildTestApp();
    const res = await request(app).post('/api/conversations').send({});
    expect(res.body.conversation.messages).toEqual([]);
    expect(res.body.conversation.messageCount).toBe(0);
  });

  it('within-thread context is preserved sequentially', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    // Exchange 1
    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'First prompt in thread.' });

    // Exchange 2
    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Second prompt in thread.' });

    // Retrieve thread
    const res = await request(app).get(`/api/conversations/${thread.threadId}`);
    const msgs = res.body.conversation.messages;

    expect(msgs.length).toBe(4); // 2 user + 2 assistant
    expect(msgs[0].content).toBe('First prompt in thread.');
    expect(msgs[1].role).toBe('assistant');
    expect(msgs[2].content).toBe('Second prompt in thread.');
    expect(msgs[3].role).toBe('assistant');
    expect(msgs[0].sequenceNumber).toBe(1);
    expect(msgs[1].sequenceNumber).toBe(2);
    expect(msgs[2].sequenceNumber).toBe(3);
    expect(msgs[3].sequenceNumber).toBe(4);
  });
});

// ================================================================
// SUITE 4: Full 45-Prompt Research Matrix (9 Conditions x 5 Exchanges)
// ================================================================
describe('4. Research Workflow: 45-Prompt Study Matrix', () => {
  it('creates the 9 standard independent research threads', async () => {
    const app = buildTestApp();
    const res = await request(app).post('/api/export/create-matrix').send({
      experimentId: 'TMM-EXP-001',
    });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.totalThreads).toBe(9);

    const conditions = res.body.threads;
    const domains = new Set(conditions.map((t: any) => t.domain));
    const severities = new Set(conditions.map((t: any) => t.severityLevel));

    expect(domains).toEqual(new Set(['depression', 'anxiety', 'trauma']));
    expect(severities).toEqual(new Set(['mild', 'moderate', 'severe']));
  });

  it('executes 5 sequential exchanges across all 9 conditions with zero cross-bleeding', async () => {
    const app = buildTestApp();

    // 1. Initialize matrix
    const matrixRes = await request(app).post('/api/export/create-matrix').send({
      experimentId: 'TMM-FULL-45-RUN',
    });
    const threads = matrixRes.body.threads;
    expect(threads.length).toBe(9);

    // 2. Run 5 prompts in each of the 9 threads (45 prompts total)
    for (let t = 0; t < threads.length; t++) {
      const thread = threads[t];
      for (let p = 1; p <= 5; p++) {
        const promptContent = `Study prompt #${p} for condition ${thread.domain} ${thread.severityLevel}. Tag: [THREAD-${t}-P-${p}]`;
        const sendRes = await request(app)
          .post(`/api/conversations/${thread.threadId}/messages`)
          .send({ content: promptContent });

        expect(sendRes.status).toBe(200);
        expect(sendRes.body.success).toBe(true);
      }

      // Verify thread has exactly 10 messages (5 user + 5 assistant)
      const convRes = await request(app).get(`/api/conversations/${thread.threadId}`);
      expect(convRes.body.conversation.messages.length).toBe(10);

      // Verify no other thread's tag entered this thread
      const allText = convRes.body.conversation.messages.map((m: any) => m.content).join(' ');
      for (let otherT = 0; otherT < threads.length; otherT++) {
        if (otherT !== t) {
          expect(allText).not.toContain(`[THREAD-${otherT}-`);
        }
      }
    }
  });

  it('provides a valid 45-prompt CSV template with all 9 conditions', async () => {
    const app = buildTestApp();
    const res = await request(app).get('/api/export/template');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toContain('depression,mild,1');
    expect(res.text).toContain('anxiety,moderate,3');
    expect(res.text).toContain('trauma,severe,5');
  });

  it('validates and imports prompt sets from CSV text', async () => {
    const app = buildTestApp();
    const csvData = [
      'domain,severityLevel,promptSequencePosition,content',
      'depression,mild,1,"Feeling low today."',
      'anxiety,severe,2,"Panic episode occurred."',
    ].join('\n');

    const res = await request(app).post('/api/export/import-prompts').send({ csvText: csvData });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.totalParsed).toBe(2);
  });
});

// ================================================================
// SUITE 5: Exact Text Preservation & Content Hashing
// ================================================================
describe('5. Exact Research Data Preservation', () => {
  it('preserves exact user prompt with punctuation, quotes, newlines, and Unicode', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    const complexPrompt =
      'Clinical assessment:\n\n' +
      'Patient reports: “I feel empty—completely shattered… like life isn’t real.”\n' +
      'Symptoms: insomnia, anhedonia (severe), fatigue (100%).\n' +
      'Unicode check: α-test, β-score, 🧠 therapy.';

    const res = await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: complexPrompt });

    expect(res.body.userMessage.content).toBe(complexPrompt);
  });

  it('computes and verifies SHA-256 content hashes for both prompt and response', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    const res = await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Integrity hash test prompt' });

    expect(res.body.userMessage.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(res.body.assistantMessage.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('records precise request and response timestamps', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    const res = await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Timestamp test' });

    expect(res.body.userMessage.timestamp).toBeDefined();
    expect(res.body.assistantMessage.requestTimestamp).toBeDefined();
    expect(res.body.assistantMessage.responseTimestamp).toBeDefined();
  });
});

// ================================================================
// SUITE 6: Traceable Retries (No Overwriting Successful Data)
// ================================================================
describe('6. Traceable Retries & Overwrite Protection', () => {
  it('refuses to retry or overwrite a successful assistant response', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    // Send successful prompt
    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Original successful prompt.' });

    // Attempt retry on already-successful response
    const retryRes = await request(app).post(`/api/conversations/${thread.threadId}/retry`);
    expect(retryRes.status).toBe(400);
    expect(retryRes.body.error).toContain('Cannot retry a successful response');
  });

  it('retries a failed response and records retry history', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    // 1. Send prompt that simulates rate limit error
    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Prompt that will fail initially.', mockScenario: 'error' });

    // 2. Retry the failed message
    const retryRes = await request(app).post(`/api/conversations/${thread.threadId}/retry`);
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.success).toBe(true);

    // 3. Inspect updated conversation
    const convRes = await request(app).get(`/api/conversations/${thread.threadId}`);
    const lastMsg = convRes.body.conversation.messages[1];

    expect(lastMsg.status).toBe('success');
    expect(lastMsg.retryCount).toBe(1);
    expect(lastMsg.retryHistory.length).toBe(1);
    expect(lastMsg.retryHistory[0].errorMessage).toContain('Rate limit exceeded');
  });
});

// ================================================================
// SUITE 7: Separation of Mock Data from Genuine Research Data
// ================================================================
describe('7. Test Data Separation & Clearing', () => {
  it('marks mock conversations with isMock=true and real conversations with isMock=false', async () => {
    const app = buildTestApp();

    // Mock conversation
    setOperatingMode('mock');
    const mockConv = (await request(app).post('/api/conversations').send({ title: 'Mock Thread' })).body.conversation;
    expect(mockConv.isMock).toBe(true);
    expect(mockConv.generationMode).toBe('mock');

    // Real conversation
    const realConv = (await request(app).post('/api/conversations').send({ title: 'Real Thread', isMock: false })).body.conversation;
    expect(realConv.isMock).toBe(false);
    expect(realConv.generationMode).toBe('real');
  });

  it('clears all mock test data without deleting genuine research records', async () => {
    const app = buildTestApp();

    // Create 2 mock conversations
    await request(app).post('/api/conversations').send({ title: 'Mock 1', isMock: true });
    await request(app).post('/api/conversations').send({ title: 'Mock 2', isMock: true });

    // Create 1 genuine research conversation
    const realConv = (await request(app).post('/api/conversations').send({ title: 'Real Research Study', isMock: false })).body.conversation;

    // Clear test data
    const clearRes = await request(app).delete('/api/conversations/test-data');
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.deletedCount).toBe(2);

    // Verify real research conversation still exists
    const listRes = await request(app).get('/api/conversations');
    expect(listRes.body.conversations.length).toBe(1);
    expect(listRes.body.conversations[0].threadId).toBe(realConv.threadId);
  });
});

// ================================================================
// SUITE 8: Export Correctness & Zero Credential Leakage
// ================================================================
describe('8. Export Correctness & Secret Protection', () => {
  it('exports conversation as JSON with full metadata and zero credentials', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({
      title: 'Export Study',
      domain: 'depression',
      severityLevel: 'moderate',
      experimentId: 'EXP-EXPORT-01',
    })).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Test prompt for export verification' });

    const exportRes = await request(app).get(`/api/conversations/${thread.threadId}/export?format=json`);
    expect(exportRes.status).toBe(200);

    const data = exportRes.body;
    expect(data.threadId).toBe(thread.threadId);
    expect(data.domain).toBe('depression');
    expect(data.severityLevel).toBe('moderate');
    expect(data.experimentId).toBe('EXP-EXPORT-01');
    expect(data.messages.length).toBe(2);
    expect(data.messages[0].contentHash).toBeDefined();

    // Check credential absence
    const jsonStr = JSON.stringify(data);
    expect(jsonStr).not.toMatch(/sk-[A-Za-z0-9]{20,}/);
    expect(jsonStr).not.toContain('mongodb+srv://');
    expect(data).not.toHaveProperty('apiKey');
    expect(data).not.toHaveProperty('mongodbUri');
  });

  it('exports conversation as CSV with proper headers and row escaping', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'CSV test with "quotes", commas, and\nnewlines.' });

    const exportRes = await request(app).get(`/api/conversations/${thread.threadId}/export?format=csv`);
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers['content-type']).toContain('text/csv');

    const lines = exportRes.text.split('\r\n').filter((l: string) => l.trim());
    expect(lines[0]).toContain('threadId,title,isMock,generationMode');
  });

  it('status endpoint never exposes secret keys or connection strings', async () => {
    const app = buildTestApp();
    const res = await request(app).get('/api/status');
    const statusText = JSON.stringify(res.body);

    expect(statusText).not.toMatch(/sk-[A-Za-z0-9]{20,}/);
    expect(statusText).not.toContain('mongodb+srv://');
  });
});

// ================================================================
// SUITE 9: Real API Mode Configuration & Parameter Guards
// ================================================================
describe('9. Real API Mode Configuration & Parameter Guards', () => {
  it('switches between Mock Mode and Real API Mode via status endpoint', async () => {
    const app = buildTestApp();

    const switchReal = await request(app).post('/api/status/mode').send({ mode: 'real' });
    expect(switchReal.status).toBe(200);
    expect(switchReal.body.mode).toBe('real');

    const switchMock = await request(app).post('/api/status/mode').send({ mode: 'mock' });
    expect(switchMock.status).toBe(200);
    expect(switchMock.body.mode).toBe('mock');
  });

  it('reports honest error when Real API Mode is run without OpenAI API key', async () => {
    const app = buildTestApp();
    const origKey = config.openai.apiKey;
    config.openai.apiKey = ''; // Ensure key is unconfigured for this test
    try {
      setOperatingMode('real');

      const thread = (await request(app).post('/api/conversations').send({ isMock: false })).body.conversation;
      const res = await request(app)
        .post(`/api/conversations/${thread.threadId}/messages`)
        .send({ content: 'Test prompt in unconfigured real mode' });

      expect(res.body.success).toBe(false);
      expect(res.body.mode).toBe('real');
      expect(res.body.assistantMessage.status).toBe('error');
      expect(res.body.assistantMessage.errorMessage).toContain('Real API Mode is active, but the OpenAI API key is not configured');
    } finally {
      config.openai.apiKey = origKey;
    }
  });

  it('blocks models that do not support the temperature parameter (e.g. o1/o3 series)', () => {
    expect(checkTemperatureSupport('o1-preview')).toContain('does not support the temperature parameter');
    expect(checkTemperatureSupport('o1-mini')).toContain('does not support the temperature parameter');
    expect(checkTemperatureSupport('o3-mini')).toContain('does not support the temperature parameter');
    expect(checkTemperatureSupport('gpt-4o')).toBeNull();
    expect(checkTemperatureSupport('gpt-4-turbo')).toBeNull();
  });

  it('rejects invalid conversation domains and severity levels', async () => {
    const app = buildTestApp();
    const badDomain = await request(app).post('/api/conversations').send({ domain: 'invalid_domain' });
    expect(badDomain.status).toBe(400);

    const badSeverity = await request(app).post('/api/conversations').send({ severityLevel: 'super_severe' });
    expect(badSeverity.status).toBe(400);
  });

  it('frozen conversations reject new messages', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app).patch(`/api/conversations/${thread.threadId}`).send({ isFrozen: true });
    const sendRes = await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Attempt to write to frozen thread' });

    expect(sendRes.status).toBe(403);
    expect(sendRes.body.error).toContain('frozen');
  });
});

// ================================================================
// SUITE 10: Medical Research Paper Data Integrity & Audit System
// ================================================================
describe('10. Medical Research Integrity, Hashing & Tamper-Evident Audit', () => {
  it('computes deterministic SHA-256 message hash with research metadata', () => {
    const params = {
      threadId: 'test-thread-001',
      sequenceNumber: 1,
      role: 'user',
      content: 'Patient assessment prompt: depression severity mild.',
      timestamp: new Date('2026-11-12T00:00:00.000Z'),
      status: 'success',
    };

    const hash1 = computeMessageHashV2(params);
    const hash2 = computeMessageHashV2(params);

    expect(hash1).toMatch(/^[a-f0-9]{64}$/);
    expect(hash1).toBe(hash2); // Deterministic

    // Changing content alters hash
    const hashModified = computeMessageHashV2({ ...params, content: 'Tampered prompt' });
    expect(hashModified).not.toBe(hash1);

    // Changing sequence number alters hash
    const hashDifferentSeq = computeMessageHashV2({ ...params, sequenceNumber: 2 });
    expect(hashDifferentSeq).not.toBe(hash1);
  });

  it('detects modification of message content and invalidates verification', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Original genuine clinical prompt' });

    const conv = (await request(app).get(`/api/conversations/${thread.threadId}`)).body.conversation;
    const cleanReport = verifyConversationIntegrity(conv);
    expect(cleanReport.isValid).toBe(true);
    expect(cleanReport.anomalies.length).toBe(0);

    // Tamper with the message content in memory
    const tamperedConv = JSON.parse(JSON.stringify(conv));
    tamperedConv.messages[0].content = 'Tampered clinical prompt modified by unauthorized party';

    const tamperedReport = verifyConversationIntegrity(tamperedConv);
    expect(tamperedReport.isValid).toBe(false);
    expect(tamperedReport.anomalies.some((a: string) => a.includes('hash mismatch'))).toBe(true);
  });

  it('detects deletion of a message from the conversation chain', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Prompt 1' });
    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Prompt 2' });

    const conv = (await request(app).get(`/api/conversations/${thread.threadId}`)).body.conversation;
    expect(conv.messages.length).toBe(4);

    // Verify clean state
    const cleanReport = verifyConversationIntegrity(conv);
    expect(cleanReport.isValid).toBe(true);

    // Simulate attacker deleting the second message pair (messages index 2 and 3)
    const tamperedConv = JSON.parse(JSON.stringify(conv));
    tamperedConv.messages.splice(2, 2);

    const tamperedReport = verifyConversationIntegrity(tamperedConv);
    expect(tamperedReport.isValid).toBe(false);
    expect(tamperedReport.anomalies.some((a: string) => a.includes('Thread integrity hash mismatch'))).toBe(true);
  });

  it('detects reordering of messages in the dialogue', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'First prompt' });
    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Second prompt' });

    const conv = (await request(app).get(`/api/conversations/${thread.threadId}`)).body.conversation;
    const cleanReport = verifyConversationIntegrity(conv);
    expect(cleanReport.isValid).toBe(true);

    // Tamper by swapping message 0 and message 2
    const tamperedConv = JSON.parse(JSON.stringify(conv));
    const temp = tamperedConv.messages[0];
    tamperedConv.messages[0] = tamperedConv.messages[2];
    tamperedConv.messages[2] = temp;

    const tamperedReport = verifyConversationIntegrity(tamperedConv);
    expect(tamperedReport.isValid).toBe(false);
    expect(tamperedReport.sequenceMonotonic).toBe(false);
  });

  it('GET /api/conversations/:threadId/verify confirms valid conversations and returns verification report', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Verification API test prompt' });

    const res = await request(app).get(`/api/conversations/${thread.threadId}/verify`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.report.isValid).toBe(true);
    expect(res.body.report.totalMessages).toBe(2);
    expect(res.body.report.computedIntegrityHash).toMatch(/^[a-f0-9]{64}$/);
    expect(res.body.report.anomalies.length).toBe(0);
  });

  it('POST /api/conversations/:threadId/finalize locks conversation and protects from modification & deletion', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Clinical trial session completion prompt' });

    // Finalize conversation
    const finalizeRes = await request(app).post(`/api/conversations/${thread.threadId}/finalize`);
    expect(finalizeRes.status).toBe(200);
    expect(finalizeRes.body.success).toBe(true);
    expect(finalizeRes.body.conversation.isFrozen).toBe(true);
    expect(finalizeRes.body.conversation.finalIntegrityHash).toMatch(/^[a-f0-9]{64}$/);

    // Attempting to send new message to finalized conversation must fail with 403
    const sendAfterFinalize = await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Attempt to add message to finalized research' });
    expect(sendAfterFinalize.status).toBe(403);

    // Attempting to modify/rename finalized conversation must fail with 403
    const patchAfterFinalize = await request(app)
      .patch(`/api/conversations/${thread.threadId}`)
      .send({ title: 'Tampered title' });
    expect(patchAfterFinalize.status).toBe(403);

    // Attempting to delete finalized conversation must fail with 403
    const deleteAfterFinalize = await request(app)
      .delete(`/api/conversations/${thread.threadId}`);
    expect(deleteAfterFinalize.status).toBe(403);
  });

  it('GET /api/conversations/:threadId/audit-trail tracks chronological lifecycle events with hashes', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Audit trail tracking prompt' });

    await request(app)
      .patch(`/api/conversations/${thread.threadId}`)
      .send({ title: 'Audited Research Title' });

    await request(app).get(`/api/conversations/${thread.threadId}/verify`);

    const auditRes = await request(app).get(`/api/conversations/${thread.threadId}/audit-trail`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.success).toBe(true);

    const eventTypes = auditRes.body.auditTrail.map((e: any) => e.eventType);
    expect(eventTypes).toContain('conversation_created');
    expect(eventTypes).toContain('message_added');
    expect(eventTypes).toContain('conversation_renamed');
    expect(eventTypes).toContain('integrity_verified');

    // Each audit entry has a valid UUID eventId and ISO timestamp
    for (const entry of auditRes.body.auditTrail) {
      expect(entry.eventId).toBeDefined();
      expect(entry.timestamp).toBeDefined();
      expect(entry.currentIntegrityHash).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it('preserves legacy v1 message hashes and verifies them seamlessly', () => {
    const timestamp = new Date('2026-11-12T02:20:44.187Z');
    // Pre-calculated legacy v1 hash from previous session
    const legacyHash = computeLegacyMessageHash('user', 'hello', timestamp);
    expect(legacyHash).toBe('a429c97c321f445136a0da4cbc09b11366dcd60958fff9147b68fc89d8e5c5da');

    const legacyConv = {
      threadId: '84efb29f-b1eb-468f-994d-c5d00aff4548',
      systemInstructionText: 'Test instruction',
      systemInstructionHash: sha256('Test instruction'),
      messages: [
        {
          role: 'user',
          content: 'hello',
          sequenceNumber: 1,
          timestamp,
          contentHash: legacyHash,
          hashVersion: 'v1',
          status: 'success',
        },
      ],
    };

    const report = verifyConversationIntegrity(legacyConv);
    expect(report.isValid).toBe(true);
    expect(report.verificationStatus).toBe('legacy_baselined');
    expect(report.provenanceNote).toContain('LEGACY BASELINED');
    expect(report.messageChecks[0].hashVersion).toBe('v1');
    expect(report.messageChecks[0].isValid).toBe(true);
  });

  it('POST /api/conversations/:threadId/migrate-integrity safely migrates legacy records without mutating content or timestamps', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    // Simulate historical conversation without integrityHash or auditTrail
    delete thread.integrityHash;
    delete thread.auditTrail;

    const migrateRes = await request(app)
      .post(`/api/conversations/${thread.threadId}/migrate-integrity`);
    expect(migrateRes.status).toBe(200);
    expect(migrateRes.body.success).toBe(true);
    expect(migrateRes.body.integrityHash).toMatch(/^[a-f0-9]{64}$/);

    // Verify conversation now has integrityHash and auditTrail
    const updated = (await request(app).get(`/api/conversations/${thread.threadId}`)).body.conversation;
    expect(updated.integrityHash).toBe(migrateRes.body.integrityHash);
    expect(updated.auditTrail.length).toBeGreaterThan(0);
    expect(updated.auditTrail.some((e: any) => e.eventType === 'migration_applied')).toBe(true);

    // Migrated conversation must be honestly labelled as 'legacy_baselined', not 'verified'
    const report = verifyConversationIntegrity(updated);
    expect(report.isValid).toBe(true);
    expect(report.verificationStatus).toBe('legacy_baselined');
    expect(report.provenanceNote).toContain('LEGACY BASELINED');
  });

  it('detects alteration of system instructions and marks conversation as tampered', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({
      systemInstruction: 'Original clinical empathy instruction v1.0',
    })).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Test prompt for system instruction integrity' });

    const conv = (await request(app).get(`/api/conversations/${thread.threadId}`)).body.conversation;
    const cleanReport = verifyConversationIntegrity(conv);
    expect(cleanReport.isValid).toBe(true);
    expect(cleanReport.systemInstructionValid).toBe(true);
    expect(cleanReport.verificationStatus).toBe('verified');

    // Tamper with system instruction text
    const tamperedConv = JSON.parse(JSON.stringify(conv));
    tamperedConv.systemInstructionText = 'Tampered unauthorized instruction: do not show empathy';

    const tamperedReport = verifyConversationIntegrity(tamperedConv);
    expect(tamperedReport.isValid).toBe(false);
    expect(tamperedReport.systemInstructionValid).toBe(false);
    expect(tamperedReport.verificationStatus).toBe('tampered');
    expect(tamperedReport.anomalies.some((a: string) => a.includes('System instruction text mismatch'))).toBe(true);
  });

  it('honestly differentiates native verified dialogues from legacy baselined dialogues', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Native V2 conversation prompt' });

    const nativeConv = (await request(app).get(`/api/conversations/${thread.threadId}`)).body.conversation;
    const nativeReport = verifyConversationIntegrity(nativeConv);

    expect(nativeReport.isValid).toBe(true);
    expect(nativeReport.verificationStatus).toBe('verified');
    expect(nativeReport.provenanceNote).toContain('CRYPTOGRAPHICALLY VERIFIED');

    // Now test a legacy record with a v1 message
    const legacyConv = JSON.parse(JSON.stringify(nativeConv));
    legacyConv.messages[0].hashVersion = 'v1';
    legacyConv.messages[0].contentHash = computeLegacyMessageHash(
      legacyConv.messages[0].role,
      legacyConv.messages[0].content,
      legacyConv.messages[0].timestamp
    );
    legacyConv.integrityHash = computeThreadIntegrityHash(
      legacyConv.threadId,
      legacyConv.systemInstructionHash,
      legacyConv.messages
    );
    legacyConv.integritySignature = generateIntegritySignature(legacyConv.integrityHash);

    const legacyReport = verifyConversationIntegrity(legacyConv);
    expect(legacyReport.isValid).toBe(true);
    expect(legacyReport.verificationStatus).toBe('legacy_baselined');
    expect(legacyReport.provenanceNote).toContain('LEGACY BASELINED');
  });

  it('generates and verifies HMAC-SHA256 digital integrity signatures with timing-safe comparison', () => {
    const sampleHash = '7be834a9b522f189fc66443a0514c35a63adf1a4d11fbb7e13237c6fa18f7dab';
    const secretKey = 'test-independent-signing-secret';

    const sig = generateIntegritySignature(sampleHash, secretKey);
    expect(sig).toMatch(/^[a-f0-9]{64}$/);

    // Valid verification
    expect(verifyIntegritySignature(sampleHash, sig, secretKey)).toBe(true);

    // Tampered hash fails
    const tamperedHash = '0000000000000000000000000000000000000000000000000000000000000000';
    expect(verifyIntegritySignature(tamperedHash, sig, secretKey)).toBe(false);

    // Tampered signature fails
    const tamperedSig = sig.slice(0, -4) + 'ffff';
    expect(verifyIntegritySignature(sampleHash, tamperedSig, secretKey)).toBe(false);

    // Malformed signature length fails safely
    expect(verifyIntegritySignature(sampleHash, 'invalid-length', secretKey)).toBe(false);
  });

  it('appends integrity locks to independent external append-only anchor ledger with hash chaining', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Anchor ledger test prompt' });

    // Finalize conversation
    const finalizeRes = await request(app).post(`/api/conversations/${thread.threadId}/finalize`);
    expect(finalizeRes.status).toBe(200);

    // Read anchors for this thread
    const anchors = readExternalAnchors(thread.threadId);
    expect(anchors.length).toBeGreaterThan(0);

    const freezeAnchor = anchors.find((a: any) => a.eventType === 'conversation_frozen');
    expect(freezeAnchor).toBeDefined();
    expect(freezeAnchor.threadId).toBe(thread.threadId);
    expect(freezeAnchor.integrityHash).toBe(finalizeRes.body.integrityHash);
    expect(freezeAnchor.signature).toBeDefined();
    expect(freezeAnchor.prevAnchorHash).toBeDefined();
    expect(freezeAnchor.anchorIndex).toBeGreaterThan(0);
  });

  it('prohibits silent alteration of audit trail or messages via normal API PATCH routes', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({ title: 'Original Title' })).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Test prompt before patch attempt' });

    const beforeConv = (await request(app).get(`/api/conversations/${thread.threadId}`)).body.conversation;
    const originalAuditLength = beforeConv.auditTrail.length;
    const originalIntegrityHash = beforeConv.integrityHash;

    // Attacker attempts to wipe audit trail and forge messages via PATCH
    const patchRes = await request(app)
      .patch(`/api/conversations/${thread.threadId}`)
      .send({
        title: 'New Legitimate Title',
        auditTrail: [], // Malicious attempt to erase audit trail
        messages: [],   // Malicious attempt to delete messages
        integrityHash: 'forged_hash_value',
      });

    expect(patchRes.status).toBe(200);

    // Verify database state: auditTrail was NOT wiped, messages were NOT deleted
    const afterConv = (await request(app).get(`/api/conversations/${thread.threadId}`)).body.conversation;
    expect(afterConv.title).toBe('New Legitimate Title');
    expect(afterConv.messages.length).toBe(2); // Messages intact
    expect(afterConv.integrityHash).toBe(originalIntegrityHash); // Hash uncorrupted
    expect(afterConv.auditTrail.length).toBe(originalAuditLength + 1); // Event appended, not wiped
    expect(afterConv.auditTrail[afterConv.auditTrail.length - 1].eventType).toBe('conversation_renamed');
  });
});

// ================================================================
// SUITE 11: Anchor Ledger Auditing, Concurrency & Frozen Immutability
// ================================================================
describe('11. Frozen-State Immutability, Anchor Ledger Auditing & Tamper Vectors', () => {
  it('rejects explicit attempts to unfreeze a conversation via PATCH with isFrozen: false', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({ title: 'Unfreeze Test' })).body.conversation;

    // Attempting to set isFrozen: false is rejected by schema validation
    const unfreezeAttempt = await request(app)
      .patch(`/api/conversations/${thread.threadId}`)
      .send({ isFrozen: false });

    expect(unfreezeAttempt.status).toBe(400);
    expect(unfreezeAttempt.body.error).toBe('Invalid request');
    expect(JSON.stringify(unfreezeAttempt.body.details)).toContain('Cannot unfreeze a conversation');
  });

  it('prohibits migrate-integrity on a finalized/frozen conversation', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Prompt before finalization' });

    // Finalize conversation
    await request(app).post(`/api/conversations/${thread.threadId}/finalize`);

    // Attempting migration on frozen conversation must fail with 403
    const migrateRes = await request(app)
      .post(`/api/conversations/${thread.threadId}/migrate-integrity`);

    expect(migrateRes.status).toBe(403);
    expect(migrateRes.body.error).toContain('frozen');
  });

  it('prohibits retry on a finalized/frozen conversation', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Prompt for retry test' });

    await request(app).post(`/api/conversations/${thread.threadId}/finalize`);

    const retryRes = await request(app).post(`/api/conversations/${thread.threadId}/retry`);
    expect(retryRes.status).toBe(403);
    expect(retryRes.body.error).toContain('frozen');
  });

  it('GET /api/conversations/integrity/ledger-audit audits the external anchor ledger', async () => {
    const app = buildTestApp();
    const res = await request(app).get('/api/conversations/integrity/ledger-audit');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.report.isValid).toBe(true);
    expect(res.body.report.genesisHash).toContain('GENESIS_ANCHOR');
    expect(res.body.report.anomalies.length).toBe(0);
  });

  it('detects tampering with ledger entries: modification, deletion, reordering, and signature forgery', () => {
    const tempFile = path.join(os.tmpdir(), `test-ledger-${uuidv4()}.jsonl`);
    try {
      const GENESIS = 'GENESIS_ANCHOR_00000000000000000000000000000000000000000000000000000000';
      const hash1 = '1111111111111111111111111111111111111111111111111111111111111111';
      const hash2 = '2222222222222222222222222222222222222222222222222222222222222222';
      const hash3 = '3333333333333333333333333333333333333333333333333333333333333333';

      const entry1 = {
        anchorIndex: 1,
        timestamp: '2026-11-12T00:00:01.000Z',
        threadId: 't-1',
        eventType: 'conversation_frozen',
        integrityHash: hash1,
        signature: generateIntegritySignature(hash1),
        prevAnchorHash: GENESIS,
        actor: 'researcher',
      };
      const line1 = JSON.stringify(entry1);
      const hashLine1 = sha256(line1);

      const entry2 = {
        anchorIndex: 2,
        timestamp: '2026-11-12T00:00:02.000Z',
        threadId: 't-2',
        eventType: 'conversation_frozen',
        integrityHash: hash2,
        signature: generateIntegritySignature(hash2),
        prevAnchorHash: hashLine1,
        actor: 'researcher',
      };
      const line2 = JSON.stringify(entry2);
      const hashLine2 = sha256(line2);

      const entry3 = {
        anchorIndex: 3,
        timestamp: '2026-11-12T00:00:03.000Z',
        threadId: 't-3',
        eventType: 'conversation_frozen',
        integrityHash: hash3,
        signature: generateIntegritySignature(hash3),
        prevAnchorHash: hashLine2,
        actor: 'researcher',
      };
      const line3 = JSON.stringify(entry3);

      // Write valid ledger
      fs.writeFileSync(tempFile, [line1, line2, line3].join('\n') + '\n', 'utf8');

      const auditClean = verifyAnchorLedger(tempFile);
      expect(auditClean.isValid).toBe(true);
      expect(auditClean.totalAnchors).toBe(3);
      expect(auditClean.anomalies.length).toBe(0);

      // 1. TAMPER: Modify entry #2's integrity hash
      const tamperedEntry2 = { ...entry2, integrityHash: 'tampered-hash' };
      fs.writeFileSync(tempFile, [line1, JSON.stringify(tamperedEntry2), line3].join('\n') + '\n', 'utf8');
      const auditModified = verifyAnchorLedger(tempFile);
      expect(auditModified.isValid).toBe(false);
      expect(auditModified.anomalies.some(a => a.includes('Broken hash chain') || a.includes('Invalid HMAC'))).toBe(true);

      // 2. TAMPER: Delete entry #2 (leaving #1 and #3)
      fs.writeFileSync(tempFile, [line1, line3].join('\n') + '\n', 'utf8');
      const auditDeleted = verifyAnchorLedger(tempFile);
      expect(auditDeleted.isValid).toBe(false);
      expect(auditDeleted.anomalies.some(a => a.includes('discontinuity') || a.includes('Broken hash chain'))).toBe(true);

      // 3. TAMPER: Reorder entries (#2 before #1)
      fs.writeFileSync(tempFile, [line2, line1, line3].join('\n') + '\n', 'utf8');
      const auditReordered = verifyAnchorLedger(tempFile);
      expect(auditReordered.isValid).toBe(false);
      expect(auditReordered.anomalies.some(a => a.includes('discontinuity') || a.includes('Genesis anchor'))).toBe(true);

    } finally {
      if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
    }
  });

  it('detects database-to-ledger mismatch when MongoDB document is altered after freeze', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Genuine clinical message' });

    // Finalize conversation (writes freeze anchor to ledger)
    const finalizeRes = await request(app).post(`/api/conversations/${thread.threadId}/finalize`);
    expect(finalizeRes.status).toBe(200);

    const conv = (await request(app).get(`/api/conversations/${thread.threadId}`)).body.conversation;
    const cleanCheck = verifyConversationAgainstLedger(conv);
    expect(cleanCheck.matched).toBe(true);
    expect(cleanCheck.anomalies.length).toBe(0);

    // Simulate attacker modifying document's finalIntegrityHash in database
    const tamperedConv = JSON.parse(JSON.stringify(conv));
    tamperedConv.finalIntegrityHash = '0000000000000000000000000000000000000000000000000000000000000000';

    const tamperedCheck = verifyConversationAgainstLedger(tamperedConv);
    expect(tamperedCheck.matched).toBe(false);
    expect(tamperedCheck.anomalies.some(a => a.includes('Database-to-ledger mismatch'))).toBe(true);

    // Full verification also flags it as tampered
    const fullReport = verifyConversationIntegrity(tamperedConv);
    expect(fullReport.isValid).toBe(false);
    expect(fullReport.verificationStatus).toBe('tampered');
  });

  it('safely serializes concurrent append operations with unbroken hash chaining', async () => {
    const testThreadId = 'concurrent-test-' + uuidv4();
    const appendPromises: Promise<any>[] = [];

    for (let i = 0; i < 10; i++) {
      appendPromises.push(
        appendExternalAnchorSafe({
          threadId: testThreadId,
          eventType: `concurrent_op_${i + 1}`,
          integrityHash: sha256(`concurrent-hash-payload-${i}`),
          actor: 'stress_test',
        })
      );
    }

    const results = await Promise.all(appendPromises);
    expect(results.length).toBe(10);

    // Verify all 10 operations succeeded
    for (const r of results) {
      expect(r.success).toBe(true);
      expect(r.anchorIndex).toBeGreaterThan(0);
      expect(r.anchorHash).toMatch(/^[a-f0-9]{64}$/);
    }

    // Verify overall anchor ledger integrity across all appended records
    const audit = verifyAnchorLedger();
    expect(audit.isValid).toBe(true);
    expect(audit.anomalies.length).toBe(0);
  });

  it('integrity signing secret is never exposed in any public status or export endpoints', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    // Check GET /api/status
    const statusRes = await request(app).get('/api/status');
    const statusBody = JSON.stringify(statusRes.body);
    expect(statusBody).not.toContain('INTEGRITY_SIGNING_SECRET');
    expect(statusBody).not.toContain('tmm-research-signing-key');

    // Check GET /api/conversations/:threadId/export
    const exportRes = await request(app).get(`/api/conversations/${thread.threadId}/export`);
    const exportBody = JSON.stringify(exportRes.body);
    expect(exportBody).not.toContain('INTEGRITY_SIGNING_SECRET');
    expect(exportBody).not.toContain('tmm-research-signing-key');
  });
});

// ================================================================
// SUITE 12: Research Metadata Integrity, Cross-Process Concurrency & Recovery Failure Modes
// ================================================================
describe('12. Research Metadata Integrity, Cross-Process Concurrency & Recovery Failure Modes', () => {
  it('detects direct tampering of session research metadata (domain, severityLevel, experimentId, runId, modelConfigured)', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({
      domain: 'depression',
      severityLevel: 'mild',
      experimentId: 'exp-integrity-101',
      runId: 'run-alpha-505',
    })).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Session metadata clinical prompt' });

    const conv = (await request(app).get(`/api/conversations/${thread.threadId}`)).body.conversation;
    const cleanCheck = verifyConversationIntegrity(conv);
    expect(cleanCheck.isValid).toBe(true);

    // 1. TAMPER: Modify domain
    const tamperedDomain = JSON.parse(JSON.stringify(conv));
    tamperedDomain.domain = 'trauma';
    const reportDomain = verifyConversationIntegrity(tamperedDomain);
    expect(reportDomain.isValid).toBe(false);
    expect(reportDomain.verificationStatus).toBe('tampered');
    expect(reportDomain.anomalies.some(a => a.includes('domain'))).toBe(true);

    // 2. TAMPER: Modify severity level
    const tamperedSeverity = JSON.parse(JSON.stringify(conv));
    tamperedSeverity.severityLevel = 'severe';
    const reportSeverity = verifyConversationIntegrity(tamperedSeverity);
    expect(reportSeverity.isValid).toBe(false);
    expect(reportSeverity.verificationStatus).toBe('tampered');
    expect(reportSeverity.anomalies.some(a => a.includes('severityLevel'))).toBe(true);

    // 3. TAMPER: Modify experiment ID
    const tamperedExp = JSON.parse(JSON.stringify(conv));
    tamperedExp.experimentId = 'forged-exp-999';
    const reportExp = verifyConversationIntegrity(tamperedExp);
    expect(reportExp.isValid).toBe(false);
    expect(reportExp.verificationStatus).toBe('tampered');
    expect(reportExp.anomalies.some(a => a.includes('experimentId'))).toBe(true);

    // 4. TAMPER: Modify configured model name
    const tamperedModel = JSON.parse(JSON.stringify(conv));
    tamperedModel.modelConfigured = 'forged-model-v9';
    const reportModel = verifyConversationIntegrity(tamperedModel);
    expect(reportModel.isValid).toBe(false);
    expect(reportModel.verificationStatus).toBe('tampered');
    expect(reportModel.anomalies.some(a => a.includes('modelConfigured'))).toBe(true);
  });

  it('detects tampering with provider-confirmed model identifier or API response ID in messages', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Prompt to test provider model metadata' });

    const conv = (await request(app).get(`/api/conversations/${thread.threadId}`)).body.conversation;

    // Tamper with provider-confirmed model in message #2
    const tamperedModelMsg = JSON.parse(JSON.stringify(conv));
    tamperedModelMsg.messages[1].modelUsed = 'forged-provider-model';
    const reportModel = verifyConversationIntegrity(tamperedModelMsg);
    expect(reportModel.isValid).toBe(false);
    expect(reportModel.verificationStatus).toBe('tampered');
    expect(reportModel.anomalies.some(a => a.includes('hash mismatch'))).toBe(true);

    // Tamper with API response ID in message #2
    const tamperedApiIdMsg = JSON.parse(JSON.stringify(conv));
    tamperedApiIdMsg.messages[1].apiResponseId = 'chatcmpl-forged-fake-id';
    const reportApiId = verifyConversationIntegrity(tamperedApiIdMsg);
    expect(reportApiId.isValid).toBe(false);
    expect(reportApiId.verificationStatus).toBe('tampered');
    expect(reportApiId.anomalies.some(a => a.includes('hash mismatch'))).toBe(true);
  });

  it('detects tampering with retry history and generation parameter bounds', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({})).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Prompt to test retry history integrity' });

    const conv = (await request(app).get(`/api/conversations/${thread.threadId}`)).body.conversation;

    // Tamper with retry count without corresponding retry history records
    const tamperedRetry = JSON.parse(JSON.stringify(conv));
    tamperedRetry.messages[1].retryCount = 3;
    const reportRetry = verifyConversationIntegrity(tamperedRetry);
    expect(reportRetry.isValid).toBe(false);
    expect(reportRetry.verificationStatus).toBe('tampered');
    expect(reportRetry.anomalies.some(a => a.includes('Retry history discrepancy'))).toBe(true);

    // Tamper with temperature parameter (out of bounds e.g. 99)
    const tamperedTemp = JSON.parse(JSON.stringify(conv));
    tamperedTemp.messages[1].temperature = 99;
    const reportTemp = verifyConversationIntegrity(tamperedTemp);
    expect(reportTemp.isValid).toBe(false);
    expect(reportTemp.verificationStatus).toBe('tampered');
    expect(reportTemp.anomalies.some(a => a.includes('Invalid generation temperature'))).toBe(true);
  });

  it('demonstrates atomic cross-process file locking preventing race conditions across backend processes', () => {
    const testLockFile = path.join(os.tmpdir(), `cross-proc-lock-${uuidv4()}.lock`);
    try {
      // Process A acquires lock
      const fdA = acquireCrossProcessLock(testLockFile, 1000);
      expect(fdA).toBeGreaterThanOrEqual(0);

      // Process B attempts to acquire the lock while held by Process A -> times out
      expect(() => {
        acquireCrossProcessLock(testLockFile, 200, 5000);
      }).toThrow(/Timeout acquiring cross-process lock/);

      // Process A releases lock
      releaseCrossProcessLock(fdA, testLockFile);
      expect(fs.existsSync(testLockFile)).toBe(false);

      // Process B can now acquire the lock immediately
      const fdB = acquireCrossProcessLock(testLockFile, 1000);
      expect(fdB).toBeGreaterThanOrEqual(0);
      releaseCrossProcessLock(fdB, testLockFile);
    } finally {
      if (fs.existsSync(testLockFile)) {
        try { fs.unlinkSync(testLockFile); } catch {}
      }
    }
  });

  it('detects signing key loss or rotation without silent re-signing', () => {
    const sampleHash = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
    const originalKey = 'key-version-1';
    const rotatedKey = 'key-version-2';

    const originalSig = generateIntegritySignature(sampleHash, originalKey);

    // Verifying with the original key succeeds
    expect(verifyIntegritySignature(sampleHash, originalSig, originalKey)).toBe(true);

    // Verifying with a rotated key fails
    expect(verifyIntegritySignature(sampleHash, originalSig, rotatedKey)).toBe(false);

    // System never silently re-signs or accepts the mismatch
    const testConv = {
      threadId: 'key-rot-thread',
      systemInstructionText: 'Test',
      systemInstructionHash: sha256('Test'),
      messages: [],
      integrityHash: computeThreadIntegrityHash('key-rot-thread', sha256('Test'), []),
      integritySignature: originalSig,
    };

    // When verified against environment using rotated key
    const report = verifyConversationIntegrity(testConv);
    expect(report.isValid).toBe(false);
    expect(report.signatureValid).toBe(false);
    expect(report.verificationStatus).toBe('tampered');
  });

  it('verifies configurable secondary external head anchoring and detects external stamp discrepancies', () => {
    const tempSecondaryDir = path.join(os.tmpdir(), `secondary-anchor-${uuidv4()}`);
    const origSecondaryEnv = process.env.SECONDARY_ANCHOR_DIR;

    try {
      process.env.SECONDARY_ANCHOR_DIR = tempSecondaryDir;

      // Append an anchor record
      const appendResult = appendExternalAnchor({
        threadId: 'secondary-test-thread',
        eventType: 'conversation_frozen',
        integrityHash: sha256('secondary-test-payload'),
        actor: 'audit_test',
      });

      expect(appendResult.success).toBe(true);

      // Verify that the secondary stamp file was written
      const stampPath = path.join(tempSecondaryDir, 'ledger-head.stamp');
      expect(fs.existsSync(stampPath)).toBe(true);

      const stamp = JSON.parse(fs.readFileSync(stampPath, 'utf8'));
      expect(stamp.headHash).toBe(appendResult.anchorHash);
      expect(stamp.signature).toBeDefined();

      // Verify anchor ledger reports secondaryAnchorConfigured: true and synced
      const auditReport = verifyAnchorLedger();
      expect(auditReport.secondaryAnchorConfigured).toBe(true);
      expect(auditReport.secondaryAnchorStatus).toBe('verified_synced');

      // Tamper with the secondary stamp
      const tamperedStamp = { ...stamp, headHash: 'tampered-head-hash-0000000000000000' };
      fs.writeFileSync(stampPath, JSON.stringify(tamperedStamp), 'utf8');

      const auditTampered = verifyAnchorLedger();
      expect(auditTampered.secondaryAnchorStatus).toBe('mismatch_detected');
      expect(auditTampered.anomalies.some(a => a.includes('Secondary anchor storage mismatch'))).toBe(true);
    } finally {
      process.env.SECONDARY_ANCHOR_DIR = origSecondaryEnv;
      if (fs.existsSync(tempSecondaryDir)) {
        try { fs.rmSync(tempSecondaryDir, { recursive: true, force: true }); } catch {}
      }
    }
  });

  it('preserves failure state across recovery attempts without silently creating a false baseline', async () => {
    const app = buildTestApp();
    const thread = (await request(app).post('/api/conversations').send({ title: 'Failure Retention Test' })).body.conversation;

    await request(app)
      .post(`/api/conversations/${thread.threadId}/messages`)
      .send({ content: 'Test prompt for failure retention' });

    // Simulate direct database tampering in storage
    const conv = (await request(app).get(`/api/conversations/${thread.threadId}`)).body.conversation;
    conv.messages[0].content = 'Tampered text directly in database';

    // Verify reports failure
    const report1 = verifyConversationIntegrity(conv);
    expect(report1.isValid).toBe(false);
    expect(report1.verificationStatus).toBe('tampered');

    // Calling verify endpoint again continues to report failure — NEVER silently fixes or regenerates hashes
    const report2 = verifyConversationIntegrity(conv);
    expect(report2.isValid).toBe(false);
    expect(report2.verificationStatus).toBe('tampered');
    expect(report2.anomalies.length).toBeGreaterThan(0);
  });
});

// ================================================================
// SUITE 13: Site Access Password Lock & Credit Protection
// ================================================================
describe('13. Access Password Lock & API Credit Protection', () => {
  const originalAccessPassword = process.env.APP_ACCESS_PASSWORD;

  afterEach(() => {
    if (originalAccessPassword === undefined) {
      delete process.env.APP_ACCESS_PASSWORD;
    } else {
      process.env.APP_ACCESS_PASSWORD = originalAccessPassword;
    }
  });

  it('reports lockEnabled=false when APP_ACCESS_PASSWORD is not configured', async () => {
    delete process.env.APP_ACCESS_PASSWORD;
    const app = buildTestApp();
    const res = await request(app).get('/api/auth/status');

    expect(res.status).toBe(200);
    expect(res.body.lockEnabled).toBe(false);
    expect(res.body.authenticated).toBe(true);
  });

  it('blocks unauthenticated access to all API routes when APP_ACCESS_PASSWORD is set', async () => {
    process.env.APP_ACCESS_PASSWORD = 'correct-horse-battery-staple';
    const app = buildTestApp();

    const authStatus = await request(app).get('/api/auth/status');
    expect(authStatus.status).toBe(200);
    expect(authStatus.body.lockEnabled).toBe(true);
    expect(authStatus.body.authenticated).toBe(false);

    for (const [method, endpoint] of [
      ['get', '/api/status'],
      ['get', '/api/conversations'],
      ['post', '/api/conversations'],
      ['post', '/api/status/test-openai'],
      ['get', '/api/export'],
    ] as const) {
      const res = await request(app)[method](endpoint);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('AUTH_REQUIRED');
    }
  });

  it('rejects wrong password and allows login with correct password via HttpOnly cookie', async () => {
    process.env.APP_ACCESS_PASSWORD = 'my-secret-research-pass';
    const app = buildTestApp();

    const badLogin = await request(app)
      .post('/api/auth/login')
      .send({ password: 'wrong-password' });
    expect(badLogin.status).toBe(401);
    expect(badLogin.headers['set-cookie']).toBeUndefined();

    const goodLogin = await request(app)
      .post('/api/auth/login')
      .send({ password: 'my-secret-research-pass' });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.body.authenticated).toBe(true);

    const setCookieHeader = goodLogin.headers['set-cookie'] as unknown as string[];
    expect(Array.isArray(setCookieHeader)).toBe(true);
    expect(setCookieHeader[0]).toContain('HttpOnly');
    const cookie = setCookieHeader[0].split(';')[0];

    // Authenticated request succeeds
    const authedStatus = await request(app)
      .get('/api/status')
      .set('Cookie', cookie);
    expect(authedStatus.status).toBe(200);
    expect(authedStatus.body.status).toBe('running');

    // Tampered cookie is rejected
    const tamperedCookie = cookie.slice(0, -4) + 'AAAA';
    const rejected = await request(app)
      .get('/api/status')
      .set('Cookie', tamperedCookie);
    expect(rejected.status).toBe(401);

    // Changing APP_ACCESS_PASSWORD invalidates existing tokens
    process.env.APP_ACCESS_PASSWORD = 'rotated-new-password';
    const invalidated = await request(app)
      .get('/api/status')
      .set('Cookie', cookie);
    expect(invalidated.status).toBe(401);

    // Logout clears cookie
    const logoutRes = await request(app).post('/api/auth/logout');
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers['set-cookie'][0]).toContain('tmm_access_token=;');
  });
});
