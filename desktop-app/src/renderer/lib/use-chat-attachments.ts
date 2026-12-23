import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type {
  AppearanceComposerAction,
  AppearancePasteAction,
  AppearanceShellState,
} from '../../main/appearance-shell-types';
import { apiFetch, captureDesktopRequestScope, type AuthResponse } from './api';
import {
  ALLOWED_DOC_EXTENSIONS,
  ALLOWED_IMAGE_FORMATS,
  MAX_DOC_SIZE,
  type ImageItem,
  type DocumentItem,
} from './attachment-files';
import { useDesktopChatValue, type useDesktopChatView } from './desktop-chat-view';
import { DEFAULT_MAX_IMAGE_ATTACHMENTS_TOTAL_BYTES } from './imageCompression';

type Attachments = { images: ImageItem[]; documents: DocumentItem[] };
type Options = {
  desktopView: ReturnType<typeof useDesktopChatView>;
  user: AuthResponse['user'] | null;
  composerEpoch: number;
  composerMountedRef: RefObject<boolean>;
  attachmentsBlocked: boolean;
  setShowAttachModal: (open: boolean) => void;
};

function discardDocuments(documents: DocumentItem[]) {
  for (const document of documents) if (document.uploadId) void apiFetch(`/api/v1/storage/uploads/${encodeURIComponent(document.uploadId)}`, { method: 'DELETE' }).catch(() => {});
}

function releasePreviews(images: ImageItem[]) {
  images.forEach((image) => URL.revokeObjectURL(image.preview));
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
  const composerBusyRef = useRef(false);
  const [maxDocumentBytes, setMaxDocumentBytes] = useState(MAX_DOC_SIZE);
  useEffect(() => {
    const current = captureDesktopRequestScope();
    apiFetch<{ config: { fileMiB: number } }>('/api/v1/storage/limits', {}, current).then(value => setMaxDocumentBytes(value.config.fileMiB * 1024 * 1024)).catch(() => {});
  }, [user?.id]);
  const [attachedImages, setAttachedImages] = useDesktopChatValue<ImageItem[]>(
    desktopView,
    'images',
    () => [],
    releasePreviews,
    true,
  );
  const [attachedDocuments, setAttachedDocuments] = useDesktopChatValue<DocumentItem[]>(
    desktopView,
    'documents',
    () => [],
    discardDocuments,
    true,
  );
  const [preparingAttachments, setPreparingAttachments] = useState(false);
  const [initialFiles, setInitialFiles] = useDesktopChatValue<File[]>(desktopView, 'attachment-selection', () => [], undefined, true);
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
  const imageLimits = useMemo(
    () => ({
      currentImageCount: attachedImages.length,
      maxImageCount,
      currentImageBytes: attachedImageBytes,
      maxTotalImageBytes: maxImageBytes,
    }),
    [attachedImages.length, attachedImageBytes, maxImageCount, maxImageBytes],
  );

  const context = {
    chatId: desktopView.chatId,
    epoch: composerEpoch,
    attachmentsBlocked,
    images: attachedImages,
    maxImageCount,
    maxImageBytes,
  };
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

    return {
      images: attachedImages.length
        ? attachedImages.map(({ base64, mime_type, ttlDays }) => ({ base64, mime_type, ttlDays: ttlDays ?? 0 }))
        : undefined,
      documents: attachedDocuments.length
        ? attachedDocuments.map(({ base64, uploadId, filename }) => uploadId ? ({ uploadId, filename }) : ({ base64, filename }))
        : undefined,
    };
  }, [attachedImages, attachedDocuments, attachedImageBytes, maxImageBytes, maxImageCount, t]);

  // Recheck the live draft in case another batch was added during file preparation.
  const appendAttachments = useCallback(
    (items: Attachments) => {
      if (items.images.length > 0) {
        setAttachedImages((prev) => {
          const combined = [...prev];
          let totalBytes = prev.reduce((total, image) => total + image.size_bytes, 0);
          for (const image of items.images) {
            if (combined.length >= maxImageCount || totalBytes + image.size_bytes > maxImageBytes) {
              URL.revokeObjectURL(image.preview);
              continue;
            }
            combined.push(image);
            totalBytes += image.size_bytes;
          }
          return combined;
        });
      }
      if (items.documents.length > 0) {
        setAttachedDocuments((prev) => [...prev, ...items.documents]);
      }
    },
    [maxImageBytes, maxImageCount, setAttachedImages, setAttachedDocuments],
  );

  const handleAttachFromModal = useCallback(
    (items: Attachments) => {
      appendAttachments(items);
      setInitialFiles([]);
      setShowAttachModal(false);
    },
    [appendAttachments, setShowAttachModal],
  );

  const handleDroppedFiles = useCallback(
    (files: FileList) => {
      if (attachmentsBlocked || !files.length) return;
      setInitialFiles(Array.from(files));
      setShowAttachModal(true);
    }, [attachmentsBlocked, setShowAttachModal],
  );

  const chooseComposerAttachments = useCallback(
    async (pastedFiles?: File[] | AppearancePasteAction['files']) => {
      if (composerContextRef.current.attachmentsBlocked || !composerMountedRef.current) return;
      setInitialFiles((pastedFiles ?? []).flatMap(file => file instanceof File ? [file] : file.bytes ? [new File([file.bytes], file.name, { type: file.type })] : []));
      setShowAttachModal(true);
    }, [composerMountedRef, setShowAttachModal],
  );

  const handlePaste = useCallback(
    (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData.files);
      if (!files.length || attachmentsBlocked || composerBusyRef.current) return;
      event.preventDefault();
      void chooseComposerAttachments(files);
    },
    [chooseComposerAttachments, attachmentsBlocked, composerBusyRef],
  );

  function removeImages(matches: (image: ImageItem, index: number) => boolean) {
    setAttachedImages((images) =>
      images.filter((image, index) => {
        if (!matches(image, index)) return true;
        URL.revokeObjectURL(image.preview);
        return false;
      }),
    );
  }

  const pendingAttachmentIds = useRef(new WeakMap<object, string>());
  const pendingAttachmentId = useCallback((item: object) => {
    let id = pendingAttachmentIds.current.get(item);
    if (!id) {
      id = crypto.randomUUID();
      pendingAttachmentIds.current.set(item, id);
    }
    return id;
  }, []);
  const shellComposer = useMemo<AppearanceShellState['composer']>(
    () => ({
      busy: preparingAttachments,
      error: attachmentError,
      items: [
        ...attachedImages.map((image) => ({
          id: pendingAttachmentId(image),
          kind: 'image' as const,
          name: image.file.name,
          mimeType: image.mime_type,
          sizeBytes: image.size_bytes,
        })),
        ...attachedDocuments.map((file) => ({
          id: pendingAttachmentId(file),
          kind: 'document' as const,
          name: file.filename,
          mimeType: file.file.type,
          sizeBytes: file.size_bytes,
        })),
      ],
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
      attachedImages,
      attachedDocuments,
      maxImageCount,
      maxImageBytes,
      pendingAttachmentId,
      maxDocumentBytes,
    ],
  );

  function handleComposerAction(action: AppearanceComposerAction) {
    if (action.action === 'choose') {
      void chooseComposerAttachments();
      return;
    }
    removeImages((image) => action.action === 'clear' || pendingAttachmentId(image) === action.id);
    setAttachedDocuments((files) => {
      const removed = files.filter(file => action.action === 'clear' || pendingAttachmentId(file) === action.id);
      discardDocuments(removed);
      return files.filter(file => !removed.includes(file));
    });
    setAttachmentError(null);
  }

  const resolvePendingImage = useCallback(
    (id: string) => {
      const image = composerContextRef.current.images.find(
        (image) => pendingAttachmentId(image) === id,
      );
      return image ? `data:${image.mime_type};base64,${image.base64}` : null;
    },
    [pendingAttachmentId],
  );

  return {
    attachedImages,
    attachedDocuments,
    setAttachedImages,
    setAttachedDocuments,
    prepareComposerAttachments,
    hasAttachments: attachedImages.length > 0 || attachedDocuments.length > 0,
    composerBusyRef,
    preparingAttachments,
    handleDroppedFiles,
    handlePaste,
    previews: {
      images: attachedImages,
      documents: attachedDocuments,
      onRemoveImage: (index: number) => removeImages((_, i) => i === index),
      onClearImages: () => removeImages(() => true),
      onRemoveDocument: (index: number) =>
        setAttachedDocuments((files) => { discardDocuments(files.filter((_, i) => i === index)); return files.filter((_, i) => i !== index); }),
      onClearDocuments: () => { discardDocuments(attachedDocuments); setAttachedDocuments([]); },
    },
    modal: { ...imageLimits, initialFiles, onClose: () => { setInitialFiles([]); setShowAttachModal(false); }, onBusyChange: (busy: boolean) => { composerBusyRef.current = busy; setPreparingAttachments(busy); }, onAttach: handleAttachFromModal },
    shellComposer,
    handleComposerAction,
    chooseComposerAttachments,
    resolvePendingImage,
  };
}
