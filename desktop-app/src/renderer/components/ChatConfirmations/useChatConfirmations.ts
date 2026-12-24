import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import * as api from '../../lib/api';
import { handleDesktopAction } from '../../lib/tools';
import { notifyConfirmationAction } from '../../lib/chat-notifications';
import type { McpConfirmation } from '../McpConfirmationCard';
import { browserActionCard, browserDownloadCard } from './browser';
import { devopsCommandCard, pcCommandCard } from './commands';
import { captureCard, editFileLinesCard, emailCard, fileActionCard } from './dataAccess';
import { chatLinkCard, credentialsCard, mcpCard, runbookCard } from './suggestions';
import type {
  BrowserActionConfirmation, BrowserDownloadConfirmation, CaptureConfirmation, DevopsConfirmation,
  EditFileLinesConfirmation, EmailAttachment, EmailConfirmation, FileActionConfirmation,
  PcCommandConfirmation, PendingChatLink, PendingCredsUpdate, PendingRunbook,
} from './types';

type Options = {
  setViewChatId: (chatId: number) => void;
  handleOpenEmailAttachment: (attachment: EmailAttachment) => void;
};

/** One pending list and submission lock for the composer, shell and native notification actions. */
export function useChatConfirmations({ setViewChatId, handleOpenEmailAttachment }: Options) {
  const { t } = useTranslation();
  const arrivals = useRef(new Map<string, { order: number; chatId?: number }>());
  const recordArrival = (id: string, chatId?: number) => {
    if (!arrivals.current.has(id)) arrivals.current.set(id, { order: arrivals.current.size, chatId });
  };
  const [pendingChatLinks, setPendingChatLinks] = useState<PendingChatLink[]>([]);
  const [devopsConfirmations, setDevopsConfirmations] = useState<DevopsConfirmation[]>([]);
  const [pendingRunbooks, setPendingRunbooks] = useState<PendingRunbook[]>([]);
  const [pendingCredsUpdates, setPendingCredsUpdates] = useState<PendingCredsUpdate[]>([]);
  const [mcpConfirmations, setMcpConfirmations] = useState<McpConfirmation[]>([]);
  const [pcCommandConfirmations, setPcCommandConfirmations] = useState<PcCommandConfirmation[]>([]);
  const [browserActionConfirmations, setBrowserActionConfirmations] = useState<BrowserActionConfirmation[]>([]);
  const [browserDownloadConfirmations, setBrowserDownloadConfirmations] = useState<BrowserDownloadConfirmation[]>([]);
  const confirmationSubmissionsRef = useRef(new Set<string>());
  const [submittingConfirmationIds, setSubmittingConfirmationIds] = useState<Set<string>>(new Set());
  const [fileActionConfirmations, setFileActionConfirmations] = useState<FileActionConfirmation[]>([]);
  const [editFileLinesConfirmations, setEditFileLinesConfirmations] = useState<EditFileLinesConfirmation[]>([]);
  const autoApprovingFileIdsRef = useRef(new Set<string>());
  const autoApprovedFileIdsRef = useRef(new Set<string>());
  const [webcamCaptureConfirmations, setWebcamCaptureConfirmations] = useState<CaptureConfirmation[]>([]);
  const [emailConfirmations, setEmailConfirmations] = useState<EmailConfirmation[]>([]);

  const beginConfirmationSubmission = useCallback((confirmationId: string) => {
    if (confirmationSubmissionsRef.current.has(confirmationId)) return false;
    confirmationSubmissionsRef.current.add(confirmationId);
    setSubmittingConfirmationIds(new Set(confirmationSubmissionsRef.current));
    return true;
  }, []);

  const finishConfirmationSubmission = useCallback((confirmationId: string) => {
    confirmationSubmissionsRef.current.delete(confirmationId);
    setSubmittingConfirmationIds(new Set(confirmationSubmissionsRef.current));
  }, []);

  const removeConfirmation = useCallback((confirmationId: string, status?: string) => {
    setDevopsConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
    setPendingCredsUpdates(prev => prev.filter(c => c.confirmation_id !== confirmationId));
    setPcCommandConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
    setMcpConfirmations(prev => prev.flatMap<McpConfirmation>(item => {
      if (item.confirmation_id !== confirmationId) return [item];
      if (status !== 'executing') return [];
      if (item.operation === 'install' || item.operation === 'install_config') return [{ ...item, phase: 'installing' }];
      return item.operation === 'authorize' ? [item] : [];
    }));
    setBrowserActionConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
    setBrowserDownloadConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
    setFileActionConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
    setEditFileLinesConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
    setWebcamCaptureConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
    setEmailConfirmations(prev => prev.filter(c => c.confirmation_id !== confirmationId));
  }, []);

  // A write and a line edit use the same session grant. Reads always go to the composer.
  const checkWriteGrant = async (id: string, path: string, requestReview: () => void) => {
    if (autoApprovedFileIdsRef.current.has(id) || autoApprovingFileIdsRef.current.has(id)) return;
    autoApprovingFileIdsRef.current.add(id);
    try {
      if (await window.electronAPI.canAutoWrite(path)) {
        await api.apiFetch('/api/v1/pc-commands/approve', {
          method: 'POST',
          body: JSON.stringify({ confirmation_id: id, approved: true }),
        });
        autoApprovedFileIdsRef.current.add(id);
        return;
      }
    } catch {
      // If the grant cannot be checked or submitted, keep the decision with the user.
    } finally {
      autoApprovingFileIdsRef.current.delete(id);
    }
    requestReview();
  };

  const handleDesktopRequest = (action: api.DesktopActionPayload) => {
    const incomingConfirmationId = (action.value as { confirmation_id?: string } | undefined)?.confirmation_id;
    if (incomingConfirmationId && (action.action.endsWith('_confirmation') || action.action === 'suggest_server_creds_update')) {
      // The same approval can arrive on the chat stream and the desktop socket.
      if (arrivals.current.has(incomingConfirmationId)) return;
      recordArrival(incomingConfirmationId, action.chat_id);
    }
    if (action.action === 'confirmation_resolved' && action.value) {
      const val = action.value as { confirmation_id?: string; status?: string };
      const confirmationId = val.confirmation_id;
      if (!confirmationId) return;
      removeConfirmation(confirmationId, val.status);
      finishConfirmationSubmission(confirmationId);
      void window.electronAPI.dismissDesktopNotification(`confirmation:${confirmationId}`).catch(() => {});
      return;
    }
    if (action.action !== 'file_action_confirmation' && action.action !== 'edit_file_lines_confirmation') {
      notifyConfirmationAction(action, t);
    }
    if (action.action === 'devops_confirmation' && action.value) {
      const val = action.value as Partial<DevopsConfirmation>;
      if (val.confirmation_id && val.command) {
        setDevopsConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === val.confirmation_id)) return prev;
          return [...prev, {
            confirmation_id: val.confirmation_id!,
            server_name: val.server_name || t('common.unknown'),
            server_id: val.server_id || 0,
            host: val.host || '',
            command: val.command!,
            description: typeof val.description==='string'?val.description.slice(0,400):undefined,
            assessment: val.assessment,
            needs_sudo_password: Boolean(val.needs_sudo_password),
            needs_new_password: Boolean(val.needs_new_password),
            new_username: val.new_username,
          }];
        });
      }
    }
    if (action.action === 'suggest_devops_runbook' && action.value) {
      const val = action.value as Partial<PendingRunbook>;
      if (val.title && val.content) {
        const id = 'runbook-' + crypto.randomUUID();
        recordArrival(id, action.chat_id);
        setPendingRunbooks(prev => [...prev, { id, title: val.title!, content: val.content!, commands: val.commands || [] }]);
      }
    }
    if (action.action === 'suggest_server_creds_update' && action.value) {
      const val = action.value as Partial<PendingCredsUpdate>;
      if (val.server_id && val.new_username && val.reason) {
        setPendingCredsUpdates(prev => [...prev, {
          confirmation_id: val.confirmation_id,
          server_id: val.server_id!,
          server_name: val.server_name || '',
          current_username: val.current_username || '',
          new_username: val.new_username!,
          reason: val.reason!,
          use_ssh_key: val.use_ssh_key === true,
          remove_password: val.remove_password || false,
        }]);
      }
    }
    if (action.action === 'mcp_install_progress' && action.value) {
      const { confirmation_id, phase } = action.value as { confirmation_id?: string; phase?: string };
      if (phase === 'installing' || phase === 'connecting') {
        setMcpConfirmations(previous => previous.map(item => item.confirmation_id === confirmation_id &&
          (item.operation === 'install' || item.operation === 'install_config') ? { ...item, phase } : item));
      }
      return;
    }
    if (action.action === 'mcp_confirmation' && action.value) {
      const val = action.value as McpConfirmation;
      if (val.confirmation_id && val.target) {
        setMcpConfirmations(previous => previous.some(item => item.confirmation_id === val.confirmation_id)
          ? previous : [...previous, val]);
      }
    }
    if (action.action === 'pc_command_confirmation' && action.value) {
      const val = action.value as Partial<PcCommandConfirmation>;
      if (val.confirmation_id && val.command) {
        setPcCommandConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === val.confirmation_id)) return prev;
          return [...prev, {
            confirmation_id: val.confirmation_id!,
            command: val.command!,
            description: typeof val.description==='string'?val.description.slice(0,400):undefined,
            assessment: val.assessment,
          }];
        });
      }
    }
    if (action.action === 'browser_action_confirmation' && action.value) {
      const val = action.value as Partial<BrowserActionConfirmation>;
      if (val.confirmation_id && val.action_type && val.description) {
        setBrowserActionConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === val.confirmation_id)) return prev;
          return [...prev, {
            confirmation_id: val.confirmation_id!,
            action_type: val.action_type!,
            description: val.description!,
            url: val.url,
            text: val.text,
            key: val.key,
            origin: val.origin,
            target_element: val.target_element,
          }];
        });
      }
    }
    if (action.action === 'browser_action_confirmation_resolved' && action.value) {
      const val = action.value as { confirmation_id?: string };
      if (val.confirmation_id) {
        setBrowserActionConfirmations(prev => prev.filter(c => c.confirmation_id !== val.confirmation_id));
        finishConfirmationSubmission(val.confirmation_id);
      }
    }
    if (action.action === 'browser_download_confirmation' && action.value) {
      const val = action.value as Partial<BrowserDownloadConfirmation>;
      if (val.confirmation_id && val.download_id && val.filename) {
        setBrowserDownloadConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === val.confirmation_id)) return prev;
          return [...prev.filter(c => c.download_id !== val.download_id), {
            confirmation_id: val.confirmation_id!,
            download_id: val.download_id!,
            filename: val.filename!,
            url: val.url || '',
            mime_type: val.mime_type,
            total_bytes: val.total_bytes,
            origin: val.origin,
          }];
        });
      }
    }
    if (action.action === 'browser_download_confirmation_resolved' && action.value) {
      const val = action.value as { confirmation_id?: string; download_id?: string };
      if (val.confirmation_id || val.download_id) {
        setBrowserDownloadConfirmations(prev => prev.filter(c =>
          c.confirmation_id !== val.confirmation_id && c.download_id !== val.download_id
        ));
        if (val.confirmation_id) finishConfirmationSubmission(val.confirmation_id);
      }
    }
    if (action.action === 'file_action_confirmation' && action.value) {
      const val = action.value as Partial<FileActionConfirmation>;
      const { confirmation_id, file_path, action_type } = val;
      if (confirmation_id && file_path && action_type) {
        const enqueue = () => setFileActionConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === confirmation_id)) return prev;
          return [...prev, {
            confirmation_id, file_path, action_type, mode: val.mode, size_bytes: val.size_bytes,
            content_preview: val.content_preview, start_line: val.start_line, max_lines: val.max_lines,
          }];
        });
        if (action_type === 'write') {
          void checkWriteGrant(confirmation_id, file_path, () => {
            notifyConfirmationAction(action, t);
            enqueue();
          });
          return;
        }
        notifyConfirmationAction(action, t);
        enqueue();
      }
    }
    if (action.action === 'edit_file_lines_confirmation' && action.value) {
      const val = action.value as Partial<EditFileLinesConfirmation>;
      const { confirmation_id, file_path } = val;
      if (confirmation_id && file_path) {
        void checkWriteGrant(confirmation_id, file_path, () => {
          notifyConfirmationAction(action, t);
          setEditFileLinesConfirmations(prev => {
            if (prev.some(c => c.confirmation_id === confirmation_id)) return prev;
            return [...prev, {
              confirmation_id, file_path, start_line: val.start_line ?? 0, end_line: val.end_line ?? 0,
              old_content_preview: val.old_content_preview, new_content_preview: val.new_content_preview,
            }];
          });
        });
      }
    }

    if ((action.action === 'webcam_capture_confirmation' || action.action === 'screen_capture_confirmation') && action.value) {
      const val = action.value as Partial<CaptureConfirmation>;
      if (val.confirmation_id) {
        setWebcamCaptureConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === val.confirmation_id)) return prev;
          return [...prev, {
            confirmation_id: val.confirmation_id!,
            purpose: val.purpose || t(action.action === 'screen_capture_confirmation' ? 'chat.screenCapture.defaultTask' : 'chat.webcam.defaultTask'),
            ...(action.action === 'screen_capture_confirmation' ? { capture_type: 'screen' as const, display_id: val.display_id || '' } : {}),
            camera_name: val.camera_name || 'default',
          }];
        });
      }
    }

    if (action.action === 'email_confirmation' && action.value) {
      const val = action.value as {
        confirmation_id?: string;
        from?: string;
        to?: string;
        subject?: string;
        body?: string;
        attachments?: Array<{ url?: string; name?: string; mime_type?: string; size_bytes?: number }>;
      };
      if (val.confirmation_id && val.to && val.subject && val.body) {
        setEmailConfirmations(prev => {
          if (prev.some(c => c.confirmation_id === val.confirmation_id)) return prev;
          return [...prev, {
            confirmation_id: val.confirmation_id!,
            from: val.from || '',
            to: val.to!,
            subject: val.subject!,
            body: val.body!,
            attachments: Array.isArray(val.attachments)
              ? val.attachments
                .filter(attachment => Boolean(attachment.url && attachment.name))
                .map(attachment => ({
                  url: attachment.url!,
                  name: attachment.name!,
                  mime_type: attachment.mime_type || 'application/octet-stream',
                  size_bytes: Number(attachment.size_bytes) || 0,
                }))
              : [],
          }];
        });
      }
    }
    if (action.action === 'suggest_chat_link' && action.value) {
      const val = action.value as Partial<PendingChatLink>;
      if (val.chat_id && val.title) {
        const id = `chat-link-${action.chat_id ?? 'global'}-${val.chat_id}`;
        recordArrival(id, action.chat_id);
        setPendingChatLinks(prev => {
          if (prev.some(c => c.id === id)) return prev;
          return [...prev, { id, chat_id: val.chat_id!, title: val.title! }];
        });
      }
    }
    handleDesktopAction(action);
  };

  const resolveNotificationConfirmation = useEffectEvent(async (
    confirmationId: string,
    decision: 'allow' | 'decline',
  ) => {
    const devops = devopsConfirmations.find(c => c.confirmation_id === confirmationId);
    const credentials = pendingCredsUpdates.find(c => c.confirmation_id === confirmationId);
    const mcp=mcpConfirmations.find(c=>c.confirmation_id===confirmationId);
    const pcCommand = pcCommandConfirmations.find(c => c.confirmation_id === confirmationId);
    const browserAction = browserActionConfirmations.find(c => c.confirmation_id === confirmationId);
    const browserDownload = browserDownloadConfirmations.find(c => c.confirmation_id === confirmationId);
    const fileAction = fileActionConfirmations.find(c => c.confirmation_id === confirmationId);
    const fileEdit = editFileLinesConfirmations.find(c => c.confirmation_id === confirmationId);
    const webcam = webcamCaptureConfirmations.find(c => c.confirmation_id === confirmationId);
    const email = emailConfirmations.find(c => c.confirmation_id === confirmationId);
    if (!mcp && !devops && !credentials && !pcCommand && !browserAction && !browserDownload && !fileAction && !fileEdit && !webcam && !email) return;

    const browserSensitive = browserAction?.target_element?.sensitive === true
      || browserAction?.target_element?.inputType === 'password';
    const sensitive = Boolean(
      mcp || credentials || browserDownload || webcam || email || browserSensitive
      || devops?.needs_sudo_password || devops?.needs_new_password,
    );
    // Sensitive actions intentionally cannot be approved directly from a notification.
    if (decision === 'allow' && sensitive) return;
    if (!beginConfirmationSubmission(confirmationId)) return;
    try {
      const endpoint = email
        ? '/api/v1/email/approve'
        : (devops || credentials)
          ? '/api/v1/devops/approve'
          : '/api/v1/pc-commands/approve';
      await api.apiFetch(endpoint, {
        method: 'POST',
        body: JSON.stringify({ confirmation_id: confirmationId, approved: decision === 'allow' }),
      });
      removeConfirmation(confirmationId);
      if (decision === 'allow') toast.success(t('chat.toasts.commandApproved'));
    } catch (error) {
      toast.error(api.getApiErrorMessage(error, t('chat.toasts.commandApprovalFailed')));
    } finally {
      finishConfirmationSubmission(confirmationId);
    }
  });

  useEffect(() => window.electronAPI.onNotificationConfirmationAction(({ confirmationId, action }) => {
    void resolveNotificationConfirmation(confirmationId, action);
  }), []);

  useEffect(() => window.electronAPI.onBrowserDownloadResolved(({ download_id }) => {
    if (download_id) setBrowserDownloadConfirmations(prev => prev.filter(c => c.download_id !== download_id));
  }), []);

  // The shell projects props from the actual cards, including their original action handlers.
  const pendingCards = useMemo(() => {
    const confirmationSubmissions = {
      t, submittingConfirmationIds, beginConfirmationSubmission, finishConfirmationSubmission,
    };
    return [
      ...pendingRunbooks.map(rb => runbookCard(rb, setPendingRunbooks, t)),
      ...mcpConfirmations.map(conf => mcpCard(conf, setMcpConfirmations, t)),
      ...pendingChatLinks.map(link => chatLinkCard(link, setPendingChatLinks, t, setViewChatId)),
      ...devopsConfirmations.map(conf => devopsCommandCard(conf, setDevopsConfirmations, confirmationSubmissions)),
      ...browserActionConfirmations.map(conf => browserActionCard(conf, setBrowserActionConfirmations, confirmationSubmissions)),
      ...browserDownloadConfirmations.map(conf => browserDownloadCard(conf, setBrowserDownloadConfirmations, confirmationSubmissions)),
      ...pcCommandConfirmations.map(conf => pcCommandCard(conf, setPcCommandConfirmations, confirmationSubmissions)),
      ...fileActionConfirmations.map(conf => fileActionCard(conf, setFileActionConfirmations, t, autoApprovedFileIdsRef)),
      ...editFileLinesConfirmations.map(conf => editFileLinesCard(conf, setEditFileLinesConfirmations, t, autoApprovedFileIdsRef)),
      ...webcamCaptureConfirmations.map(conf => captureCard(conf, setWebcamCaptureConfirmations, t)),
      ...emailConfirmations.map(conf => emailCard(conf, setEmailConfirmations, t, handleOpenEmailAttachment)),
      ...pendingCredsUpdates.map(update => credentialsCard(update, setPendingCredsUpdates, t)),
    ];
  }, [
    t, submittingConfirmationIds, beginConfirmationSubmission, finishConfirmationSubmission,
    pendingRunbooks, mcpConfirmations, pendingChatLinks, setViewChatId, devopsConfirmations,
    browserActionConfirmations, browserDownloadConfirmations, pcCommandConfirmations,
    fileActionConfirmations, editFileLinesConfirmations, webcamCaptureConfirmations,
    emailConfirmations, handleOpenEmailAttachment, pendingCredsUpdates,
  ]);

  return { handleDesktopRequest, arrivals, recordArrival, pendingCards };
}
