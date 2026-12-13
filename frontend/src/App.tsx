import React, { useState } from 'react';
import './App.css';
import { AppProvider, useApp } from './context/AppContext';
import { Sidebar } from './components/Sidebar';
import { ChatArea } from './components/ChatArea';
import { WelcomeScreen, ChatHeader } from './components/WelcomeScreen';
import { SettingsPage } from './pages/SettingsPage';

type Page = 'chat' | 'settings';

function AppContent() {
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
      <Sidebar onNavigate={handleNavigate} currentPage={currentPage} />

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
  return (
    <AppProvider>
      <AppContent />
    </AppProvider>
  );
}

export default App;

