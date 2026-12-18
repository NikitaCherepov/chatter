import { toast } from 'sonner';
import * as api from '../../lib/api';
import { ConfirmationCard } from '../ConfirmationCard';
import { RejectWithComment } from '../RejectWithComment';
import s from '../../pages/ChatPage.module.scss';
import { cardIconProps, secondaryButtonStyle, previewStyle } from './cardStyles';
import type {
  BrowserActionConfirmation,
  BrowserDownloadConfirmation,
  ConfirmationSubmissions,
  SetPending,
} from './types';

function isResolvedError(error: unknown) {
  return error instanceof api.ApiError && (error.status === 404 || error.status === 500);
}

export function browserActionCard(
  conf: BrowserActionConfirmation,
  setBrowserActionConfirmations: SetPending<BrowserActionConfirmation>,
  { t, submittingConfirmationIds, beginConfirmationSubmission, finishConfirmationSubmission }: ConfirmationSubmissions,
) {
  const id = conf.confirmation_id;
  const disabled = submittingConfirmationIds.has(id);
  const dismiss = () => setBrowserActionConfirmations((prev) => prev.filter((c) => c.confirmation_id !== id));

  const submit = async (decision: 'allow' | 'reject' | 'site', comment = '') => {
    if (!beginConfirmationSubmission(id)) return;
    try {
      await api.apiFetch('/api/v1/pc-commands/approve', {
        method: 'POST',
        body: JSON.stringify({
          confirmation_id: id,
          approved: decision === 'allow' || decision === 'site',
          ...(decision === 'reject' && { rejection_comment: comment }),
          ...(decision === 'site' && { allow_browser_site_session: true }),
        }),
      });
      if (decision === 'allow') toast.success(t('chat.browser.executed'));
      if (decision === 'site') toast.success(t('chat.browser.siteAllowedSession', { site: conf.origin }));
      dismiss();
    } catch (error) {
      toast.error(t('chat.browser.failed'));
      if (isResolvedError(error)) dismiss();
    } finally {
      finishConfirmationSubmission(id);
    }
  };

  return (
    <ConfirmationCard
      key={id}
      id={id}
      title={t('chat.browser.confirmTitle')}
      summary={conf.description}
      icon={
        <svg {...cardIconProps}>
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18" />
          <path d="M12 3a15 15 0 0 1 0 18" />
          <path d="M12 3a15 15 0 0 0 0 18" />
        </svg>
      }
      actions={
        <>
          <button className={s.suggestMacroSaveBtn} disabled={disabled} onClick={() => submit('allow')}>
            {t('chat.confirm.allow')}
          </button>
          <RejectWithComment
            className={s.suggestMacroDismissBtn}
            disabled={disabled}
            onReject={(comment) => submit('reject', comment)}
          />
        </>
      }
      extraActions={
        <>
          {conf.origin && conf.action_type !== 'open' && (
            <button
              className={s.suggestMacroSaveBtn}
              style={secondaryButtonStyle}
              title={t('chat.browser.allowSiteSessionHint', { site: conf.origin })}
              disabled={disabled}
              onClick={() => submit('site')}
            >
              {t('chat.browser.allowSiteSession')}
            </button>
          )}
        </>
      }
    >
      <div className={s.suggestMacroCommands}>
        <code className={s.suggestMacroCmd}>
          {conf.action_type === 'close_tab'
            ? t('chatWorkspace.closeChat', { title: conf.description })
            : conf.action_type === 'open'
              ? t('chat.browser.open', { target: conf.url || conf.description })
              : conf.action_type === 'fill'
                ? t('chat.browser.fill', { target: conf.description })
                : conf.action_type === 'press_key'
                  ? conf.description
                  : t('chat.browser.click', { target: conf.description })}
        </code>
      </div>
      {conf.target_element && conf.action_type !== 'open' && (
        <div style={previewStyle}>
          <div>
            {t('chat.browser.actualTarget')}: &lt;{conf.target_element.tag || 'element'}
            {conf.target_element.inputType ? ` type="${conf.target_element.inputType}"` : ''}
            {conf.target_element.role ? ` role="${conf.target_element.role}"` : ''}&gt;
          </div>
          {conf.target_element.href && (
            <div style={{ marginTop: '4px', overflowWrap: 'anywhere' }}>{conf.target_element.href}</div>
          )}
        </div>
      )}
      {conf.text && <div style={{ ...previewStyle, whiteSpace: 'pre-wrap' }}>{conf.text}</div>}
      {conf.origin && conf.action_type !== 'open' && (
        <div
          style={{
            fontSize: 'calc(11px * var(--appearance-ui-scale, 1))',
            color: 'var(--text-hint)',
            marginTop: '6px',
          }}
        >
          {t('chat.browser.currentSite', { site: conf.origin })}
        </div>
      )}
    </ConfirmationCard>
  );
}

export function browserDownloadCard(
  conf: BrowserDownloadConfirmation,
  setBrowserDownloadConfirmations: SetPending<BrowserDownloadConfirmation>,
  { t, submittingConfirmationIds, beginConfirmationSubmission, finishConfirmationSubmission }: ConfirmationSubmissions,
) {
  const submitDownloadDecision = async (approved: boolean, comment = '') => {
    if (!beginConfirmationSubmission(conf.confirmation_id)) return;
    try {
      const response = await api.apiFetch<{ result?: { status?: string } }>('/api/v1/pc-commands/approve', {
        method: 'POST',
        body: JSON.stringify({
          confirmation_id: conf.confirmation_id,
          approved,
          rejection_comment: comment,
        }),
      });
      const decisionResult = response?.result;
      setBrowserDownloadConfirmations((prev) => prev.filter((c) => c.confirmation_id !== conf.confirmation_id));
      if (approved && decisionResult?.status === 'started') toast.success(t('chat.browserDownload.started'));
    } catch (error) {
      if (!isResolvedError(error)) {
        toast.error(t('chat.browserDownload.failed'));
      }
      setBrowserDownloadConfirmations((prev) => prev.filter((c) => c.confirmation_id !== conf.confirmation_id));
    } finally {
      finishConfirmationSubmission(conf.confirmation_id);
    }
  };
  return (
    <ConfirmationCard
      key={conf.confirmation_id}
      id={conf.confirmation_id}
      title={t('chat.browserDownload.confirmTitle')}
      summary={conf.filename}
      icon={
        <svg {...cardIconProps}>
          <path d="M12 3v12" />
          <path d="m7 10 5 5 5-5" />
          <path d="M5 21h14" />
        </svg>
      }
      actions={
        <>
          <button
            className={s.suggestMacroSaveBtn}
            disabled={submittingConfirmationIds.has(conf.confirmation_id)}
            onClick={() => submitDownloadDecision(true)}
          >
            {t('chat.browserDownload.download')}
          </button>
          <RejectWithComment
            className={s.suggestMacroDismissBtn}
            disabled={submittingConfirmationIds.has(conf.confirmation_id)}
            onReject={(comment) => submitDownloadDecision(false, comment)}
          />
        </>
      }
    >
      <div className={s.suggestMacroCommands}>
        <code className={s.suggestMacroCmd}>{conf.filename}</code>
      </div>
      <div style={previewStyle}>
        {conf.total_bytes && conf.total_bytes > 0 && (
          <div>
            {t('chat.browserDownload.size', {
              size:
                conf.total_bytes < 1024 * 1024
                  ? `${(conf.total_bytes / 1024).toFixed(1)} KB`
                  : `${(conf.total_bytes / (1024 * 1024)).toFixed(1)} MB`,
            })}
          </div>
        )}
        {conf.mime_type && <div>{t('chat.browserDownload.type', { type: conf.mime_type })}</div>}
        {conf.url && <div style={{ marginTop: '4px', overflowWrap: 'anywhere' }}>{conf.url}</div>}
      </div>
    </ConfirmationCard>
  );
}
