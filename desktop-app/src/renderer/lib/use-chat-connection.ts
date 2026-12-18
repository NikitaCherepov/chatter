import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import * as api from './api';

const connectionToastId = 'desktop-websocket-reconnect';
export const updateNoticeOptions = {
  id: connectionToastId,
  richColors: false,
  action: undefined,
  duration: 5000,
};

export function useChatConnection() {
  const { t } = useTranslation();
  const connection = useSyncExternalStore(
    api.onWebSocketConnectionState,
    api.getWebSocketConnectionState,
  );
  const wasUpdating = useRef(false);
  const notice =
    connection.serverUpdating && connection.status !== 'failed' ? 'updating' : connection.status;
  const reconnectAttempt = notice === 'reconnecting' ? connection.attempt : 0;
  const notifyIfUpdating = useCallback(() => {
    const current = api.getWebSocketConnectionState();
    if (!current.serverUpdating || current.status === 'failed') return false;
    toast.info(t('chat.desktopConnection.updating'), updateNoticeOptions);
    return true;
  }, [t]);

  useEffect(() => {
    const id = connectionToastId;
    if (notice === 'updating') {
      notifyIfUpdating();
    } else if (notice === 'connected' && wasUpdating.current) {
      toast.success(t('chat.desktopConnection.ready'), {
        id,
        richColors: false,
        action: undefined,
        duration: 3000,
      });
    } else if (notice === 'reconnecting') {
      toast.loading(
        t('chat.desktopConnection.waiting', {
          attempt: reconnectAttempt,
          total: connection.maxAttempts,
        }),
        { id, duration: Infinity, action: undefined },
      );
    } else if (notice === 'failed') {
      toast.error(t('chat.desktopConnection.failed'), {
        id,
        richColors: true,
        duration: Infinity,
        action: { label: t('chat.desktopConnection.retry'), onClick: api.reconnectWebSocket },
      });
    } else {
      toast.dismiss(id);
    }
    wasUpdating.current = connection.serverUpdating;
  }, [
    notice,
    reconnectAttempt,
    connection.maxAttempts,
    connection.serverUpdating,
    notifyIfUpdating,
    t,
  ]);

  return { connection, notifyIfUpdating };
}
