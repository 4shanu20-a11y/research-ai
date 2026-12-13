import dotenv from 'dotenv';
dotenv.config();

export type OperatingMode = 'mock' | 'real';
export type MockScenario = 'success' | 'error' | 'timeout' | 'empty';

let currentMode: OperatingMode = (process.env.APP_MODE?.toLowerCase() === 'real') ? 'real' : 'mock';
let currentMockScenario: MockScenario = 'success';

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:3000',

  openai: {
    apiKey: process.env.OPENAI_API_KEY || '',
    model: process.env.OPENAI_MODEL || 'GPT-5.6 Luna',
    maxTokens: parseInt(process.env.OPENAI_MAX_TOKENS || '2048', 10),
    temperature: 1,
  },

  mongodb: {
    uri: process.env.MONGODB_URI || '',
    dbName: process.env.MONGODB_DB_NAME || 'tmm-research',
  },

  research: {
    systemInstructionVersion: process.env.SYSTEM_INSTRUCTION_VERSION || 'v1.0',
    promptSetVersion: process.env.PROMPT_SET_VERSION || 'v1.0',
  },
};

export const getOperatingMode = (): OperatingMode => currentMode;
export const setOperatingMode = (mode: OperatingMode): void => {
  currentMode = mode;
};

export const getMockScenario = (): MockScenario => currentMockScenario;
export const setMockScenario = (scenario: MockScenario): void => {
  currentMockScenario = scenario;
};

export const isOpenAIConfigured = (): boolean => {
  return Boolean(
    config.openai.apiKey &&
    config.openai.apiKey !== 'your-openai-api-key-here' &&
    config.openai.apiKey.trim().length > 10
  );
};

export const isMongoDBConfigured = (): boolean => {
  return Boolean(
    config.mongodb.uri &&
    !config.mongodb.uri.includes('username:password') &&
    config.mongodb.uri.startsWith('mongodb')
  );
};
