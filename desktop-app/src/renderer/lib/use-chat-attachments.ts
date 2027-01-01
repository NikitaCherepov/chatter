import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type {
  AppearanceComposerAction,
  AppearancePasteAction,
  AppearanceShellState,
} from '../../main/appearance-shell-types';
import { attachmentLimits, uploadDocuments, storageAttachmentErrorCodes, type AttachmentLimits } from './attachment-upload';
import { captureDesktopRequestScope, trackDesktopOperation, type AuthResponse } from './api';
import {
  ALLOWED_DOC_EXTENSIONS,
  ALLOWED_IMAGE_FORMATS,
  MAX_DOC_SIZE, prepareDraftImage, isDraftImage, isDraftDocument,
  type DraftAttachment,
  type DocumentItem,
} from './attachment-files';
import { createChatAtom, useDesktopChatAtom, useDesktopChatValue, type useDesktopChatView } from './desktop-chat-view';
import { DEFAULT_MAX_IMAGE_ATTACHMENTS_TOTAL_BYTES } from './imageCompression';

type Options = {
  desktopView: ReturnType<typeof useDesktopChatView>;
  user: AuthResponse['user'] | null;
  composerEpoch: number;
  composerMountedRef: RefObject<boolean>;
  attachmentsBlocked: boolean;
  setShowAttachModal: (open: boolean) => void;
};

type AttachmentProgress = { item: DocumentItem; percent?: number; error?: string };

function releasePreviews(items: DraftAttachment[]) {
  for (const item of items) if (isDraftImage(item)) URL.revokeObjectURL(item.preview);
}

/** The native composer, shells and widgets share the same per-chat draft. */
export function useChatAttachments({
  desktopView,
  user,
  composerEpoch,
  composerMountedRef,
  attachmentsBlocked,
  setShowAttachModal,
}: Options) {
  const { t } = useTranslation();
  const [limits, setLimits] = useState<AttachmentLimits | null>();
  useEffect(() => {
    const current = captureDesktopRequestScope();
    attachmentLimits(current).then(value => { if (current()) setLimits(value); }).catch(() => {});
  }, [user?.id]);
  const maxDocumentBytes = limits ? limits.fileMiB * 1024 * 1024 : MAX_DOC_SIZE;
  const draft = useDesktopChatAtom<DraftAttachment[]>(desktopView, 'attachments', () => [], releasePreviews, true);
  const items = useSyncExternalStore(draft.subscribe, draft.read);
  const attachedImages = useMemo(() => items.filter(isDraftImage), [items]);
  const attachedDocuments = useMemo(() => items.filter(isDraftDocument), [items]);
  const hasAttachments = items.length > 0;
  // A send removes only its own snapshot. New pastes stay in the composer, even on retry.
  const removeSent = useCallback(() => {
    draft.set(current => current.filter(item => !items.includes(item)));
  }, [draft, items]);
  const restoreSent = useCallback(() => {
    draft.set(current => [...items.filter(item => !current.includes(item)), ...current]);
  }, [draft, items]);
  const [expiry, setTtlDays] = useDesktopChatValue(desktopView, 'attachment-expiry', () => 0, undefined, true);
  const ttlDays = hasAttachments ? expiry : 0;
  const work = useMemo(() => ({
    queue: Promise.resolve(), upload: null as AbortController | null,
    progress: createChatAtom<AttachmentProgress | null>(null),
    get current() { return !!this.upload || draft.read().some(item => 'pending' in item); },
  }), [composerEpoch, draft]);
  useEffect(() => () => {
    work.upload?.abort();
    if (draft.read().some(item => 'pending' in item)) {
      draft.set(current => current.filter(item => !('pending' in item)));
    }
  }, [work, draft]);
  const [uploading, setUploading] = useState<typeof work>();
  const preparingAttachments = uploading === work || items.some(item => 'pending' in item);
  const [attachmentError, setAttachmentError] = useDesktopChatValue<string | null>(
    desktopView,
    'attachment-error',
    () => null,
    undefined,
    true,
  );

  const maxImageBytes = user?.image_attachments_allowed
    ? Math.max(
        0,
        Math.floor(
          user.max_image_attachments_total_bytes || DEFAULT_MAX_IMAGE_ATTACHMENTS_TOTAL_BYTES,
        ),
      )
    : 0;
  const maxImageCount = user?.image_attachments_allowed
    ? Math.max(0, Math.floor(user.max_image_attachments_per_request || 50))
    : 0;
  const attachedImageBytes = useMemo(
    () => attachedImages.reduce((total, image) => total + image.size_bytes, 0),
    [attachedImages],
  );
  const context = { epoch: composerEpoch, attachmentsBlocked, images: attachedImages };
  const composerContextRef = useRef(context);
  composerContextRef.current = context;

  const prepareComposerAttachments = useCallback(() => {
    if (attachedImages.length > maxImageCount) {
      toast.error(t('attach.error.imageLimit', { count: maxImageCount }));
      return;
    }
    if (attachedImageBytes > maxImageBytes) {
      toast.error(
        t('attach.error.imageTotalTooLarge', {
          size: `${Math.round(maxImageBytes / (1024 * 1024))} MB`,
        }),
      );
      return;
    }

    const images = attachedImages.length
      ? attachedImages.map(({ base64, mime_type }) => ({ base64, mime_type, ttlDays }))
      : undefined;
    if (!attachedDocuments.length) return { images, documents: undefined };

    const controller = new AbortController();
    work.upload = controller;
    setUploading(work);
    setAttachmentError(null);
    const report = (item: DocumentItem, percent: number) => work.progress.set({ item, percent });
    report(attachedDocuments[0], 0);
    return trackDesktopOperation(uploadDocuments(attachedDocuments, ttlDays, controller.signal, report))
      .then(documents => {
        work.progress.set(null);
        return { images, documents };
      })
      .catch(error => {
        if (controller.signal.aborted) {
          work.progress.set(null);
          return;
        }
        const item = work.progress.read()!.item;
        const code = error instanceof Error && [...storageAttachmentErrorCodes, 'unsupported', 'documentTooLarge'].includes(error.message)
          ? error.message : 'upload_failed';
        const message = t('attach.error.' + code, { name: item.filename });
        work.progress.set({ item, error: message });
        setAttachmentError(message);
        toast.error(item.filename + ' · ' + message);
      })
      .finally(() => {
        work.upload = null;
        setUploading(current => current === work ? undefined : current);
      });
  }, [attachedImages, attachedDocuments, attachedImageBytes, maxImageBytes, maxImageCount, ttlDays, t, work, setAttachmentError]);

  const chooseComposerAttachments = useCallback(
    (pastedFiles?: File[] | AppearancePasteAction['files'], days?: number) => {
      if (composerContextRef.current.attachmentsBlocked || !composerMountedRef.current) return;
      if (!pastedFiles) {
        setShowAttachModal(true);
        return;
      }
      const unreadable = pastedFiles.find(file => !(file instanceof File) && !file.bytes);
      const files = pastedFiles.flatMap(file => file instanceof File ? [file]
        : file.bytes ? [new File([file.bytes], file.name, { type: file.type })] : []);
      const reportError = (message: string) => {
        setAttachmentError(message);
        toast.error(message);
      };
      setAttachmentError(null);
      if (unreadable) reportError(t('attach.error.read', { name: unreadable.name }));
      if (!files.length) return;
      const batch: DraftAttachment[] = [];
      let tooLarge = false;
      for (const file of files) {
        const id = crypto.randomUUID();
        if (ALLOWED_IMAGE_FORMATS.includes(file.type)) batch.push({ id, file, pending: true });
        else if (limits !== undefined && file.size > maxDocumentBytes) tooLarge = true;
        else batch.push({ id, file, filename: file.name, size_bytes: file.size });
      }
      if (tooLarge) reportError(t('attach.error.file_too_large'));
      if (!batch.length) return;
      if (days !== undefined || !draft.read().length) setTtlDays(days ?? 0);
      draft.set(current => [...current, ...batch]);

      // Serialize compression across pastes, replacing each card in place as it finishes.
      const current = () => composerMountedRef.current && composerContextRef.current.epoch === composerEpoch;
      work.queue = work.queue.then(async () => {
        let message = '';
        for (const item of batch) {
          if (!current()) return;
          if (!('pending' in item) || !draft.read().includes(item)) continue;
          const { image, error } = await prepareDraftImage(item.file, draft.read().filter(isDraftImage), maxImageCount, maxImageBytes);
          if (!current() || !draft.read().includes(item)) {
            if (image) URL.revokeObjectURL(image.preview);
            continue;
          }
          if (error) {
            draft.set(list => list.filter(entry => entry !== item));
            message = t(error.key, error.values);
          } else {
            draft.set(list => list.map(entry => entry === item ? { id: item.id, ...image } : entry));
          }
        }
        if (message) reportError(message);
      });
      return work.queue;
    }, [composerMountedRef, composerEpoch, work, setShowAttachModal, setTtlDays, setAttachmentError, draft,
      limits, maxDocumentBytes, maxImageCount, maxImageBytes, t],
  );

  const handleAttachFromModal = (files: File[], days: number) => {
    void chooseComposerAttachments(files, days);
    setShowAttachModal(false);
  };

  const handleDroppedFiles = useCallback(
    (files: FileList) => void chooseComposerAttachments(Array.from(files)), [chooseComposerAttachments],
  );

  const handlePaste = useCallback(
    (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData.files);
      if (!files.length || attachmentsBlocked) return;
      event.preventDefault();
      void chooseComposerAttachments(files);
    },
    [chooseComposerAttachments, attachmentsBlocked],
  );

  function removeAttachment(id?: string) {
    work.upload?.abort();
    const removed = draft.read().filter(item => id === undefined || item.id === id);
    releasePreviews(removed);
    if (removed.some(item => item === work.progress.read()?.item)) work.progress.set(null);
    draft.set(current => current.filter(item => !removed.includes(item)));
    setAttachmentError(null);
  }

  const shellComposer = useMemo<AppearanceShellState['composer']>(
    () => ({
      busy: preparingAttachments,
      error: attachmentError,
      items: items.filter(item => !('pending' in item)).map(item => ({
        id: item.id,
        kind: isDraftImage(item) ? 'image' as const : 'document' as const,
        name: item.file.name,
        mimeType: isDraftImage(item) ? item.mime_type : item.file.type,
        sizeBytes: item.file.size,
      })),
      limits: {
        maxImageCount,
        maxImageBytes,
        maxDocumentBytes,
        imageFormats: ALLOWED_IMAGE_FORMATS,
        documentExtensions: ALLOWED_DOC_EXTENSIONS,
      },
    }),
    [
      preparingAttachments,
      attachmentError,
      items,
      maxImageCount,
      maxImageBytes,
      maxDocumentBytes,
    ],
  );

  function handleComposerAction(action: AppearanceComposerAction) {
    if (action.action === 'choose') {
      void chooseComposerAttachments();
      return;
    }
    removeAttachment(action.action === 'clear' ? undefined : action.id);
  }

  const resolvePendingImage = useCallback(
    (id: string) => {
      const image = composerContextRef.current.images.find(
        (image) => image.id === id,
      );
      return image ? `data:${image.mime_type};base64,${image.base64}` : null;
    },
    [],
  );

  return {
    attachedImages,
    attachedDocuments,
    removeSent,
    restoreSent,
    prepareComposerAttachments,
    hasAttachments,
    composerBusyRef: work,
    preparingAttachments,
    handleDroppedFiles,
    handlePaste,
    previews: { items, limits, ttlDays, setTtlDays, progress: work.progress, onRemove: removeAttachment },
    modal: { maxTotalImageBytes: maxImageBytes, initialTtlDays: ttlDays, limits, onClose: () => setShowAttachModal(false), onAttach: handleAttachFromModal },
    shellComposer,
    handleComposerAction,
    chooseComposerAttachments,
    resolvePendingImage,
  };
}
