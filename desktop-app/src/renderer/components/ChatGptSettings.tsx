import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useApi } from '../lib/api-context';
import s from './SettingsModal.module.scss';
export type ChatGptConnection = { id: number; name: string; email: string; shared?: boolean; canAssignAuto?: boolean };
export function ChatGptSettings({ onConnectionsChange, reconnectId, onReconnected }: {
  onConnectionsChange?: (connections: ChatGptConnection[]) => void; reconnectId?: number; onReconnected?: () => void;
}) {
  const { t } = useTranslation();
  const api = useApi();
  const [connections, setConnections] = useState<ChatGptConnection[]>([]);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    const value = await api.apiFetch<{ connections: ChatGptConnection[] }>('/api/v1/admin/chatgpt/connections');
    setConnections(value.connections);
    onConnectionsChange?.(value.connections);
  };
  useEffect(() => { if (!reconnectId) void load().catch(() => toast.error(t('chatgpt.failed'))); }, [reconnectId, api]);
  const connect = async (connectionId?: number) => {
    setBusy(true);
    try {
      const request = api.connectChatGpt(connectionId);
      if (!request) { toast.error(t('chatgpt.serverRequired')); return; }
      await request;
      if (reconnectId) onReconnected?.();
      else await load();
      toast.success(t('chatgpt.connected'));
    } catch (error: any) {
      const code = String(error?.message || '').match(/chatgpt_[a-z_]+/)?.[0];
      toast.error(t('chatgpt.errors.' + code, { defaultValue: t('chatgpt.failed') }));
    } finally { setBusy(false); }
  };
  if (reconnectId) return <button type="button" className={s.cancelBtn} disabled={busy}
    onClick={() => void connect(reconnectId)}>{t('chatgpt.reconnect')}</button>;
  return <>
    <div className={s.panelTitle}>{t('chatgpt.title')}</div>
    <div className={s.connectionsHelp}>{t('chatgpt.desktopHelp')}</div>
    <div className={s.fieldGroup}>
      {connections.map(connection => <div key={connection.id} className={s.macroCard}>
        <div className={s.macroHeader} style={{ flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0, flex: '1 1 180px', overflowWrap: 'anywhere' }}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{connection.name || connection.email}</div>
            {connection.email !== connection.name && <div className={s.fieldLabel} style={{ marginTop: 4 }}>{connection.email}</div>}
          </div>
          <button type="button" className={s.cancelBtn} disabled={busy} onClick={() => void connect(connection.id)}>{t('chatgpt.reconnect')}</button>
        </div>
      </div>)}
      <button type="button" className={s.saveBtn} style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => void connect()}>{busy ? t('chatgpt.waiting') : t('chatgpt.signIn')}</button>
    </div>
  </>;
}
