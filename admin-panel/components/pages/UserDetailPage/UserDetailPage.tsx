'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/formatDate';
import { UsagePeriod, type UsagePeriodProps } from './UsagePeriod';
import { McpUserCard } from '../McpPage/McpUserCard';
import { Card } from '../../ui/Card/Card';
import { Select } from '../../ui/Select/Select';
import { PlanDurationModal, type PlanDuration, type UserPlan } from './PlanDurationModal/PlanDurationModal';
import styles from './UserDetailPage.module.css';

type Identity = {
  provider: string;
  provider_subject: string;
  username: string | null;
  created_at: string | null;
  updated_at: string | null;
};

type UserDetail = {
  id: number;
  name: string | null;
  role: 'user' | 'admin';
  is_admin: boolean;
  status: string;
  plan: string;
  language: string | null;
  created_at: string | null;
  daily_message_count: number;
  weekly_tokens_used: number;
  weekly_tokens_quota: number;
  weekly_window_started_at: number;
  weekly_cost_used: number;
  weekly_cost_quota: number;
  weekly_cost_quota_limit: number;
  billing_mode: 'tokens' | 'budget';
  total_web_search_count: number;
  total_web_reader_count: number;
  total_image_gen_count: number;
  /** Monthly quota period state — the single source of truth for external-service limits. */
  quota: {
    period: { starts_at: number; ends_at: number };
    web_search: { used: number; limit: number };
    web_reader: { used: number; limit: number };
    image_gen: { used: number; limit: number };
  } | null;
  total_message_length: number;
  preferred_model: string | null;
  reasoning_level: string | null;
  max_context_tokens_limit: number;
  max_context_tokens: number;
  attachment_max_tokens: number;
  chats_count: number;
  ban: { reason: string; banned_at: string; banned_by: number | null } | null;
  subscription: { plan: string; started_at: string; ends_at: string | null } | null;
  last_server_access_key: { id: number; name: string; key_prefix: string; last_used_at: string; revoked_at: string | null } | null;
  identities: Identity[];
  messages: { total: number; user: number; assistant: number; last_message_at: string | null };
  desktop: { online: boolean; connected_at: number | null; last_activity_at: number | null };
};

function formatNumber(value: number, locale: string) {
  return new Intl.NumberFormat(locale).format(Number(value) || 0);
}

function identityValue(identity: Identity) {
  const username = identity.username
    ? identity.provider === 'telegram' && !identity.username.startsWith('@')
      ? `@${identity.username}`
      : identity.username
    : '';
  return [username, identity.provider_subject].filter(Boolean).join(' · ');
}

export function UserDetailPage({ isOwner, userId, onBack, ...period }: UsagePeriodProps & { isOwner?: boolean; userId: number; onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const [user, setUser] = useState<UserDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionState, setActionState] = useState('');
  const [banReason, setBanReason] = useState('');
  const [pendingPlan, setPendingPlan] = useState<UserPlan | null>(null);
  const [planSaving, setPlanSaving] = useState(false);

  const loadUser = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const response = await api<{ user: UserDetail }>(`/api/users/${userId}`);
      setUser(response.user);
      setError('');
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadUser();
    const timer = window.setInterval(() => void loadUser(true), 10_000);
    const reloadHandler = () => void loadUser(true);
    window.addEventListener('user-detail-reload', reloadHandler);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('user-detail-reload', reloadHandler);
    };
  }, [loadUser]);

  const connections = useMemo(() => {
    if (!user) return [];
    const password = user.identities.find(identity => identity.provider === 'password');
    const telegram = user.identities.find(identity => identity.provider === 'telegram');
    const extra = user.identities.filter(identity => !['password', 'telegram'].includes(identity.provider));
    return [
      {
        name: 'Desktop',
        linked: Boolean(password),
        value: password ? identityValue(password) : t('users.detail.noAccount'),
        state: user.desktop.online ? t('users.detail.onlineNow') : password ? t('users.detail.notConnected') : t('users.detail.notBound'),
        online: user.desktop.online,
        updated: user.desktop.online ? formatDateTime(user.desktop.last_activity_at, locale) : password ? formatDateTime(password.updated_at, locale) : '—',
      },
      {
        name: 'Telegram',
        linked: Boolean(telegram),
        value: telegram ? identityValue(telegram) : t('users.detail.telegramNotBound'),
        state: telegram ? t('users.detail.bound') : t('users.detail.notBound'),
        online: null,
        updated: telegram ? formatDateTime(telegram.updated_at, locale) : '—',
      },
      ...extra.map(identity => ({
        name: identity.provider,
        linked: true,
        value: identityValue(identity),
        state: t('users.detail.bound'),
        online: null,
        updated: formatDateTime(identity.updated_at, locale),
      })),
    ];
  }, [locale, t, user]);

  async function changeRole(role: 'user' | 'admin') {
    if (!user || role === user.role) return;
    setActionState(t('users.detail.actions.savingRole'));
    try {
      await api(`/api/users/${user.id}/role`, { method: 'PUT', body: JSON.stringify({ role }) });
      setActionState(t('users.detail.actions.roleSaved'));
      await loadUser(true);
    } catch (roleError) {
      setActionState(t('users.detail.actions.error', { error: roleError instanceof Error ? roleError.message : String(roleError) }));
    }
  }

  async function changeStatus(status: 'none' | 'approved' | 'disapproved') {
    if (!user || status === user.status) return;
    setActionState(t('users.detail.actions.savingStatus'));
    try {
      await api(`/api/users/${user.id}/status`, { method: 'PUT', body: JSON.stringify({ status }) });
      setActionState(t('users.detail.actions.statusSaved'));
      await loadUser(true);
    } catch (statusError) {
      setActionState(t('users.detail.actions.error', { error: statusError instanceof Error ? statusError.message : String(statusError) }));
    }
  }

  async function changePlan(plan: UserPlan, duration: PlanDuration) {
    if (!user) return;
    setPlanSaving(true);
    setActionState(t('users.detail.actions.savingPlan'));
    try {
      await api(`/api/users/${user.id}/plan`, { method: 'PUT', body: JSON.stringify({ plan, duration }) });
      setActionState(t('users.detail.actions.planSaved'));
      setPendingPlan(null);
      await loadUser(true);
    } catch (planError) {
      setActionState(t('users.detail.actions.error', { error: planError instanceof Error ? planError.message : String(planError) }));
    } finally {
      setPlanSaving(false);
    }
  }

  async function toggleBan() {
    if (!user) return;
    const unban = user.status === 'banned';
    setActionState(unban ? t('users.detail.actions.unbanInProgress') : t('users.detail.actions.banInProgress'));
    try {
      await api(`/api/users/${user.id}/ban`, unban
        ? { method: 'DELETE' }
        : { method: 'POST', body: JSON.stringify({ reason: banReason }) });
      setBanReason('');
      setActionState(unban ? t('users.detail.actions.userUnbanned') : t('users.detail.actions.userBanned'));
      await loadUser(true);
    } catch (banError) {
      setActionState(t('users.detail.actions.error', { error: banError instanceof Error ? banError.message : String(banError) }));
    }
  }

  async function deleteUser() {
    if (!user) return;
    if (!window.confirm(t('users.detail.actions.deleteUserConfirm'))) return;
    setActionState(t('users.detail.actions.deletingUser'));
    try {
      await api(`/api/users/${user.id}`, { method: 'DELETE' });
      onBack();
    } catch (deleteError) {
      const msg = deleteError instanceof Error ? deleteError.message : String(deleteError);
      if (msg.includes('cannot_delete_admin')) {
        setActionState(t('users.detail.actions.cannotDeleteAdmin'));
      } else {
        setActionState(t('users.detail.actions.error', { error: msg }));
      }
    }
  }

  async function generatePassword() {
    if (!user) return;
    const hasPassword = user.identities?.some((i: any) => i.provider === 'password');
    if (!hasPassword) {
      setActionState(t('users.detail.actions.noPasswordIdentity'));
      return;
    }
    if (!window.confirm(t('users.detail.actions.generatePasswordConfirm'))) return;
    setActionState(t('users.detail.actions.generatingPassword'));
    try {
      const res = await api<{ new_password: string }>(`/api/users/${user.id}/generate-password`, { method: 'POST' });
      alert(t('users.detail.actions.passwordGenerated', { password: res.new_password }));
      // Don't leave a lingering "success" message — clear it after the action
      // so the admin doesn't think it's still running when they do something else.
      setActionState('');
      await loadUser(true);
    } catch (genError) {
      setActionState(t('users.detail.actions.error', { error: genError instanceof Error ? genError.message : String(genError) }));
    }
  }

  if (loading && !user) return <div className={styles.loading}>{t('users.detail.loading')}</div>;
  if (!user) return <div className={styles.loading}>{t('users.detail.loadError', { error })}</div>;

  const usesBudget = user.billing_mode === 'budget';
  const activeQuotaUsed = usesBudget ? user.weekly_cost_used : user.weekly_tokens_used;
  const activeQuotaLimit = usesBudget ? user.weekly_cost_quota : user.weekly_tokens_quota;
  const weeklyPercent = activeQuotaLimit > 0
    ? Math.min(100, Math.round((activeQuotaUsed || 0) / activeQuotaLimit * 100))
    : 0;
  const weeklyResetsAt = user.weekly_window_started_at
    ? formatDateTime(new Date((user.weekly_window_started_at + 7 * 24 * 60 * 60) * 1000).toISOString(), locale)
    : '—';

  const monthlyServices = [
    {
      label: t('users.detail.usage.stats.searchMonth'),
      used: user.quota?.web_search.used ?? 0,
      limit: user.quota?.web_search.limit ?? 0,
      totalLabel: t('users.detail.usage.stats.searchTotal'),
      total: user.total_web_search_count,
    },
    {
      label: t('users.detail.usage.stats.webReaderMonth'),
      used: user.quota?.web_reader.used ?? 0,
      limit: user.quota?.web_reader.limit ?? 0,
      totalLabel: t('users.detail.usage.stats.webReaderTotal'),
      total: user.total_web_reader_count,
    },
    {
      label: t('users.detail.usage.stats.imagesMonth'),
      used: user.quota?.image_gen.used ?? 0,
      limit: user.quota?.image_gen.limit ?? 0,
      totalLabel: t('users.detail.usage.stats.imagesTotal'),
      total: user.total_image_gen_count,
    },
  ];

  const activityStats = [
    [t('users.detail.usage.stats.messages'), formatNumber(user.messages.total, i18n.language)],
    [t('users.detail.usage.stats.userRequests'), formatNumber(user.messages.user, i18n.language)],
    [t('users.detail.usage.stats.assistantResponses'), formatNumber(user.messages.assistant, i18n.language)],
    [t('users.detail.usage.stats.chats'), formatNumber(user.chats_count, i18n.language)],
    [t('users.detail.usage.stats.messageLength'), formatNumber(user.total_message_length, i18n.language)],
    [t('users.detail.usage.stats.lastMessage'), formatDateTime(user.messages.last_message_at, locale)],
  ];

  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        <button type="button" className="buttonSecondary" onClick={onBack}>{t('users.detail.back')}</button>
        <button type="button" className="buttonSecondary" onClick={() => void loadUser()} disabled={loading}>{t('users.detail.refresh')}</button>
      </div>

      <Card
        title={user.name || t('users.list.userDefaultName', { id: user.id })}
        description={t('users.detail.description', { id: user.id, created: formatDateTime(user.created_at, locale) })}
        aside={<span className={user.desktop.online ? styles.online : styles.offline}>{user.desktop.online ? t('users.detail.desktopOnline') : t('users.detail.desktopOffline')}</span>}
      >
        <div className={styles.accountGrid}>
          <div>
            <span>{t('users.detail.roleLabel')}</span>
            <Select
              value={user.role} disabled={isOwner}
              onChange={(value) => void changeRole(value as 'user' | 'admin')}
              options={[
                { value: 'user', label: t('users.detail.roleUser') },
                { value: 'admin', label: t('users.detail.roleAdmin') },
              ]}
            />
          </div>
          <div>
            <span>{t('users.detail.statusLabel')}</span>
            <Select
              value={user.status}
              disabled={isOwner || user.status === 'banned'}
              onChange={(value) => void changeStatus(value as 'none' | 'approved' | 'disapproved')}
              options={[
                { value: 'none', label: t('users.list.status.none') },
                { value: 'approved', label: t('users.list.status.approved') },
                { value: 'disapproved', label: t('users.list.status.disapproved') },
                ...(user.status === 'banned' ? [{ value: 'banned', label: t('users.list.status.banned') }] : []),
              ]}
            />
          </div>
          <div>
            <span>{t('users.detail.planLabel')}</span>
            <Select
              value={user.plan}
              onChange={(value) => setPendingPlan(value as UserPlan)}
              options={[
                { value: 'free', label: 'Free' },
                { value: 'standart', label: 'Standard' },
                { value: 'pro', label: 'Pro' },
              ]}
            />
            <small>{user.subscription?.ends_at ? t('users.detail.planUntil', { date: formatDateTime(user.subscription.ends_at, locale) }) : t('users.detail.planForever')}</small>
            <button type="button" className={styles.durationButton} onClick={() => setPendingPlan(user.plan as UserPlan)}>{t('users.detail.changeDuration')}</button>
          </div>
          <div><span>{t('users.detail.languageLabel')}</span><strong>{user.language || t('users.detail.languageNotSet')}</strong></div>
          <div><span>{t('users.detail.preferredModelLabel')}</span><strong>{user.preferred_model || t('users.detail.preferredModelAuto')}</strong></div>
          <div><span>{t('users.detail.reasoningLabel')}</span><strong>{user.reasoning_level || t('users.detail.reasoningDefault')}</strong></div>
          <div><span>{t('users.detail.lastDesktopKey')}</span><strong>{user.last_server_access_key ? `${user.last_server_access_key.name} · ${user.last_server_access_key.key_prefix}` : t('users.detail.desktopKeyNotUsed')}</strong><small>{user.last_server_access_key ? formatDateTime(user.last_server_access_key.last_used_at, locale) : '—'}</small></div>
        </div>
        <div className={styles.banBar}>
          <div><strong>{user.status === 'banned' ? t('users.detail.ban.banned') : t('users.detail.ban.blockAccount')}</strong><span>{user.ban?.reason || t('users.detail.ban.banHint')}</span></div>
          {user.status !== 'banned' && <input value={banReason} onChange={event => setBanReason(event.target.value)} placeholder={t('users.detail.ban.reasonPlaceholder')} disabled={user.role === 'admin'} />}
          <button type="button" className={styles.dangerButton} onClick={() => void toggleBan()} disabled={user.role === 'admin'}>{user.status === 'banned' ? t('users.detail.ban.unban') : t('users.detail.ban.ban')}</button>
        </div>
        <div className={styles.banBar}>
          <div><span>{t('users.detail.actions.generatePasswordHint')}</span></div>
          <button type="button" className={styles.dangerButton} onClick={() => void generatePassword()}>{t('users.detail.actions.generatePassword')}</button>
        </div>
        <div className={styles.banBar}>
          <div><strong>{t('users.detail.actions.deleteUser')}</strong><span>{t('users.detail.actions.deleteUserHint')}</span></div>
          <button type="button" className={styles.dangerButton} disabled={isOwner} onClick={() => void deleteUser()}>{t('users.detail.actions.deleteUser')}</button>
        </div>
        {actionState && <p className={styles.actionState}>{actionState}</p>}
      </Card>

      <Card title={t('users.detail.connections.title')} description={t('users.detail.connections.description')}>
        <div className={styles.connectionTable}>
          <div className={styles.connectionHeader}><span>{t('users.detail.connections.headers.client')}</span><span>{t('users.detail.connections.headers.account')}</span><span>{t('users.detail.connections.headers.state')}</span><span>{t('users.detail.connections.headers.activity')}</span></div>
          {connections.map(connection => (
            <div className={styles.connectionRow} key={connection.name}>
              <strong>{connection.name}</strong>
              <span>{connection.value}</span>
              <span className={styles.connectionState}>
                <i className={connection.online === true ? styles.dotOnline : connection.online === false || !connection.linked ? styles.dotOffline : styles.dotLinked} />
                {connection.state}
              </span>
              <span>{connection.updated}</span>
            </div>
          ))}
        </div>
      </Card>

      <Card title={t('users.detail.usage.title')} description={t('users.detail.usage.description')}>
        <div className={styles.usageOverview}>
          <div className={styles.primaryQuota}>
            <div className={styles.primaryQuotaHeading}>
              <div>
                <div className={styles.quotaLabel}>
                  <span>{t('users.detail.usage.stats.weeklyQuota')}</span>
                  <span className={styles.billingMode}>
                    {t('planLimits.billingModeToggle', {
                      mode: t(`planLimits.billingMode.${usesBudget ? 'budget' : 'tokens'}`),
                    })}
                  </span>
                </div>
                <strong>
                  {usesBudget
                    ? `${formatCostUsd(activeQuotaUsed)} / ${formatCostUsd(activeQuotaLimit)}`
                    : `${formatNumber(activeQuotaUsed, i18n.language)} / ${formatNumber(activeQuotaLimit, i18n.language)}`}
                </strong>
              </div>
              <div className={styles.quotaReset}>
                <span>{t('users.detail.usage.stats.quotaReset')}</span>
                <strong>{weeklyResetsAt}</strong>
              </div>
            </div>
            {activeQuotaLimit > 0 && (
              <div className={styles.progressTrack} aria-label={`${weeklyPercent}%`}>
                <div className={styles.progressFill} style={{ width: `${weeklyPercent}%` }} />
              </div>
            )}
          </div>

          <div className={styles.serviceQuotaGrid}>
            {monthlyServices.map(service => {
              const percent = service.limit > 0
                ? Math.min(100, Math.round(service.used / service.limit * 100))
                : 0;
              return (
                <div className={styles.serviceQuota} key={service.label}>
                  <div className={styles.serviceQuotaHeading}>
                    <span>{service.label}</span>
                    <strong>{formatNumber(service.used, i18n.language)} / {formatNumber(service.limit, i18n.language)}</strong>
                  </div>
                  <div className={styles.progressTrack} aria-label={`${percent}%`}>
                    <div className={styles.progressFill} style={{ width: `${percent}%` }} />
                  </div>
                  <div className={styles.serviceTotal}>
                    <span>{service.totalLabel}</span>
                    <strong>{formatNumber(service.total, i18n.language)}</strong>
                  </div>
                </div>
              );
            })}
          </div>

          <div className={styles.activityGrid}>
            {activityStats.map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
        </div>
      </Card>

      <McpUserCard userId={user.id} />
      <UsageByModelCard
        {...period}
        userId={user.id}
        quotaUsed={user.weekly_tokens_used}
        quotaTotal={user.weekly_tokens_quota}
        costUsed={user.weekly_cost_used}
        costQuota={user.weekly_cost_quota}
      />

      <Card title={t('users.detail.contextLimits.title')} description={t('users.detail.contextLimits.description')}>
        <div className={styles.statsGrid}>
          <div><span>{t('users.detail.contextLimits.planLimit')}</span><strong>{formatNumber(user.max_context_tokens_limit, i18n.language)}</strong></div>
          <div><span>{t('users.detail.contextLimits.selectedContext')}</span><strong>{formatNumber(user.max_context_tokens, i18n.language)}</strong></div>
          <div><span>{t('users.detail.contextLimits.documents')}</span><strong>{user.attachment_max_tokens ? formatNumber(user.attachment_max_tokens, i18n.language) : t('users.detail.contextLimits.documentsAuto')}</strong></div>
        </div>
      </Card>
      {pendingPlan && (
        <PlanDurationModal
          plan={pendingPlan}
          saving={planSaving}
          onCancel={() => setPendingPlan(null)}
          onConfirm={duration => void changePlan(pendingPlan, duration)}
        />
      )}
    </div>
  );
}

// ─── Usage by model (donut + table) ─────────────────────────────────────────

type UsageByModelRow = {
  model_id: string | null;
  model_name: string | null;
  route: string | null;
  provider_name: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  cache_hit_tokens: number;
  cache_miss_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  charged_tokens: number;
  free_requests: number;
  aborted_requests: number;
  estimated_cost_usd: number | null;
  actual_cost_usd: number | null;
  cost_usd: number | null;
  unpriced: number;
  request_count: number;
};

function formatTokens(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value || 0);
}

function formatCostUsd(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return '—';
  if (usd === 0) return '$0';
  if (usd < 0.000001) return `$${usd.toFixed(8)}`;
  return `$${usd.toFixed(6)}`;
}

/** Prefer actual_cost_usd (real OpenRouter cost); fall back to estimated. */
function rowCost(row: UsageByModelRow): number | null {
  if (row.actual_cost_usd !== null && row.actual_cost_usd !== undefined && Number.isFinite(row.actual_cost_usd) && row.actual_cost_usd > 0) {
    return row.actual_cost_usd;
  }
  if (row.estimated_cost_usd !== null && row.estimated_cost_usd !== undefined && Number.isFinite(row.estimated_cost_usd) && row.estimated_cost_usd > 0) {
    return row.estimated_cost_usd;
  }
  return null;
}

function UsageDonut({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = 38;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamped / 100);
  const color = clamped >= 90
    ? 'var(--color-error)'
    : clamped >= 70
      ? 'var(--color-warning)'
      : 'var(--color-success)';
  return (
    <svg viewBox="0 0 100 100" width="100" height="100" className={styles.donut}>
      <circle cx="50" cy="50" r={radius} fill="none" stroke="var(--border-light)" strokeWidth="10" />
      <circle
        cx="50" cy="50" r={radius} fill="none" stroke={color} strokeWidth="10"
        strokeDasharray={circumference} strokeDashoffset={offset}
        transform="rotate(-90 50 50)"
        style={{ transition: 'stroke-dashoffset 0.4s ease' }}
      />
      <text x="50" y="50" textAnchor="middle" dominantBaseline="middle" className={styles.donutText} fill="currentColor">
        {clamped}%
      </text>
    </svg>
  );
}

type UsageResponse = {
  by_model: UsageByModelRow[];
  totals: Pick<UsageByModelRow, 'request_count' | 'total_tokens' | 'cache_hit_tokens' | 'charged_tokens' | 'cost_usd' | 'unpriced'>;
  period: { from: string; to: string; timeZone: string } | null;
};

function UsageByModelCard({ userId, quotaUsed, quotaTotal, costUsed, costQuota, selection, onSelect }: UsagePeriodProps & {
  userId: number;
  quotaUsed: number;
  quotaTotal: number;
  costUsed: number;
  costQuota: number;
}) {
  const { t, i18n } = useTranslation();
  const routeLabels: Record<string, string> = {
    'manual': 'Manual',
    'auto-pro': 'Auto PRO',
    'auto-lite': 'Auto LITE',
    'auto-vision': 'Auto Vision',
    'memory-merge': t('users.detail.contextBreakdown.memoryMerge'),
    'scheduler-condition': t('users.detail.contextBreakdown.schedulerCondition'),
  };
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const query = selection ? '?' + new URLSearchParams({ from: selection.from, to: selection.to, time_zone: timeZone }) : '';
  const [revision, refresh] = useState(0);
  const [data, setData] = useState<UsageResponse>();
  const [error, setError] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetState, setResetState] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setData(undefined);
    setError('');
    api<UsageResponse>(`/api/users/${userId}/usage${query}`, { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        if (query && !result.period) throw new Error(t('users.detail.modelUsage.periodUnavailable'));
        setData(result);
      })
      .catch(err => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : String(err));
      });
    return () => controller.abort();
  }, [userId, query, revision, t]);

  const rows = data?.by_model;
  const totals = data?.totals;

  const percent = quotaTotal > 0 ? Math.min(100, Math.round((quotaUsed || 0) / quotaTotal * 100)) : 0;

  async function resetWeeklyUsage() {
    if (!window.confirm(t('users.detail.modelUsage.resetUsageConfirm'))) return;
    setResetting(true);
    setResetState(t('users.detail.modelUsage.resetting'));
    try {
      await api(`/api/users/${userId}/reset-weekly-usage`, { method: 'POST', body: '{}' });
      setResetState(t('users.detail.modelUsage.resetDone'));
      refresh(n => n + 1);
      // Reload user data to reflect zeroed counters
      window.dispatchEvent(new CustomEvent('user-detail-reload'));
    } catch (err) {
      setResetState(t('users.detail.modelUsage.resetError', { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      setResetting(false);
    }
  }

  const resetAside = (
    <button
      type="button"
      className="buttonDanger"
      onClick={() => void resetWeeklyUsage()}
      disabled={resetting}
      title={t('users.detail.modelUsage.resetUsageHint')}
    >
      {resetting ? t('users.detail.modelUsage.resetting') : t('users.detail.modelUsage.resetUsage')}
    </button>
  );

  return (
    <Card title={t('users.detail.modelUsage.title')} description={selection
      ? t('users.detail.modelUsage.dateDescription', {
          period: new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' })
            .formatRange(new Date(selection.from), new Date(selection.to)),
          timeZone,
        })
      : t('users.detail.modelUsage.description')} aside={!selection && resetAside}>
      <div className={styles.usageRow}>
        <UsagePeriod selection={selection} onSelect={onSelect} disabled={resetting} />
        {selection && totals && (
          <div className={styles.usageTotals}>
            {[
              ['requests', totals.request_count.toLocaleString(i18n.language)],
              ['tokens', totals.total_tokens.toLocaleString(i18n.language)],
              ['cacheHit', totals.cache_hit_tokens.toLocaleString(i18n.language)],
              ['charged', totals.charged_tokens.toLocaleString(i18n.language)],
              ['cost', formatCostUsd(totals.cost_usd)],
            ].map(([label, value]) => (
              <div key={label}><span>{t('users.detail.modelUsage.tableHeaders.' + label)}</span><strong>{value}</strong></div>
            ))}
          </div>
        )}
        {!selection && <div className={styles.usageDonuts}>
          <div className={styles.usageDonut}>
            <UsageDonut percent={percent} />
            <div className={styles.usageDonutCaption}>
              <strong>{formatTokens(quotaUsed || 0, i18n.language)} / {quotaTotal > 0 ? formatTokens(quotaTotal, i18n.language) : '∞'}</strong>
              <small>{t('users.detail.modelUsage.conditionalUnits')}</small>
            </div>
          </div>
          {costQuota > 0 && (
            <div className={styles.usageDonut}>
              <UsageDonut percent={Math.min(100, Math.round((costUsed || 0) / costQuota * 100))} />
              <div className={styles.usageDonutCaption}>
                <strong>{formatCostUsd(costUsed || 0)} / {formatCostUsd(costQuota)}</strong>
                <small>{t('users.detail.modelUsage.weeklyCost')}</small>
              </div>
            </div>
          )}
        </div>}
        <div className={styles.usageTableWrap} aria-live="polite">
          {!!totals?.unpriced && <p className={styles.usageHint}>{t('users.detail.modelUsage.unpriced', { amount: totals.unpriced })}</p>}
          {error && <div className={styles.error}>{t('users.detail.modelUsage.loadError', { error })}</div>}
          {!rows && !error && <div className={styles.loading}>{t('users.detail.modelUsage.loading')}</div>}
          {rows && rows.length === 0 && <div className={styles.loading}>{t(selection ? 'users.detail.modelUsage.emptyDates' : 'users.detail.modelUsage.empty')}</div>}
          {rows && rows.length > 0 && (
            <table className={styles.usageTable}>
              <thead><tr>
                <th>{t('users.detail.modelUsage.tableHeaders.model')}</th><th>{t('users.detail.modelUsage.tableHeaders.route')}</th><th>{t('users.detail.modelUsage.tableHeaders.requests')}</th>
                <th>{t('users.detail.modelUsage.tableHeaders.tokens')}</th><th>{t('users.detail.modelUsage.tableHeaders.cacheHit')}</th><th>{t('users.detail.modelUsage.tableHeaders.charged')}</th>
                <th>{t('users.detail.modelUsage.tableHeaders.cost')}</th>
              </tr></thead>
              <tbody>
                {rows.map((row, idx) => (
                  <tr key={`${row.model_id || 'null'}-${idx}`}>
                    <td><strong>{row.model_name || row.model_id || '—'}</strong><small>{row.provider_name || ''}</small></td>
                    <td>{row.route ? (routeLabels[row.route] || row.route) : '—'}</td>
                    <td>{row.request_count}{row.aborted_requests > 0 && <small title={t('users.detail.modelUsage.aborted')}> · {row.aborted_requests}⛔</small>}</td>
                    <td>{formatTokens(row.total_tokens, i18n.language)}</td>
                    <td>{formatTokens(row.cache_hit_tokens, i18n.language)}</td>
                    <td>{row.free_requests > 0 && row.charged_tokens === 0 ? <span title={t('users.detail.modelUsage.freeTooltip')}>{t('users.detail.modelUsage.free')}</span> : formatTokens(row.charged_tokens, i18n.language)}</td>
                    <td>{formatCostUsd(row.cost_usd === undefined ? rowCost(row) : row.cost_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      {!selection && resetState && <p className={styles.actionState}>{resetState}</p>}
    </Card>
  );
}
