import mongoose, { Schema, Document } from 'mongoose';

// ----------------------------------------------------------------
// Retry record
// ----------------------------------------------------------------
export interface IRetryRecord {
  attemptNumber: number;
  timestamp: Date;
  status: 'error' | 'success';
  errorMessage?: string;
  generationMode: 'mock' | 'real';
}

const RetryRecordSchema = new Schema<IRetryRecord>({
  attemptNumber: { type: Number, required: true },
  timestamp: { type: Date, required: true, default: Date.now },
  status: { type: String, enum: ['error', 'success'], required: true },
  errorMessage: { type: String },
  generationMode: { type: String, enum: ['mock', 'real'], required: true },
}, { _id: false });

// ----------------------------------------------------------------
// Audit Trail Entry
// ----------------------------------------------------------------
export type AuditEventType =
  | 'conversation_created'
  | 'message_added'
  | 'retry_attempted'
  | 'conversation_renamed'
  | 'conversation_frozen'
  | 'integrity_verified'
  | 'migration_applied';

export interface IAuditEntry {
  eventId: string;
  eventType: AuditEventType;
  timestamp: Date;
  details: string;
  previousIntegrityHash?: string;
  currentIntegrityHash?: string;
  messageSequenceNumber?: number;
  actor?: string;
  metadata?: Record<string, any>;
}

export const AuditEntrySchema = new Schema<IAuditEntry>(
  {
    eventId: { type: String, required: true },
    eventType: {
      type: String,
      enum: [
        'conversation_created',
        'message_added',
        'retry_attempted',
        'conversation_renamed',
        'conversation_frozen',
        'integrity_verified',
        'migration_applied',
      ],
      required: true,
    },
    timestamp: { type: Date, required: true, default: Date.now },
    details: { type: String, required: true },
    previousIntegrityHash: { type: String },
    currentIntegrityHash: { type: String },
    messageSequenceNumber: { type: Number },
    actor: { type: String, default: 'system' },
    metadata: { type: Schema.Types.Mixed },
  },
  { _id: false }
);

// ----------------------------------------------------------------
// Message sub-document
// ----------------------------------------------------------------
export interface IMessage {
  _id?: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: Date;
  // Research metadata per message
  sequenceNumber: number;
  requestTimestamp?: Date;
  responseTimestamp?: Date;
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
  retryHistory?: IRetryRecord[];
  contentHash?: string; // SHA-256 for integrity checking
  hashVersion?: 'v1' | 'v2';
  parentHash?: string;
  generationMode: 'mock' | 'real';
  isMock: boolean;
}

const MessageSchema = new Schema<IMessage>({
  _id: { type: String, required: true },
  role: { type: String, enum: ['user', 'assistant', 'system'], required: true },
  content: { type: String, default: '' },
  timestamp: { type: Date, required: true, default: Date.now },
  sequenceNumber: { type: Number, required: true },
  requestTimestamp: { type: Date },
  responseTimestamp: { type: Date },
  modelUsed: { type: String },
  temperature: { type: Number },
  maxTokens: { type: Number },
  apiResponseId: { type: String },
  promptTokens: { type: Number },
  completionTokens: { type: Number },
  totalTokens: { type: Number },
  status: { type: String, enum: ['pending', 'success', 'error', 'retry'], default: 'success' },
  errorMessage: { type: String },
  retryCount: { type: Number, default: 0 },
  retryHistory: [RetryRecordSchema],
  contentHash: { type: String },
  hashVersion: { type: String, enum: ['v1', 'v2'], default: 'v2' },
  parentHash: { type: String },
  generationMode: { type: String, enum: ['mock', 'real'], default: 'mock' },
  isMock: { type: Boolean, default: true },
}, { _id: false });

// ----------------------------------------------------------------
// Conversation document
// ----------------------------------------------------------------
export interface IConversation extends Document {
  threadId: string;           // Unique thread identifier (UUID)
  title: string;
  createdAt: Date;
  updatedAt: Date;
  messages: IMessage[];

  // Operating mode & test data separation
  generationMode: 'mock' | 'real';
  isMock: boolean;

  // Research metadata (all optional — basic chat still works)
  runId?: string;
  experimentId?: string;
  domain?: 'depression' | 'anxiety' | 'trauma';
  severityLevel?: 'mild' | 'moderate' | 'severe';
  promptSequencePosition?: number; // 1–5
  promptSetVersion?: string;
  researchNotes?: string;
  isFrozen?: boolean;         // Frozen before data collection
  finalizedAt?: Date;

  // Model & system configuration snapshot
  modelConfigured: string;
  temperatureConfigured: number;
  maxTokensConfigured: number;
  systemInstructionText: string;
  systemInstructionVersion: string;
  systemInstructionHash: string; // SHA-256 for reproducibility

  // Thread integrity & audit
  integrityHash?: string;        // SHA-256 Merkle chain digest of all messages
  integritySignature?: string;   // HMAC signature of integrity hash using independent secret
  finalIntegrityHash?: string;   // Locked hash upon finalization
  finalIntegritySignature?: string; // Locked HMAC signature upon finalization
  auditTrail: IAuditEntry[];     // Tamper-evident log of all research operations

  // Status
  status: 'active' | 'completed' | 'error';
  messageCount: number;
}

const ConversationSchema = new Schema<IConversation>(
  {
    threadId: { type: String, required: true, unique: true, index: true },
    title: { type: String, required: true, default: 'New Conversation' },
    messages: [MessageSchema],

    // Operating mode
    generationMode: { type: String, enum: ['mock', 'real'], default: 'mock', index: true },
    isMock: { type: Boolean, default: true, index: true },

    // Research metadata
    runId: { type: String, index: true },
    experimentId: { type: String, index: true },
    domain: { type: String, enum: ['depression', 'anxiety', 'trauma'] },
    severityLevel: { type: String, enum: ['mild', 'moderate', 'severe'] },
    promptSequencePosition: { type: Number, min: 1, max: 5 },
    promptSetVersion: { type: String },
    researchNotes: { type: String },
    isFrozen: { type: Boolean, default: false },
    finalizedAt: { type: Date },

    // Config snapshot
    modelConfigured: { type: String, required: true },
    temperatureConfigured: { type: Number, required: true },
    maxTokensConfigured: { type: Number, required: true },
    systemInstructionText: { type: String, required: true },
    systemInstructionVersion: { type: String, required: true },
    systemInstructionHash: { type: String, required: true },

    // Integrity & audit
    integrityHash: { type: String, index: true },
    integritySignature: { type: String },
    finalIntegrityHash: { type: String },
    finalIntegritySignature: { type: String },
    auditTrail: { type: [AuditEntrySchema], default: [] },

    status: { type: String, enum: ['active', 'completed', 'error'], default: 'active' },
    messageCount: { type: Number, default: 0 },
  },
  {
    timestamps: true,
    collection: 'conversations',
    versionKey: false,
  }
);

// Compound indexes for research queries
ConversationSchema.index({ experimentId: 1, domain: 1, severityLevel: 1 });
ConversationSchema.index({ isMock: 1, createdAt: -1 });
ConversationSchema.index({ createdAt: -1 });

export const Conversation = mongoose.model<IConversation>('Conversation', ConversationSchema);

// ----------------------------------------------------------------
// System Instruction versioned store
// ----------------------------------------------------------------
export interface ISystemInstruction extends Document {
  version: string;
  text: string;
  hash: string;
  createdAt: Date;
  isActive: boolean;
  notes?: string;
}

const SystemInstructionSchema = new Schema<ISystemInstruction>(
  {
    version: { type: String, required: true, unique: true },
    text: { type: String, required: true },
    hash: { type: String, required: true },
    isActive: { type: Boolean, default: true },
    notes: { type: String },
  },
  { timestamps: true, collection: 'system_instructions' }
);

export const SystemInstruction = mongoose.model<ISystemInstruction>('SystemInstruction', SystemInstructionSchema);

// ----------------------------------------------------------------
// Experiment run
// ----------------------------------------------------------------
export interface IExperiment extends Document {
  experimentId: string;
  name: string;
  description?: string;
  createdAt: Date;
  status: 'draft' | 'active' | 'completed' | 'archived';
  systemInstructionVersion: string;
  promptSetVersion?: string;
  modelConfigured: string;
  temperatureConfigured: number;
  maxTokensConfigured: number;
  generationMode: 'mock' | 'real';
  isFrozen: boolean;
  frozenAt?: Date;
  threadIds: string[];
  researchNotes?: string;
}

const ExperimentSchema = new Schema<IExperiment>(
  {
    experimentId: { type: String, required: true, unique: true, index: true },
    name: { type: String, required: true },
    description: { type: String },
    status: { type: String, enum: ['draft', 'active', 'completed', 'archived'], default: 'draft' },
    systemInstructionVersion: { type: String, required: true },
    promptSetVersion: { type: String },
    modelConfigured: { type: String, required: true },
    temperatureConfigured: { type: Number, required: true },
    maxTokensConfigured: { type: Number, required: true },
    generationMode: { type: String, enum: ['mock', 'real'], default: 'mock' },
    isFrozen: { type: Boolean, default: false },
    frozenAt: { type: Date },
    threadIds: [{ type: String }],
    researchNotes: { type: String },
  },
  { timestamps: true, collection: 'experiments' }
);

export const Experiment = mongoose.model<IExperiment>('Experiment', ExperimentSchema);
