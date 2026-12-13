import { toast } from 'sonner';
import * as api from '../../lib/api';
import { CommandAssessment } from '../CommandAssessment';
import { ConfirmationCard } from '../ConfirmationCard';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { RejectWithComment } from '../RejectWithComment';
import s from '../../pages/ChatPage.module.scss';
import { cardIconProps, secondaryButtonStyle, previewStyle, labelStyle } from './cardStyles';
import type { ConfirmationSubmissions, DevopsConfirmation, PcCommandConfirmation, SetPending } from './types';

type CommandDecision = 'allow' | 'always' | 'reject';

function commandControls<T extends PcCommandConfirmation>(
  conf: T,
  setCommands: SetPending<T>,
  { t, submittingConfirmationIds }: ConfirmationSubmissions,
  submit: (decision: CommandDecision, comment?: string) => Promise<void>,
) {
  const disabled = submittingConfirmationIds.has(conf.confirmation_id);
  const reviewDisabled = conf._reviewing || disabled;
  const review = async () => {
    const updateReview = (changes: Pick<PcCommandConfirmation, '_reviewing' | '_verdict'>) =>
      setCommands((prev) =>
        prev.map((item) => (item.confirmation_id === conf.confirmation_id ? { ...item, ...changes } : item)),
      );
    updateReview({ _reviewing: true });
    try {
      const res = await api.apiFetch<{ verdict: string }>('/api/v1/devops/runbooks/review-commands', {
        method: 'POST',
        body: JSON.stringify({ commands: [conf.command] }),
      });
      updateReview({ _reviewing: false, _verdict: res.verdict });
    } catch (err) {
      toast.error(api.getApiErrorMessage(err, t('chat.toasts.commandReviewFailed')));
      updateReview({ _reviewing: false });
    }
  };

  return {
    actions: (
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
    ),
    extraActions: (
      <>
        <button
          className={s.suggestMacroSaveBtn}
          disabled={disabled}
          style={secondaryButtonStyle}
          onClick={() => submit('always')}
        >
          {t('chat.confirm.alwaysAllow')}
        </button>
      </>
    ),
    reviewAction: (
      <>
        <button
          className={s.suggestMacroSaveBtn}
          disabled={reviewDisabled}
          style={{ ...secondaryButtonStyle, opacity: reviewDisabled ? 0.6 : 1, minWidth: '80px' }}
          onClick={review}
        >
          {conf._reviewing ? t('chat.confirm.reviewing') : t('chat.confirm.review')}
        </button>
      </>
    ),
  };
}

export function devopsCommandCard(
  conf: DevopsConfirmation,
  setDevopsConfirmations: SetPending<DevopsConfirmation>,
  submissions: ConfirmationSubmissions,
) {
  const { t, submittingConfirmationIds, beginConfirmationSubmission, finishConfirmationSubmission } = submissions;
  const id = conf.confirmation_id;
  const disabled = submittingConfirmationIds.has(id);
  const updatePassword = (changes: Pick<DevopsConfirmation, 'new_password' | 'sudo_password' | 'save_sudo_password'>) =>
    setDevopsConfirmations((prev) =>
      prev.map((item) => (item.confirmation_id === id ? { ...item, ...changes } : item)),
    );

  const submit = async (decision: CommandDecision, comment?: string) => {
    const body: Record<string, unknown> = {
      confirmation_id: id,
      approved: decision === 'allow' || decision === 'always',
    };
    if (decision === 'reject') {
      body.rejection_comment = comment;
    } else {
      if (conf.needs_sudo_password) {
        if (!conf.sudo_password?.trim()) {
          toast.error(t('chat.toasts.enterSudoPassword'));
          return;
        }
        body.sudo_password = conf.sudo_password;
        body.save_sudo_password = conf.save_sudo_password === true;
      }
      if (conf.needs_new_password) {
        if (!conf.new_password?.trim()) {
          toast.error(t('chat.toasts.enterNewPassword'));
          return;
        }
        body.new_password = conf.new_password;
      }
    }
    if (!beginConfirmationSubmission(id)) return;
    try {
      if (decision === 'always') {
        const escapedCmd = conf.command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        await api.apiFetch(`/api/v1/devops/servers/${conf.server_id}/policies`, {
          method: 'POST',
          body: JSON.stringify({ pattern: `^${escapedCmd}$`, auto_approve: true }),
        });
      }
      await api.apiFetch('/api/v1/devops/approve', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (decision === 'allow') toast.success(t('chat.toasts.commandApproved'));
      if (decision === 'always') toast.success(t('chat.toasts.commandAlwaysApproved'));
      setDevopsConfirmations((prev) => prev.filter((c) => c.confirmation_id !== id));
    } catch {
      toast.error(decision === 'always' ? t('chat.toasts.policySaveFailed') : t('chat.toasts.commandApprovalFailed'));
    } finally {
      finishConfirmationSubmission(id);
    }
  };

  return (
    <ConfirmationCard
      key={id}
      id={id}
      title={t('chat.confirm.commandTitle')}
      summary={conf.command}
      icon={
        <svg {...cardIconProps}>
          <rect x="2" y="2" width="20" height="20" rx="2" ry="2" />
          <path d="M7 15h0M12 15h0M17 15h0" />
        </svg>
      }
      {...commandControls(conf, setDevopsConfirmations, submissions, submit)}
    >
      <div className={s.suggestMacroName}>{conf.server_name}</div>
      <div style={{ ...labelStyle, marginBottom: '6px' }}>{conf.host}</div>
      <div className={s.suggestMacroCommands}>
        {conf.description && <p className={s.roomCommandDescription}>{conf.description}</p>}
        <code className={s.suggestMacroCmd}>{conf.command}</code>
      </div>
      {conf.assessment && <CommandAssessment assessment={conf.assessment} />}
      {conf.needs_new_password && (
        <div style={{ marginTop: '8px', marginBottom: conf.needs_sudo_password ? '0' : '8px' }}>
          <input
            type="password"
            placeholder={t('chat.confirm.newPassword')}
            disabled={disabled}
            value={conf.new_password || ''}
            onChange={(e) => updatePassword({ new_password: e.target.value })}
            style={{
              fontSize: 'calc(12px * var(--appearance-ui-scale, 1))',
              padding: 'calc(6px * var(--appearance-density, 1)) calc(10px * var(--appearance-density, 1))',
              borderRadius: 'var(--appearance-radius, 6px)',
              border: '1px solid var(--border-input)',
              background: 'var(--bg-primary)',
              color: 'var(--text-primary)',
              outline: 'none',
              width: '100%',
            }}
          />
        </div>
      )}
      {conf.needs_sudo_password && (
        <div
          style={{
            marginTop: '8px',
            marginBottom: '8px',
            display: 'flex',
            flexDirection: 'column',
            gap: 'calc(6px * var(--appearance-density, 1))',
          }}
        >
          <>
            <input
              type="password"
              placeholder={t('chat.confirm.sudoPassword')}
              disabled={disabled}
              value={conf.sudo_password || ''}
              onChange={(e) => updatePassword({ sudo_password: e.target.value })}
              style={{
                fontSize: 'calc(12px * var(--appearance-ui-scale, 1))',
                padding: 'calc(6px * var(--appearance-density, 1)) calc(10px * var(--appearance-density, 1))',
                borderRadius: 'var(--appearance-radius, 6px)',
                border: '1px solid var(--border-input)',
                background: 'var(--bg-primary)',
                color: 'var(--text-primary)',
                outline: 'none',
              }}
            />
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'calc(6px * var(--appearance-density, 1))',
                fontSize: 'calc(11px * var(--appearance-ui-scale, 1))',
                color: 'var(--text-muted)',
                cursor: 'pointer',
                marginBottom: '6px',
              }}
            >
              <input
                className={s.devopsCheckbox}
                type="checkbox"
                disabled={disabled}
                checked={conf.save_sudo_password || false}
                onChange={(e) => updatePassword({ save_sudo_password: e.target.checked })}
              />
              {t('chat.confirm.saveSudoPassword')}
            </label>
          </>
        </div>
      )}
      {conf._verdict && (
        <div style={previewStyle}>
          <MarkdownRenderer content={conf._verdict} />
        </div>
      )}
    </ConfirmationCard>
  );
}

export function pcCommandCard(
  conf: PcCommandConfirmation,
  setPcCommandConfirmations: SetPending<PcCommandConfirmation>,
  submissions: ConfirmationSubmissions,
) {
  const { t, beginConfirmationSubmission, finishConfirmationSubmission } = submissions;
  const id = conf.confirmation_id;

  const submit = async (decision: CommandDecision, comment?: string) => {
    if (!beginConfirmationSubmission(id)) return;
    try {
      if (decision === 'always') {
        const escapedCmd = conf.command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        await api.apiFetch('/api/v1/pc-commands/policies', {
          method: 'POST',
          body: JSON.stringify({ pattern: `^${escapedCmd}$` }),
        });
      }
      await api.apiFetch('/api/v1/pc-commands/approve', {
        method: 'POST',
        body: JSON.stringify({
          confirmation_id: id,
          approved: decision === 'allow' || decision === 'always',
          ...(decision === 'reject' && { rejection_comment: comment }),
        }),
      });
      if (decision === 'allow') toast.success(t('chat.toasts.commandExecuted'));
      if (decision === 'always') toast.success(t('chat.toasts.commandAlwaysApproved'));
      setPcCommandConfirmations((prev) => prev.filter((c) => c.confirmation_id !== id));
    } catch {
      toast.error(decision === 'always' ? t('chat.toasts.policySaveFailed') : t('chat.toasts.commandExecutionFailed'));
    } finally {
      finishConfirmationSubmission(id);
    }
  };
  return (
    <ConfirmationCard
      key={id}
      id={id}
      title={t('chat.confirm.pcCommand')}
      summary={conf.command}
      icon={
        <svg {...cardIconProps}>
          <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
          <line x1="8" y1="21" x2="16" y2="21" />
          <line x1="12" y1="17" x2="12" y2="21" />
        </svg>
      }
      {...commandControls(conf, setPcCommandConfirmations, submissions, submit)}
    >
      <div className={s.suggestMacroCommands}>
        {conf.description && <p className={s.roomCommandDescription}>{conf.description}</p>}
        <code className={s.suggestMacroCmd}>{conf.command}</code>
      </div>
      {conf.assessment && <CommandAssessment assessment={conf.assessment} />}
      {conf._verdict && (
        <div style={previewStyle}>
          <MarkdownRenderer content={conf._verdict} />
        </div>
      )}
    </ConfirmationCard>
  );
}
