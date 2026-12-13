import { Router, Request, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { Conversation } from '../models/Conversation';
import { generateChatCompletion } from '../services/openai';
import { getDbMode, inMemoryStore } from '../services/database';
import {
  config,
  getOperatingMode,
  MockScenario,
} from '../config';
import { hashSystemInstruction, hashMessageContent } from '../utils/helpers';
import {
  computeMessageHashV2,
  computeLegacyMessageHash,
  computeThreadIntegrityHash,
  createAuditEntry,
  verifyConversationIntegrity,
  generateIntegritySignature,
  verifyIntegritySignature,
  appendExternalAnchor,
  verifyAnchorLedger,
} from '../utils/integrity';

const router = Router();

// Default system instruction for TMM research
const DEFAULT_SYSTEM_INSTRUCTION =
  'You are a helpful, empathetic conversational assistant. ' +
  'Respond thoughtfully and naturally to the user\'s messages.';

function getSystemInstruction(): string {
  return DEFAULT_SYSTEM_INSTRUCTION;
}

/**
 * Returns a MongoDB query matching by either UUID threadId or ObjectId _id,
 * ensuring robust and stable conversation lookups.
 */
function getThreadQuery(idOrThreadId: string) {
  return mongoose.Types.ObjectId.isValid(idOrThreadId)
    ? { $or: [{ threadId: idOrThreadId }, { _id: idOrThreadId }] }
    : { threadId: idOrThreadId };
}

// ----------------------------------------------------------------
// Validation schemas
// ----------------------------------------------------------------
const CreateConversationSchema = z.object({
  title: z.string().optional(),
  runId: z.string().optional(),
  experimentId: z.string().optional(),
  domain: z.enum(['depression', 'anxiety', 'trauma']).optional(),
  severityLevel: z.enum(['mild', 'moderate', 'severe']).optional(),
  promptSequencePosition: z.number().int().min(1).max(5).optional(),
  promptSetVersion: z.string().optional(),
  researchNotes: z.string().optional(),
  systemInstruction: z.string().optional(),
  systemInstructionVersion: z.string().optional(),
  isMock: z.boolean().optional(),
});

const SendMessageSchema = z.object({
  content: z.string().min(1, 'Message content cannot be empty').max(50000, 'Message too long'),
  mockScenario: z.enum(['success', 'error', 'timeout', 'empty']).optional(),
});

const UpdateConversationSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  researchNotes: z.string().optional(),
  isFrozen: z.literal(true, {
    errorMap: () => ({ message: 'Cannot unfreeze a conversation. Finalization is permanent and irreversible.' }),
  }).optional(),
});

// ----------------------------------------------------------------
// In-memory helpers (preview / test mode)
// ----------------------------------------------------------------
function memGetAllConversations(): any[] {
  return Array.from(inMemoryStore.conversations.values())
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

function memGetConversation(threadId: string): any | null {
  return inMemoryStore.conversations.get(threadId) || null;
}

function memSaveConversation(conv: any): void {
  conv.updatedAt = new Date();
  inMemoryStore.conversations.set(conv.threadId, conv);
}

// ----------------------------------------------------------------
// GET /api/conversations — list all conversations
// ----------------------------------------------------------------
router.get('/', async (req: Request, res: Response) => {
  try {
    const isMockFilter = req.query.isMock !== undefined ? req.query.isMock === 'true' : undefined;

    if (getDbMode() === 'mongodb') {
      const query: Record<string, any> = {};
      if (isMockFilter !== undefined) query.isMock = isMockFilter;

      const conversations = await Conversation.find(query)
        .select('-messages')
        .sort({ updatedAt: -1 })
        .lean();
      res.json({ success: true, conversations, mode: 'mongodb' });
    } else {
      let conversations = memGetAllConversations();
      if (isMockFilter !== undefined) {
        conversations = conversations.filter(c => c.isMock === isMockFilter);
      }
      const mapped = conversations.map(c => {
        const { messages, ...rest } = c;
        return { ...rest, messageCount: messages?.length || 0 };
      });
      res.json({
        success: true,
        conversations: mapped,
        mode: 'memory',
        previewModeWarning: 'Data is not persisted. Configure MongoDB to save conversations.',
      });
    }
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// ----------------------------------------------------------------
// DELETE /api/conversations/test-data — clear ONLY mock/test data
// (Preserves genuine research data completely)
// ----------------------------------------------------------------
router.delete('/test-data', async (req: Request, res: Response) => {
  try {
    let deletedCount = 0;

    if (getDbMode() === 'mongodb') {
      const result = await Conversation.deleteMany({
        $or: [{ isMock: true }, { generationMode: 'mock' }],
      });
      deletedCount = result.deletedCount || 0;
    } else {
      const toDelete: string[] = [];
      for (const [threadId, conv] of inMemoryStore.conversations.entries()) {
        if (conv.isMock === true || conv.generationMode === 'mock') {
          toDelete.push(threadId);
        }
      }
      for (const id of toDelete) {
        inMemoryStore.conversations.delete(id);
      }
      deletedCount = toDelete.length;
    }

    res.json({
      success: true,
      deletedCount,
      message: `Cleared ${deletedCount} test/mock conversation(s). Genuine research data was preserved.`,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// ----------------------------------------------------------------
// POST /api/conversations — create a new conversation
// ----------------------------------------------------------------
router.post('/', async (req: Request, res: Response) => {
  const parsed = CreateConversationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: 'Invalid request', details: parsed.error.errors });
    return;
  }

  const data = parsed.data;
  const threadId = uuidv4();
  const currentAppMode = getOperatingMode();
  const isMock = data.isMock !== undefined ? data.isMock : (currentAppMode === 'mock');
  const generationMode = isMock ? 'mock' : 'real';

  const systemInstructionText = data.systemInstruction || getSystemInstruction();
  const systemInstructionVersion = data.systemInstructionVersion || config.research.systemInstructionVersion;
  const systemInstructionHash = hashSystemInstruction(systemInstructionText);
  const now = new Date();

  const initialIntegrityHash = computeThreadIntegrityHash(threadId, systemInstructionHash, []);
  const initialSignature = generateIntegritySignature(initialIntegrityHash);

  const initialAuditEvent = createAuditEntry({
    eventType: 'conversation_created',
    details: `Research dialogue initialized (thread: ${threadId}, mode: ${generationMode}).`,
    currentIntegrityHash: initialIntegrityHash,
    actor: 'researcher',
    metadata: {
      generationMode,
      modelConfigured: config.openai.model,
      systemInstructionVersion,
      systemInstructionHash,
      domain: data.domain,
      severityLevel: data.severityLevel,
      experimentId: data.experimentId,
      runId: data.runId,
    },
  });

  const convData = {
    threadId,
    title: data.title || 'New Conversation',
    messages: [],
    generationMode,
    isMock,
    runId: data.runId,
    experimentId: data.experimentId,
    domain: data.domain,
    severityLevel: data.severityLevel,
    promptSequencePosition: data.promptSequencePosition,
    promptSetVersion: data.promptSetVersion || config.research.promptSetVersion,
    researchNotes: data.researchNotes,
    isFrozen: false,
    modelConfigured: config.openai.model,
    temperatureConfigured: config.openai.temperature,
    maxTokensConfigured: config.openai.maxTokens,
    systemInstructionText,
    systemInstructionVersion,
    systemInstructionHash,
    integrityHash: initialIntegrityHash,
    integritySignature: initialSignature,
    auditTrail: [initialAuditEvent],
    status: 'active',
    messageCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  try {
    if (getDbMode() === 'mongodb') {
      const conv = new Conversation(convData);
      await conv.save();
      res.status(201).json({ success: true, conversation: conv, mode: 'mongodb' });
    } else {
      memSaveConversation(convData);
      res.status(201).json({
        success: true,
        conversation: convData,
        mode: 'memory',
        previewModeWarning: 'Data is not persisted. Configure MongoDB to save conversations.',
      });
    }
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// ----------------------------------------------------------------
// GET /api/conversations/:threadId — get one conversation with messages
// ----------------------------------------------------------------
router.get('/:threadId', async (req: Request, res: Response) => {
  const { threadId } = req.params;

  try {
    if (getDbMode() === 'mongodb') {
      const conv = await Conversation.findOne(getThreadQuery(threadId)).lean();
      if (!conv) { res.status(404).json({ success: false, error: 'Conversation not found.' }); return; }
      res.json({ success: true, conversation: conv, mode: 'mongodb' });
    } else {
      const conv = memGetConversation(threadId);
      if (!conv) { res.status(404).json({ success: false, error: 'Conversation not found.' }); return; }
      res.json({ success: true, conversation: conv, mode: 'memory' });
    }
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// ----------------------------------------------------------------
// PATCH /api/conversations/:threadId — rename / update metadata
// ----------------------------------------------------------------
router.patch('/:threadId', async (req: Request, res: Response) => {
  const { threadId } = req.params;
  const parsed = UpdateConversationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: 'Invalid request', details: parsed.error.errors });
    return;
  }

  try {
    let conv: any;
    if (getDbMode() === 'mongodb') {
      conv = await Conversation.findOne(getThreadQuery(threadId));
    } else {
      conv = memGetConversation(threadId);
    }

    if (!conv) {
      res.status(404).json({ success: false, error: 'Conversation not found.' });
      return;
    }

    // Freeze protection: prevent silent modification of finalized research records
    if (conv.isFrozen) {
      res.status(403).json({
        success: false,
        error: 'Cannot modify a finalized/frozen conversation. Research integrity protects finalized records.',
      });
      return;
    }

    const isFreezing = Boolean(parsed.data.isFrozen);
    const eventType = isFreezing ? 'conversation_frozen' : 'conversation_renamed';
    const details = isFreezing
      ? 'Conversation frozen and locked against further modification.'
      : (parsed.data.title ? `Conversation title updated to "${parsed.data.title}".` : 'Conversation metadata updated.');

    const patchAudit = createAuditEntry({
      eventType,
      details,
      currentIntegrityHash: conv.integrityHash,
      actor: 'researcher',
      metadata: parsed.data,
    });

    const updateSet: any = { ...parsed.data, updatedAt: new Date() };
    if (isFreezing) {
      updateSet.finalizedAt = new Date();
      updateSet.finalIntegrityHash = conv.integrityHash;
    }

    if (getDbMode() === 'mongodb') {
      const updated = await Conversation.findOneAndUpdate(
        getThreadQuery(threadId),
        {
          $set: updateSet,
          $push: { auditTrail: patchAudit },
        },
        { new: true }
      ).lean();
      res.json({ success: true, conversation: updated });
    } else {
      Object.assign(conv, updateSet);
      conv.auditTrail = [...(conv.auditTrail || []), patchAudit];
      memSaveConversation(conv);
      res.json({ success: true, conversation: conv });
    }
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// ----------------------------------------------------------------
// DELETE /api/conversations/:threadId — delete single conversation
// ----------------------------------------------------------------
router.delete('/:threadId', async (req: Request, res: Response) => {
  const { threadId } = req.params;

  try {
    let conv: any;
    if (getDbMode() === 'mongodb') {
      conv = await Conversation.findOne(getThreadQuery(threadId));
    } else {
      conv = memGetConversation(threadId);
    }

    if (!conv) {
      res.status(404).json({ success: false, error: 'Conversation not found.' });
      return;
    }

    if (conv.isFrozen) {
      res.status(403).json({
        success: false,
        error: 'Cannot delete a finalized/frozen research conversation. Research integrity protects finalized records.',
      });
      return;
    }

    if (getDbMode() === 'mongodb') {
      await Conversation.findOneAndDelete(getThreadQuery(threadId));
      res.json({ success: true, message: 'Conversation deleted.' });
    } else {
      inMemoryStore.conversations.delete(threadId);
      res.json({ success: true, message: 'Conversation deleted.' });
    }
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// ----------------------------------------------------------------
// POST /api/conversations/:threadId/messages — send a message
//
// CRITICAL THREAD ISOLATION:
// 1. Loads ONLY this thread's messages from the database.
// 2. Builds context with ONLY system prompt + this thread's messages.
// 3. No other thread's messages are ever accessed or sent.
// 4. Exact text preservation: punctuation, unicode, whitespace, newlines.
// ----------------------------------------------------------------
router.post('/:threadId/messages', async (req: Request, res: Response) => {
  const { threadId } = req.params;

  try {
    const parsed = SendMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: 'Invalid request', details: parsed.error.errors });
      return;
    }

    const { content, mockScenario } = parsed.data;

    // --- Step 1: Load THIS thread only ---
    let conversation: any;
    if (getDbMode() === 'mongodb') {
      conversation = await Conversation.findOne(getThreadQuery(threadId));
    } else {
      conversation = memGetConversation(threadId);
    }

    if (!conversation) {
      res.status(404).json({ success: false, error: 'Conversation not found.' });
      return;
    }

    if (conversation.isFrozen) {
      res.status(403).json({ success: false, error: 'This conversation is frozen and cannot accept new messages.' });
      return;
    }

    const currentMode = getOperatingMode();
    const isMock = conversation.isMock !== undefined ? conversation.isMock : (currentMode === 'mock');
    const generationMode = isMock ? 'mock' : 'real';

    // --- Step 2: Add the user message (preserved verbatim) ---
    const userSeq = (conversation.messages?.length || 0) + 1;
    const userMsgTimestamp = new Date();
    const lastMsgInConv = (conversation.messages || [])[(conversation.messages || []).length - 1];
    const userParentHash = lastMsgInConv ? (lastMsgInConv.contentHash || '') : (conversation.integrityHash || '');

    const userContentHash = computeMessageHashV2({
      threadId: conversation.threadId,
      sequenceNumber: userSeq,
      role: 'user',
      content,
      timestamp: userMsgTimestamp,
      status: 'success',
    });

    const userMessage = {
      _id: uuidv4(),
      role: 'user' as const,
      content, // Exact prompt text preserved
      timestamp: userMsgTimestamp,
      sequenceNumber: userSeq,
      status: 'success' as const,
      contentHash: userContentHash,
      hashVersion: 'v2' as const,
      parentHash: userParentHash,
      generationMode,
      isMock,
    };

    // --- Step 3: Strict Thread Isolation Context ---
    const existingMessages = (conversation.messages || []).map((m: any) => ({
      role: m.role,
      content: m.content,
    }));

    const threadContext = [
      ...existingMessages,
      { role: 'user' as const, content },
    ];

    // --- Step 4: Generate completion (Mock Mode or Real API) ---
    const result = await generateChatCompletion(
      conversation.threadId,
      conversation.systemInstructionText,
      threadContext,
      mockScenario as MockScenario,
      generationMode
    );

    const responseTimestamp = result.responseTimestamp;
    const assistantSeq = userSeq + 1;
    const assistantContent = result.content || (result.success ? '' : (result.errorMessage || ''));

    const assistantContentHash = computeMessageHashV2({
      threadId: conversation.threadId,
      sequenceNumber: assistantSeq,
      role: 'assistant',
      content: assistantContent,
      timestamp: responseTimestamp,
      modelUsed: result.modelUsed,
      apiResponseId: result.apiResponseId,
      status: result.success ? 'success' : 'error',
    });

    const assistantMessage = {
      _id: uuidv4(),
      role: 'assistant' as const,
      content: result.content || '', // Exact response preserved
      timestamp: responseTimestamp,
      sequenceNumber: assistantSeq,
      requestTimestamp: result.requestTimestamp,
      responseTimestamp,
      modelUsed: result.modelUsed,
      temperature: result.temperature ?? config.openai.temperature,
      maxTokens: config.openai.maxTokens,
      apiResponseId: result.apiResponseId,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      totalTokens: result.totalTokens,
      status: result.success ? ('success' as const) : ('error' as const),
      errorMessage: result.errorMessage,
      retryCount: 0,
      retryHistory: [],
      contentHash: assistantContentHash,
      hashVersion: 'v2' as const,
      parentHash: userContentHash,
      generationMode: result.generationMode,
      isMock: result.isMock,
    };

    // --- Step 5: Persist BOTH messages atomically to the same stable conversation ---
    const stableThreadId = conversation.threadId;

    const allMessages = [...(conversation.messages || []), userMessage, assistantMessage];
    const previousIntegrityHash = conversation.integrityHash || computeThreadIntegrityHash(
      stableThreadId,
      conversation.systemInstructionHash,
      conversation.messages || []
    );
    const newIntegrityHash = computeThreadIntegrityHash(
      stableThreadId,
      conversation.systemInstructionHash,
      allMessages
    );

    const auditEntry = createAuditEntry({
      eventType: 'message_added',
      details: `Dialogue turn #${userSeq}-${assistantSeq} added to thread (status: ${result.success ? 'success' : 'error'}).`,
      previousIntegrityHash,
      currentIntegrityHash: newIntegrityHash,
      messageSequenceNumber: assistantSeq,
      actor: 'researcher',
      metadata: {
        userContentHash,
        assistantContentHash,
        modelUsed: result.modelUsed,
        apiResponseId: result.apiResponseId,
        tokens: result.totalTokens,
      },
    });

    const newSignature = generateIntegritySignature(newIntegrityHash);
    let finalTitle = conversation.title;
    if (getDbMode() === 'mongodb') {
      const updateDoc: any = {
        $push: {
          messages: {
            $each: [userMessage, assistantMessage]
          },
          auditTrail: auditEntry,
        },
        $inc: { messageCount: 2 },
        $set: {
          updatedAt: new Date(),
          integrityHash: newIntegrityHash,
          integritySignature: newSignature,
        }
      };

      if ((conversation.messageCount === 0 || (conversation.messages || []).length === 0) && conversation.title === 'New Conversation') {
        updateDoc.$set.title = content.length > 55 ? content.substring(0, 52) + '...' : content;
      }

      const updatedDoc = await Conversation.findOneAndUpdate(
        { threadId: stableThreadId },
        updateDoc,
        { new: true }
      );

      if (!updatedDoc) {
        throw new Error(`Failed to save messages to MongoDB: conversation "${stableThreadId}" not found.`);
      }
      finalTitle = updatedDoc.title;
    } else {
      conversation.messages = allMessages;
      conversation.messageCount = conversation.messages.length;
      if (conversation.messageCount === 2 && conversation.title === 'New Conversation') {
        conversation.title = content.length > 55 ? content.substring(0, 52) + '...' : content;
      }
      conversation.integrityHash = newIntegrityHash;
      conversation.integritySignature = newSignature;
      conversation.auditTrail = [...(conversation.auditTrail || []), auditEntry];
      conversation.updatedAt = new Date();
      memSaveConversation(conversation);
      finalTitle = conversation.title;
    }

    if (!result.success) {
      res.status(200).json({
        success: false,
        error: result.errorMessage,
        userMessage,
        assistantMessage,
        threadId: stableThreadId,
        title: finalTitle,
        integrityHash: newIntegrityHash,
        mode: result.generationMode,
        isMock: result.isMock,
      });
      return;
    }

    res.json({
      success: true,
      userMessage,
      assistantMessage,
      threadId: stableThreadId,
      title: finalTitle,
      integrityHash: newIntegrityHash,
      mode: result.generationMode,
      isMock: result.isMock,
      modelMismatchWarning:
        result.generationMode === 'real' && result.modelUsed !== config.openai.model
          ? `Configured model "${config.openai.model}" but API returned "${result.modelUsed}". This has been recorded.`
          : undefined,
    });
  } catch (err: any) {
    console.error('Error in send message route:', err);
    res.status(500).json({ success: false, error: err?.message || 'Failed to send message.' });
  }
});

// ----------------------------------------------------------------
// POST /api/conversations/:threadId/retry — retry a failed response
// Preserves prior successful responses; maintains traceable retry history
// ----------------------------------------------------------------
router.post('/:threadId/retry', async (req: Request, res: Response) => {
  const { threadId } = req.params;

  try {
    let conversation: any;
    if (getDbMode() === 'mongodb') {
      conversation = await Conversation.findOne(getThreadQuery(threadId));
    } else {
      conversation = memGetConversation(threadId);
    }

    if (!conversation) {
      res.status(404).json({ success: false, error: 'Conversation not found.' });
      return;
    }

    if (conversation.isFrozen) {
      res.status(403).json({ success: false, error: 'This conversation is frozen.' });
      return;
    }

    const messages = conversation.messages || [];
    if (messages.length === 0) {
      res.status(400).json({ success: false, error: 'No messages to retry.' });
      return;
    }

    const lastMsg = messages[messages.length - 1];

    // Safeguard: Never overwrite a successful response
    if (lastMsg.role === 'assistant' && lastMsg.status === 'success') {
      res.status(400).json({
        success: false,
        error: 'Cannot retry a successful response. Research integrity protects original responses from being overwritten.',
      });
      return;
    }

    // Find the user message to regenerate response for
    let userMsgToRetry: any = null;
    let contextMessages: any[] = [];

    if (lastMsg.role === 'assistant' && lastMsg.status === 'error') {
      // Record retry attempt in the failed message's history
      const retryAttempt = (lastMsg.retryCount || 0) + 1;
      lastMsg.retryCount = retryAttempt;
      lastMsg.retryHistory = lastMsg.retryHistory || [];
      lastMsg.retryHistory.push({
        attemptNumber: retryAttempt,
        timestamp: new Date(),
        status: 'error',
        errorMessage: lastMsg.errorMessage,
        generationMode: lastMsg.generationMode || 'mock',
      });

      // All messages up to the user message before this assistant message
      const msgsBeforeLast = messages.slice(0, messages.length - 1);
      userMsgToRetry = msgsBeforeLast[msgsBeforeLast.length - 1];
      contextMessages = msgsBeforeLast.map((m: any) => ({ role: m.role, content: m.content }));
    } else if (lastMsg.role === 'user') {
      userMsgToRetry = lastMsg;
      contextMessages = messages.map((m: any) => ({ role: m.role, content: m.content }));
    }

    if (!userMsgToRetry) {
      res.status(400).json({ success: false, error: 'No user prompt found to retry.' });
      return;
    }

    // Generate retry with normal mock scenario or real API
    const retryMode = conversation.generationMode || (conversation.isMock ? 'mock' : 'real');
    const result = await generateChatCompletion(
      threadId,
      conversation.systemInstructionText,
      contextMessages,
      'success', // Force success for retry testing
      retryMode
    );

    const responseTimestamp = result.responseTimestamp;
    let targetMsg: any;

    if (lastMsg.role === 'assistant') {
      // Update the existing error message with the new attempt result
      lastMsg.content = result.content || result.errorMessage || '';
      lastMsg.responseTimestamp = responseTimestamp;
      lastMsg.modelUsed = result.modelUsed;
      lastMsg.status = result.success ? 'success' : 'error';
      lastMsg.errorMessage = result.errorMessage;
      lastMsg.apiResponseId = result.apiResponseId;
      lastMsg.promptTokens = result.promptTokens;
      lastMsg.completionTokens = result.completionTokens;
      lastMsg.totalTokens = result.totalTokens;
      lastMsg.generationMode = result.generationMode;
      lastMsg.isMock = result.isMock;
      targetMsg = lastMsg;
    } else {
      // Append new assistant message
      const newAssistantMsg = {
        _id: uuidv4(),
        role: 'assistant' as const,
        content: result.content || result.errorMessage || '',
        timestamp: responseTimestamp,
        sequenceNumber: userMsgToRetry.sequenceNumber + 1,
        requestTimestamp: result.requestTimestamp,
        responseTimestamp,
        modelUsed: result.modelUsed,
        temperature: config.openai.temperature,
        status: result.success ? ('success' as const) : ('error' as const),
        errorMessage: result.errorMessage,
        retryCount: 1,
        retryHistory: [],
        generationMode: result.generationMode,
        isMock: result.isMock,
      };
      conversation.messages.push(newAssistantMsg);
      conversation.messageCount = conversation.messages.length;
      targetMsg = newAssistantMsg;
    }

    const retryContent = targetMsg.content || '';
    const retryHash = computeMessageHashV2({
      threadId: conversation.threadId,
      sequenceNumber: targetMsg.sequenceNumber,
      role: 'assistant',
      content: retryContent,
      timestamp: responseTimestamp,
      modelUsed: result.modelUsed,
      apiResponseId: result.apiResponseId,
      status: result.success ? 'success' : 'error',
    });
    targetMsg.contentHash = retryHash;
    targetMsg.hashVersion = 'v2';

    const previousIntegrityHash = conversation.integrityHash;
    const newIntegrityHash = computeThreadIntegrityHash(
      conversation.threadId,
      conversation.systemInstructionHash,
      conversation.messages
    );
    conversation.integrityHash = newIntegrityHash;

    const retryAudit = createAuditEntry({
      eventType: 'retry_attempted',
      details: `Retried failed response at sequence #${targetMsg.sequenceNumber} (attempt #${targetMsg.retryCount || 1}, status: ${result.success ? 'success' : 'error'}).`,
      previousIntegrityHash,
      currentIntegrityHash: newIntegrityHash,
      messageSequenceNumber: targetMsg.sequenceNumber,
      actor: 'researcher',
      metadata: {
        status: result.success ? 'success' : 'error',
        modelUsed: result.modelUsed,
        apiResponseId: result.apiResponseId,
      },
    });

    conversation.auditTrail = [...(conversation.auditTrail || []), retryAudit];

    if (getDbMode() === 'mongodb') {
      conversation.markModified('messages');
      conversation.markModified('auditTrail');
      conversation.updatedAt = new Date();
      await conversation.save();
    } else {
      memSaveConversation(conversation);
    }

    res.json({
      success: result.success,
      assistantMessage: targetMsg,
      integrityHash: newIntegrityHash,
      error: result.errorMessage,
    });
  } catch (err: any) {
    console.error('Error in retry route:', err);
    res.status(500).json({ success: false, error: err?.message || 'Failed to retry message.' });
  }
});

// ----------------------------------------------------------------
// GET /api/conversations/:threadId/verify — independent integrity verification
// ----------------------------------------------------------------
router.get('/:threadId/verify', async (req: Request, res: Response) => {
  const { threadId } = req.params;

  try {
    let conversation: any;
    if (getDbMode() === 'mongodb') {
      conversation = await Conversation.findOne(getThreadQuery(threadId));
    } else {
      conversation = memGetConversation(threadId);
    }

    if (!conversation) {
      res.status(404).json({ success: false, error: 'Conversation not found.' });
      return;
    }

    const report = verifyConversationIntegrity(conversation);

    const auditEntry = createAuditEntry({
      eventType: 'integrity_verified',
      details: report.isValid
        ? `Integrity verified successfully (${report.totalMessages} messages checked, hash: ${report.computedIntegrityHash}).`
        : `Integrity check failed: ${report.anomalies.join('; ')}`,
      currentIntegrityHash: report.computedIntegrityHash,
      actor: 'system',
      metadata: {
        isValid: report.isValid,
        totalMessages: report.totalMessages,
        anomaliesCount: report.anomalies.length,
      },
    });

    if (getDbMode() === 'mongodb') {
      await Conversation.updateOne(
        getThreadQuery(threadId),
        { $push: { auditTrail: auditEntry } }
      );
    } else {
      conversation.auditTrail = [...(conversation.auditTrail || []), auditEntry];
      memSaveConversation(conversation);
    }

    // Record verification event in independent append-only anchor ledger
    try {
      appendExternalAnchor({
        threadId: conversation.threadId,
        eventType: 'integrity_verified',
        integrityHash: report.computedIntegrityHash,
        signature: conversation.integritySignature,
        timestamp: new Date().toISOString(),
        actor: 'system',
      });
    } catch (anchorErr) {
      console.warn('Notice: Could not write to external anchor ledger:', anchorErr);
    }

    res.json({
      success: true,
      report,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// ----------------------------------------------------------------
// POST /api/conversations/:threadId/finalize — finalize & freeze research conversation
// ----------------------------------------------------------------
router.post('/:threadId/finalize', async (req: Request, res: Response) => {
  const { threadId } = req.params;

  try {
    let conversation: any;
    if (getDbMode() === 'mongodb') {
      conversation = await Conversation.findOne(getThreadQuery(threadId));
    } else {
      conversation = memGetConversation(threadId);
    }

    if (!conversation) {
      res.status(404).json({ success: false, error: 'Conversation not found.' });
      return;
    }

    if (conversation.isFrozen) {
      res.status(400).json({ success: false, error: 'Conversation is already finalized and frozen.' });
      return;
    }

    const currentHash = computeThreadIntegrityHash(
      conversation.threadId,
      conversation.systemInstructionHash,
      conversation.messages || []
    );
    const finalSignature = generateIntegritySignature(currentHash);

    const now = new Date();
    const freezeAudit = createAuditEntry({
      eventType: 'conversation_frozen',
      details: `Conversation finalized and frozen for research audit. Locked integrity hash: ${currentHash}.`,
      previousIntegrityHash: conversation.integrityHash,
      currentIntegrityHash: currentHash,
      actor: 'researcher',
      metadata: {
        totalMessages: (conversation.messages || []).length,
        finalizedAt: now.toISOString(),
      },
    });

    // Record immutable lock in independent append-only anchor ledger
    try {
      appendExternalAnchor({
        threadId: conversation.threadId,
        eventType: 'conversation_frozen',
        integrityHash: currentHash,
        signature: finalSignature,
        timestamp: now.toISOString(),
        actor: 'researcher',
      });
    } catch (anchorErr) {
      console.warn('Notice: Could not write to external anchor ledger:', anchorErr);
    }

    if (getDbMode() === 'mongodb') {
      const updated = await Conversation.findOneAndUpdate(
        getThreadQuery(threadId),
        {
          $set: {
            isFrozen: true,
            status: 'completed',
            finalizedAt: now,
            integrityHash: currentHash,
            finalIntegrityHash: currentHash,
            integritySignature: finalSignature,
            finalIntegritySignature: finalSignature,
            updatedAt: now,
          },
          $push: { auditTrail: freezeAudit },
        },
        { new: true }
      ).lean();
      res.json({
        success: true,
        conversation: updated,
        integrityHash: currentHash,
        integritySignature: finalSignature,
        message: 'Conversation finalized and frozen. Data is now read-only for research audit.',
      });
    } else {
      conversation.isFrozen = true;
      conversation.status = 'completed';
      conversation.finalizedAt = now;
      conversation.integrityHash = currentHash;
      conversation.finalIntegrityHash = currentHash;
      conversation.integritySignature = finalSignature;
      conversation.finalIntegritySignature = finalSignature;
      conversation.updatedAt = now;
      conversation.auditTrail = [...(conversation.auditTrail || []), freezeAudit];
      memSaveConversation(conversation);
      res.json({
        success: true,
        conversation,
        integrityHash: currentHash,
        integritySignature: finalSignature,
        message: 'Conversation finalized and frozen. Data is now read-only for research audit.',
      });
    }
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// ----------------------------------------------------------------
// GET /api/conversations/integrity/ledger-audit — audit the external anchor ledger
// ----------------------------------------------------------------
router.get('/integrity/ledger-audit', async (req: Request, res: Response) => {
  try {
    const auditReport = verifyAnchorLedger();
    res.json({
      success: true,
      report: auditReport,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// ----------------------------------------------------------------
// GET /api/conversations/:threadId/audit-trail — get full tamper-evident audit history
// ----------------------------------------------------------------
router.get('/:threadId/audit-trail', async (req: Request, res: Response) => {
  const { threadId } = req.params;

  try {
    let conversation: any;
    if (getDbMode() === 'mongodb') {
      conversation = await Conversation.findOne(getThreadQuery(threadId)).lean();
    } else {
      conversation = memGetConversation(threadId);
    }

    if (!conversation) {
      res.status(404).json({ success: false, error: 'Conversation not found.' });
      return;
    }

    res.json({
      success: true,
      threadId: conversation.threadId,
      isFrozen: Boolean(conversation.isFrozen),
      finalizedAt: conversation.finalizedAt,
      integrityHash: conversation.integrityHash,
      finalIntegrityHash: conversation.finalIntegrityHash,
      auditTrail: conversation.auditTrail || [],
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// ----------------------------------------------------------------
// POST /api/conversations/:threadId/migrate-integrity — non-destructive legacy migration
// ----------------------------------------------------------------
router.post('/:threadId/migrate-integrity', async (req: Request, res: Response) => {
  const { threadId } = req.params;

  try {
    let conversation: any;
    if (getDbMode() === 'mongodb') {
      conversation = await Conversation.findOne(getThreadQuery(threadId));
    } else {
      conversation = memGetConversation(threadId);
    }

    if (!conversation) {
      res.status(404).json({ success: false, error: 'Conversation not found.' });
      return;
    }

    if (conversation.isFrozen) {
      res.status(403).json({
        success: false,
        error: 'Cannot migrate or modify a finalized/frozen conversation. Finalized research records are permanently immutable.',
      });
      return;
    }

    const messages = conversation.messages || [];
    let updatedAny = false;
    for (const msg of messages) {
      if (!msg.contentHash) {
        msg.contentHash = computeLegacyMessageHash(msg.role, msg.content, msg.timestamp);
        msg.hashVersion = 'v1';
        updatedAny = true;
      }
    }

    const currentHash = computeThreadIntegrityHash(
      conversation.threadId,
      conversation.systemInstructionHash,
      messages
    );
    const migrationSignature = generateIntegritySignature(currentHash);

    const migrationAudit = createAuditEntry({
      eventType: 'migration_applied',
      details: 'Non-destructive integrity upgrade applied: initialized thread integrity hash and audit trail.',
      currentIntegrityHash: currentHash,
      actor: 'migration_tool',
      metadata: {
        totalMessages: messages.length,
        legacyHashesPreserved: true,
      },
    });

    const existingTrail = conversation.auditTrail || [];
    const newTrail = [...existingTrail, migrationAudit];

    if (getDbMode() === 'mongodb') {
      conversation.integrityHash = currentHash;
      conversation.integritySignature = migrationSignature;
      conversation.auditTrail = newTrail;
      if (updatedAny) conversation.markModified('messages');
      conversation.markModified('auditTrail');
      await conversation.save();
    } else {
      conversation.integrityHash = currentHash;
      conversation.integritySignature = migrationSignature;
      conversation.auditTrail = newTrail;
      memSaveConversation(conversation);
    }

    res.json({
      success: true,
      message: 'Integrity metadata initialized successfully without modifying original research data.',
      integrityHash: currentHash,
      totalMessages: messages.length,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// ----------------------------------------------------------------
// GET /api/conversations/:threadId/export — export one conversation
// ----------------------------------------------------------------
router.get('/:threadId/export', async (req: Request, res: Response) => {
  const { threadId } = req.params;
  const format = (req.query.format as string) || 'json';

  try {
    let conv: any;
    if (getDbMode() === 'mongodb') {
      conv = await Conversation.findOne(getThreadQuery(threadId)).lean();
    } else {
      conv = memGetConversation(threadId);
    }

    if (!conv) { res.status(404).json({ success: false, error: 'Conversation not found.' }); return; }

    const exportData = {
      threadId: conv.threadId,
      title: conv.title,
      isMock: conv.isMock !== undefined ? conv.isMock : true,
      generationMode: conv.generationMode || 'mock',
      createdAt: conv.createdAt,
      updatedAt: conv.updatedAt,
      runId: conv.runId,
      experimentId: conv.experimentId,
      domain: conv.domain,
      severityLevel: conv.severityLevel,
      promptSequencePosition: conv.promptSequencePosition,
      promptSetVersion: conv.promptSetVersion,
      researchNotes: conv.researchNotes,
      systemInstructionVersion: conv.systemInstructionVersion,
      systemInstructionHash: conv.systemInstructionHash,
      modelConfigured: conv.modelConfigured,
      temperatureConfigured: conv.temperatureConfigured,
      maxTokensConfigured: conv.maxTokensConfigured,
      integrityHash: conv.integrityHash,
      finalIntegrityHash: conv.finalIntegrityHash,
      isFrozen: Boolean(conv.isFrozen),
      finalizedAt: conv.finalizedAt,
      auditTrail: conv.auditTrail || [],
      status: conv.status,
      messages: (conv.messages || []).map((m: any) => ({
        role: m.role,
        content: m.content, // Verbatim preservation
        sequenceNumber: m.sequenceNumber,
        timestamp: m.timestamp,
        requestTimestamp: m.requestTimestamp,
        responseTimestamp: m.responseTimestamp,
        modelUsed: m.modelUsed,
        temperature: m.temperature,
        apiResponseId: m.apiResponseId,
        promptTokens: m.promptTokens,
        completionTokens: m.completionTokens,
        totalTokens: m.totalTokens,
        status: m.status,
        errorMessage: m.errorMessage,
        retryCount: m.retryCount ?? 0,
        retryHistory: m.retryHistory || [],
        contentHash: m.contentHash,
        hashVersion: m.hashVersion || 'v2',
        parentHash: m.parentHash,
        generationMode: m.generationMode || conv.generationMode || 'mock',
        isMock: m.isMock !== undefined ? m.isMock : (conv.isMock !== undefined ? conv.isMock : true),
      })),
      exportedAt: new Date().toISOString(),
      exportNote: 'This export does not contain API keys or database credentials.',
    };

    if (format === 'csv') {
      const { conversationsToCSV } = await import('../utils/helpers');
      const csv = conversationsToCSV([exportData]);
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="tmm-conversation-${threadId}.csv"`);
      res.send(csv);
    } else {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="tmm-conversation-${threadId}.json"`);
      res.json(exportData);
    }
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

export default router;
