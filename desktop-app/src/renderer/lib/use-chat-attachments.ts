import { useCallback, useMemo, useRef, useState, type ClipboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type {
  AppearanceComposerAction,
  AppearancePasteAction,
  AppearanceShellState,
} from '../../main/appearance-shell-types';
import type { AuthResponse } from './api';
import {
  ALLOWED_DOC_EXTENSIONS,
  ALLOWED_IMAGE_FORMATS,
  MAX_DOC_SIZE,
  prepareAttachmentFiles,
  selectedFileMime,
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
    undefined,
    true,
  );
  const [preparingAttachments, setPreparingAttachments] = useState(false);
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
        ? attachedImages.map(({ base64, mime_type }) => ({ base64, mime_type }))
        : undefined,
      documents: attachedDocuments.length
        ? attachedDocuments.map(({ base64, filename }) => ({ base64, filename }))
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
      setShowAttachModal(false);
    },
    [appendAttachments, setShowAttachModal],
  );

  const handleDroppedFiles = useCallback(
    async (files: FileList) => {
      if (attachmentsBlocked || files.length === 0) return;
      const origin = desktopView.capture();
      const result = await prepareAttachmentFiles(files, imageLimits);
      // Drop targets the original retained draft, even if the user has switched chats.
      if (!origin.current()) {
        releasePreviews(result.images);
        return;
      }
      appendAttachments(result);
      if (result.error) toast.error(t(result.error.key, result.error.values ?? {}));
    },
    [attachmentsBlocked, desktopView.capture, imageLimits, appendAttachments, t],
  );

  const chooseComposerAttachments = useCallback(
    async (pastedFiles?: File[] | AppearancePasteAction['files']) => {
      const origin = composerContextRef.current;
      if (
        (!pastedFiles && !origin.chatId) ||
        origin.attachmentsBlocked ||
        composerBusyRef.current ||
        !composerMountedRef.current
      )
        return;
      // The epoch also catches A -> B -> A while the picker or an image decoder is open.
      const current = () => {
        const latest = composerContextRef.current;
        return latest.epoch === origin.epoch &&
          latest.chatId === origin.chatId &&
          !latest.attachmentsBlocked &&
          composerMountedRef.current
          ? latest
          : null;
      };
      composerBusyRef.current = true;
      setPreparingAttachments(true);
      setAttachmentError(null);
      let selectionId: string | undefined;
      const images: ImageItem[] = [],
        documents: DocumentItem[] = [];
      let committed = false;
      try {
        const selection = pastedFiles
          ? {
              canceled: false,
              selectionId: undefined,
              files: pastedFiles.map((file, index) => ({
                index,
                name: file.name,
                size: file instanceof File ? file.size : (file.bytes?.byteLength ?? 0),
              })),
            }
          : await window.electronAPI.pickAttachmentFiles();
        selectionId = selection.selectionId;
        if (selection.canceled || (!pastedFiles && !selectionId)) return;
        for (const selected of selection.files) {
          const context = current();
          if (!context) break;
          try {
            if (
              selected.size > MAX_DOC_SIZE &&
              ALLOWED_DOC_EXTENSIONS.includes(selected.name.split('.').pop()?.toLowerCase() ?? '')
            ) {
              setAttachmentError(t('attach.error.documentTooLarge', { name: selected.name }));
              continue;
            }
            const pasted = pastedFiles?.[selected.index];
            if (selected.size > 50 * 1024 * 1024) throw new Error('attachment_source_too_large');
            const bytes = pasted
              ? pasted instanceof File
                ? await pasted.arrayBuffer()
                : pasted.bytes
              : await window.electronAPI.readPickedAttachment(selectionId!, selected.index);
            if (bytes === null) throw new Error('attachment_read_failed');
            if (!current()) break;
            const file = new File([bytes], selected.name, {
              type: pasted?.type || selectedFileMime(selected.name),
            });
            const prepared = await prepareAttachmentFiles([file], {
              currentImageCount: context.images.length + images.length,
              maxImageCount: context.maxImageCount,
              currentImageBytes:
                context.images.reduce((sum, image) => sum + image.size_bytes, 0) +
                images.reduce((sum, image) => sum + image.size_bytes, 0),
              maxTotalImageBytes: context.maxImageBytes,
            });
            images.push(...prepared.images);
            documents.push(...prepared.documents);
            if (prepared.error && current())
              setAttachmentError(t(prepared.error.key, prepared.error.values ?? {}));
          } catch {
            if (current()) setAttachmentError(t('attach.error.read', { name: selected.name }));
          }
        }
        if (current()) {
          handleAttachFromModal({ images, documents });
          committed = true;
        }
      } catch {
        if (current()) setAttachmentError(t('attach.error.read', { name: '' }));
      } finally {
        if (!committed) for (const image of images) URL.revokeObjectURL(image.preview);
        if (selectionId)
          await window.electronAPI.releasePickedAttachments(selectionId).catch(() => {});
        composerBusyRef.current = false;
        if (composerMountedRef.current) setPreparingAttachments(false);
      }
    },
    [composerBusyRef, composerMountedRef, handleAttachFromModal, t, setAttachmentError],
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
        maxDocumentBytes: MAX_DOC_SIZE,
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
    ],
  );

  function handleComposerAction(action: AppearanceComposerAction) {
    if (action.action === 'choose') {
      void chooseComposerAttachments();
      return;
    }
    removeImages((image) => action.action === 'clear' || pendingAttachmentId(image) === action.id);
    setAttachedDocuments((files) =>
      action.action === 'clear'
        ? []
        : files.filter((file) => pendingAttachmentId(file) !== action.id),
    );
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
        setAttachedDocuments((files) => files.filter((_, i) => i !== index)),
      onClearDocuments: () => setAttachedDocuments([]),
    },
    modal: { ...imageLimits, onAttach: handleAttachFromModal },
    shellComposer,
    handleComposerAction,
    chooseComposerAttachments,
    resolvePendingImage,
  };
}
