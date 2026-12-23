import React, { lazy, Suspense, useContext, useEffect, useMemo, useState } from 'react';
import type { ExtraProps } from 'react-markdown';
import { useTranslation } from 'react-i18next';
import type { InteractiveLanguage } from '../../main/interactive-types';
import { Icon } from './Icon';
import { MessageCopyButton } from './MessageCopyButton';
import { InteractivePreview } from './InteractivePreview';
import { QuestionnaireBlock } from './Questionnaire';
import { MessageDiagram } from './MessageDiagram';
import { MarkdownSearchContext } from './MarkdownSearchContext';
import { canFormatCode, currentFormattedCode, formatCode, highlightCode, normalizeCodeLanguage, type FormattedCode } from '../lib/markdown-code-format';
import { markCodeHtml } from '../lib/markdown-search';
import s from './MarkdownRenderer.module.scss';
const MessageChart = lazy(() => import('./MessageChart'));

function text(node: { value?: string; children?: unknown[] }): string {
  return node.value ?? node.children?.map(child => text(child as Parameters<typeof text>[0])).join('') ?? '';
}

// Stable identity preserves previews while the rest of the message streams.
export function MarkdownCode({ className, children, node, codeText, ...props }: React.ComponentProps<'code'> & ExtraProps & { codeText?: string }) {
  const { t } = useTranslation();
  const highlightQuery = useContext(MarkdownSearchContext);
  const lang = normalizeCodeLanguage(/language-([\w-]+)/i.exec(className ?? '')?.[1] || '');
  const properties = node?.properties ?? {};
  const isBlock = properties['data-code-block'] === 'yes' || Boolean(lang);
  const previewLanguage = properties['data-preview-language'] as InteractiveLanguage | undefined;
  const source = codeText ?? (typeof properties['data-code-source'] === 'string' ? properties['data-code-source']
    : typeof properties['data-preview-source'] === 'string' ? properties['data-preview-source'] : text(node ?? {}));
  const closed = codeText !== undefined || properties['data-code-closed'] === 'yes' || properties['data-preview-closed'] === 'yes';
  const automatic = previewLanguage === 'interactive';
  const [wrap, setWrap] = useState(codeText !== undefined);
  const [showPreview, setShowPreview] = useState(automatic);
  const [approvedSource, setApprovedSource] = useState<string | null>(null);
  const sourceKey = `${previewLanguage}\u0000${source}`;
  const opened = automatic || approvedSource === sourceKey;
  useEffect(() => { setShowPreview(automatic); }, [automatic, sourceKey]);
  const [result, setResult] = useState<FormattedCode | null>(null);
  // Validate during render, so stale text is never visible or copied, even before effects run.
  const rendered = currentFormattedCode(result, source, lang, closed);
  useEffect(() => {
    let cancelled = false;
    setResult(null);
    if (!closed || !source || !canFormatCode(lang)) return;
    void (async () => {
      const formatted = await formatCode(source, lang);
      if (cancelled || formatted === null) return;
      const html = await highlightCode(formatted, lang);
      if (!cancelled) setResult({ source, language: lang, text: formatted, html });
    })();
    return () => { cancelled = true; };
  }, [source, lang, closed]);
  const highlightedHtml = useMemo(() => rendered?.html
    ? markCodeHtml(rendered.html, highlightQuery, s.searchHighlight) : null,
  [rendered?.html, highlightQuery]);

  if (lang === 'chart') return <Suspense fallback={<p role="status">{t('chart.waiting')}</p>}><MessageChart source={source} closed={closed} /></Suspense>;
  if (lang === 'diagram') return <MessageDiagram source={source} closed={closed} />;
  if (lang === 'questionnaire') return <QuestionnaireBlock source={source} closed={closed}
    fallback={<div className={s.codeBlockWrapper}><pre><code className={className}>{children}</code></pre></div>} />;
  if (!isBlock) return <code className={s.inlineCode} {...props}>{children}</code>;

  const displayCode = rendered?.text ?? source;
  const live = showPreview && !!previewLanguage && closed && opened;
  const actions = <>
    {previewLanguage && <button type="button" className={s.copyBtn} disabled={!closed} onClick={() => {
      setApprovedSource(sourceKey); setShowPreview(value => opened ? !value : true);
    }}><Icon name={showPreview ? 'code' : 'monitor'} size={15} />
      {t(showPreview ? 'interactivePreview.code' : 'interactivePreview.preview')}</button>}
    {!showPreview && <button type="button" className={s.copyBtn} aria-pressed={wrap}
      title={t('interactivePreview.wrap')} aria-label={t('interactivePreview.wrap')}
      onClick={() => setWrap(value => !value)}><Icon name="wrap" size={16} /></button>}
    <MessageCopyButton className={s.copyBtn} text={displayCode} />
  </>;
  return <div className={s.codeBlockWrapper} data-code-language={lang || 'text'} data-live={live || undefined}>
    {!live && <div className={s.codeBlockHeader}>
      <span className={s.codeLang}>{lang || 'text'}</span>
      <div className={s.codeActions}>{actions}</div>
    </div>}
    {automatic && !closed && showPreview && <p className={s.previewPending}>{t('interactivePreview.waiting')}</p>}
    {opened && closed && previewLanguage && <InteractivePreview source={source} language={previewLanguage} visible={showPreview} actions={actions} />}
    <div hidden={showPreview && !!previewLanguage}>
      <pre data-wrap={wrap || undefined}>{highlightedHtml !== null
        ? <code className={className} dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
        : <code className={className} {...props}>{rendered ? rendered.text : codeText ?? children}</code>}</pre>
    </div>
  </div>;
}
