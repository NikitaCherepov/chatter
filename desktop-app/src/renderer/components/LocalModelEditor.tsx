import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { editLocalConnection, editLocalModel, type LocalConnection, type LocalModel, type LocalModelSettings } from '../lib/local-models';
import { ChatGptSettings, type ChatGptConnection } from './ChatGptSettings';
import { Button, Toggle } from './UiPrimitives';
import { Icon } from './Icon';
import controls from './SettingsModal.module.scss';
import s from './LocalAdmin.module.scss';

type Props = {
  settings: LocalModelSettings;
  connection: LocalConnection;
  model?: LocalModel;
  account?: ChatGptConnection;
  busy: boolean;
  onBack: () => void;
  onSave: (settings: LocalModelSettings, forgetKeyId?: number | null) => void;
  onAccount: (name?: string) => void;
  onReload: () => void;
};

export const loopback = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

export default function LocalModelEditor({ settings, connection, model, account, busy, onBack, onSave, onAccount, onReload }: Props) {
  const { t } = useTranslation();
  const card = model?.card;
  const [name, setName] = useState(card?.name || card?.model || account?.name || '');
  const [id, setId] = useState(card?.model || '');
  const [baseUrl, setBaseUrl] = useState(connection.baseUrl);
  const [key, setKey] = useState('');
  const [vision, setVision] = useState(!!card?.supportsVision);
  const [tools, setTools] = useState(card?.supportsTools !== false);
  const [manual, setManual] = useState(!!model?.manual);
  const [confirm, setConfirm] = useState(false);
  const chatGpt = !!connection.chatGptConnectionId;
  const disconnect = chatGpt && !connection.models.length;
  const url = URL.canParse(baseUrl) ? new URL(baseUrl) : null;
  const valid = url && ['http:', 'https:'].includes(url.protocol) && !url.search && !url.hash && !url.username && !url.password;
  const needsKey = url && url.origin !== new URL(connection.baseUrl).origin && !(loopback(url) && loopback(new URL(connection.baseUrl)));
  const problem = model ? (!id.trim() || /[|;\r\n\0]/.test(id) ? t('modelManager.invalidId') : '')
    : chatGpt ? '' : !valid ? t('localModelSetup.invalidUrl')
    : url.protocol !== 'https:' && !loopback(url) ? t('localModelSetup.httpsRequired')
    : needsKey && !key.trim() ? t('modelManager.changedOrigin')
    : /[|;\r\n\0]/.test(key) ? t('localModelSetup.invalidKey') : '';
  const remove = () => {
    if (disconnect) return onAccount();
    const next = model ? editLocalModel(settings, model, { remove: true }) : editLocalConnection(settings, connection, { remove: true });
    onSave(next, connection.apiKeyId);
  };
  function save() {
    if (busy || problem || confirm) return;
    if (model) {
      onSave(editLocalModel(settings, model, {
        name: name.trim() || id.trim(), model: id.trim(), manual,
        ...(tools !== (card?.supportsTools !== false) && { supportsTools: tools }),
        ...(vision !== !!card?.supportsVision && { supportsVision: vision }),
      }));
    } else if (chatGpt) onAccount(name.trim());
    else if (url) onSave(editLocalConnection(settings, connection, {
      baseUrl: url.href.replace(/\/+$/, ''), apiKey: key.trim(),
    }), key.trim() ? connection.apiKeyId : null);
  }

  return <form className={s.manager__editor} onSubmit={event => { event.preventDefault(); save(); }}>
    <div className={s.manager__row}>
      <Button disabled={busy} onClick={onBack}>← {t('common.back')}</Button>
      <strong>{t(model ? 'modelManager.editModel' : 'modelManager.editConnection')}</strong>
    </div>
    {(model || chatGpt) && <label>{t('modelManager.name')}
      <input className={controls.fieldInput} value={name} onChange={e => setName(e.target.value)}
        placeholder={id || account?.email} maxLength={200} disabled={busy} />
    </label>}
    {model ? <>
      <label>{t('modelManager.id')}
        <input className={controls.fieldInput} value={id} onChange={e => setId(e.target.value)} maxLength={300} disabled={busy} />
      </label>
      <Toggle label={t('modelManager.manual')} checked={manual} onCheckedChange={setManual}
        disabled={busy || !(model.pro || model.lite || model.vision)} />
      <Toggle label={t('modelManager.images')} checked={vision} onCheckedChange={setVision} disabled={busy} />
      <Toggle label={t('modelManager.tools')} checked={tools} onCheckedChange={setTools} disabled={busy} />
    </> : chatGpt ? <div className={s.manager__row}>
      <span>{account?.email}</span>
      <ChatGptSettings reconnectId={connection.chatGptConnectionId!} onReconnected={onReload} />
    </div> : <>
      <label>{t('localModelSetup.url')}
        <input className={controls.fieldInput} value={baseUrl} type="url" onChange={e => setBaseUrl(e.target.value)} disabled={busy} />
      </label>
      <label>{t('modelManager.newKey')}
        <input className={controls.fieldInput} value={key} type="password" autoComplete="new-password" maxLength={8192}
          onChange={e => setKey(e.target.value)} placeholder={t('modelManager.keepKey')} disabled={busy} />
      </label>
    </>}
    {problem && <div role="alert" className={s.manager__error}>{problem}</div>}
    {confirm ? <div className={s.manager__warning}>
      <div>{t(model ? 'modelManager.removeModel' : disconnect ? 'modelManager.disconnect' :
        chatGpt ? 'modelManager.removeSubscriptionModels' : 'modelManager.removeProvider', { count: connection.models.length })}</div>
      <div className={s.manager__row}>
        <Button className={s.manager__danger} onClick={remove} busy={busy}>{t('common.delete')}</Button>
        <Button onClick={() => setConfirm(false)} disabled={busy}>{t('common.cancel')}</Button>
      </div>
    </div> : <div className={s.manager__row}>
      <Button variant="primary" type="submit" busy={busy}
        disabled={!!problem || (!model && chatGpt && !name.trim())}>{t('common.save')}</Button>
      <Button variant="ghost" disabled={busy} className={s.manager__danger} onClick={() => setConfirm(true)}>
        <Icon name="trash" size={15} />{t(!model && chatGpt && !disconnect ? 'modelManager.removeAll' : 'common.delete')}
      </Button>
    </div>}
  </form>;
}
