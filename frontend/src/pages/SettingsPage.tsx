import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { testOpenAI, testMongoDB, exportAll } from '../services/api';
import { MockScenario } from '../types';

export function SettingsPage() {
  const {
    systemStatus,
    operatingMode,
    mockScenario,
    switchOperatingMode,
    changeMockScenario,
    clearTestConversations,
    refreshStatus,
  } = useApp();

  const [testingOpenAI, setTestingOpenAI] = useState(false);
  const [testingMongo, setTestingMongo] = useState(false);
  const [openAIResult, setOpenAIResult] = useState<{ success: boolean; message: string } | null>(null);
  const [mongoResult, setMongoResult] = useState<{ success: boolean; message: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportFilter, setExportFilter] = useState<'all' | 'true' | 'false'>('all');
  const [clearingTest, setClearingTest] = useState(false);

  const handleTestOpenAI = async () => {
    setTestingOpenAI(true);
    setOpenAIResult(null);
    try {
      const result = await testOpenAI();
      setOpenAIResult(result);
      await refreshStatus();
    } catch (err: any) {
      setOpenAIResult({ success: false, message: err?.message || 'Connection failed' });
    } finally {
      setTestingOpenAI(false);
    }
  };

  const handleTestMongo = async () => {
    setTestingMongo(true);
    setMongoResult(null);
    try {
      const result = await testMongoDB();
      setMongoResult(result);
      await refreshStatus();
    } catch (err: any) {
      setMongoResult({ success: false, message: err?.message || 'Connection failed' });
    } finally {
      setTestingMongo(false);
    }
  };

  const handleExportAll = async (format: 'json' | 'csv') => {
    setExporting(true);
    try {
      await exportAll(format, { isMock: exportFilter });
    } catch {
      // silent
    } finally {
      setExporting(false);
    }
  };

  const handleClearTest = async () => {
    if (window.confirm('Are you sure you want to delete all Mock/Test conversations? Real research data will be kept.')) {
      setClearingTest(true);
      await clearTestConversations();
      setClearingTest(false);
    }
  };

  const db = systemStatus?.database;
  const oai = systemStatus?.openai;
  const isMock = operatingMode === 'mock';

  return (
    <div className="settings-page">
      <h1 className="settings-title">Settings & Research Configuration</h1>

      {/* ============================================================== */}
      {/* 1. Operating Mode Selection */}
      {/* ============================================================== */}
      <div className="settings-section">
        <div className="settings-section-title">1. Operating Mode Selection</div>
        <div className="settings-card">
          <div className="mode-toggle-group">
            <button
              className={`mode-toggle-btn ${isMock ? 'active' : ''}`}
              onClick={() => switchOperatingMode('mock')}
            >
              <div className="mode-btn-header">
                <span className="mode-dot mock" />
                <strong>Mode A: Mock Mode (Simulated)</strong>
              </div>
              <div className="mode-btn-desc">
                Generates realistic simulated responses. Zero API credits spent. No OpenAI key required. Safe for initial testing and workflow validation.
              </div>
            </button>

            <button
              className={`mode-toggle-btn ${!isMock ? 'active' : ''}`}
              onClick={() => switchOperatingMode('real')}
            >
              <div className="mode-btn-header">
                <span className="mode-dot real" />
                <strong>Mode B: Real API Mode (OpenAI)</strong>
              </div>
              <div className="mode-btn-desc">
                Connects directly to official OpenAI API. Requires OPENAI_API_KEY in backend/.env.
              </div>
            </button>
          </div>

          {/* Mock Simulation Scenarios (visible in Mock Mode) */}
          {isMock && (
            <div className="simulation-scenario-box">
              <div className="settings-label">Mock Simulation Scenario:</div>
              <div className="scenario-chips">
                {(['success', 'error', 'timeout', 'empty'] as MockScenario[]).map(sc => (
                  <button
                    key={sc}
                    className={`scenario-chip ${mockScenario === sc ? 'active' : ''}`}
                    onClick={() => changeMockScenario(sc)}
                  >
                    {sc === 'success' && '✅ Normal Response'}
                    {sc === 'error' && '⚠️ Rate Limit (429)'}
                    {sc === 'timeout' && '⏱️ Timeout (30s)'}
                    {sc === 'empty' && '⭕ Empty Response'}
                  </button>
                ))}
              </div>
              <div className="settings-note" style={{ marginTop: 4 }}>
                Choose a scenario above to test how the UI and retry logic handle different API conditions without spending credits.
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ============================================================== */}
      {/* 2. Data Export & Test Data Separation */}
      {/* ============================================================== */}
      <div className="settings-section">
        <div className="settings-section-title">2. Data Export & Test Separation</div>
        <div className="settings-card">
          <div className="settings-row">
            <div className="settings-label">Export Filter:</div>
            <div style={{ display: 'flex', gap: 10 }}>
              <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 4 }}>
                <input
                  type="radio"
                  name="exportFilter"
                  checked={exportFilter === 'all'}
                  onChange={() => setExportFilter('all')}
                />
                All Data
              </label>
              <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 4 }}>
                <input
                  type="radio"
                  name="exportFilter"
                  checked={exportFilter === 'false'}
                  onChange={() => setExportFilter('false')}
                />
                Real Research Data Only
              </label>
              <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 4 }}>
                <input
                  type="radio"
                  name="exportFilter"
                  checked={exportFilter === 'true'}
                  onChange={() => setExportFilter('true')}
                />
                Mock / Test Data Only
              </label>
            </div>
          </div>

          <div className="settings-actions">
            <button className="btn-test" onClick={() => handleExportAll('json')} disabled={exporting}>
              Export Selected as JSON
            </button>
            <button className="btn-test" onClick={() => handleExportAll('csv')} disabled={exporting}>
              Export Selected as CSV
            </button>
            <button
              className="btn-test"
              style={{ borderColor: 'var(--error)', color: 'var(--error)' }}
              onClick={handleClearTest}
              disabled={clearingTest}
            >
              {clearingTest ? 'Clearing…' : 'Clear Mock / Test Data'}
            </button>
          </div>
          <div className="settings-note">
            Exports preserve full research metadata, timestamps, exact text, and content hashes. Exports never contain API keys or database connection strings.
          </div>
        </div>
      </div>

      {/* ============================================================== */}
      {/* 3. OpenAI API Configuration */}
      {/* ============================================================== */}
      <div className="settings-section">
        <div className="settings-section-title">3. OpenAI API Configuration</div>
        <div className="settings-card">
          <div className={`settings-status ${oai?.configured ? 'ok' : 'warn'}`}>
            {oai?.configured ? '✅' : 'ℹ️'} {oai?.message || 'Loading…'}
          </div>

          <div className="settings-row">
            <div className="settings-label">Model Identifier</div>
            <div className="settings-value">{oai?.model || 'GPT-5.6 Luna'}</div>
          </div>

          <div className="settings-row">
            <div className="settings-label">How to configure your API key later</div>
            <div className="settings-note">
              1. Open <strong>backend\.env</strong> in Notepad.<br />
              2. Add your key: <code>OPENAI_API_KEY=sk-your-key-here</code><br />
              3. Set <code>APP_MODE=real</code><br />
              4. Restart backend and click "Test Connection" below.<br />
              <br />
              Get an API key at: <strong>https://platform.openai.com/api-keys</strong>
            </div>
          </div>

          {openAIResult && (
            <div className={`settings-status ${openAIResult.success ? 'ok' : 'err'}`}>
              {openAIResult.success ? '✅' : '❌'} {openAIResult.message}
            </div>
          )}

          <div className="settings-actions">
            <button className="btn-test" onClick={handleTestOpenAI} disabled={testingOpenAI}>
              {testingOpenAI ? 'Testing…' : 'Test Connection'}
            </button>
          </div>
        </div>
      </div>

      {/* ============================================================== */}
      {/* 4. MongoDB Atlas Persistent Database */}
      {/* ============================================================== */}
      <div className="settings-section">
        <div className="settings-section-title">4. MongoDB Atlas Database</div>
        <div className="settings-card">
          <div className={`settings-status ${db?.connected ? 'ok' : 'warn'}`}>
            {db?.connected ? '✅' : '⚠️'} {db?.message || 'Loading…'}
          </div>

          <div className="settings-row">
            <div className="settings-label">Current Storage Mode</div>
            <div className="settings-value">
              {db?.mode === 'mongodb' ? 'MongoDB Atlas (Persistent across restarts)' : 'In-Memory Preview Mode (Temporary for testing)'}
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-label">How to connect MongoDB Atlas later</div>
            <div className="settings-note">
              1. Create a free M0 cluster at <strong>https://cloud.mongodb.com</strong>.<br />
              2. Click "Connect" → "Drivers" → copy the connection URI.<br />
              3. Open <strong>backend\.env</strong> and set:<br />
              &nbsp;&nbsp;&nbsp;<code>MONGODB_URI=mongodb+srv://username:password@cluster.mongodb.net/tfm-research</code><br />
              4. Restart backend and click "Test MongoDB Connection" below.
            </div>
          </div>

          {mongoResult && (
            <div className={`settings-status ${mongoResult.success ? 'ok' : 'err'}`}>
              {mongoResult.success ? '✅' : '❌'} {mongoResult.message}
            </div>
          )}

          <div className="settings-actions">
            <button className="btn-test" onClick={handleTestMongo} disabled={testingMongo}>
              {testingMongo ? 'Testing…' : 'Test MongoDB Connection'}
            </button>
          </div>
        </div>
      </div>

      {/* ============================================================== */}
      {/* 5. Research Methodology & Transparency */}
      {/* ============================================================== */}
      <div className="settings-section">
        <div className="settings-section-title">5. Research Methodology & Transparency</div>
        <div className="settings-card">
          <div className="settings-note">
            <strong>• Strict Thread Isolation:</strong> The backend loads ONLY the current conversation's messages when querying the model. No cross-thread memory, embeddings, or shared summaries are ever used.<br /><br />
            <strong>• Content Hashing:</strong> Every prompt and response receives a SHA-256 hash. Hashing verifies integrity against accidental modification; it does not encrypt data.<br /><br />
            <strong>• Security:</strong> Credentials remain in backend environment files only. Do NOT enter real patient identifying information.
          </div>
        </div>
      </div>
    </div>
  );
}
