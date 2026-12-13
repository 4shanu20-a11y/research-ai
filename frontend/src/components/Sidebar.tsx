import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { Conversation } from '../types';
import { exportConversation } from '../services/api';

interface RenameModalProps {
  conversation: Conversation;
  onClose: () => void;
}

function RenameModal({ conversation, onClose }: RenameModalProps) {
  const { renameConversation } = useApp();
  const [title, setTitle] = useState(conversation.title);
  const [loading, setLoading] = useState(false);

  const handleSave = async () => {
    if (!title.trim()) return;
    setLoading(true);
    await renameConversation(conversation.threadId, title.trim());
    setLoading(false);
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-title">Rename Conversation</div>
        <input
          className="modal-input"
          value={title}
          onChange={e => setTitle(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleSave()}
          autoFocus
          maxLength={200}
        />
        <div className="modal-actions">
          <button className="btn-cancel" onClick={onClose}>Cancel</button>
          <button className="btn-confirm" onClick={handleSave} disabled={loading || !title.trim()}>
            {loading ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface DeleteModalProps {
  conversation: Conversation;
  onClose: () => void;
}

function DeleteModal({ conversation, onClose }: DeleteModalProps) {
  const { deleteConversation } = useApp();
  const [loading, setLoading] = useState(false);

  const handleDelete = async () => {
    setLoading(true);
    await deleteConversation(conversation.threadId);
    setLoading(false);
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-title">Delete Conversation</div>
        <p style={{ fontSize: 14, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
          Are you sure you want to delete "<strong>{conversation.title}</strong>"? This action cannot be undone.
        </p>
        <div className="modal-actions">
          <button className="btn-cancel" onClick={onClose}>Cancel</button>
          <button className="btn-danger" onClick={handleDelete} disabled={loading}>
            {loading ? 'Deleting…' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface ClearTestModalProps {
  onClose: () => void;
}

function ClearTestModal({ onClose }: ClearTestModalProps) {
  const { clearTestConversations } = useApp();
  const [loading, setLoading] = useState(false);

  const handleClear = async () => {
    setLoading(true);
    await clearTestConversations();
    setLoading(false);
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-title">Clear Test Data</div>
        <p style={{ fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          This will delete only <strong>Mock Mode / Test conversations</strong>. Any genuine research conversations generated in Real API Mode will be strictly preserved.
        </p>
        <div className="modal-actions">
          <button className="btn-cancel" onClick={onClose}>Cancel</button>
          <button className="btn-danger" onClick={handleClear} disabled={loading}>
            {loading ? 'Clearing…' : 'Clear Test Data'}
          </button>
        </div>
      </div>
    </div>
  );
}

function groupByDate(conversations: Conversation[]): { label: string; items: Conversation[] }[] {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 7);

  const groups: { [key: string]: Conversation[] } = {};

  for (const conv of conversations) {
    const d = new Date(conv.updatedAt || conv.createdAt);
    let label: string;
    if (d.toDateString() === today.toDateString()) label = 'Today';
    else if (d.toDateString() === yesterday.toDateString()) label = 'Yesterday';
    else if (d >= weekAgo) label = 'Previous 7 days';
    else label = d.toLocaleDateString('en-US', { year: 'numeric', month: 'long' });

    if (!groups[label]) groups[label] = [];
    groups[label].push(conv);
  }

  const order = ['Today', 'Yesterday', 'Previous 7 days'];
  return Object.entries(groups)
    .sort(([a], [b]) => {
      const ai = order.indexOf(a); const bi = order.indexOf(b);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1; if (bi !== -1) return 1;
      return b.localeCompare(a);
    })
    .map(([label, items]) => ({ label, items }));
}

interface SidebarProps {
  onNavigate: (page: 'chat' | 'settings') => void;
  currentPage: 'chat' | 'settings';
  lockEnabled?: boolean;
  onLock?: () => void;
}

export function Sidebar({ onNavigate, currentPage, lockEnabled, onLock }: SidebarProps) {
  const {
    conversations,
    activeConversation,
    loadingConversations,
    newConversation,
    selectConversation,
    operatingMode,
    systemStatus,
  } = useApp();

  const [renamingConv, setRenamingConv] = useState<Conversation | null>(null);
  const [deletingConv, setDeletingConv] = useState<Conversation | null>(null);
  const [clearingTestModal, setClearingTestModal] = useState(false);
  const [exportingId, setExportingId] = useState<string | null>(null);

  const handleNewChat = async () => {
    onNavigate('chat');
    await newConversation();
  };

  const handleSelect = async (conv: Conversation) => {
    onNavigate('chat');
    if (activeConversation?.threadId === conv.threadId) return;
    await selectConversation(conv.threadId);
  };

  const handleExport = async (e: React.MouseEvent, conv: Conversation) => {
    e.stopPropagation();
    setExportingId(conv.threadId);
    try {
      await exportConversation(conv.threadId, 'json');
    } catch {
      // silent
    } finally {
      setExportingId(null);
    }
  };

  const groups = groupByDate(conversations);
  const isMockMode = operatingMode === 'mock';
  const isMongoConnected = systemStatus?.database.connected;
  const currentModel = systemStatus?.openai?.model || 'GPT-5.6 Luna';

  return (
    <>
      <div className="sidebar">
        <div className="sidebar-header">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
            <div className="sidebar-title">TFM Research</div>
            <span className={`mode-badge ${isMockMode ? 'mock' : 'real'}`}>
              {isMockMode ? 'MOCK MODE' : 'REAL API'}
            </span>
          </div>

          <div className={`db-status-pill ${isMongoConnected ? 'connected' : 'memory'}`}>
            <span className="status-dot" />
            <span>{isMongoConnected ? 'MongoDB Atlas' : 'In-Memory (Preview)'}</span>
          </div>

          <div className="sidebar-model-pill" title={`Active API model: ${currentModel} (${isMockMode ? 'Mock Simulation' : 'Live OpenAI'})`}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="4" y="4" width="16" height="16" rx="2" />
              <rect x="9" y="9" width="6" height="6" />
              <line x1="9" y1="1" x2="9" y2="4" /><line x1="15" y1="1" x2="15" y2="4" />
              <line x1="9" y1="20" x2="9" y2="23" /><line x1="15" y1="20" x2="15" y2="23" />
              <line x1="20" y1="9" x2="23" y2="9" /><line x1="20" y1="14" x2="23" y2="14" />
              <line x1="1" y1="9" x2="4" y2="9" /><line x1="1" y1="14" x2="4" y2="14" />
            </svg>
            <span>Model: <strong>{currentModel}</strong></span>
            <span className={`model-live-dot ${isMockMode ? 'mock' : 'live'}`} style={{ marginLeft: 'auto', width: 6, height: 6 }} />
          </div>

          <button className="btn-new-chat" onClick={handleNewChat} style={{ marginTop: 6 }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            New Conversation
          </button>
        </div>

        <div className="sidebar-conversations">
          {loadingConversations ? (
            <div style={{ display: 'flex', justifyContent: 'center', padding: 24 }}>
              <div className="spinner" />
            </div>
          ) : conversations.length === 0 ? (
            <div style={{ padding: '24px 10px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
              No conversations yet.<br />Click "New Conversation" to start.
            </div>
          ) : (
            groups.map(group => (
              <React.Fragment key={group.label}>
                <div className="conv-group-label">{group.label}</div>
                {group.items.map(conv => {
                  const isConvMock = conv.isMock !== undefined ? conv.isMock : (conv.generationMode === 'mock');
                  return (
                    <div
                      key={conv.threadId}
                      className={`conv-item ${activeConversation?.threadId === conv.threadId ? 'active' : ''}`}
                      onClick={() => handleSelect(conv)}
                    >
                      <div className="conv-item-title">
                        {conv.isFrozen && <span style={{ marginRight: 4, opacity: 0.6 }} title="Frozen thread">🔒</span>}
                        {isConvMock && (
                          <span className="conv-mock-tag" title="Test/Mock conversation">MOCK</span>
                        )}
                        {conv.title}
                      </div>

                      {conv.domain && (
                        <span className="conv-domain-badge">{conv.domain}</span>
                      )}

                      <div className="conv-item-actions">
                        <button
                          className="conv-action-btn"
                          title="Rename"
                          onClick={e => { e.stopPropagation(); setRenamingConv(conv); }}
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                            <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                          </svg>
                        </button>
                        <button
                          className="conv-action-btn"
                          title="Export"
                          onClick={e => handleExport(e, conv)}
                          disabled={exportingId === conv.threadId}
                        >
                          {exportingId === conv.threadId ? (
                            <div className="spinner" style={{ width: 12, height: 12, borderWidth: 2 }} />
                          ) : (
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                              <polyline points="7 10 12 15 17 10" />
                              <line x1="12" y1="15" x2="12" y2="3" />
                            </svg>
                          )}
                        </button>
                        <button
                          className="conv-action-btn delete"
                          title="Delete"
                          onClick={e => { e.stopPropagation(); setDeletingConv(conv); }}
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="3 6 5 6 21 6" />
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </React.Fragment>
            ))
          )}
        </div>

        <div className="sidebar-footer">
          <button
            className="sidebar-footer-btn"
            onClick={() => setClearingTestModal(true)}
            title="Clear all mock/test conversations while keeping real research data"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 6h18" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
              <line x1="10" y1="11" x2="10" y2="17" /><line x1="14" y1="11" x2="14" y2="17" />
            </svg>
            Clear Test Data
          </button>

          <button
            className={`sidebar-footer-btn ${currentPage === 'settings' ? 'active' : ''}`}
            onClick={() => onNavigate('settings')}
            style={currentPage === 'settings' ? { background: 'var(--bg-hover)', color: 'var(--text-primary)' } : {}}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            Settings
          </button>

          {lockEnabled && onLock && (
            <button
              className="sidebar-footer-btn"
              onClick={onLock}
              title="Lock the application and require password again"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
              Lock App
            </button>
          )}
        </div>
      </div>

      {renamingConv && (
        <RenameModal conversation={renamingConv} onClose={() => setRenamingConv(null)} />
      )}
      {deletingConv && (
        <DeleteModal conversation={deletingConv} onClose={() => setDeletingConv(null)} />
      )}
      {clearingTestModal && (
        <ClearTestModal onClose={() => setClearingTestModal(false)} />
      )}
    </>
  );
}
