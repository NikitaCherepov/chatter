import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AdminSection } from '../../AdminShell/AdminShell';
import type { Service, Settings } from '../../../lib/types';
import { api } from '../../../lib/api';
import { serviceActionReady, waitForStatus, type ServiceAction } from '../../../lib/services/systemService';
import { Icon } from '../../icons/icons';
import { Card } from '../../ui/Card/Card';
import { UpdateStatusCard } from './UpdateStatusCard';
import { useBackendRestartDrain } from '../../../lib/hooks/useBackendRestartDrain';
import { ServerUpdateModal } from '../SystemPage/ServerUpdateModal/ServerUpdateModal';
import styles from './OverviewPage.module.css';

const serviceNames: Record<string, string> = {
  backend: 'Backend',
  'telegram-bot': 'Telegram',
  'webapp-notes': 'Webapp Notes',
  voice: 'Voice',
};

export function OverviewPage({
  services,
  settings,
  onRefresh,
  refreshServices,
  onServiceChanged,
  onNavigate,
}: {
  services: Service[];
  settings: Settings;
  onRefresh: () => Promise<void>;
  refreshServices: (signal?: AbortSignal) => Promise<Service[]>;
  onServiceChanged: (patch: Partial<Settings>) => void;
  onNavigate: (section: AdminSection) => void;
}) {
  const [busyService, setBusyService] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [checking, setChecking] = useState<{ service: string; action: ServiceAction } | null>(null);
  const pendingServiceActionRef = useRef<{ service: string; action: ServiceAction } | null>(null);
  const { t } = useTranslation();
  const serviceMap = new Map(services.map((service) => [service.service, service]));
  useEffect(() => {
    if (!checking) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]);
    waitForStatus(async signal => serviceActionReady(await refreshServices(signal), checking.service, checking.action), signal)
      .catch(() => {
        if (!controller.signal.aborted) setNotice(t('overview.statusUnconfirmed', { name: serviceNames[checking.service] }));
      })
      .finally(() => { if (!controller.signal.aborted) setChecking(null); });
    return () => controller.abort();
  }, [checking, refreshServices, t]);

  const serviceRestart = useBackendRestartDrain({
    apply: applyPendingServiceAction,
    closeOnSuccess: true,
    onError: setActionError,
  });

  async function applyPendingServiceAction() {
    const pending = pendingServiceActionRef.current;
    if (!pending) throw new Error('service_action_missing');
    await runServiceAction(pending.service, pending.action);
    pendingServiceActionRef.current = null;
  }

  async function runServiceAction(service: string, action: ServiceAction) {
    setBusyService(service);
    setActionError('');
    try {
      const { changedSettings } = await api<{ changedSettings?: Partial<Settings> }>(`/api/services/${encodeURIComponent(service)}/${action}`, {
        method: 'POST',
        body: '{}',
      });
      if (changedSettings) onServiceChanged(changedSettings);
      setChecking({ service, action });
    } finally {
      setBusyService('');
    }
  }

  async function controlService(service: string, action: ServiceAction) {
    setActionError('');
    setNotice('');
    const interruptsBackend = (service === 'backend' && action !== 'start')
      || (service === 'voice' && action !== 'restart');
    if (interruptsBackend) {
      pendingServiceActionRef.current = { service, action };
      await serviceRestart.show();
      return;
    }
    try {
      await runServiceAction(service, action);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    }
  }

  // Readiness checks
  const aiModelsReady =
    settings.hasAiApiKey &&
    settings.proModels.length > 0 &&
    settings.liteModels.length > 0;
  const telegramReady = settings.telegramEnabled && settings.hasTelegramToken;
  const webSearchReady = settings.webSearch.enabled;
  const webReaderReady = settings.webReader.enabled
    && (settings.webReader.desktopEnabled || (settings.webReader.browserlessEnabled && settings.webReader.hasToken));
  const pineconeReady = settings.pinecone.hasEmbeddingApiKey;
  const notesReady =
    settings.notesEnabled && settings.hasTelegramToken && Boolean(settings.notesUrl);

  const steps = [
    aiModelsReady,
    telegramReady,
    webSearchReady,
    webReaderReady,
    pineconeReady,
    notesReady,
  ];
  const readyCount = steps.filter(Boolean).length;
  const totalCount = steps.length;

  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        <div>
          <strong>{t('overview.componentStatus')}</strong>
          <span>{t('overview.updatesAfterApply')}</span>
        </div>
        <button type="button" className="buttonSecondary" onClick={() => {
          setNotice('');
          void onRefresh().catch(() => setNotice(t('overview.refreshFailed')));
        }}>
          <Icon name="refresh" />
          {t('overview.refresh')}
        </button>
      </div>
      <div className={styles.statusGrid}>
        {Object.keys(serviceNames).map((name) => (
          <ServiceCard
            key={name}
            name={serviceNames[name]}
            service={serviceMap.get(name)}
            busy={busyService === name}
            checking={checking?.service === name}
            locked={Boolean(busyService || checking)}
            onAction={(action) => void controlService(name, action)}
          />
        ))}
      </div>
      {actionError && <div className={styles.actionError}>{t('overview.actionError', { error: actionError })}</div>}
      {notice && <p role="status">{notice}</p>}
      <div className={styles.columns}>
        <Card
          title={t('overview.quickSetup.title')}
          description={t('overview.quickSetup.description')}
        >
          <div className={styles.setupProgressBar}>
            <div
              className={styles.setupProgressFill}
              style={{ width: `${totalCount > 0 ? (readyCount / totalCount) * 100 : 0}%` }}
            />
          </div>
          <p className={styles.setupProgressLabel}>
            {t('overview.stepsDone', { done: readyCount, total: totalCount })}
          </p>

          <div className={styles.checklist}>
            {/* Required */}
            <div className={styles.setupGroupLabel}>{t('overview.requiredGroup')}</div>
            <SetupRow
              title={t('overview.setupRows.mainModel.title')}
              description={t('overview.setupRows.mainModel.description')}
              ready={aiModelsReady}
              onClick={() => onNavigate('models')}
            />

            {/* Recommended */}
            <div className={styles.setupGroupLabel}>{t('overview.recommendedGroup')}</div>
            <SetupRow
              title={t('overview.setupRows.telegram.title')}
              description={t('overview.setupRows.telegram.description')}
              ready={telegramReady}
              onClick={() => onNavigate('services')}
            />

            {/* Optional */}
            <div className={styles.setupGroupLabel}>{t('overview.optionalGroup')}</div>
            <SetupRow
              title={t('overview.setupRows.webSearch.title')}
              description={t('overview.setupRows.webSearch.description')}
              ready={webSearchReady}
              onClick={() => onNavigate('integrations')}
            />
            <SetupRow
              title={t('overview.setupRows.webReader.title')}
              description={t('overview.setupRows.webReader.description')}
              ready={webReaderReady}
              onClick={() => onNavigate('integrations')}
            />
            <SetupRow
              title={t('overview.setupRows.pinecone.title')}
              description={t('overview.setupRows.pinecone.description')}
              ready={pineconeReady}
              onClick={() => onNavigate('integrations')}
            />
            <SetupRow
              title={t('overview.setupRows.notes.title')}
              description={t('overview.setupRows.notes.description')}
              ready={notesReady}
              onClick={() => onNavigate('services')}
            />
          </div>
        </Card>
        <Card title={t('overview.updateStatus.title')} description={t('overview.updateStatus.description')}>
          <div className={styles.summary}>
            <UpdateStatusCard />
          </div>
        </Card>
      </div>
      {serviceRestart.open && (
        <ServerUpdateModal
          mode="configuration"
          changelog={{}}
          rebuiltFromSameCommit={false}
          updating={serviceRestart.phase === 'applying'}
          operationStatus="idle"
          operationMessage=""
          drainPhase={serviceRestart.phase}
          drain={serviceRestart.drain}
          applyError={serviceRestart.error}
          onCancel={serviceRestart.cancel}
          onRetry={serviceRestart.retry}
          onSoftUpdate={serviceRestart.soft}
          onForceUpdate={serviceRestart.force}
        />
      )}
    </div>
  );
}

function ServiceCard({
  name,
  service,
  busy,
  checking,
  locked,
  onAction,
}: {
  name: string;
  service?: Service;
  busy: boolean;
  checking: boolean;
  locked: boolean;
  onAction: (action: ServiceAction) => void;
}) {
  const { t } = useTranslation();
  const running = service?.state === 'running';
  const healthy = running && (!service.health || service.health === 'healthy');
  return (
    <article className={styles.statusCard}>
      <div className={styles.statusHeading}>
        <strong>{name}</strong>
        <div className={styles.cardControls}>
          <span className={`${styles.dot} ${healthy ? styles.good : running ? styles.warning : styles.off}`} />
          <div className={styles.statusActions}>
            {running ? (
              <>
                <button type="button" disabled={locked} onClick={() => onAction('restart')} title={t('overview.serviceCard.restart', { name })} aria-label={t('overview.serviceCard.restart', { name })}>↻</button>
                <button type="button" disabled={locked} onClick={() => onAction('stop')} title={t('overview.serviceCard.stop', { name })} aria-label={t('overview.serviceCard.stop', { name })}>■</button>
              </>
            ) : (
              <button type="button" disabled={locked} onClick={() => onAction('start')} title={t('overview.serviceCard.start', { name })} aria-label={t('overview.serviceCard.start', { name })}>▶</button>
            )}
          </div>
        </div>
      </div>
      <p>{busy ? t('overview.serviceCard.running') : checking ? t('overview.serviceCard.checking') : service?.health || service?.status || t('overview.serviceCard.notRunning')}</p>
    </article>
  );
}

function SetupRow({
  title,
  description,
  ready,
  onClick,
}: {
  title: string;
  description: string;
  ready: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className={styles.setupRow} onClick={onClick}>
      <span className={`${styles.check} ${ready ? styles.checkReady : ''}`}>
        {ready && (
          <svg viewBox="0 0 12 10" fill="none" aria-hidden="true">
            <path d="M1 5 4.25 8.25 11 1.5" />
          </svg>
        )}
      </span>
      <span>
        <strong>{title}</strong>
        <small>{description}</small>
      </span>
      <Icon name="arrow" />
    </button>
  );
}
