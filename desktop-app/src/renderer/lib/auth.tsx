import { useQueryClient } from '@tanstack/react-query';
import { accountScope } from './storage-identity';
import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import * as api from './api';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

type UserInfo = api.AuthResponse['user'];

type AuthContextValue = {
  user: UserInfo | null;
  initialized: boolean;
  usingCachedUser: boolean;
  setUser: React.Dispatch<React.SetStateAction<UserInfo | null>>;
  loginAndSet: (login: string, password: string) => Promise<api.AuthResponse>;
  registerAndSet: (login: string, password: string, name?: string) => Promise<api.AuthResponse>;
  logout: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [user, setUser] = useState<UserInfo | null>(null);
  const [initialized, setInitialized] = useState(false);

  const [usingCachedUser, setUsingCachedUser] = useState(false);

  useEffect(() => {
    if (!initialized || !user?.id || user.must_change_password || !window.electronAPI.localAvailable) return;
    const sync = () => api.syncModelLink();
    sync();
    const renew = window.electronAPI.onModelLinkExpired(sync);
    const reconnect = api.onWebSocketConnect(sync);
    window.addEventListener('online', sync);
    return () => {
      renew();
      reconnect();
      window.removeEventListener('online', sync);
    };
  }, [initialized, user?.id, user?.instance_id, user?.must_change_password]);

  const clearSession = useCallback(() => {
    api.closeWebSocket();
    api.logout();
    client.clear();
    setUsingCachedUser(false);
    setUser(null);
    localStorage.removeItem('chatter_user');
  }, [client]);

  const logoutFn = useCallback(() => {
    if (window.electronAPI.localSession) {
      void api.switchLocal(false).catch(error => toast.error(t(api.storageSwitchError(error))));
      return;
    }
    clearSession();
  }, [clearSession, t]);

  useEffect(() => {
    let disposed = false;

    const restoreSession = async (allowCache: boolean) => {
      if (!api.loadTokens()?.access_token) return;
      const current = api.captureDesktopRequestScope();
      const previous = accountScope();
      try {
        const profile = await api.fetchMe();
        if (disposed || !current()) return;
        setUsingCachedUser(false);
        localStorage.setItem('chatter_user', JSON.stringify(profile));
        if (previous !== accountScope()) client.clear();
        setUser(profile);
        api.initWebSocket();
      } catch (error) {
        // An expired refresh clears its own tokens before rejecting.
        if (disposed || (!current() && (api.loadTokens() || previous !== accountScope()))) return;
        if (error instanceof api.ApiError && (
          error.status === 401 || (error.status === 404 && error.code === 'user_not_found')
        )) {
          clearSession();
          return;
        }
        if (!allowCache) return;
        // Allow offline access, but defer server-backed onboarding until verification.
        try {
          const stored = localStorage.getItem('chatter_user');
          if (stored) {
            setUser(JSON.parse(stored));
            setUsingCachedUser(true);
          }
        } catch { /* Ignore unavailable or invalid cached profiles. */ }
      }
    };

    const initialize = async () => {
      try {
        if (await api.ensureServerSecurityPolicy()) {
          window.location.reload();
          return;
        }
      } catch {
        if (window.electronAPI.localSession) {
          if (!disposed) setInitialized(true);
          return;
        }
        // Keep the saved connection visible so the user can replace it on the auth screen.
      }

      if (disposed) return;
      await restoreSession(!window.electronAPI.localSession);
      if (!disposed) setInitialized(true);
    };

    void initialize();

    const unsubscribeBackendRestored = api.onBackendRestored(() => {
      void restoreSession(false);
    });

    // Close WebSocket on unmount
    return () => {
      disposed = true;
      unsubscribeBackendRestored();
      api.closeWebSocket();
    };
  }, [clearSession, client]);

  // Keep the existing offline user snapshot in sync with explicit settings changes.
  useEffect(() => {
    if (!initialized) return;
    try {
      if (user) localStorage.setItem('chatter_user', JSON.stringify(user));
      else localStorage.removeItem('chatter_user');
    } catch { /* The authenticated session still works without a local cache. */ }
  }, [user, initialized]);

  const loginAndSet = useCallback(async (login: string, password: string) => {
    const res = await api.login(login, password);
    setUsingCachedUser(false);
    setUser(res.user);
    localStorage.setItem('chatter_user', JSON.stringify(res.user));
    // Initialize WebSocket after login
    api.initWebSocket();
    return res;
  }, []);

  const registerAndSet = useCallback(async (login: string, password: string, name?: string) => {
    const res = await api.register(login, password, name);
    setUsingCachedUser(false);
    setUser(res.user);
    localStorage.setItem('chatter_user', JSON.stringify(res.user));
    // Initialize WebSocket after registration
    api.initWebSocket();
    return res;
  }, []);

  return (
    <AuthContext.Provider value={{ user, initialized, usingCachedUser, setUser, loginAndSet, registerAndSet, logout: logoutFn }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
