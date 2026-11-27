import * as api from './api';
import {
  integrationGuard,
  type IntegrationContext,
  type IntegrationHandler,
} from './settings-integration-context';
import type {
  SettingsImportKind,
  SettingsImportTicket,
  SettingsImportOutput,
} from '../../main/settings-integrations-contract';

type Pending = {
  ticket: SettingsImportTicket;
  file?: api.CharacterCardFile;
  chats?: api.SillyTavernChatFile[];
  backup?: string;
};
const base64 = (buffer: ArrayBuffer) => {
  const bytes = new Uint8Array(buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768)
    text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
};
export function createImportSettingsRequests(
  context: IntegrationContext,
): Record<string, IntegrationHandler> {
  let pending: Pending | undefined;
  const snapshot = () => ({
    kinds: ['character', 'personas', 'chats', 'backup'] as SettingsImportKind[],
    available: typeof window.electronAPI?.pickAttachmentFiles === 'function',
    pending: pending ? [pending.ticket] : [],
  });
  const drop = async () => {
    const previous = pending;
    pending = undefined;
    if (previous?.backup) await api.cancelSillyTavernBackup(previous.backup);
  };
  const refreshAccount = async () => {
    if (!context.current()) return;
    const user = await api.fetchMe();
    if (context.current() && user.id === context.userId) context.accountChanged?.(user);
  };
  return {
    data: async (op, p, current, signal, progress) => {
      const guard = integrationGuard(context, current);
      guard();
      if (op === 'getState') return { result: snapshot() };
      if (op === 'choose') {
        if (!snapshot().available) throw new Error('settings_desktop_required');
        const kind = p.kind as SettingsImportKind;
        const selection = await window.electronAPI.pickAttachmentFiles(
          ('import-' + kind) as 'import-character',
        );
        guard();
        if (selection.canceled || !selection.selectionId)
          return { result: { ticket: null, state: snapshot() } };
        const id = selection.selectionId;
        let prepared: Pending | undefined;
        try {
          const max = kind === 'backup' ? 256 * 1024 * 1024 : 50 * 1024 * 1024;
          if (selection.files.reduce((sum, file) => sum + file.size, 0) > max)
            throw new Error('attachment_source_too_large');
          if (kind !== 'chats' && selection.files.length !== 1)
            throw new Error('settings_bad_request');
          const files = selection.files.map((file) => ({ name: file.name, size: file.size }));
          const ticketId = crypto.randomUUID();
          progress?.({ phase: 'reading', done: 0, total: files.length });
          if (kind === 'backup') {
            const bytes = await window.electronAPI.readPickedAttachment(
              id,
              selection.files[0].index,
            );
            guard();
            const result = await api.previewSillyTavernBackup(
              new Blob([bytes], { type: 'application/zip' }),
            );
            if (!current() || !context.current()) {
              if (context.current()) await api.cancelSillyTavernBackup(result.import_id);
              throw new Error('settings_request_canceled');
            }
            prepared = {
              ticket: { id: ticketId, kind, files, preview: result.preview },
              backup: result.import_id,
            };
          } else {
            const payload: api.SillyTavernChatFile[] = [];
            for (const [index, file] of selection.files.entries()) {
              guard();
              const bytes = await window.electronAPI.readPickedAttachment(id, file.index);
              guard();
              payload.push({ file_name: file.name, base64: base64(bytes) });
              progress?.({ phase: 'reading', done: index + 1, total: files.length });
            }
            if (kind === 'chats') {
              const result = await api.previewSillyTavernChats(payload);
              guard();
              prepared = {
                ticket: { id: ticketId, kind, files, preview: result.previews },
                chats: payload,
              };
            } else {
              const file = {
                ...payload[0],
                mime_type: files[0].name.toLowerCase().endsWith('.png')
                  ? 'image/png'
                  : 'application/json',
              };
              if (kind === 'character') {
                const result = await api.previewCharacterCard(file);
                guard();
                prepared = { ticket: { id: ticketId, kind, files, preview: result.preview }, file };
              } else {
                const result = await api.previewSillyTavernPersonas(file);
                guard();
                prepared = { ticket: { id: ticketId, kind, files, preview: result.preview }, file };
              }
            }
          }
          guard();
          await drop();
          guard();
          pending = prepared;
          return { result: { ticket: prepared.ticket, state: snapshot() } };
        } finally {
          await window.electronAPI.releasePickedAttachments(id);
        }
      }
      if (!pending || pending.ticket.id !== p.id) throw new Error('settings_import_expired');
      if (op === 'cancel') {
        await drop();
        guard();
        return { result: { state: snapshot(), output: undefined } };
      }
      if (op !== 'apply') throw new Error('settings_bad_request');
      const active = pending;
      let output: SettingsImportOutput;
      if (active.backup) {
        const cancel = () => {
          if (context.current()) void api.cancelSillyTavernBackup(active.backup!).catch(() => {});
        };
        signal.addEventListener('abort', cancel, { once: true });
        try {
          const result = await api.importSillyTavernBackup(
            active.backup,
            (value) => {
              if (current())
                progress?.({ phase: value.stage, done: value.done, total: value.total });
            },
            signal,
          );
          output = { kind: 'backup', result: result.result };
        } finally {
          signal.removeEventListener('abort', cancel);
        }
      } else if (active.ticket.kind === 'character') {
        const result = await api.importCharacterCard(active.file!);
        output = { kind: 'character', promptId: result.prompt.id };
      } else if (active.ticket.kind === 'personas') {
        const result = await api.importSillyTavernPersonas(active.file!);
        output = {
          kind: 'personas',
          created: result.created,
          updated: result.updated,
          activePersonaId: result.active_persona_id,
        };
      } else {
        const result = await api.importSillyTavernChats(active.chats!);
        output = {
          kind: 'chats',
          chats: result.results.map((row) => ({
            id: row.chat_id,
            status: row.status,
            messageCount: row.message_count,
            name: row.file_name,
          })),
        };
      }
      // Import is committed on the server even if the theme closes while waiting for the reply.
      if (context.current()) {
        if (pending === active) pending = undefined;
        await context.client.invalidateQueries({
          queryKey: ['settings', context.base, context.userId],
        });
        await refreshAccount();
        const ids =
          output.kind === 'chats'
            ? output.chats.filter((row) => row.status === 'created').map((row) => row.id)
            : output.kind === 'backup'
              ? output.result.chats.chat_ids
              : [];
        if (ids.length) context.chatCreated?.(ids[0], false);
      }
      guard();
      return { result: { state: snapshot(), output } };
    },
  };
}
