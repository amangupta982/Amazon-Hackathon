import { useMemo } from 'react';
import { Flame, LogOut } from 'lucide-react';
import { createApiClient } from './api/client';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { CognitoLogin } from './components/CognitoLogin';
import { CoordinatorView } from './components/CoordinatorView';
import { ShelterView } from './components/ShelterView';
import { VolunteerView } from './components/VolunteerView';
import type { CognitoRole } from './types/api';

function AppShell() {
  const { user, isLoading, signOut, signInDemo } = useAuth();

  const api = useMemo(() => {
    if (!user) return null;
    return createApiClient(
      {
        userId: user.userId,
        role: user.role,
        shelterId: user.shelterId,
      },
      user.idToken
    );
  }, [user]);

  if (isLoading) {
    return (
      <div className="loading-screen">
        <Flame size={28} />
        <p>Warming up Blanket Run…</p>
      </div>
    );
  }

  if (!user || !api) {
    return <CognitoLogin />;
  }

  const roleLabels: Record<CognitoRole, string> = {
    volunteer: 'Volunteer',
    shelter: 'Shelter',
    coordinator: 'Coordinator',
  };

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="top-bar-left">
          <span className="brand-badge-sm">
            <Flame size={17} />
          </span>
          <div>
            <span className="top-title">Blanket Run</span>
            <span className="top-sub">Delhi NCR · {user.displayName}</span>
          </div>
        </div>

        <div className="top-bar-right">
          {user.authMode === 'demo' ? (
            <select
              aria-label="Switch demo role"
              className="role-switcher"
              value={user.role}
              onChange={(e) => signInDemo(e.target.value as CognitoRole)}
            >
              <option value="volunteer">Role: Volunteer</option>
              <option value="shelter">Role: Shelter</option>
              <option value="coordinator">Role: Coordinator</option>
            </select>
          ) : (
            <span className="pill pill-pine">{roleLabels[user.role]}</span>
          )}

          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={signOut}
            aria-label="Sign out"
          >
            <LogOut size={15} />
            <span className="hide-xs">Sign out</span>
          </button>
        </div>
      </header>

      <main className="main-content">
        {user.role === 'volunteer' && <VolunteerView api={api} />}
        {user.role === 'shelter' && (
          <ShelterView api={api} shelterId={user.shelterId ?? 'shl-01'} />
        )}
        {user.role === 'coordinator' && <CoordinatorView api={api} />}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}
