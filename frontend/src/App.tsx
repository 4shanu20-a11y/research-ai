import React, { useEffect, useState } from 'react';
import './App.css';
import { AppProvider, useApp } from './context/AppContext';
import { Sidebar } from './components/Sidebar';
import { ChatArea } from './components/ChatArea';
import { WelcomeScreen, ChatHeader } from './components/WelcomeScreen';
import { SettingsPage } from './pages/SettingsPage';
import { LockScreen } from './components/LockScreen';
import { getAuthStatus, logoutAccess } from './services/api';

type Page = 'chat' | 'settings';

interface AppContentProps {
  lockEnabled: boolean;
  onLock: () => void;
}

function AppContent({ lockEnabled, onLock }: AppContentProps) {
  const { activeConversation, newConversation } = useApp();
  const [currentPage, setCurrentPage] = useState<Page>('chat');

  const handleNewChat = async () => {
    setCurrentPage('chat');
    await newConversation();
  };

  const handleNavigate = (page: Page) => {
    setCurrentPage(page);
  };

  const showChat = currentPage === 'chat';

  return (
    <div className="app-layout">
      <Sidebar
        onNavigate={handleNavigate}
        currentPage={currentPage}
        lockEnabled={lockEnabled}
        onLock={onLock}
      />

      <div className="main-content">
        {showChat ? (
          <>
            {activeConversation ? (
              <>
                <ChatHeader />
                <ChatArea />
              </>
            ) : (
              <WelcomeScreen onNewChat={handleNewChat} />
            )}
          </>
        ) : (
          <SettingsPage />
        )}
      </div>
    </div>
  );
}

function App() {
  const [checking, setChecking] = useState(true);
  const [lockEnabled, setLockEnabled] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);

  useEffect(() => {
    let active = true;
    getAuthStatus()
      .then((status) => {
        if (!active) return;
        setLockEnabled(Boolean(status.lockEnabled));
        setAuthenticated(!status.lockEnabled || Boolean(status.authenticated));
      })
      .catch(() => {
        if (!active) return;
        // Fail closed on network/auth status errors so protected UI is never exposed
        setLockEnabled(true);
        setAuthenticated(false);
      })
      .finally(() => {
        if (active) setChecking(false);
      });

    const handleAuthRequired = () => {
      setLockEnabled(true);
      setAuthenticated(false);
    };
    window.addEventListener('tmm:auth-required', handleAuthRequired);

    return () => {
      active = false;
      window.removeEventListener('tmm:auth-required', handleAuthRequired);
    };
  }, []);

  const handleLock = async () => {
    try {
      await logoutAccess();
    } catch {
      // Ignore logout network error and still lock locally
    }
    setAuthenticated(false);
  };

  if (checking) {
    return (
      <div className="lock-screen-container">
        <div className="lock-loading">
          <div className="spinner" />
          <span>Checking access…</span>
        </div>
      </div>
    );
  }

  if (lockEnabled && !authenticated) {
    return (
      <LockScreen
        onUnlocked={() => {
          setAuthenticated(true);
        }}
      />
    );
  }

  return (
    <AppProvider>
      <AppContent lockEnabled={lockEnabled} onLock={handleLock} />
    </AppProvider>
  );
}

export default App;

