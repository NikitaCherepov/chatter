import { translateForLanguage } from '../i18n/index.js';
import { getUserById, ownsPersonalChat } from './chats.js';
import { hasActiveChatRun, runChatSteps, type ChatRunEmitter } from './chat-runner.js';
import { cancelBackgroundSubagents, type BackgroundSubagentResult } from './subagents/background.js';

import { conversationPlayback } from './conversation-playback.js';
export type ConversationReport = { worker_id: string; status: 'completed' | 'failed'; report: string };
type PendingReport = ConversationReport & { view_id?: string; deliveryFailed?: boolean };

const pendingReports = new Map<number, PendingReport[]>();
const activeViews = new Map<string, { active: boolean }>();
const viewKey = (userId: number, chatId: number, viewId: string | undefined) => JSON.stringify([userId, chatId, viewId]);

function readyEvent(userId: number, chatId: number, report: PendingReport) {
  return {
    type: 'chat_conversation_worker_ready', chat_id: chatId, owner_user_id: userId,
    worker_id: report.worker_id, view_id: report.view_id,
  };
}

export function conversationWorkerReady(userId: number, chatId: number, viewId?: string) {
  return conversationWorkerReportsReady(userId, chatId, viewId)[0];
}

export function conversationWorkerReportsReady(userId: number, chatId: number, viewId?: string) {
  if (!ownsPersonalChat(userId, chatId)) return [];
  return (pendingReports.get(chatId) ?? [])
    .filter(report => !report.deliveryFailed && (viewId === undefined || report.view_id === viewId))
    .map(report => readyEvent(userId, chatId, report));
}

export function endConversationWork(userId: number, chatId: number, viewId: string): void {
  if (!ownsPersonalChat(userId, chatId)) return;
  const key = viewKey(userId, chatId, viewId);
  const view = activeViews.get(key);
  console.info('[conversation-worker] conversation ended', { chatId, viewId, active: view?.active });
  if (view) view.active = false;
  activeViews.delete(key);
  cancelBackgroundSubagents({ userId, chatId, viewId, namespace: 'conversation' });
  const remaining = pendingReports.get(chatId)?.filter(report => report.view_id !== viewId);
  if (remaining?.length) pendingReports.set(chatId, remaining);
  else pendingReports.delete(chatId);
}

export function conversationOptions(userId: number, chatId: number, viewId: unknown, emit: ChatRunEmitter, playback?: unknown) {
  if (!ownsPersonalChat(userId, chatId)) throw new Error('conversation_requires_personal_chat');
  const clientViewId = typeof viewId === 'string' ? viewId.slice(0, 200) : undefined;
  const key = viewKey(userId, chatId, clientViewId);
  const view = activeViews.get(key) ?? { active: true };
  if (clientViewId) activeViews.set(key, view);
  const interruptedReports = new Set<string>();
  return {
    conversationMode: true,
    conversationPlayback: conversationPlayback(playback),
    isConversationActive: () => view.active,
    getConversationReports(workerId?: string): ConversationReport[] {
      if (!view.active || !ownsPersonalChat(userId, chatId)) return [];
      return (pendingReports.get(chatId) ?? [])
        .filter(report => report.view_id === clientViewId)
        .filter(report => workerId === undefined || report.worker_id === workerId)
        .map(({ worker_id, status, report }) => ({ worker_id, status, report }));
    },
    onConversationReportsInterrupted(reports: ConversationReport[]) {
      if (!view.active || !ownsPersonalChat(userId, chatId)) return;
      const current = pendingReports.get(chatId) ?? [];
      const restored: PendingReport[] = [];
      for (const report of reports) {
        interruptedReports.add(report.worker_id);
        if (current.some(item => item.worker_id === report.worker_id)) continue;
        const pending = { ...report, view_id: clientViewId };
        current.push(pending);
        restored.push(pending);
      }
      pendingReports.set(chatId, current);
      for (const report of restored) emit(readyEvent(userId, chatId, report));
    },
    onConversationReportsConsumed(reports: ConversationReport[], announcedWorkerId?: string) {
      const current = pendingReports.get(chatId);
      if (!current) return;
      // Every turn can see ready results. Only a dedicated announcement or a
      // recovery turn acknowledges delivery; a casual reply may skip the result.
      const visible = new Set(reports.map(report => report.worker_id));
      const consumed = new Set(current.filter(report => visible.has(report.worker_id)
        && (report.worker_id === announcedWorkerId || report.deliveryFailed || interruptedReports.has(report.worker_id)))
        .map(report => report.worker_id));
      const remaining = current.filter(report => !consumed.has(report.worker_id));
      if (remaining.length) pendingReports.set(chatId, remaining);
      else pendingReports.delete(chatId);
      for (const { worker_id } of current.filter(report => consumed.has(report.worker_id))) {
        console.info('[conversation-worker] report consumed', {
          chatId, workerId: worker_id, viewId: clientViewId, announcement: worker_id === announcedWorkerId,
        });
        emit({ type: 'chat_conversation_worker_consumed', chat_id: chatId, owner_user_id: userId, worker_id });
      }
    },
    onConversationReportDeliveryFailed(reports: ConversationReport[]) {
      const failed = new Set(reports.map(report => report.worker_id));
      for (const report of pendingReports.get(chatId) ?? []) {
        if (!failed.has(report.worker_id)) continue;
        report.deliveryFailed = true;
        emit({
          type: 'chat_conversation_worker_delivery_failed', chat_id: chatId, owner_user_id: userId,
          worker_id: report.worker_id, view_id: report.view_id,
        });
      }
    },
    onConversationWorkerResult(result: BackgroundSubagentResult) {
      if (result.status === 'cancelled' || !view.active || !ownsPersonalChat(userId, chatId)) {
        console.info('[conversation-worker] report ignored', {
          chatId, workerId: result.subagentId, viewId: clientViewId,
          status: result.status, active: view.active, ownsChat: ownsPersonalChat(userId, chatId),
        });
        return;
      }
      if (result.status === 'failed') console.warn('[conversation-worker] failed', { chatId, workerId: result.subagentId });
      const report = result.status === 'completed'
        ? result.result.answer.trim() || result.result.summary.trim()
        : '';
      const pending: PendingReport = {
        worker_id: result.subagentId, view_id: clientViewId, status: result.status,
        report: (report || translateForLanguage(getUserById(userId)?.language, 'chat.workerFailed')).slice(0, 24_000),
      };
      const current = pendingReports.get(chatId) ?? [];
      current.push(pending);
      pendingReports.set(chatId, current);
      console.info('[conversation-worker] report ready', { chatId, workerId: pending.worker_id, viewId: clientViewId });
      emit(readyEvent(userId, chatId, pending));
    },
  };
}

export function deliverConversationWorkerResult(
  userId: number, chatId: number, workerId: string, viewId: string, voiceRequestId: string, emit: ChatRunEmitter,
  preferredModel?: string,
): 'missing' | 'busy' | 'started' {
  if (!ownsPersonalChat(userId, chatId) || !pendingReports.get(chatId)?.some(report =>
    report.worker_id === workerId && report.view_id === viewId && !report.deliveryFailed)) {
    return 'missing';
  }
  if (hasActiveChatRun(chatId)) return 'busy';
  const options = conversationOptions(userId, chatId, viewId, emit);
  void runChatSteps(chatId, [{
    kind: 'worker-result', ownerUserId: userId, initiatorUserId: userId,
    options: {
      ...options,
      getConversationReports: () => options.getConversationReports(workerId),
      onConversationReportsConsumed: reports => options.onConversationReportsConsumed(reports, workerId),
      isVoice: true, clientViewId: viewId, voiceRequestId, preferredModel, skipUserHistory: true, countAsUserMessage: false,
    },
  }], emit);
  return 'started';
}
