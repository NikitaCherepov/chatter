import type { TFunction } from 'i18next';
import { toast } from 'sonner';
import * as api from '../../lib/api';
import { RUNBOOK_COMMAND_TOOLS_ENABLED } from '../../lib/runbook-ui';
import { ConfirmationCard } from '../ConfirmationCard';
import { Icon } from '../Icon';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { McpConfirmationCard, type McpConfirmation } from '../McpConfirmationCard';
import { RejectWithComment } from '../RejectWithComment';
import s from '../../pages/ChatPage.module.scss';
import { cardIconProps, secondaryButtonStyle, labelStyle } from './cardStyles';
import type { PendingChatLink, PendingCredsUpdate, PendingRunbook, SetPending } from './types';

export function runbookCard(rb: PendingRunbook, setPendingRunbooks: SetPending<PendingRunbook>, t: TFunction) {
  const dismiss = () => setPendingRunbooks((prev) => prev.filter((item) => item.id !== rb.id));
  return (
    <ConfirmationCard
      key={rb.id}
      id={rb.id}
      title={t('chat.runbook.title')}
      summary={rb.title}
      icon={<Icon name="book" size={16} />}
      expandable
      expandLabel={t('chat.runbook.expand')}
      actions={
        <>
          <button
            type="button"
            className={s.suggestMacroSaveBtn}
            onClick={async () => {
              try {
                await api.apiFetch('/api/v1/devops/runbooks', {
                  method: 'POST',
                  body: JSON.stringify({
                    title: rb.title,
                    content: rb.content,
                    commands: rb.commands,
                  }),
                });
                toast.success(t('chat.toasts.runbookSaved'));
                dismiss();
              } catch {
                toast.error(t('chat.toasts.runbookSaveFailed'));
              }
            }}
          >
            {t('common.save')}
          </button>
          <button type="button" className={s.suggestMacroDismissBtn} onClick={dismiss}>
            {t('common.reject')}
          </button>
        </>
      }
      reviewAction={
        RUNBOOK_COMMAND_TOOLS_ENABLED &&
        rb.commands.length > 0 && (
          <button
            type="button"
            className={s.suggestMacroSaveBtn}
            disabled={rb._reviewing}
            style={secondaryButtonStyle}
            onClick={async () => {
              setPendingRunbooks((prev) =>
                prev.map((item) => (item.id === rb.id ? { ...item, _reviewing: true } : item)),
              );
              try {
                const res = await api.apiFetch<{ verdict: string }>('/api/v1/devops/runbooks/review-commands', {
                  method: 'POST',
                  body: JSON.stringify({ commands: rb.commands }),
                });
                setPendingRunbooks((prev) =>
                  prev.map((item) =>
                    item.id === rb.id ? { ...item, _reviewing: false, _verdict: res.verdict } : item,
                  ),
                );
              } catch (err) {
                toast.error(api.getApiErrorMessage(err, t('chat.toasts.commandsReviewFailed')));
                setPendingRunbooks((prev) =>
                  prev.map((item) => (item.id === rb.id ? { ...item, _reviewing: false } : item)),
                );
              }
            }}
          >
            {rb._reviewing ? t('chat.confirm.reviewing') : t('chat.confirm.review')}
          </button>
        )
      }
    >
      <div className={s.suggestMacroName}>{rb.title}</div>
      <div className={s.suggestRunbookContent}>
        <MarkdownRenderer content={rb.content} />
      </div>
      {RUNBOOK_COMMAND_TOOLS_ENABLED && rb.commands.length > 0 && (
        <div className={s.suggestMacroCommands}>
          {rb.commands.map((command, index) => (
            <code key={index} className={s.suggestMacroCmd}>
              {command}
            </code>
          ))}
        </div>
      )}
      {RUNBOOK_COMMAND_TOOLS_ENABLED && rb._verdict && (
        <div
          style={{
            color: 'var(--text-muted)',
            padding: 'calc(8px * var(--appearance-density, 1))',
            background: 'var(--bg-modal-hover)',
            borderRadius: 'var(--appearance-radius, 6px)',
            marginTop: '6px',
          }}
        >
          <MarkdownRenderer content={rb._verdict} />
        </div>
      )}
    </ConfirmationCard>
  );
}

export function mcpCard(conf: McpConfirmation, setMcpConfirmations: SetPending<McpConfirmation>, t: TFunction) {
  const titles: Partial<Record<McpConfirmation['operation'], string>> = {
    install: conf.target === 'streamable-http' ? 'mcp.installApproval.remoteTitle' : 'mcp.installApproval.title',
    install_config: 'mcp.authApproval.localTitle',
    authorize: 'mcp.authApproval.remoteTitle',
    config_read: 'mcp.configApproval.read',
    config_update: 'mcp.configApproval.update',
  };
  return (
    <McpConfirmationCard
      key={conf.confirmation_id}
      id={conf.confirmation_id}
      title={t(titles[conf.operation] ?? 'mcp.approvals.title')}
      summary={conf.server_name + ' / ' + conf.target}
      confirmation={conf}
      onResolved={(id) => setMcpConfirmations((previous) => previous.filter((item) => item.confirmation_id !== id))}
    />
  );
}

export function chatLinkCard(
  link: PendingChatLink,
  setPendingChatLinks: SetPending<PendingChatLink>,
  t: TFunction,
  setViewChatId: (chatId: number) => void,
) {
  const id = `chat-link-${link.chat_id}`;
  const dismiss = () => setPendingChatLinks((previous) => previous.filter((item) => item.chat_id !== link.chat_id));
  return (
    <ConfirmationCard
      key={id}
      id={id}
      title={t('chat.chatLink.title')}
      summary={link.title}
      icon={
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      }
      actions={
        <>
          <button
            type="button"
            className={s.suggestMacroSaveBtn}
            onClick={() => {
              setViewChatId(link.chat_id);
              dismiss();
            }}
          >
            {t('chat.chatLink.open')}
          </button>
          <button type="button" className={s.suggestMacroDismissBtn} onClick={dismiss}>
            {t('common.reject')}
          </button>
        </>
      }
    >
      <div className={s.suggestMacroName}>{link.title}</div>
    </ConfirmationCard>
  );
}

function credentialsId(update: PendingCredsUpdate) {
  return update.confirmation_id || 'credentials-' + update.server_id;
}

export function credentialsCard(
  upd: PendingCredsUpdate,
  setPendingCredsUpdates: SetPending<PendingCredsUpdate>,
  t: TFunction,
) {
  const id = credentialsId(upd);
  const dismiss = () => setPendingCredsUpdates((prev) => prev.filter((item) => credentialsId(item) !== id));
  const apply = async () => {
    try {
      if (upd.confirmation_id) {
        await api.apiFetch('/api/v1/devops/approve', {
          method: 'POST',
          body: JSON.stringify({ confirmation_id: upd.confirmation_id, approved: true }),
        });
      } else {
        const body: Record<string, unknown> = {
          username: upd.new_username,
          use_ssh_key_for_login: upd.use_ssh_key,
        };
        if (upd.remove_password) body.password = '';
        await api.apiFetch(`/api/v1/devops/servers/${upd.server_id}`, {
          method: 'PUT',
          body: JSON.stringify(body),
        });
      }
      toast.success(`Учётные данные для "${upd.server_name}" обновлены`);
      dismiss();
    } catch (error) {
      const message = error instanceof api.ApiError && error.body?.error;
      toast.error((typeof message === 'string' && message) || t('chat.toasts.credentialsUpdateFailed'));
    }
  };
  const reject = async (comment: string) => {
    if (upd.confirmation_id) {
      try {
        await api.apiFetch('/api/v1/devops/approve', {
          method: 'POST',
          body: JSON.stringify({ confirmation_id: upd.confirmation_id, approved: false, rejection_comment: comment }),
        });
      } catch (error) {
        toast.error(t('chat.approvals.failed'));
        throw error;
      }
    }
    dismiss();
  };
  return (
    <ConfirmationCard
      key={id}
      id={id}
      title={t('chat.credentials.title')}
      summary={upd.server_name}
      icon={
        <svg {...cardIconProps}>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        </svg>
      }
      actions={
        <>
          <button className={s.suggestMacroSaveBtn} onClick={apply}>
            {t('common.apply')}
          </button>
          <RejectWithComment className={s.suggestMacroDismissBtn} onReject={reject} />
        </>
      }
    >
      <div className={s.suggestMacroName}>{upd.server_name}</div>
      <div
        style={{
          fontSize: 'calc(12px * var(--appearance-ui-scale, 1))',
          color: 'var(--text-body)',
          marginTop: '6px',
          lineHeight: '1.5',
        }}
      >
        <div>{upd.reason}</div>
        <div
          style={{
            marginTop: '6px',
            display: 'flex',
            flexDirection: 'column',
            gap: 'calc(4px * var(--appearance-density, 1))',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 'calc(6px * var(--appearance-density, 1))' }}>
            <span style={labelStyle}>{t('chat.credentials.user')}</span>
            <code
              style={{
                fontSize: 'calc(11px * var(--appearance-ui-scale, 1))',
                color: 'var(--danger, #e53935)',
                textDecoration: 'line-through',
              }}
            >
              {upd.current_username}
            </code>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="var(--accent)"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <line x1="5" y1="12" x2="19" y2="12" />
              <polyline points="12 5 19 12 12 19" />
            </svg>
            <code style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--accent)' }}>
              {upd.new_username}
            </code>
          </div>
          {upd.use_ssh_key && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 'calc(6px * var(--appearance-density, 1))' }}>
              <span style={labelStyle}>{t('chat.credentials.authentication')}</span>
              <span style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--accent)' }}>
                {t('chat.credentials.sshKey')}
              </span>
            </div>
          )}
          {upd.remove_password && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 'calc(6px * var(--appearance-density, 1))' }}>
              <span style={labelStyle}>{t('chat.credentials.password')}</span>
              <span style={{ fontSize: 'calc(11px * var(--appearance-ui-scale, 1))', color: 'var(--danger, #e53935)' }}>
                {t('chat.credentials.willBeRemoved')}
              </span>
            </div>
          )}
        </div>
      </div>
    </ConfirmationCard>
  );
}
