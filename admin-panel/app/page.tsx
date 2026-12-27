'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AdminShell, type AdminSection } from '../components/AdminShell/AdminShell';
import { LoginScreen } from '../components/LoginScreen/LoginScreen';
import { IntegrationsPage } from '../components/pages/IntegrationsPage/IntegrationsPage';
import { LogsPage } from '../components/pages/LogsPage/LogsPage';
import { ModelsPage } from '../components/pages/ModelsPage/ModelsPage';
import { OverviewPage } from '../components/pages/OverviewPage/OverviewPage';
import { PlaceholderPage } from '../components/pages/PlaceholderPage/PlaceholderPage';
import { SecurityPage } from '../components/pages/SecurityPage/SecurityPage';
import { ServicesPage } from '../components/pages/ServicesPage/ServicesPage';
import { SystemPage } from '../components/pages/SystemPage/SystemPage';
import { StoragePage } from '../components/pages/StoragePage/StoragePage';
import { BackupsPage } from '../components/pages/BackupsPage/BackupsPage';
import type { UsageSelection } from '../components/pages/UserDetailPage/UsagePeriod';
import { UserDetailPage } from '../components/pages/UserDetailPage/UserDetailPage';
import { UsersPage } from '../components/pages/UsersPage/UsersPage';
import { AccessKeysPage } from '../components/pages/AccessKeysPage/AccessKeysPage';
import { McpPage } from '../components/pages/McpPage/McpPage';
import { ModelApiPage } from '../components/pages/ModelApiPage/ModelApiPage';
import { PlanLimitsPage } from '../components/pages/PlanLimitsPage/PlanLimitsPage';
import { SettingsPage } from '../components/pages/SettingsPage/SettingsPage';
import { ThemesPage } from '../components/pages/ThemesPage/ThemesPage';
import { PromptsPage } from '../components/pages/PromptsPage/PromptsPage';
import { api, ApiError } from '../lib/api';
import { readServices, waitForStatus } from '../lib/services/systemService';
import { emptySettings, type Service, type Settings } from '../lib/types';
import { useBackendRestartDrain } from '../lib/hooks/useBackendRestartDrain';
import { ServerUpdateModal } from '../components/pages/SystemPage/ServerUpdateModal/ServerUpdateModal';

const ADMIN_SECTIONS: ReadonlySet<AdminSection> = new Set([
  'overview',
  'users',
  'accessKeys',
  'mcp',
  'modelApi',
  'models',
  'prompts',
  'themes',
  'limits',
  'integrations',
  'services',
  'system',
  'backups',
  'storage',
  'logs',
  'security',
  'settings',
]);

function sectionFromUrl(): AdminSection {
  const value = new URLSearchParams(window.location.search).get('tab');
  return value && ADMIN_SECTIONS.has(value as AdminSection)
    ? (value as AdminSection)
    : 'overview';
}

export default function Home() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [section, setSection] = useState<AdminSection>('overview');
  const [username, setUsername] = useState('admin');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [settings, setSettings] = useState<Settings>(emptySettings);
  const [services, setServices] = useState<Service[]>([]);
  const [telegramToken, setTelegramToken] = useState('');
  const [voiceToken, setVoiceToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [accountState, setAccountState] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [usageSelection, setUsageSelection] = useState<UsageSelection>();
  const pendingSettingsRef = useRef<Record<string, unknown> | null>(null);
  const { t } = useTranslation();

  useEffect(() => {
    const syncUserRoute = () => {
      const match = window.location.pathname.match(/^\/users\/(\d+)\/?$/);
      const userId = match ? Number.parseInt(match[1], 10) : null;
      setUsageSelection(undefined);
      setSelectedUserId(userId && userId > 0 ? userId : null);
      setSection(userId ? 'users' : sectionFromUrl());
    };
    syncUserRoute();
    window.addEventListener('popstate', syncUserRoute);
    return () => window.removeEventListener('popstate', syncUserRoute);
  }, []);

  const refreshServices = useCallback(async (signal?: AbortSignal) => {
    const result = await readServices(signal);
    setServices(result);
    return result;
  }, []);

  const loadData = useCallback(async (signal?: AbortSignal) => {
    const [loadedSettings, status, session] = await Promise.all([
      api<Settings>('/api/settings', { signal }),
      refreshServices(signal),
      api<{ username: string }>('/api/session', { signal }),
    ]);
    const isRunning = (serviceName: string) =>
      status.some((service) => service.service === serviceName && service.state === 'running');
    setSettings({
      ...emptySettings,
      ...loadedSettings,
      telegramEnabled: isRunning('telegram-bot'),
      notesEnabled: isRunning('webapp-notes'),
    });
    setUsername(session.username);
  }, [refreshServices]);

  const applySettings = useCallback(async () => {
    const payload = pendingSettingsRef.current;
    if (!payload) throw new Error('settings_payload_missing');
    setSaving(true);
    setSaveState(t('common.savingSettings'));
    try {
      await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      pendingSettingsRef.current = null;
      setTelegramToken('');
      setVoiceToken('');
      setSaveState(t('common.settingsApplied'));
      try {
        await waitForStatus(async signal => { await loadData(signal); return true; }, AbortSignal.timeout(30_000));
      } catch {
        setSaveState(t('common.settingsAppliedRefreshPending'));
      }
    } finally {
      setSaving(false);
    }
  }, [loadData, t]);

  const settingsRestart = useBackendRestartDrain({
    apply: applySettings,
    closeOnSuccess: true,
    onError: (message) => setSaveState(`${t('common.error')}: ${message}`),
  });

  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | undefined;
    const checkSession = (attempt = 0) => {
      api<{ authenticated: boolean; username: string }>('/api/session')
        .then(async (session) => {
          if (cancelled) return;
          setAuthenticated(true);
          setUsername(session.username);
          await loadData();
        })
        .catch(error => {
          if (cancelled) return;
          if (error instanceof ApiError && error.status === 401) {
            setAuthenticated(false);
            return;
          }
          if (attempt < 15) retryTimer = window.setTimeout(() => checkSession(attempt + 1), 2000);
          else setAuthenticated(false);
        });
    };
    checkSession();
    return () => {
      cancelled = true;
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [loadData]);

  async function login(event: FormEvent) {
    event.preventDefault();
    setLoginError('');
    try {
      await api('/api/login', {
        method: 'POST',
        body: JSON.stringify({ username, password: loginPassword }),
      });
      setLoginPassword('');
      setAuthenticated(true);
      await loadData();
    } catch (error) {
      setLoginError(
        error instanceof Error && error.message === 'invalid_credentials'
          ? t('login.invalidCredentials')
          : String(error),
      );
    }
  }

  async function logout() {
    await api('/api/logout', { method: 'POST', body: '{}' }).catch(() => undefined);
    setAuthenticated(false);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (section === 'models') {
      setSaving(true);
      setSaveState(t('common.saving'));
      try {
        const result = await api<Partial<Settings>>('/api/model-settings', { method: 'PUT', body: JSON.stringify({
          proModels: settings.proModels, liteModels: settings.liteModels,
          manualModels: settings.manualModels, visionModel: settings.visionModel, billingDrafts: settings.billingDrafts,
        }) });
        setSettings(current => ({ ...current, ...result, billingDrafts: undefined }));
        if (settings.billingDrafts?.length) window.dispatchEvent(new Event('chatter:model-settings-changed'));
        setSaveState(t('common.settingsApplied'));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setSaveState(message.includes('stale_billing_draft') ? t('assistant.stale') : `${t('common.error')}: ${message}`);
      }
      finally { setSaving(false); }
      return;
    }
    pendingSettingsRef.current = { ...settings, billingDrafts: undefined, telegramToken, voiceToken };
    await settingsRestart.show();
  }

  async function changeAccount(event: FormEvent) {
    event.preventDefault();
    setAccountState(t('common.saving'));
    try {
      await api('/api/account', {
        method: 'PUT',
        body: JSON.stringify({ username, currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setAccountState(t('common.changedRelogin'));
      setTimeout(() => setAuthenticated(false), 700);
    } catch (error) {
      setAccountState(`${t('common.error')}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (authenticated === null)
    return (
      <main className="loadingScreen">
        <div className="loader" />
      </main>
    );

  if (!authenticated) {
    return (
      <LoginScreen
        username={username}
        password={loginPassword}
        error={loginError}
        onUsernameChange={setUsername}
        onPasswordChange={setLoginPassword}
        onSubmit={login}
      />
    );
  }

  const sharedSettingsProps = { settings, setSettings, saving, saveState, onSave: save };

  function navigateSection(nextSection: AdminSection) {
    const url = new URL('/', window.location.origin);
    url.searchParams.set('tab', nextSection);
    window.history.pushState({}, '', `${url.pathname}${url.search}`);
    setSelectedUserId(null);
    setSection(nextSection);
  }

  function openUser(userId: number) {
    window.history.pushState({}, '', `/users/${userId}`);
    setUsageSelection(undefined);
    setSelectedUserId(userId);
    setSection('users');
  }

  function closeUser() {
    window.history.pushState({}, '', '/?tab=users');
    setSelectedUserId(null);
    setSection('users');
  }

  return (
    <>
    <AdminShell
      section={section}
      selectedUserId={selectedUserId}
      selectedUsage={selectedUserId ? usageSelection : undefined}
      username={username}
      services={services}
      settings={settings}
      saving={saving}
      onSectionChange={navigateSection}
      onLogout={logout}
      onInsertModelChanges={update => {
        setSettings(update);
        setSaveState(t('assistant.inserted'));
        if (section !== 'models') navigateSection('models');
      }}
    >
      {section === 'overview' && (
        <OverviewPage
          services={services}
          settings={settings}
          onRefresh={loadData}
          refreshServices={refreshServices}
          onServiceChanged={patch => setSettings(current => ({ ...current, ...patch }))}
          onNavigate={navigateSection}
        />
      )}
      {section === 'models' && <ModelsPage {...sharedSettingsProps} />}
      {section === 'integrations' && (
        <IntegrationsPage {...sharedSettingsProps} onNavigate={navigateSection} />
      )}
      {section === 'services' && (
        <ServicesPage
          {...sharedSettingsProps}
          services={services}
          telegramToken={telegramToken}
          voiceToken={voiceToken}
          onTelegramTokenChange={setTelegramToken}
          onVoiceTokenChange={setVoiceToken}
        />
      )}
      {section === 'users' && selectedUserId && <UserDetailPage key={selectedUserId} userId={selectedUserId} onBack={closeUser} selection={usageSelection} onSelect={setUsageSelection} />}
      {section === 'users' && !selectedUserId && <UsersPage onSelectUser={openUser} />}
      {section === 'accessKeys' && <AccessKeysPage />}
      {section === 'mcp' && <McpPage />}
      {section === 'modelApi' && <ModelApiPage />}
      {section === 'limits' && <PlanLimitsPage />}
      {section === 'system' && <SystemPage />}
      {section === 'backups' && <BackupsPage />}
      {section === 'storage' && <StoragePage />}
      {section === 'logs' && <LogsPage />}
      {section === 'security' && (
        <SecurityPage
          username={username}
          currentPassword={currentPassword}
          newPassword={newPassword}
          state={accountState}
          onUsernameChange={setUsername}
          onCurrentPasswordChange={setCurrentPassword}
          onNewPasswordChange={setNewPassword}
          onSubmit={changeAccount}
        />
      )}
      {section === 'settings' && <SettingsPage />}
      {section === 'prompts' && <PromptsPage />}
      {section === 'themes' && <ThemesPage />}
    </AdminShell>
    {settingsRestart.open && (
      <ServerUpdateModal
        mode="configuration"
        changelog={{}}
        rebuiltFromSameCommit={false}
        updating={settingsRestart.phase === 'applying'}
        operationStatus="idle"
        operationMessage=""
        drainPhase={settingsRestart.phase}
        drain={settingsRestart.drain}
        applyError={settingsRestart.error}
        onCancel={settingsRestart.cancel}
        onRetry={settingsRestart.retry}
        onSoftUpdate={settingsRestart.soft}
        onForceUpdate={settingsRestart.force}
      />
    )}
    </>
  );
}
