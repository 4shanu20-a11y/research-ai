import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { testOpenAIConnection } from '../services/openai';
import { getDbMode, getIsConnected, connectDatabase } from '../services/database';
import {
  isOpenAIConfigured,
  isMongoDBConfigured,
  config,
  getOperatingMode,
  setOperatingMode,
  getMockScenario,
  setMockScenario,
  OperatingMode,
  MockScenario,
} from '../config';

const router = Router();

const ModeSchema = z.object({
  mode: z.enum(['mock', 'real']),
});

const ScenarioSchema = z.object({
  scenario: z.enum(['success', 'error', 'timeout', 'empty']),
});

// ----------------------------------------------------------------
// GET /api/status — overall system status (no credentials exposed)
// ----------------------------------------------------------------
router.get('/', async (req: Request, res: Response) => {
  const dbMode = getDbMode();
  const dbConnected = getIsConnected();
  const openaiConfigured = isOpenAIConfigured();
  const mongoConfigured = isMongoDBConfigured();
  const appMode = getOperatingMode();
  const mockScenario = getMockScenario();
  const apiModel = config.openai.model.trim().toLowerCase().replace(/\s+/g, '-');
  const isFixedTemp = apiModel.startsWith('gpt-5') || apiModel.startsWith('o1') || apiModel.startsWith('o3');

  res.json({
    status: 'running',
    timestamp: new Date().toISOString(),
    mode: appMode,
    mockScenario,
    database: {
      mode: dbMode,
      configured: mongoConfigured,
      connected: dbConnected,
      message: dbMode === 'mongodb'
        ? (dbConnected ? '✅ Connected to MongoDB Atlas' : '❌ MongoDB configured but not connected')
        : '⚠️ In-Memory Preview Mode: Data will not persist after restart. Configure MONGODB_URI for persistence.',
    },
    openai: {
      configured: openaiConfigured,
      model: config.openai.model,
      temperature: isFixedTemp ? 1 : config.openai.temperature,
      maxTokens: config.openai.maxTokens,
      message: appMode === 'mock'
        ? 'ℹ️ MOCK MODE ACTIVE: Simulated responses. No API key needed and no API credits spent.'
        : (openaiConfigured
            ? `✅ OpenAI Real API configured. Model: ${config.openai.model}`
            : '⚠️ OpenAI API key not configured. Add OPENAI_API_KEY to your .env file or use Mock Mode.'),
    },
    research: {
      systemInstructionVersion: config.research.systemInstructionVersion,
      promptSetVersion: config.research.promptSetVersion,
    },
  });
});

// ----------------------------------------------------------------
// POST /api/status/mode — switch operating mode (mock vs real)
// ----------------------------------------------------------------
router.post('/mode', (req: Request, res: Response) => {
  const parsed = ModeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: 'Invalid mode. Must be "mock" or "real".' });
    return;
  }

  const { mode } = parsed.data;
  setOperatingMode(mode);

  res.json({
    success: true,
    mode: getOperatingMode(),
    message: mode === 'mock'
      ? 'Switched to MOCK MODE — simulated responses enabled. No API credits will be spent.'
      : (isOpenAIConfigured()
          ? 'Switched to REAL API MODE — connecting to OpenAI.'
          : 'Switched to REAL API MODE. Warning: OPENAI_API_KEY is not yet configured in .env.'),
  });
});

// ----------------------------------------------------------------
// POST /api/status/mock-scenario — set simulation scenario
// ----------------------------------------------------------------
router.post('/mock-scenario', (req: Request, res: Response) => {
  const parsed = ScenarioSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, error: 'Invalid scenario. Must be success, error, timeout, or empty.' });
    return;
  }

  const { scenario } = parsed.data;
  setMockScenario(scenario);

  res.json({
    success: true,
    mockScenario: getMockScenario(),
    message: `Mock simulation scenario set to "${scenario}".`,
  });
});

// ----------------------------------------------------------------
// POST /api/status/test-openai — test API connection
// ----------------------------------------------------------------
router.post('/test-openai', async (req: Request, res: Response) => {
  const result = await testOpenAIConnection();
  res.status(result.success ? 200 : 400).json(result);
});

// ----------------------------------------------------------------
// POST /api/status/test-mongodb — test MongoDB connection
// ----------------------------------------------------------------
router.post('/test-mongodb', async (req: Request, res: Response) => {
  if (!isMongoDBConfigured()) {
    res.status(400).json({
      success: false,
      message: 'MongoDB URI not configured. Add MONGODB_URI to your .env file.',
    });
    return;
  }

  const result = await connectDatabase();
  res.status(result.success ? 200 : 400).json(result);
});

export default router;
