import axios from 'axios';
import {
  Conversation,
  SystemStatus,
  SendMessageResponse,
  OperatingMode,
  MockScenario,
} from '../types';

const api = axios.create({
  baseURL: '/api',
  timeout: 60000,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error?.response?.status === 401 && error?.response?.data?.code === 'AUTH_REQUIRED') {
      window.dispatchEvent(new Event('tmm:auth-required'));
    }
    return Promise.reject(error);
  }
);

// ----------------------------------------------------------------
// Access Lock & Authentication
// ----------------------------------------------------------------
export interface AuthStatus {
  lockEnabled: boolean;
  authenticated: boolean;
  expiresAt?: string;
}

export async function getAuthStatus(): Promise<AuthStatus> {
  const res = await api.get('/auth/status');
  return res.data;
}

export async function loginWithPassword(password: string): Promise<AuthStatus> {
  const res = await api.post('/auth/login', { password });
  return res.data;
}

export async function logoutAccess(): Promise<AuthStatus> {
  const res = await api.post('/auth/logout');
  return res.data;
}

// ----------------------------------------------------------------
// Status & Operating Mode
// ----------------------------------------------------------------
export async function getStatus(): Promise<SystemStatus> {
  const res = await api.get('/status');
  return res.data;
}

export async function setOperatingMode(mode: OperatingMode): Promise<{ success: boolean; mode: OperatingMode; message: string }> {
  const res = await api.post('/status/mode', { mode });
  return res.data;
}

export async function setMockScenario(scenario: MockScenario): Promise<{ success: boolean; mockScenario: MockScenario; message: string }> {
  const res = await api.post('/status/mock-scenario', { scenario });
  return res.data;
}

export async function testOpenAI(): Promise<{ success: boolean; message: string; model?: string; mode: string }> {
  const res = await api.post('/status/test-openai');
  return res.data;
}

export async function testMongoDB(): Promise<{ success: boolean; message: string }> {
  const res = await api.post('/status/test-mongodb');
  return res.data;
}

// ----------------------------------------------------------------
// Conversations
// ----------------------------------------------------------------
export async function listConversations(isMock?: boolean): Promise<{ conversations: Conversation[]; mode: string; previewModeWarning?: string }> {
  const params: Record<string, any> = {};
  if (isMock !== undefined) params.isMock = isMock;
  const res = await api.get('/conversations', { params });
  return res.data;
}

export async function getConversation(threadId: string): Promise<Conversation> {
  const res = await api.get(`/conversations/${threadId}`);
  return res.data.conversation;
}

export interface CreateConversationOptions {
  title?: string;
  experimentId?: string;
  domain?: 'depression' | 'anxiety' | 'trauma';
  severityLevel?: 'mild' | 'moderate' | 'severe';
  promptSequencePosition?: number;
  promptSetVersion?: string;
  researchNotes?: string;
  isMock?: boolean;
}

export async function createConversation(options?: CreateConversationOptions): Promise<Conversation> {
  const res = await api.post('/conversations', options || {});
  return res.data.conversation;
}

export async function renameConversation(threadId: string, title: string): Promise<Conversation> {
  const res = await api.patch(`/conversations/${threadId}`, { title });
  return res.data.conversation;
}

export async function deleteConversation(threadId: string): Promise<void> {
  await api.delete(`/conversations/${threadId}`);
}

export async function clearTestData(): Promise<{ success: boolean; deletedCount: number; message: string }> {
  const res = await api.delete('/conversations/test-data');
  return res.data;
}

export async function sendMessage(
  threadId: string,
  content: string,
  mockScenario?: MockScenario
): Promise<SendMessageResponse> {
  const res = await api.post(`/conversations/${threadId}/messages`, { content, mockScenario });
  return res.data;
}

export async function retryMessage(threadId: string): Promise<SendMessageResponse> {
  const res = await api.post(`/conversations/${threadId}/retry`);
  return res.data;
}

export async function verifyConversation(threadId: string): Promise<{ success: boolean; report: any }> {
  const res = await api.get(`/conversations/${threadId}/verify`);
  return res.data;
}

export async function finalizeConversation(threadId: string): Promise<{ success: boolean; conversation: Conversation; message: string }> {
  const res = await api.post(`/conversations/${threadId}/finalize`);
  return res.data;
}

export async function getAuditTrail(threadId: string): Promise<{ success: boolean; threadId: string; isFrozen: boolean; integrityHash?: string; auditTrail: any[] }> {
  const res = await api.get(`/conversations/${threadId}/audit-trail`);
  return res.data;
}

export async function migrateIntegrity(threadId: string): Promise<{ success: boolean; message: string; integrityHash: string }> {
  const res = await api.post(`/conversations/${threadId}/migrate-integrity`);
  return res.data;
}

// ----------------------------------------------------------------
// Research Workflow & Export
// ----------------------------------------------------------------
export async function createResearchMatrix(experimentId?: string): Promise<{
  success: boolean;
  experimentId: string;
  totalThreads: number;
  threads: Array<{ threadId: string; title: string; domain: string; severityLevel: string }>;
  message: string;
}> {
  const res = await api.post('/export/create-matrix', { experimentId });
  return res.data;
}

export async function importPrompts(csvText: string): Promise<{
  success: boolean;
  totalParsed: number;
  prompts: any[];
  message: string;
}> {
  const res = await api.post('/export/import-prompts', { csvText });
  return res.data;
}

export async function exportConversation(threadId: string, format: 'json' | 'csv' = 'json'): Promise<void> {
  const res = await api.get(`/conversations/${threadId}/export`, {
    params: { format },
    responseType: 'blob',
  });
  const ext = format === 'csv' ? 'csv' : 'json';
  const url = window.URL.createObjectURL(new Blob([res.data]));
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `tfm-conversation-${threadId.substring(0, 8)}.${ext}`);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

export async function exportAll(
  format: 'json' | 'csv' = 'json',
  filters?: { experimentId?: string; domain?: string; severityLevel?: string; isMock?: 'true' | 'false' | 'all' }
): Promise<void> {
  const res = await api.get('/export', {
    params: { format, ...filters },
    responseType: 'blob',
  });
  const ext = format === 'csv' ? 'csv' : 'json';
  const timestamp = new Date().toISOString().slice(0, 10);
  const url = window.URL.createObjectURL(new Blob([res.data]));
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', `tfm-export-${timestamp}.${ext}`);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

export async function downloadTemplate(): Promise<void> {
  const res = await api.get('/export/template', { responseType: 'blob' });
  const url = window.URL.createObjectURL(new Blob([res.data]));
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', 'tfm-45-prompt-template.csv');
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}
