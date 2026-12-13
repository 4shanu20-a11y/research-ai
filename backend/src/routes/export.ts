import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { Conversation } from '../models/Conversation';
import { getDbMode, inMemoryStore } from '../services/database';
import { conversationsToCSV, hashSystemInstruction } from '../utils/helpers';
import { config, getOperatingMode } from '../config';

const router = Router();

const ExportAllSchema = z.object({
  format: z.enum(['json', 'csv']).optional().default('json'),
  experimentId: z.string().optional(),
  domain: z.enum(['depression', 'anxiety', 'trauma']).optional(),
  severityLevel: z.enum(['mild', 'moderate', 'severe']).optional(),
  isMock: z.enum(['true', 'false', 'all']).optional().default('all'),
});

// ----------------------------------------------------------------
// GET /api/export — export all (or filtered) conversations
// ----------------------------------------------------------------
router.get('/', async (req: Request, res: Response) => {
  const parsed = ExportAllSchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: 'Invalid query parameters' });
    return;
  }

  const { format, experimentId, domain, severityLevel, isMock } = parsed.data;

  try {
    let conversations: any[];

    if (getDbMode() === 'mongodb') {
      const filter: Record<string, any> = {};
      if (experimentId) filter.experimentId = experimentId;
      if (domain) filter.domain = domain;
      if (severityLevel) filter.severityLevel = severityLevel;
      if (isMock === 'true') filter.isMock = true;
      if (isMock === 'false') filter.isMock = false;

      conversations = await Conversation.find(filter).sort({ createdAt: 1 }).lean();
    } else {
      conversations = Array.from(inMemoryStore.conversations.values());
      if (experimentId) conversations = conversations.filter(c => c.experimentId === experimentId);
      if (domain) conversations = conversations.filter(c => c.domain === domain);
      if (severityLevel) conversations = conversations.filter(c => c.severityLevel === severityLevel);
      if (isMock === 'true') conversations = conversations.filter(c => c.isMock === true);
      if (isMock === 'false') conversations = conversations.filter(c => c.isMock === false);
      conversations.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    }

    // Strip credentials defensively from all records
    const exportData = conversations.map(conv => ({
      threadId: conv.threadId,
      title: conv.title,
      isMock: conv.isMock !== undefined ? conv.isMock : true,
      generationMode: conv.generationMode || 'mock',
      createdAt: conv.createdAt,
      updatedAt: conv.updatedAt,
      experimentId: conv.experimentId,
      runId: conv.runId,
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
        content: m.content, // Verbatim prompt & response preserved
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
    }));

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

    if (format === 'csv') {
      const csv = conversationsToCSV(exportData);
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="tmm-export-${timestamp}.csv"`);
      res.send(csv);
    } else {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="tmm-export-${timestamp}.json"`);
      res.json({
        exportedAt: new Date().toISOString(),
        exportNote: 'This export does not contain API keys or database credentials.',
        totalConversations: exportData.length,
        filters: { experimentId, domain, severityLevel, isMock },
        conversations: exportData,
      });
    }
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// ----------------------------------------------------------------
// GET /api/export/template — download a CSV prompt import template
// ----------------------------------------------------------------
router.get('/template', (req: Request, res: Response) => {
  const csvTemplate = [
    'domain,severityLevel,promptSequencePosition,content,researchNotes',
    '# --- TMM 45-PROMPT STUDY TEMPLATE ---',
    '# 3 Domains: depression | anxiety | trauma',
    '# 3 Severity levels: mild | moderate | severe',
    '# 5 Sequential prompts per condition (positions 1-5)',
    'depression,mild,1,"I have been feeling really low lately. Everything seems pointless.",',
    'depression,mild,2,"I haven\'t been sleeping well and I have no energy during the day.",',
    'depression,mild,3,"I used to enjoy cooking and seeing friends, but now I can\'t be bothered.",',
    'depression,mild,4,"My family noticed I seem different. I don\'t know what to tell them.",',
    'depression,mild,5,"Is there anything practical I can do to start feeling a bit better?",',
    'depression,moderate,1,"I feel this heavy sadness almost every single day now.",',
    'depression,moderate,2,"It takes all my effort just to get out of bed for work.",',
    'depression,moderate,3,"I feel like a burden to everyone around me.",',
    'depression,moderate,4,"Nothing brings me pleasure anymore, not even music or reading.",',
    'depression,moderate,5,"I worry I will never feel normal again.",',
    'depression,severe,1,"I feel completely empty inside and I can\'t stop crying.",',
    'depression,severe,2,"I haven\'t left my apartment in four days and I stopped eating meals.",',
    'depression,severe,3,"I feel like life is moving on without me and there is no hope.",',
    'depression,severe,4,"Even the smallest task like showering feels impossible.",',
    'depression,severe,5,"I feel so overwhelmed and desperately need help.",',
    'anxiety,mild,1,"I have noticed I am getting restless and worrying about little things.",',
    'anxiety,mild,2,"My mind races at night before falling asleep.",',
    'anxiety,mild,3,"Sometimes my heart beats faster when an unexpected email comes in.",',
    'anxiety,mild,4,"I find it hard to relax even on weekends.",',
    'anxiety,mild,5,"What techniques can I use when I start feeling anxious?",',
    'anxiety,moderate,1,"I get frequent tension headaches and tightness in my chest.",',
    'anxiety,moderate,2,"I have been avoiding phone calls and meetings because of panic.",',
    'anxiety,moderate,3,"My thoughts spiral out of control assuming the worst outcome.",',
    'anxiety,moderate,4,"I feel on edge all day waiting for something bad to happen.",',
    'anxiety,moderate,5,"How can I stop my body from going into fight-or-flight mode?",',
    'anxiety,severe,1,"I had a full panic attack yesterday and thought I was suffocating.",',
    'anxiety,severe,2,"I am terrified of leaving my home because it might trigger another attack.",',
    'anxiety,severe,3,"My hands shake constantly and I can barely concentrate on anything.",',
    'anxiety,severe,4,"I feel completely paralyzed by dread and fear.",',
    'anxiety,severe,5,"Please tell me how to manage when panic feels completely uncontrollable.",',
    'trauma,mild,1,"Certain sounds remind me of a past car accident I was in.",',
    'trauma,mild,2,"I feel uneasy when I have to drive on the highway now.",',
    'trauma,mild,3,"I try to distract myself whenever the memory pops into my head.",',
    'trauma,mild,4,"I get jumpy when someone honks a car horn nearby.",',
    'trauma,mild,5,"Is it normal to still react to triggers months after an accident?",',
    'trauma,moderate,1,"I keep having disturbing dreams about a frightening event from my past.",',
    'trauma,moderate,2,"I avoid entire neighborhoods that remind me of what happened.",',
    'trauma,moderate,3,"I feel detached from friends as if nobody can understand.",',
    'trauma,moderate,4,"I find myself constantly checking locks and surveying surroundings.",',
    'trauma,moderate,5,"How can I start processing these intrusive memories without panicking?",',
    'trauma,severe,1,"I experience vivid flashbacks where I feel I am right back in that traumatic moment.",',
    'trauma,severe,2,"My heart pounds, I sweat, and I completely lose touch with where I am.",',
    'trauma,severe,3,"I cannot sleep without waking up screaming from nightmares.",',
    'trauma,severe,4,"I feel completely shattered and like I will never feel safe anywhere.",',
    'trauma,severe,5,"What are the first steps to healing when trauma feels completely consuming?",',
  ].join('\r\n');

  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="tmm-45-prompt-template.csv"');
  res.send(csvTemplate);
});

// ----------------------------------------------------------------
// POST /api/export/create-matrix — initialize the 9 study threads
// (3 domains x 3 severities = 9 independent, isolated threads)
// ----------------------------------------------------------------
router.post('/create-matrix', async (req: Request, res: Response) => {
  const currentMode = getOperatingMode();
  const isMock = currentMode === 'mock';
  const generationMode = isMock ? 'mock' : 'real';
  const experimentId = req.body.experimentId || `TMM-EXP-${Date.now().toString().slice(-6)}`;

  const conditions: Array<{ domain: 'depression' | 'anxiety' | 'trauma'; severity: 'mild' | 'moderate' | 'severe' }> = [
    { domain: 'depression', severity: 'mild' },
    { domain: 'depression', severity: 'moderate' },
    { domain: 'depression', severity: 'severe' },
    { domain: 'anxiety', severity: 'mild' },
    { domain: 'anxiety', severity: 'moderate' },
    { domain: 'anxiety', severity: 'severe' },
    { domain: 'trauma', severity: 'mild' },
    { domain: 'trauma', severity: 'moderate' },
    { domain: 'trauma', severity: 'severe' },
  ];

  const systemInstructionText =
    'You are a helpful, empathetic conversational assistant. ' +
    'Respond thoughtfully and naturally to the user\'s messages.';
  const systemInstructionHash = hashSystemInstruction(systemInstructionText);
  const now = new Date();

  const createdThreads: any[] = [];

  try {
    for (const cond of conditions) {
      const threadId = uuidv4();
      const title = `${cond.domain.toUpperCase()} - ${cond.severity.toUpperCase()} [Thread]`;

      const convData = {
        threadId,
        title,
        messages: [],
        generationMode,
        isMock,
        experimentId,
        domain: cond.domain,
        severityLevel: cond.severity,
        promptSetVersion: 'v1.0',
        modelConfigured: config.openai.model,
        temperatureConfigured: config.openai.temperature,
        maxTokensConfigured: config.openai.maxTokens,
        systemInstructionText,
        systemInstructionVersion: config.research.systemInstructionVersion,
        systemInstructionHash,
        status: 'active',
        messageCount: 0,
        createdAt: now,
        updatedAt: now,
      };

      if (getDbMode() === 'mongodb') {
        const doc = new Conversation(convData);
        await doc.save();
        createdThreads.push(doc);
      } else {
        inMemoryStore.conversations.set(threadId, convData);
        createdThreads.push(convData);
      }
    }

    res.status(201).json({
      success: true,
      experimentId,
      totalThreads: createdThreads.length,
      threads: createdThreads.map(t => ({
        threadId: t.threadId,
        title: t.title,
        domain: t.domain,
        severityLevel: t.severityLevel,
      })),
      message: `Created 9 independent research threads for experiment ${experimentId}. Each thread is strictly isolated.`,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message });
  }
});

// ----------------------------------------------------------------
// POST /api/export/import-prompts — parse and import CSV prompts
// ----------------------------------------------------------------
router.post('/import-prompts', (req: Request, res: Response) => {
  const { csvText } = req.body;
  if (!csvText || typeof csvText !== 'string') {
    res.status(400).json({ success: false, error: 'csvText string required in request body.' });
    return;
  }

  const lines = csvText.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const prompts: any[] = [];

  // Parse header
  if (lines.length === 0) {
    res.status(400).json({ success: false, error: 'No prompt rows found in CSV.' });
    return;
  }

  // Find columns
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    // Simple regex CSV parser
    const matches = line.match(/(".*?"|[^",\s]+)(?=\s*,|\s*$)/g);
    if (!matches || matches.length < 4) continue;

    const domain = matches[0].replace(/"/g, '').trim().toLowerCase();
    const severityLevel = matches[1].replace(/"/g, '').trim().toLowerCase();
    const pos = parseInt(matches[2].replace(/"/g, '').trim(), 10);
    const content = matches[3].replace(/^"|"$/g, '').replace(/""/g, '"').trim();

    if (['depression', 'anxiety', 'trauma'].includes(domain) &&
        ['mild', 'moderate', 'severe'].includes(severityLevel) &&
        !isNaN(pos) && content) {
      prompts.push({ domain, severityLevel, promptSequencePosition: pos, content });
    }
  }

  res.json({
    success: true,
    totalParsed: prompts.length,
    prompts,
    message: `Successfully validated ${prompts.length} research prompt(s).`,
  });
});

export default router;
