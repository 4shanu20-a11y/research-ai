import React from 'react';
import { useApp } from '../context/AppContext';
import { exportConversation } from '../services/api';

export function WelcomeScreen({ onNewChat }: { onNewChat: () => void }) {
  const { systemStatus, operatingMode, switchOperatingMode } = useApp();
  const db = systemStatus?.database;
  const oai = systemStatus?.openai;
  const isMock = operatingMode === 'mock';
  const currentModel = oai?.model || 'GPT-5.6 Luna';

  return (
    <div className="welcome-screen">
      <div className="welcome-logo">🧠</div>
      <h1 className="welcome-title">TFM Validation Conversation</h1>
      <p className="welcome-subtitle">
        Evaluating therapeutic fidelity in conversational AI.
      </p>

      {/* Live Running API Model Badge with Icon */}
      <div className="live-model-badge" title={`Current API model: ${currentModel} (${isMock ? 'Mock Simulation' : 'Live OpenAI'})`}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <rect x="9" y="9" width="6" height="6" />
          <line x1="9" y1="1" x2="9" y2="4" /><line x1="15" y1="1" x2="15" y2="4" />
          <line x1="9" y1="20" x2="9" y2="23" /><line x1="15" y1="20" x2="15" y2="23" />
          <line x1="20" y1="9" x2="23" y2="9" /><line x1="20" y1="14" x2="23" y2="14" />
          <line x1="1" y1="9" x2="4" y2="9" /><line x1="1" y1="14" x2="4" y2="14" />
        </svg>
        <span>Model: <strong>{currentModel}</strong></span>
        <span className={`model-live-dot ${isMock ? 'mock' : 'live'}`} />
        <span className={`live-status-pill ${isMock ? 'mock' : 'live'}`}>
          {isMock ? 'Mock' : 'Live'}
        </span>
      </div>

      {/* Mode & Storage Status Cards */}
      <div className="welcome-status-card">
        <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
          Current Configuration
        </div>

        {/* Operating Mode */}
        <div className="status-row">
          <div className={`status-indicator ${isMock ? 'mock' : 'ok'}`} />
          <div style={{ flex: 1 }}>
            <strong style={{ fontSize: 13, color: 'var(--text-primary)' }}>
              {isMock ? 'MOCK MODE — SIMULATED RESPONSES' : 'REAL API MODE — OPENAI'}
            </strong>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              {isMock
                ? 'Safe for testing. No API key needed and no credits spent.'
                : (oai?.configured ? `Connected to OpenAI (${oai.model})` : 'API key missing in backend/.env')}
            </div>
          </div>
          <button
            className="btn-tiny"
            onClick={() => switchOperatingMode(isMock ? 'real' : 'mock')}
            title="Toggle Operating Mode"
          >
            Switch to {isMock ? 'Real API' : 'Mock'}
          </button>
        </div>

        {/* Database Status */}
        <div className="status-row">
          <div className={`status-indicator ${db?.connected ? 'ok' : 'warn'}`} />
          <div>
            <strong style={{ fontSize: 13, color: 'var(--text-primary)' }}>
              {db?.connected ? 'MongoDB Atlas' : 'In-Memory Preview Mode'}
            </strong>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              {db?.connected
                ? 'Persistent research storage active.'
                : 'Data stored in memory. Add MONGODB_URI to .env for persistent storage.'}
            </div>
          </div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="welcome-actions">
        <button className="btn-primary" onClick={onNewChat}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          New Conversation
        </button>
      </div>
    </div>
  );
}

export function ChatHeader() {
  const { activeConversation, systemStatus } = useApp();
  const [exporting, setExporting] = React.useState(false);

  if (!activeConversation) return null;

  const handleExport = async (format: 'json' | 'csv') => {
    setExporting(true);
    try {
      await exportConversation(activeConversation.threadId, format);
    } finally {
      setExporting(false);
    }
  };

  const isMock = activeConversation.isMock !== undefined ? activeConversation.isMock : true;
  const currentModel = activeConversation.modelConfigured || systemStatus?.openai?.model || 'GPT-5.6 Luna';

  return (
    <div className="chat-header">
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="chat-header-title">{activeConversation.title}</span>
          {isMock && <span className="mock-pill">MOCK DATA</span>}
          {activeConversation.isFrozen && (
            <span className="frozen-pill">🔒 Frozen</span>
          )}
        </div>
        {activeConversation.domain && (
          <div className="chat-header-meta">
            <span>Domain: <strong>{activeConversation.domain}</strong></span>
            <span>· Severity: <strong>{activeConversation.severityLevel}</strong></span>
            {activeConversation.experimentId && <span>· Run: <strong>{activeConversation.experimentId}</strong></span>}
            <span>· Exchanges: <strong>{Math.floor((activeConversation.messages?.length || 0) / 2)} / 5</strong></span>
          </div>
        )}
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        {/* Live Running API Model Badge with Icon */}
        <div className="chat-header-model-badge" title={`Live API model in use: ${currentModel} (${isMock ? 'Mock Simulation' : 'Live OpenAI'})`}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="4" width="16" height="16" rx="2" />
            <rect x="9" y="9" width="6" height="6" />
            <line x1="9" y1="1" x2="9" y2="4" /><line x1="15" y1="1" x2="15" y2="4" />
            <line x1="9" y1="20" x2="9" y2="23" /><line x1="15" y1="20" x2="15" y2="23" />
            <line x1="20" y1="9" x2="23" y2="9" /><line x1="20" y1="14" x2="23" y2="14" />
            <line x1="1" y1="9" x2="4" y2="9" /><line x1="1" y1="14" x2="4" y2="14" />
          </svg>
          <span>{currentModel}</span>
          <span className={`model-live-dot ${isMock ? 'mock' : 'live'}`} />
          <span style={{ fontSize: 10, fontWeight: 700, color: isMock ? 'var(--warning)' : 'var(--success)', textTransform: 'uppercase' }}>
            {isMock ? 'Mock' : 'Live'}
          </span>
        </div>

        <button
          className="btn-header-export"
          onClick={() => handleExport('json')}
          disabled={exporting}
          title="Export this conversation as JSON with research metadata"
        >
          JSON
        </button>
        <button
          className="btn-header-export"
          onClick={() => handleExport('csv')}
          disabled={exporting}
          title="Export this conversation as CSV with research metadata"
        >
          CSV
        </button>
      </div>
    </div>
  );
}
