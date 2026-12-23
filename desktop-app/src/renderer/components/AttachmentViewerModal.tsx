import { Loader } from './Loader';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { MessageAttachment } from '../lib/api';
import {
  ATTACHMENT_PREVIEW_MAX_BYTES, isPdfAttachment, isDocxAttachment, isSpreadsheetAttachment,
  formatTextAttachment, loadAttachmentBytes, readAttachmentPreview,
} from '../lib/attachment-preview';
import { MarkdownRenderer } from './MarkdownRenderer';
import s from '../pages/ChatPage.module.scss';

type Props = {
  attachment: MessageAttachment;
  src: string;
  onClose: () => void;
  onDownload: (src: string) => void;
};

type PreviewProps = Pick<Props, 'attachment' | 'src'>;

function PdfAttachmentPreview({ attachment, src }: PreviewProps) {
  const { t } = useTranslation();
  const cacheKey = attachment.filename || attachment.url;
  const pagesRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let disposed = false;
    let loadingTask: import('pdfjs-dist').PDFDocumentLoadingTask | undefined;

    const renderPdf = async () => {
      setStatus('loading');
      if (pagesRef.current) pagesRef.current.replaceChildren();

      try {
        const pdfjs = await import('pdfjs-dist');
        if (disposed) return;
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        const bytes = await loadAttachmentBytes(src, cacheKey);
        if (disposed) return;
        loadingTask = pdfjs.getDocument({ data: bytes.slice() });
        const pdf = await loadingTask.promise;
        if (disposed || !pagesRef.current) return;

        const container = pagesRef.current;
        const availableWidth = Math.max(280, container.clientWidth - 32);
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);

        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
          if (disposed) return;
          const page = await pdf.getPage(pageNumber);
          if (disposed) return;
          const baseViewport = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: availableWidth / baseViewport.width });
          const canvas = document.createElement('canvas');

          canvas.width = Math.floor(viewport.width * outputScale);
          canvas.height = Math.floor(viewport.height * outputScale);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.className = s.documentViewerPdfPage;
          container.appendChild(canvas);

          await page.render({
            canvas,
            viewport,
            transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
          }).promise;
          page.cleanup();
        }

        if (!disposed) setStatus('ready');
      } catch (error) {
        if (disposed) return;
        console.error('Failed to render PDF attachment:', error);
        setStatus('error');
      }
    };

    void renderPdf();
    return () => {
      disposed = true;
      if (pagesRef.current) pagesRef.current.replaceChildren();
      void loadingTask?.destroy();
    };
  }, [cacheKey, src]);

  return (
    <div className={s.documentViewerPdf}>
      {status === 'loading' && <div className={s.documentViewerPdfStatus}><Loader inline>{t('common.loading')}</Loader></div>}
      {status === 'error' && <div className={s.documentViewerPdfStatus}>{t('chat.attachmentPreview.loadFailed')}</div>}
      <div ref={pagesRef} className={s.documentViewerPdfPages} aria-hidden={status !== 'ready'} />
    </div>
  );
}

function DocxAttachmentPreview({ attachment, src }: PreviewProps) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [html, setHtml] = useState('');

  useEffect(() => {
    let disposed = false;

    const renderDocx = async () => {
      setStatus('loading');
      setHtml('');

      try {
        const preview = await readAttachmentPreview(attachment, src);
        if (disposed) return;
        setHtml(preview.html ?? '');
        setStatus('ready');
      } catch (error) {
        if (disposed) return;
        console.error('Failed to render DOCX attachment:', error);
        setStatus('error');
      }
    };

    void renderDocx();
    return () => {
      disposed = true;
    };
  }, [attachment, src]);

  return (
    <div className={s.documentViewerDocx}>
      {status === 'loading' && <div className={s.documentViewerPdfStatus}><Loader inline>{t('common.loading')}</Loader></div>}
      {status === 'error' && <div className={s.documentViewerPdfStatus}>{t('chat.attachmentPreview.loadFailed')}</div>}
      {status === 'ready' && (
        <article
          className={s.documentViewerDocxContent}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}
    </div>
  );
}

export function AttachmentViewerModal({ attachment, src, onClose, onDownload }: Props) {
  const { t } = useTranslation();
  return (
    <motion.div
      className={s.documentViewerOverlay}
      role="dialog"
      aria-modal="true"
      aria-label={attachment.name}
      onClick={onClose}
      variants={{
        hidden: { opacity: 0 },
        visible: { opacity: 1 },
        exit: { opacity: 0 },
      }}
      initial="hidden"
      animate="visible"
      exit="exit"
    >
      <motion.div
        className={s.documentViewerPanel}
        onClick={(event) => event.stopPropagation()}
        initial={{ opacity: 0, scale: 0.98, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.98, y: 8 }}
      >
        <div className={s.documentViewerHeader}>
          <div className={s.documentViewerHeading}>
            <span className={s.documentViewerName}>{attachment.name}</span>
            <span className={s.documentViewerSize}>
              {attachment.size_bytes < 1024 * 1024
                ? `${(attachment.size_bytes / 1024).toFixed(1)} KB`
                : `${(attachment.size_bytes / (1024 * 1024)).toFixed(1)} MB`}
            </span>
          </div>
          <div className={s.documentViewerActions}>
            {src && (
              <button
                className={s.documentViewerAction}
                onClick={() => onDownload(src)}
                title={t('common.download')}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
              </button>
            )}
            <button
              className={s.documentViewerAction}
              onClick={onClose}
              title={t('common.close')}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>
        <div className={s.documentViewerBody}>
          {attachment.size_bytes > ATTACHMENT_PREVIEW_MAX_BYTES ? (
            <div className={s.documentViewerEmpty}>{t('chat.attachmentPreview.unavailable')}</div>
          ) : src && isPdfAttachment(attachment) ? (
            <PdfAttachmentPreview attachment={attachment} src={src} />
          ) : src && isDocxAttachment(attachment) ? (
            <DocxAttachmentPreview attachment={attachment} src={src} />
          ) : attachment.extracted_text && isSpreadsheetAttachment(attachment) ? (
            <div className={s.documentViewerSpreadsheet}>
              <MarkdownRenderer content={attachment.extracted_text} />
            </div>
          ) : attachment.extracted_text ? (
            <pre className={s.documentViewerText}>{formatTextAttachment(attachment)}</pre>
          ) : (
            <div className={s.documentViewerEmpty}>{t('chat.attachmentPreview.unavailable')}</div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
