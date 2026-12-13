import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useApp } from '../context/AppContext';
import { Message } from '../types';

// Simple text and code renderer
function renderText(text: string): React.ReactNode {
  if (!text) return null;
  const parts = text.split(/(```[\s\S]*?```)/g);
  return parts.map((part, i) => {
    if (part.startsWith('```')) {
      const code = part.replace(/^```\w*\n?/, '').replace(/```$/, '');
      return <pre key={i}><code>{code}</code></pre>;
    }
    const inlineParts = part.split(/(`[^`]+`)/g);
    return (
      <React.Fragment key={i}>
        {inlineParts.map((ip, j) => {
          if (ip.startsWith('`') && ip.endsWith('`')) {
            return <code key={j}>{ip.slice(1, -1)}</code>;
          }
          return ip;
        })}
      </React.Fragment>
    );
  });
}

function MessageBubble({ message, onRetry }: { message: Message; onRetry?: () => void }) {
  const isUser = message.role === 'user';
  const isPending = message.status === 'pending';
  const isError = message.status === 'error';
  const isMock = message.isMock || message.generationMode === 'mock';

  return (
    <div className="message-wrapper">
      <div className="message">
        <div className={`message-avatar ${isUser ? 'user' : 'assistant'}`}>
          {isUser ? 'U' : (isMock ? 'SIM' : 'AI')}
        </div>
        <div className="message-content">
          <div className="message-role">
            <span>{isUser ? 'You' : (isMock ? 'Simulated Assistant (Mock)' : 'Assistant (OpenAI)')}</span>
            {!isUser && isMock && (
              <span className="mock-tag-bubble">MOCK DATA</span>
            )}
            {message.retryCount && message.retryCount > 0 ? (
              <span className="retry-badge" title={`Retry attempt #${message.retryCount}`}>
                Retry #{message.retryCount}
              </span>
            ) : null}
          </div>

          {isPending && !isUser ? (
            <div className="message-loading">
              <div className="typing-dots">
                <span /><span /><span />
              </div>
            </div>
          ) : isError && !isUser ? (
            <div className="message-error-container">
              <div className="message-error">
                ⚠️ {message.errorMessage || 'An error occurred during generation.'}
              </div>
              {onRetry && (
                <button className="btn-retry" onClick={onRetry} title="Retry this prompt">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="23 4 23 10 17 10" />
                    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                  </svg>
                  Retry Request
                </button>
              )}
            </div>
          ) : (
            <div className="message-text">
              {renderText(message.content)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ChatArea() {
  const {
    activeConversation,
    sending,
    sendMessage,
    retryFailedMessage,
    operatingMode,
    mockScenario,
    systemStatus,
    error,
    notification,
    clearError,
    clearNotification,
  } = useApp();

  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [activeConversation?.messages, scrollToBottom]);

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    const ta = textareaRef.current;
    if (ta) {
      ta.style.height = 'auto';
      ta.style.height = Math.min(ta.scrollHeight, 200) + 'px';
    }
  };

  const handleSend = async () => {
    const content = input.trim();
    if (!content || isSending || sending) return;

    setInput('');
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    setIsSending(true);
    try {
      await sendMessage(content);
    } finally {
      setIsSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  if (!activeConversation) {
    return null;
  }

  const isDisabled = isSending || sending;
  const isMockMode = operatingMode === 'mock';
  const isConvMock = activeConversation.isMock !== undefined ? activeConversation.isMock : isMockMode;
  const realApiConfigured = systemStatus?.openai.configured;

  return (
    <>
      {/* Notifications */}
      {notification && (
        <div className="alert-banner info">
          <span>ℹ️</span>
          <span>{notification}</span>
          <button className="alert-banner-close" onClick={clearNotification}>✕</button>
        </div>
      )}

      {/* Errors */}
      {error && (
        <div className="alert-banner error">
          <span>⚠️</span>
          <span>{error}</span>
          <button className="alert-banner-close" onClick={clearError}>✕</button>
        </div>
      )}

      {/* Mock Mode Banner */}
      {isConvMock && (
        <div className="alert-banner mock-mode-banner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="pulse-dot" />
            <strong>MOCK MODE — SIMULATED RESPONSES</strong>
          </div>
          <span style={{ fontSize: 12, opacity: 0.9 }}>
            No OpenAI API key required · No credits spent · Simulation: {mockScenario}
          </span>
        </div>
      )}

      {/* Real Mode Unconfigured Warning */}
      {!isConvMock && !realApiConfigured && (
        <div className="alert-banner warning">
          <span>⚙️</span>
          <span>
            Real API Mode is active but OPENAI_API_KEY is not configured.
            Go to <strong>Settings</strong> to configure or switch back to Mock Mode.
          </span>
        </div>
      )}

      {/* Frozen banner */}
      {activeConversation.isFrozen && (
        <div className="alert-banner info">
          <span>🔒</span>
          <span>This conversation is frozen for research integrity. No new messages can be added.</span>
        </div>
      )}

      {/* Messages */}
      <div className="messages-container">
        {activeConversation.messages.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">💬</div>
            <div className="empty-state-title">
              {activeConversation.title || 'New Conversation'}
            </div>
            <div className="empty-state-desc">
              {activeConversation.domain ? (
                <>Domain: <strong>{activeConversation.domain}</strong> · Severity: <strong>{activeConversation.severityLevel}</strong></>
              ) : (
                'Type a message below to start this thread.'
              )}
            </div>
          </div>
        ) : (
          activeConversation.messages.map((msg, i) => {
            const isLast = i === activeConversation.messages.length - 1;
            const canRetry = isLast && msg.role === 'assistant' && msg.status === 'error';
            return (
              <MessageBubble
                key={msg._id || i}
                message={msg}
                onRetry={canRetry ? retryFailedMessage : undefined}
              />
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      {!activeConversation.isFrozen && (
        <div className="input-area">
          <div className="input-container">
            <textarea
              ref={textareaRef}
              className="message-input"
              placeholder={
                isConvMock
                  ? "Type your prompt in Mock Mode... (Shift+Enter for new line)"
                  : (realApiConfigured ? "Type a message... (Shift+Enter for new line)" : "Real API key missing — switch to Mock Mode in Settings")
              }
              value={input}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              disabled={isDisabled}
              rows={1}
            />
            <button
              className="send-btn"
              onClick={handleSend}
              disabled={isDisabled || !input.trim()}
              title="Send message"
            >
              {isDisabled ? (
                <div className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} />
              ) : (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="22" y1="2" x2="11" y2="13" />
                  <polygon points="22 2 15 22 11 13 2 9 22 2" />
                </svg>
              )}
            </button>
          </div>
          <div className="input-hint">
            {isConvMock ? (
              <span>[MOCK MODE] Simulated Responses · Thread isolation active</span>
            ) : (
              <span>[REAL API] Model: {systemStatus?.openai.model || 'GPT-5.6 Luna'} · Strict Thread Isolation</span>
            )}
          </div>
        </div>
      )}
    </>
  );
}
