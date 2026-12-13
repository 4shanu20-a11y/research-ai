import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { Conversation, Message, SystemStatus, OperatingMode, MockScenario } from '../types';
import {
  listConversations,
  getConversation,
  createConversation,
  renameConversation as apiRename,
  deleteConversation as apiDelete,
  clearTestData as apiClearTestData,
  sendMessage as apiSendMessage,
  retryMessage as apiRetryMessage,
  createResearchMatrix as apiCreateMatrix,
  getStatus,
  setOperatingMode as apiSetMode,
  setMockScenario as apiSetScenario,
  CreateConversationOptions,
} from '../services/api';

interface AppContextType {
  // Conversations
  conversations: Conversation[];
  activeConversation: Conversation | null;
  loadingConversations: boolean;
  loadingMessages: boolean;
  sending: boolean;

  // Status & Operating Mode
  systemStatus: SystemStatus | null;
  operatingMode: OperatingMode;
  mockScenario: MockScenario;
  loadingStatus: boolean;

  // Actions
  loadConversations: (isMock?: boolean) => Promise<void>;
  selectConversation: (threadId: string) => Promise<void>;
  newConversation: (options?: CreateConversationOptions) => Promise<void>;
  renameConversation: (threadId: string, title: string) => Promise<void>;
  deleteConversation: (threadId: string) => Promise<void>;
  clearTestConversations: () => Promise<{ deletedCount: number }>;
  sendMessage: (content: string) => Promise<void>;
  retryFailedMessage: () => Promise<void>;
  initResearchMatrix: (experimentId?: string) => Promise<void>;
  switchOperatingMode: (mode: OperatingMode) => Promise<void>;
  changeMockScenario: (scenario: MockScenario) => Promise<void>;
  refreshStatus: () => Promise<void>;

  // Error & Feedback
  error: string | null;
  notification: string | null;
  clearError: () => void;
  clearNotification: () => void;
  previewModeWarning: string | null;
}

const AppContext = createContext<AppContextType | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversation, setActiveConversation] = useState<Conversation | null>(null);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [systemStatus, setSystemStatus] = useState<SystemStatus | null>(null);
  const [operatingMode, setOperatingModeState] = useState<OperatingMode>('mock');
  const [mockScenario, setMockScenarioState] = useState<MockScenario>('success');
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notification, setNotification] = useState<string | null>(null);
  const [previewModeWarning, setPreviewModeWarning] = useState<string | null>(null);

  // Prevent duplicate sends
  const sendingRef = useRef(false);

  const clearError = () => setError(null);
  const clearNotification = () => setNotification(null);

  const refreshStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const status = await getStatus();
      setSystemStatus(status);
      if (status.mode) setOperatingModeState(status.mode);
      if (status.mockScenario) setMockScenarioState(status.mockScenario);
    } catch (err: any) {
      console.error('Failed to load status:', err);
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  const loadConversations = useCallback(async (isMockFilter?: boolean) => {
    setLoadingConversations(true);
    try {
      const result = await listConversations(isMockFilter);
      setConversations(result.conversations);
      if (result.previewModeWarning) {
        setPreviewModeWarning(result.previewModeWarning);
      }
    } catch (err: any) {
      setError('Failed to load conversations. Is the backend running?');
    } finally {
      setLoadingConversations(false);
    }
  }, []);

  const selectConversation = useCallback(async (threadId: string) => {
    setLoadingMessages(true);
    clearError();
    try {
      const conv = await getConversation(threadId);
      setActiveConversation(conv);
    } catch (err: any) {
      setError('Failed to load conversation.');
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  const newConversation = useCallback(async (options?: CreateConversationOptions) => {
    clearError();
    try {
      const conv = await createConversation(options);
      setActiveConversation({ ...conv, messages: [] });
      setConversations(prev => [conv, ...prev]);
    } catch (err: any) {
      setError('Failed to create new conversation.');
    }
  }, []);

  const renameConversation = useCallback(async (threadId: string, title: string) => {
    try {
      const updated = await apiRename(threadId, title);
      setConversations(prev => prev.map(c => c.threadId === threadId ? { ...c, title: updated.title } : c));
      if (activeConversation?.threadId === threadId) {
        setActiveConversation(prev => prev ? { ...prev, title: updated.title } : prev);
      }
    } catch (err: any) {
      setError('Failed to rename conversation.');
    }
  }, [activeConversation]);

  const deleteConversation = useCallback(async (threadId: string) => {
    try {
      await apiDelete(threadId);
      setConversations(prev => prev.filter(c => c.threadId !== threadId));
      if (activeConversation?.threadId === threadId) {
        setActiveConversation(null);
      }
    } catch (err: any) {
      setError('Failed to delete conversation.');
    }
  }, [activeConversation]);

  const clearTestConversations = useCallback(async () => {
    try {
      const res = await apiClearTestData();
      setConversations(prev => prev.filter(c => c.isMock === false && c.generationMode !== 'mock'));
      if (activeConversation?.isMock || activeConversation?.generationMode === 'mock') {
        setActiveConversation(null);
      }
      setNotification(`Cleared ${res.deletedCount} mock/test conversation(s). Genuine research records preserved.`);
      return { deletedCount: res.deletedCount };
    } catch (err: any) {
      setError('Failed to clear test conversations.');
      return { deletedCount: 0 };
    }
  }, [activeConversation]);

  const switchOperatingMode = useCallback(async (mode: OperatingMode) => {
    try {
      const res = await apiSetMode(mode);
      setOperatingModeState(res.mode);
      setNotification(res.message);
      await refreshStatus();
    } catch (err: any) {
      setError('Failed to switch operating mode.');
    }
  }, [refreshStatus]);

  const changeMockScenario = useCallback(async (scenario: MockScenario) => {
    try {
      const res = await apiSetScenario(scenario);
      setMockScenarioState(res.mockScenario);
      setNotification(res.message);
    } catch (err: any) {
      setError('Failed to update mock scenario.');
    }
  }, []);

  const initResearchMatrix = useCallback(async (experimentId?: string) => {
    try {
      const res = await apiCreateMatrix(experimentId);
      await loadConversations();
      setNotification(`Created 9 independent research threads for ${res.experimentId}. Each thread is isolated.`);
    } catch (err: any) {
      setError('Failed to initialize research matrix.');
    }
  }, [loadConversations]);

  const sendMessage = useCallback(async (content: string) => {
    if (!activeConversation) return;
    if (sendingRef.current) return;

    const currentThreadId = activeConversation.threadId;

    sendingRef.current = true;
    setSending(true);
    clearError();

    const isMock = activeConversation.isMock !== undefined ? activeConversation.isMock : (operatingMode === 'mock');

    // Optimistically add user and pending assistant message
    const tempUserMsg: Message = {
      role: 'user',
      content,
      timestamp: new Date().toISOString(),
      sequenceNumber: (activeConversation.messages?.length || 0) + 1,
      status: 'pending',
      isMock,
    };
    const tempAssistantMsg: Message = {
      role: 'assistant',
      content: '',
      timestamp: new Date().toISOString(),
      sequenceNumber: (activeConversation.messages?.length || 0) + 2,
      status: 'pending',
      isMock,
    };

    setActiveConversation(prev => {
      if (!prev || prev.threadId !== currentThreadId) return prev;
      return { ...prev, messages: [...(prev.messages || []), tempUserMsg, tempAssistantMsg] };
    });

    try {
      const result = await apiSendMessage(currentThreadId, content, mockScenario);
      const returnedUserMsg = result.userMessage;
      const returnedAssistantMsg = result.assistantMessage;
      const toAdd = [returnedUserMsg, returnedAssistantMsg].filter(Boolean);

      setActiveConversation(prev => {
        if (!prev || prev.threadId !== currentThreadId) return prev;
        const realMessages = (prev.messages || []).filter(m => m.status !== 'pending');
        const resolvedTitle = result.title || (prev.title === 'New Conversation' ? (content.length > 50 ? content.substring(0, 47) + '...' : content) : prev.title);
        return {
          ...prev,
          title: resolvedTitle,
          messages: [...realMessages, ...toAdd],
          messageCount: realMessages.length + toAdd.length,
          integrityHash: result.integrityHash || prev.integrityHash,
          updatedAt: new Date().toISOString(),
        };
      });

      if (returnedUserMsg) {
        setConversations(prev => {
          const index = prev.findIndex(c => c.threadId === currentThreadId);
          if (index === -1) return prev;
          const target = prev[index];
          const resolvedTitle = result.title || (target.title === 'New Conversation' ? (content.length > 50 ? content.substring(0, 47) + '...' : content) : target.title);
          const updatedTarget: Conversation = {
            ...target,
            title: resolvedTitle,
            messageCount: (target.messageCount || 0) + toAdd.length,
            updatedAt: new Date().toISOString(),
          };
          const others = prev.filter((_, i) => i !== index);
          return [updatedTarget, ...others];
        });
      }

      if (!result.success && result.error) {
        setError(result.error);
      }
    } catch (err: any) {
      const msg = err.response?.data?.error || err.message || 'Failed to send message. Please check connection and try again.';
      setError(msg);
      setActiveConversation(prev => {
        if (!prev || prev.threadId !== currentThreadId) return prev;
        return { ...prev, messages: (prev.messages || []).filter(m => m.status !== 'pending') };
      });
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, [activeConversation, mockScenario, operatingMode]);

  const retryFailedMessage = useCallback(async () => {
    if (!activeConversation) return;
    const currentThreadId = activeConversation.threadId;
    setSending(true);
    clearError();
    try {
      const result = await apiRetryMessage(currentThreadId);
      if (result.success && result.assistantMessage) {
        // Refresh conversation
        const updated = await getConversation(currentThreadId);
        setActiveConversation(updated);
        setConversations(prev => {
          const index = prev.findIndex(c => c.threadId === currentThreadId);
          if (index === -1) return prev;
          const target = prev[index];
          const updatedTarget: Conversation = {
            ...target,
            updatedAt: updated.updatedAt,
            messageCount: updated.messageCount,
          };
          const others = prev.filter((_, i) => i !== index);
          return [updatedTarget, ...others];
        });
        setNotification('Message retried successfully. Response preserved.');
      } else if (result.error) {
        setError(result.error);
      }
    } catch (err: any) {
      const msg = err.response?.data?.error || err.message || 'Retry failed. Please check backend connection.';
      setError(msg);
    } finally {
      setSending(false);
    }
  }, [activeConversation]);

  // Load on mount
  useEffect(() => {
    loadConversations();
    refreshStatus();
  }, [loadConversations, refreshStatus]);

  return (
    <AppContext.Provider value={{
      conversations,
      activeConversation,
      loadingConversations,
      loadingMessages,
      sending,
      systemStatus,
      operatingMode,
      mockScenario,
      loadingStatus,
      loadConversations,
      selectConversation,
      newConversation,
      renameConversation,
      deleteConversation,
      clearTestConversations,
      sendMessage,
      retryFailedMessage,
      initResearchMatrix,
      switchOperatingMode,
      changeMockScenario,
      refreshStatus,
      error,
      notification,
      clearError,
      clearNotification,
      previewModeWarning,
    }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
