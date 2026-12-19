import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  fetchAuthSession,
  getCurrentUser,
  signIn as amplifySignIn,
  signOut as amplifySignOut,
} from 'aws-amplify/auth';
import type { CognitoRole } from '../types/api';
import { isCognitoConfigured } from './amplifyConfig';

export interface AuthUser {
  userId: string;
  username: string;
  displayName: string;
  role: CognitoRole;
  shelterId?: string;
  idToken: string | null;
  authMode: 'cognito' | 'demo';
}

const DEMO_USERS: Record<CognitoRole, AuthUser> = {
  volunteer: {
    userId: 'vol-rahul-01',
    username: 'rahul.volunteer@blanketrun.in',
    displayName: 'Rahul Verma',
    role: 'volunteer',
    idToken: 'demo-jwt-volunteer',
    authMode: 'demo',
  },
  shelter: {
    userId: 'shl-mgr-01',
    username: 'rajesh.shl01@blanketrun.in',
    displayName: 'Rajesh Sharma (Kashmere Gate)',
    role: 'shelter',
    shelterId: 'shl-01',
    idToken: 'demo-jwt-shelter',
    authMode: 'demo',
  },
  coordinator: {
    userId: 'coord-ananya-01',
    username: 'ananya.coord@blanketrun.in',
    displayName: 'Ananya Gupta',
    role: 'coordinator',
    idToken: 'demo-jwt-coordinator',
    authMode: 'demo',
  },
};

const STORAGE_KEY = 'blanket_run_demo_role';

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  error: string | null;
  isCognitoConfigured: boolean;
  signInWithCognito: (username: string, password: string) => Promise<void>;
  signInDemo: (role: CognitoRole) => void;
  signOut: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function extractRoleFromGroups(groups: unknown): CognitoRole {
  if (Array.isArray(groups)) {
    if (groups.includes('coordinator')) return 'coordinator';
    if (groups.includes('shelter')) return 'shelter';
    if (groups.includes('volunteer')) return 'volunteer';
  }
  return 'volunteer';
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function restoreSession() {
      try {
        if (isCognitoConfigured) {
          const current = await getCurrentUser();
          const session = await fetchAuthSession();
          const payload = session.tokens?.idToken?.payload;
          const role = extractRoleFromGroups(payload?.['cognito:groups']);
          const shelterId =
            typeof payload?.['custom:shelterId'] === 'string'
              ? payload['custom:shelterId']
              : role === 'shelter'
                ? 'shl-01'
                : undefined;

          if (active) {
            setUser({
              userId: current.userId,
              username: current.username,
              displayName:
                (typeof payload?.name === 'string' && payload.name) ||
                current.username,
              role,
              shelterId,
              idToken: session.tokens?.idToken?.toString() ?? null,
              authMode: 'cognito',
            });
          }
          return;
        }

        const savedRole = localStorage.getItem(STORAGE_KEY) as CognitoRole | null;
        if (savedRole && DEMO_USERS[savedRole] && active) {
          setUser(DEMO_USERS[savedRole]);
        }
      } catch {
        // No active Cognito session
      } finally {
        if (active) setIsLoading(false);
      }
    }

    restoreSession();
    return () => {
      active = false;
    };
  }, []);

  async function signInWithCognito(username: string, password: string) {
    setError(null);
    setIsLoading(true);
    try {
      if (!isCognitoConfigured) {
        // Map demo email or username to role if Cognito pool isn't provisioned yet
        const normalized = username.toLowerCase();
        const role: CognitoRole = normalized.includes('coord')
          ? 'coordinator'
          : normalized.includes('shelter') || normalized.includes('shl')
            ? 'shelter'
            : 'volunteer';
        localStorage.setItem(STORAGE_KEY, role);
        setUser(DEMO_USERS[role]);
        return;
      }

      const result = await amplifySignIn({ username, password });
      if (!result.isSignedIn) {
        throw new Error(`Additional sign-in step required: ${result.nextStep.signInStep}`);
      }
      const current = await getCurrentUser();
      const session = await fetchAuthSession();
      const payload = session.tokens?.idToken?.payload;
      const role = extractRoleFromGroups(payload?.['cognito:groups']);
      const shelterId =
        typeof payload?.['custom:shelterId'] === 'string'
          ? payload['custom:shelterId']
          : role === 'shelter'
            ? 'shl-01'
            : undefined;

      setUser({
        userId: current.userId,
        username: current.username,
        displayName:
          (typeof payload?.name === 'string' && payload.name) ||
          current.username,
        role,
        shelterId,
        idToken: session.tokens?.idToken?.toString() ?? null,
        authMode: 'cognito',
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to sign in with Cognito.'
      );
    } finally {
      setIsLoading(false);
    }
  }

  function signInDemo(role: CognitoRole) {
    setError(null);
    localStorage.setItem(STORAGE_KEY, role);
    setUser(DEMO_USERS[role]);
  }

  async function signOut() {
    setError(null);
    if (isCognitoConfigured && user?.authMode === 'cognito') {
      await amplifySignOut();
    }
    localStorage.removeItem(STORAGE_KEY);
    setUser(null);
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        error,
        isCognitoConfigured,
        signInWithCognito,
        signInDemo,
        signOut,
        clearError: () => setError(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
