import React, { useState } from 'react';
import { loginWithPassword } from '../services/api';

interface LockScreenProps {
  onUnlocked: () => void;
}

export function LockScreen({ onUnlocked }: LockScreenProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || loading) return;

    setLoading(true);
    setError(null);
    try {
      const res = await loginWithPassword(password);
      if (res.authenticated) {
        setPassword('');
        onUnlocked();
      } else {
        setError('Authentication failed. Please try again.');
      }
    } catch (err: any) {
      const msg = err?.response?.data?.error || 'Incorrect password. Access denied.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="lock-screen-container">
      <div className="lock-card">
        <div className="lock-icon-badge" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        </div>

        <h1 className="lock-title">TMM Research Portal</h1>
        <p className="lock-subtitle">
          Authorized access required. Enter the researcher password to unlock the platform and API controls.
        </p>

        {error && (
          <div className="lock-error" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="lock-form">
          <label className="lock-label" htmlFor="tmm-access-password">
            Access Password
          </label>
          <div className="lock-input-group">
            <input
              id="tmm-access-password"
              type={showPassword ? 'text' : 'password'}
              className="lock-input"
              placeholder="Enter access password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
              autoComplete="current-password"
              disabled={loading}
            />
            <button
              type="button"
              className="lock-toggle-btn"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>

          <button
            type="submit"
            className="lock-submit-btn"
            disabled={!password || loading}
          >
            {loading ? 'Verifying…' : 'Unlock Portal'}
          </button>
        </form>
      </div>
    </div>
  );
}
