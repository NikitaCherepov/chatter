import { useLayoutEffect, useState } from 'react';
import { getRoomStreamStatus, onBackendRestored, type RoomEvent } from './api';
import type { ChatMessageCache } from './chat-message-cache';
import type { RoomStreamState } from './room-stream-state';
import { latestWork, nextWork, sameReply, savedWork, type Work } from './activity-pane';

// Mounted once per observed chat. Keep just the latest response and an optional
// pinned response. Inactive rooms don't necessarily get a final history write.
export function useActivitySource(chatId: number, streams: RoomStreamState, cache: ChatMessageCache,
  background: boolean, messageId?: number) {
  const [work, setWork] = useState<Work>();
  useLayoutEffect(() => {
    let source: Work | undefined;
    let lastSaved: ReturnType<typeof latestWork>;
    function readHistory() {
      const messages = cache.read(chatId)?.messages;
      const saved = messageId ? messages?.find(m => m.id === messageId) : latestWork(messages);
      if (!saved || saved === lastSaved) return;
      lastSaved = saved;
      if (source?.live || (source?.messageId && source.messageId > saved.id)) return;
      const read = savedWork(saved);
      source = sameReply(source, read) ? { ...read, streamId: source?.streamId } : read;
      setWork(source);
    }
    function update(event?: RoomEvent) {
      if (messageId && (event?.type !== 'chat_subagent_trace' || event.message_id !== messageId)) return;
      source = nextWork(source, messageId ? null : streams.snapshot(chatId), event);
      setWork(source);
    }
    readHistory();
    if (!messageId && streams.snapshot(chatId)) update();
    setWork(source);
    const unwatch = streams.watchWork(chatId, update);
    const unsubscribe = cache.subscribe(chatId, readHistory);
    return () => { unwatch(); unsubscribe(); };
  }, [chatId, streams, cache, messageId]);

  // Visible chats already recover through useChatStreamRecovery.
  useLayoutEffect(() => {
    if (!background || messageId) return;
    let disposed = false;
    const off = onBackendRestored(async () => {
      const revision = streams.revision(chatId);
      try {
        const status = await getRoomStreamStatus(chatId);
        if (disposed || revision !== streams.revision(chatId)) return;
        if (status.stream) streams.restore(chatId, status.stream);
        else if (!status.active) streams.clear(chatId);
      } catch {
        if (!disposed && revision === streams.revision(chatId)) setWork(last => nextWork(last));
      }
    });
    return () => { disposed = true; off(); };
  }, [background, chatId, messageId, streams]);
  return work;
}
