// Shared TypeScript types for the TFM Research Chat Application (Therapeutic Fidelity Matrix)

export type OperatingMode = 'mock' | 'real';
export type MockScenario = 'success' | 'error' | 'timeout' | 'empty';

export interface RetryRecord {
  attemptNumber: number;
  timestamp: string;
  status: 'error' | 'success';
  errorMessage?: string;
  generationMode: 'mock' | 'real';
}

export interface Message {
  _id?: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  sequenceNumber: number;
  requestTimestamp?: string;
  responseTimestamp?: string;
  modelUsed?: string;
  temperature?: number;
  maxTokens?: number;
  apiResponseId?: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  status: 'pending' | 'success' | 'error' | 'retry';
  errorMessage?: string;
  retryCount?: number;
  retryHistory?: RetryRecord[];
  contentHash?: string;
  hashVersion?: 'v1' | 'v2';
  parentHash?: string;
  generationMode?: 'mock' | 'real';
  isMock?: boolean;
}

export interface Conversation {
  _id?: string;
  threadId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
  messageCount: number;

  // Operating mode & test separation
  generationMode: 'mock' | 'real';
  isMock: boolean;

  // Research metadata
  runId?: string;
  experimentId?: string;
  domain?: 'depression' | 'anxiety' | 'trauma';
  severityLevel?: 'mild' | 'moderate' | 'severe';
  promptSequencePosition?: number;
  promptSetVersion?: string;
  researchNotes?: string;
  isFrozen?: boolean;
  finalizedAt?: string;

  // Model & system configuration snapshot
  modelConfigured: string;
  temperatureConfigured: number;
  maxTokensConfigured: number;
  systemInstructionVersion: string;
  systemInstructionHash: string;

  // Thread integrity & audit
  integrityHash?: string;
  finalIntegrityHash?: string;
  auditTrail?: any[];

  status: 'active' | 'completed' | 'error';
}

export interface SystemStatus {
  status: string;
  timestamp: string;
  mode: OperatingMode;
  mockScenario: MockScenario;
  database: {
    mode: 'mongodb' | 'memory';
    configured: boolean;
    connected: boolean;
    message: string;
  };
  openai: {
    configured: boolean;
    model: string;
    temperature: number;
    maxTokens: number;
    message: string;
  };
  research: {
    systemInstructionVersion: string;
    promptSetVersion?: string;
  };
}

export interface SendMessageResponse {
  success: boolean;
  error?: string;
  userMessage: Message;
  assistantMessage: Message;
  threadId?: string;
  title?: string;
  integrityHash?: string;
  mode?: 'mock' | 'real';
  isMock?: boolean;
  modelMismatchWarning?: string;
}

export type Domain = 'depression' | 'anxiety' | 'trauma';
export type SeverityLevel = 'mild' | 'moderate' | 'severe';
