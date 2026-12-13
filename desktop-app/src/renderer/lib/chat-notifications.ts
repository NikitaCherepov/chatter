import type { TFunction } from 'i18next';
import type { DesktopActionPayload } from './api';

export const cleanNotificationText = (value: string, maxLength = 240) => {
  const clean = value
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`>#-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
};

export function showNativeNotification(payload: Parameters<typeof window.electronAPI.showDesktopNotification>[0]) {
  void window.electronAPI.showDesktopNotification(payload).catch((error) => {
    console.warn('[notifications] failed to show:', error);
  });
}

export function notifyConfirmationAction(action: DesktopActionPayload, viewChatId: number | null, t: TFunction) {
  const value = action.value as Record<string, unknown> | undefined;
  const confirmationId = typeof value?.confirmation_id === 'string' ? value.confirmation_id : '';
  if (!confirmationId) return;

  let body = '';
  let sensitive = false;
  let reviewOnly = false;
  switch (action.action) {
    case 'devops_confirmation':
      body = String(value?.command || '');
      sensitive = value?.needs_sudo_password === true || value?.needs_new_password === true;
      break;
    case 'mcp_confirmation':
      body=String(value?.server_name||'MCP')+' / '+String(value?.target||'');sensitive=true;
      reviewOnly=value?.operation!=='tool'&&value?.operation!=='resource';
      break;
    case 'pc_command_confirmation':
      body = String(value?.command || '');
      break;
    case 'browser_action_confirmation': {
      body = String(value?.description || value?.url || '');
      const target = value?.target_element as { sensitive?: boolean; inputType?: string } | undefined;
      sensitive = target?.sensitive === true || target?.inputType === 'password';
      break;
    }
    case 'browser_download_confirmation':
      body = t('chat.desktopNotifications.downloadFile', { filename: String(value?.filename || '') });
      sensitive = true;
      break;
    case 'file_action_confirmation':
      body = String(value?.file_path || '');
      break;
    case 'edit_file_lines_confirmation':
      body = String(value?.file_path || '');
      break;
    case 'screen_capture_confirmation':
      body = t('chat.screenCapture.title');
      sensitive = true;
      break;
    case 'webcam_capture_confirmation':
      body = t('chat.desktopNotifications.cameraAccess');
      sensitive = true;
      break;
    case 'email_confirmation':
      body = t('chat.desktopNotifications.emailSend', { to: String(value?.to || ''), subject: String(value?.subject || '') });
      sensitive = true;
      break;
    case 'suggest_server_creds_update':
      body = t('chat.desktopNotifications.credentialsUpdate', { server: String(value?.server_name || '') });
      sensitive = true;
      break;
    default: {
      if (!action.action.endsWith('_confirmation')) return;
      body = String(
        value?.description
        || value?.title
        || value?.command
        || value?.reason
        || value?.purpose
        || value?.filename
        || value?.file_path
        || t('chat.desktopNotifications.sensitiveTitle'),
      );
      sensitive = true;
      reviewOnly = true;
      break;
    }
  }
  if (!body.trim()) return;
  const warning = sensitive
    ? t('chat.desktopNotifications.sensitiveWarning')
    : t('chat.desktopNotifications.standardWarning');
  showNativeNotification({
    id: `confirmation:${confirmationId}`,
    title: sensitive
      ? t('chat.desktopNotifications.sensitiveTitle')
      : t('chat.desktopNotifications.commandTitle'),
    body: `${cleanNotificationText(body, 300)}\n\n${warning}`,
    chatId: viewChatId ?? undefined,
    confirmationId,
    sensitive,
    reviewOnly,
    actions: { open: t('chat.desktopNotifications.open'), allow: t('chat.desktopNotifications.allow'), decline: t('chat.desktopNotifications.decline') },
  });
}
