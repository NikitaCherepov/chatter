import { accountScope } from './lib/storage-identity';
import { Loader } from './components/Loader';
import { RendererRecoveryProvider, useRendererRecovery } from './components/RendererRecovery';
import { AppearanceController } from './components/AppearanceController';
import React, { useEffect, useRef, useState, useMemo, useCallback } from 'react';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { NotificationHost } from './components/NotificationHost';
import { AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { AuthPage } from './pages/AuthPage';
import { ChatPage } from './pages/ChatPage';
import { ForcePasswordChangePage } from './pages/ForcePasswordChangePage';
import { useAuth, AuthProvider } from './lib/auth';
import * as api from './lib/api';
import { getUnseenAnnouncements } from './lib/announcements';
import { lazyView } from './components/LazyView';
import { CustomTitleBar } from './components/CustomTitleBar';
import { getResolvedTheme, THEME_CHANGE_EVENT, type ResolvedTheme } from './lib/theme';
import s from './App.module.scss';

const UpdateModal = lazyView(() => import('./components/UpdateModal').then(m => m.UpdateModal));
const LocalSetup = lazyView(() => import('./components/LocalSetup').then(m => m.default));
const OnboardingModal = lazyView(() => import('./components/OnboardingModal').then(m => m.OnboardingModal));

function PrivateRoute({ children }: { children: React.ReactNode }) {
  const { user, initialized } = useAuth();
  const { t } = useTranslation();

  if (!initialized) {
    return <div className={s.loading}><Loader inline>{t('common.loading')}</Loader></div>;
  }

  if (!user) return <Navigate to="/login" replace />;
  // Force password change after admin reset or recovery via Telegram bot.
  if (user.must_change_password) return <Navigate to="/change-password" replace />;
  return <>{children}</>;
}

function PublicRoute({ children }: { children: React.ReactNode }) {
  const { user, initialized } = useAuth();
  const { t } = useTranslation();

  if (!initialized) {
    return <div className={s.loading}><Loader inline>{t('common.loading')}</Loader></div>;
  }

  return user ? <Navigate to="/chat" replace /> : <>{children}</>;
}

function ChangePasswordRoute() {
  const { user, initialized } = useAuth();
  const { t } = useTranslation();

  if (!initialized) {
    return <div className={s.loading}><Loader inline>{t('common.loading')}</Loader></div>;
  }
  if (!user) return <Navigate to="/login" replace />;
  if (!user.must_change_password) return <Navigate to="/chat" replace />;
  return <ForcePasswordChangePage />;
}

export function App() {
  return <AuthProvider><RendererRecoveryProvider><AppContent /></RendererRecoveryProvider></AuthProvider>;
}
function AppContent() {
  const recovery = useRendererRecovery();
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => getResolvedTheme());

  useEffect(() => {
    const handleThemeChange = (event: Event) => {
      setResolvedTheme((event as CustomEvent<ResolvedTheme>).detail);
    };
    window.addEventListener(THEME_CHANGE_EVENT, handleThemeChange);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, handleThemeChange);
  }, []);

  return (
    <>
      <NativeWidgetSession ready={recovery.ready} />
      {recovery.ready && !recovery.safeMode && <AppearanceController />}
      <div className={s.appShell}>
        <CustomTitleBar />
        <div className={s.appContent}>
          <HashRouter>
            <Routes>
              <Route
                path="/login"
                element={
                  <PublicRoute>
                    <AuthPage />
                  </PublicRoute>
                }
              />
              <Route
                path="/change-password"
                element={<ChangePasswordRoute />}
              />
              <Route
                path="/chat"
                element={
                  <PrivateRoute>
                    {window.electronAPI.localSession
                      ? <LocalSetup><ChatPage /><AnnouncementOverlay /></LocalSetup>
                      : <ChatPage />}
                  </PrivateRoute>
                }
              />
              <Route path="*" element={<Navigate to="/chat" replace />} />
            </Routes>
          </HashRouter>
        </div>
      </div>
      <NotificationHost theme={resolvedTheme} />
      {!window.electronAPI.localSession && <AnnouncementOverlay />}
      <UpdateListener />
    </>
  );
}

// Taskbar and tray windows recover independently. Shared desktop widgets follow the workspace.
function NativeWidgetSession({ ready }: { ready: boolean }) {
  const { user, initialized } = useAuth();
  const scope = user && !user.must_change_password
    ? accountScope(user.id)
    : null;
  useEffect(() => {
    if (initialized && ready) {
      void window.electronAPI?.syncNativeWidgets?.(scope)?.catch(error => console.warn('Widget session sync failed', error));
    }
  }, [initialized, ready, scope]);
  useEffect(() => {
    if (initialized && ready && scope) {
      return api.onRuntimeResourceUpdate(event => {
        void window.electronAPI?.publishNativeWidgetResource?.(event)?.catch(error => console.warn('Widget resource relay failed', error));
      });
    }
  }, [initialized, ready, scope]);
  return null;
}

/** Shows announcements (welcome, feature releases) the user hasn't seen yet.
 *  Only renders when the user is authenticated and initialized. */
function AnnouncementOverlay() {
  const { user, initialized, usingCachedUser } = useAuth();
  const [visible, setVisible] = useState(true);
  const prevUserIdRef = useRef<number | null>(null);

  // Reset visibility when a different user logs in.
  useEffect(() => {
    const userId = user?.id ?? null;
    if (userId !== prevUserIdRef.current) {
      prevUserIdRef.current = userId;
      setVisible(true);
    }
  }, [user?.id]);

  const unseen = useMemo(
    () => (user ? getUnseenAnnouncements(user.ui_settings) : []),
    [user],
  );

  const handleDone = useCallback(
    async (seenIds: string[]) => {
      setVisible(false);
      try {
        const existing = user?.ui_settings?.seen_announcements ?? [];
        const merged = [...new Set([...existing, ...seenIds])];
        await api.setUiSettings({ seen_announcements: merged });
      } catch {
        // If saving fails, show again next time.
      }
    },
    [user],
  );

  if (!initialized || !user || usingCachedUser || unseen.length === 0 || !visible) return null;

  return (
    <AnimatePresence>
      <OnboardingModal
        key="onboarding"
        announcements={unseen}
        onDone={handleDone}
      />
    </AnimatePresence>
  );
}

/** Listens for auto-check updates from main process and shows modal */
function UpdateListener() {
  const [updateInfo, setUpdateInfo] = useState<{
    version: string;
    releaseNotes: string;
    size: number;
    estimatedSize?: number;
  } | null>(null);

  useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api) return;

    return api.onUpdateAvailable((info: any) => {
      setUpdateInfo(info);
    });
  }, []);

  if (!updateInfo) return null;

  return (
    <UpdateModal
      info={updateInfo}
      onClose={() => setUpdateInfo(null)}
    />
  );
}
