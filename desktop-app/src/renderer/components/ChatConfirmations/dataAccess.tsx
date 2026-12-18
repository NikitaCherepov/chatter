import type { RefObject } from 'react';
import type { TFunction } from 'i18next';
import { toast } from 'sonner';
import { apiFetch } from '../../lib/api';
import { ConfirmationCard, ConfirmationEmailBody, ConfirmationFileDiff } from '../ConfirmationCard';
import { RejectWithComment } from '../RejectWithComment';
import s from '../../pages/ChatPage.module.scss';
import { cardIconProps, secondaryButtonStyle, previewStyle, labelStyle } from './cardStyles';
import type {
  CaptureConfirmation,
  EditFileLinesConfirmation,
  EmailAttachment,
  EmailConfirmation,
  FileActionConfirmation,
  SetPending,
} from './types';

// The shell reads the original button and onReject props before React renders the card.
function decisionActions(
  id: string,
  dismiss: () => void,
  t: TFunction,
  options: {
    endpoint: '/api/v1/pc-commands/approve' | '/api/v1/email/approve';
    label: string;
    success: string;
    failure: string;
  },
) {
  const approve = async () => {
    try {
      await apiFetch(options.endpoint, {
        method: 'POST',
        body: JSON.stringify({ confirmation_id: id, approved: true }),
      });
      toast.success(options.success);
      dismiss();
    } catch {
      toast.error(options.failure);
    }
  };

  const reject = async (comment: string) => {
    try {
      await apiFetch(options.endpoint, {
        method: 'POST',
        body: JSON.stringify({ confirmation_id: id, approved: false, rejection_comment: comment }),
      });
    } catch (error) {
      toast.error(t('chat.approvals.failed'));
      throw error;
    }
    dismiss();
  };

  return (
    <>
      <button className={s.suggestMacroSaveBtn} onClick={approve}>
        {options.label}
      </button>
      <RejectWithComment className={s.suggestMacroDismissBtn} onReject={reject} />
    </>
  );
}

function folderPermission(
  conf: FileActionConfirmation | EditFileLinesConfirmation,
  dismiss: () => void,
  t: TFunction,
  autoApprovedFileIdsRef: RefObject<Set<string>>,
) {
  const grant = async () => {
    try {
      const selection = await window.electronAPI.grantSessionWriteFolder(conf.file_path);
      if (selection.canceled || !selection.folder) return;
      await apiFetch('/api/v1/pc-commands/approve', {
        method: 'POST',
        body: JSON.stringify({ confirmation_id: conf.confirmation_id, approved: true }),
      });
      autoApprovedFileIdsRef.current.add(conf.confirmation_id);
      toast.success(t('chat.toasts.folderAllowedSession', { folder: selection.folder }));
      dismiss();
    } catch {
      toast.error(t('chat.toasts.commandExecutionFailed'));
    }
  };

  return (
    <button
      className={s.suggestMacroSaveBtn}
      style={secondaryButtonStyle}
      title={t('chat.file.allowFolderSessionHint')}
      onClick={grant}
    >
      {t('chat.file.allowFolderSession')}
    </button>
  );
}

export function fileActionCard(
  conf: FileActionConfirmation,
  setFileActionConfirmations: SetPending<FileActionConfirmation>,
  t: TFunction,
  autoApprovedFileIdsRef: RefObject<Set<string>>,
) {
  const dismiss = () =>
    setFileActionConfirmations((prev) => prev.filter((c) => c.confirmation_id !== conf.confirmation_id));
  return (
    <ConfirmationCard
      key={conf.confirmation_id}
      id={conf.confirmation_id}
      title={
        conf.action_type === 'write'
          ? t('chat.file.writingTitle', { append: conf.mode === 'append' ? t('chat.file.appendMarker') : '' })
          : t('chat.file.reading')
      }
      icon={
        <svg {...cardIconProps}>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
        </svg>
      }
      actions={decisionActions(conf.confirmation_id, dismiss, t, {
        endpoint: '/api/v1/pc-commands/approve',
        label: conf.action_type === 'write' ? t('chat.file.write') : t('chat.file.read'),
        success: conf.action_type === 'write' ? t('chat.toasts.fileWritten') : t('chat.toasts.fileRead'),
        failure: t('chat.toasts.commandExecutionFailed'),
      })}
      extraActions={<>{conf.action_type === 'write' && folderPermission(conf, dismiss, t, autoApprovedFileIdsRef)}</>}
    >
      <div className={s.suggestMacroCommands}>
        <code className={s.suggestMacroCmd}>{conf.file_path}</code>
      </div>
      {conf.action_type === 'write' && conf.size_bytes !== undefined && (
        <div
          style={{
            fontSize: 'calc(12px * var(--appearance-ui-scale, 1))',
            color: 'var(--text-muted)',
            marginTop: '4px',
          }}
        >
          {t('chat.file.sizeValue', { size: (conf.size_bytes / 1024).toFixed(1) })}
          {conf.mode === 'append' ? t('chat.file.appendMode') : t('chat.file.overwriteMode')}
        </div>
      )}
      {conf.action_type === 'read' && conf.start_line !== undefined && (
        <div
          style={{
            fontSize: 'calc(12px * var(--appearance-ui-scale, 1))',
            color: 'var(--text-muted)',
            marginTop: '4px',
          }}
        >
          {t('chat.file.lineRange', { start: conf.start_line, end: conf.start_line + (conf.max_lines || 500) - 1 })}
        </div>
      )}
      {conf.content_preview && (
        <div style={{ ...previewStyle, maxHeight: '200px', overflow: 'auto' }}>
          <pre style={{ whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'inherit' }}>
            {conf.content_preview.slice(0, 1500)}
          </pre>
        </div>
      )}
    </ConfirmationCard>
  );
}

export function editFileLinesCard(
  conf: EditFileLinesConfirmation,
  setEditFileLinesConfirmations: SetPending<EditFileLinesConfirmation>,
  t: TFunction,
  autoApprovedFileIdsRef: RefObject<Set<string>>,
) {
  const dismiss = () =>
    setEditFileLinesConfirmations((prev) => prev.filter((c) => c.confirmation_id !== conf.confirmation_id));
  return (
    <ConfirmationCard
      key={conf.confirmation_id}
      id={conf.confirmation_id}
      title={t('chat.file.editingLines', { start: conf.start_line, end: conf.end_line })}
      expandable
      expandLabel={t('chat.approvals.expandDiff')}
      summary={conf.file_path}
      icon={
        <svg {...cardIconProps}>
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
        </svg>
      }
      actions={decisionActions(conf.confirmation_id, dismiss, t, {
        endpoint: '/api/v1/pc-commands/approve',
        label: t('common.apply'),
        success: t('chat.toasts.linesReplaced'),
        failure: t('chat.toasts.commandExecutionFailed'),
      })}
      extraActions={<>{folderPermission(conf, dismiss, t, autoApprovedFileIdsRef)}</>}
    >
      <div className={s.suggestMacroCommands}>
        <code className={s.suggestMacroCmd}>{conf.file_path}</code>
      </div>
      <ConfirmationFileDiff oldContent={conf.old_content_preview || ''} newContent={conf.new_content_preview || ''} />
    </ConfirmationCard>
  );
}

export function captureCard(
  conf: CaptureConfirmation,
  setWebcamCaptureConfirmations: SetPending<CaptureConfirmation>,
  t: TFunction,
) {
  const dismiss = () =>
    setWebcamCaptureConfirmations((prev) => prev.filter((c) => c.confirmation_id !== conf.confirmation_id));
  return (
    <ConfirmationCard
      key={conf.confirmation_id}
      id={conf.confirmation_id}
      title={t(conf.capture_type === 'screen' ? 'chat.screenCapture.title' : 'chat.webcam.title')}
      summary={
        conf.capture_type === 'screen' ? conf.display_id || t('chat.screenCapture.allDisplays') : conf.camera_name
      }
      icon={
        <svg {...cardIconProps}>
          <>
            {conf.capture_type === 'screen' ? (
              <>
                <rect x="2" y="3" width="20" height="14" rx="2" />
                <path d="M8 21h8M12 17v4" />
              </>
            ) : (
              <>
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </>
            )}
          </>
        </svg>
      }
      actions={decisionActions(conf.confirmation_id, dismiss, t, {
        endpoint: '/api/v1/pc-commands/approve',
        label: t('chat.confirm.allow'),
        success: t(conf.capture_type === 'screen' ? 'chat.screenCapture.captured' : 'chat.toasts.photoCaptured'),
        failure: t('chat.toasts.captureFailed'),
      })}
    >
      <div className={s.suggestMacroCommands}>
        <code className={s.suggestMacroCmd}>
          {conf.capture_type === 'screen'
            ? t('chat.screenCapture.displayValue', { display: conf.display_id || t('chat.screenCapture.allDisplays') })
            : t('chat.webcam.cameraValue', { camera: conf.camera_name })}
        </code>
      </div>
      <div
        style={{ fontSize: 'calc(12px * var(--appearance-ui-scale, 1))', color: 'var(--text-muted)', marginTop: '4px' }}
      >
        {t('chat.webcam.taskValue', { task: conf.purpose })}
      </div>
    </ConfirmationCard>
  );
}

export function emailCard(
  conf: EmailConfirmation,
  setEmailConfirmations: SetPending<EmailConfirmation>,
  t: TFunction,
  handleOpenEmailAttachment: (attachment: EmailAttachment) => void,
) {
  const dismiss = () => setEmailConfirmations((prev) => prev.filter((c) => c.confirmation_id !== conf.confirmation_id));
  return (
    <ConfirmationCard
      key={conf.confirmation_id}
      id={conf.confirmation_id}
      title={t('chat.email.title')}
      summary={conf.subject}
      icon={
        <svg {...cardIconProps}>
          <rect x="2" y="4" width="20" height="16" rx="2" ry="2" />
          <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
        </svg>
      }
      expandable
      actions={decisionActions(conf.confirmation_id, dismiss, t, {
        endpoint: '/api/v1/email/approve',
        label: t('common.send'),
        success: t('chat.toasts.emailSent'),
        failure: t('chat.toasts.emailSendFailed'),
      })}
    >
      {conf.from && (
        <div style={{ ...labelStyle, marginBottom: '2px' }}>
          {t('chat.email.from')} <span style={{ color: 'var(--text-primary)' }}>{conf.from}</span>
        </div>
      )}
      <div style={{ ...labelStyle, marginBottom: '2px' }}>
        {t('chat.email.to')} <span style={{ color: 'var(--text-primary)' }}>{conf.to}</span>
      </div>
      <div style={{ ...labelStyle, marginBottom: '6px' }}>
        {t('chat.email.subject')} <span style={{ color: 'var(--text-primary)' }}>{conf.subject}</span>
      </div>
      {conf.attachments.length > 0 && (
        <div style={{ marginBottom: '8px' }}>
          <div style={{ ...labelStyle, marginBottom: '4px' }}>{t('chat.email.attachments')}</div>
          {conf.attachments.map((attachment) => (
            <button
              key={attachment.url}
              type="button"
              title={t('chat.attachmentPreview.open')}
              onClick={() => handleOpenEmailAttachment(attachment)}
              style={{
                display: 'flex',
                width: '100%',
                justifyContent: 'space-between',
                gap: 'calc(8px * var(--appearance-density, 1))',
                padding: 'calc(6px * var(--appearance-density, 1)) calc(8px * var(--appearance-density, 1))',
                marginBottom: '4px',
                border: '1px solid var(--border-color)',
                borderRadius: 'var(--appearance-radius, 6px)',
                background: 'var(--bg-modal-hover)',
                color: 'var(--text-primary)',
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {attachment.name}
              </span>
              <span style={{ flexShrink: 0, color: 'var(--text-muted)' }}>
                {attachment.size_bytes >= 1024 * 1024
                  ? `${(attachment.size_bytes / (1024 * 1024)).toFixed(1)} MB`
                  : `${Math.max(1, Math.ceil(attachment.size_bytes / 1024))} KB`}
              </span>
            </button>
          ))}
        </div>
      )}
      <ConfirmationEmailBody body={conf.body} />
    </ConfirmationCard>
  );
}
