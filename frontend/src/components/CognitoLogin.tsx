import React, { useState } from 'react';
import { Flame, HeartHandshake, Home, Lock, ShieldCheck, Truck } from 'lucide-react';
import type { CognitoRole } from '../types/api';
import { useAuth } from '../auth/AuthContext';

export function CognitoLogin() {
  const { signInWithCognito, signInDemo, error, isLoading, isCognitoConfigured, clearError } =
    useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showCognitoForm, setShowCognitoForm] = useState(isCognitoConfigured);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!username.trim() || !password.trim()) return;
    await signInWithCognito(username.trim(), password);
  }

  const demoRoles: {
    role: CognitoRole;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
  }[] = [
    {
      role: 'volunteer',
      title: 'Volunteer',
      subtitle: 'Map, available bundles & claims',
      icon: <Truck size={18} />,
    },
    {
      role: 'shelter',
      title: 'Shelter Manager',
      subtitle: 'Kashmere Gate Rain Basera',
      icon: <Home size={18} />,
    },
    {
      role: 'coordinator',
      title: 'Coordinator',
      subtitle: 'Live stock, requests & claims',
      icon: <HeartHandshake size={18} />,
    },
  ];

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <div className="brand-badge">
            <Flame size={22} />
          </div>
          <div>
            <h1>Blanket Run</h1>
            <p className="brand-sub">Delhi NCR Winter Relief Logistics</p>
          </div>
        </div>

        <div className="cognito-pill">
          <ShieldCheck size={14} />
          <span>
            {isCognitoConfigured
              ? 'Amazon Cognito User Pool Connected'
              : 'Cognito RBAC Demo Mode (Mock OpenAPI)'}
          </span>
        </div>

        <div className="demo-role-grid">
          {demoRoles.map((item) => (
            <button
              key={item.role}
              type="button"
              className="demo-role-btn"
              onClick={() => signInDemo(item.role)}
            >
              <span className="demo-role-icon">{item.icon}</span>
              <span className="demo-role-text">
                <strong>{item.title}</strong>
                <small>{item.subtitle}</small>
              </span>
            </button>
          ))}
        </div>

        {!isCognitoConfigured && !showCognitoForm ? (
          <button
            type="button"
            className="btn-ghost btn-sm btn-full"
            onClick={() => setShowCognitoForm(true)}
          >
            <Lock size={14} />
            <span>Have a Cognito account? Sign in with password</span>
          </button>
        ) : (
          <>
            <div className="divider">
              <span>or sign in with Amazon Cognito</span>
            </div>

            <form className="login-form" onSubmit={handleSubmit}>
              <label className="field">
                <span>Email or Cognito Username</span>
                <input
                  type="text"
                  placeholder="rahul.volunteer@blanketrun.in"
                  value={username}
                  onChange={(e) => {
                    clearError();
                    setUsername(e.target.value);
                  }}
                  autoComplete="username"
                  required
                />
              </label>

              <label className="field">
                <span>Password</span>
                <input
                  type="password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => {
                    clearError();
                    setPassword(e.target.value);
                  }}
                  autoComplete="current-password"
                  required
                />
              </label>

              {error && <div className="form-error">{error}</div>}

              <button type="submit" className="btn-primary btn-full" disabled={isLoading}>
                <Lock size={16} />
                <span>{isLoading ? 'Signing in…' : 'Sign in with Cognito'}</span>
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
