import { Loader } from './Loader';
import { memo, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { MarkdownRenderer } from './MarkdownRenderer';
import s from './ReasoningDisclosure.module.scss';
import { AnimatedCollapse } from './AnimatedDisclosure';
import { VirtualRow, VirtualRowsContext, useVirtualRows } from './VirtualRows';
import { isPlainReasoning, reasoningPages, type ReasoningBlock, type ReasoningPages } from '../lib/reasoning-blocks';
import markdown from './MarkdownRenderer.module.scss';

type ImageHandler = (src: string) => void;

const ReasoningPage = memo(function ReasoningPage({ block, pinned, onImageClick }: {
  block: ReasoningBlock; pinned: boolean; onImageClick?: ImageHandler;
}) {
  const { text } = block;
  const lines = Math.ceil(text.length / 90) + (text.match(/\n\n/g)?.length ?? 0);
  return <VirtualRow className={s.page} revision={text} keepMounted={pinned} estimatedHeight={lines + 'lh'}>
    <MarkdownRenderer content={text} onImageClick={onImageClick} />
  </VirtualRow>;
});

// Mounted only during disclosure. Keep the last block boundaries local to this message.
function ReasoningContent({ content, streaming, onImageClick, cache, panel }: {
  content: string; streaming: boolean; onImageClick?: ImageHandler;
  cache: RefObject<ReasoningPages | undefined>; panel: RefObject<HTMLDivElement | null>;
}) {
  const pages = useMemo(() => reasoningPages(content, cache.current), [content, cache]);
  const { blocks } = pages;
  const viewport = useVirtualRows(panel, null, blocks.length > 1);
  const fromEnd = useRef(streaming);
  useLayoutEffect(() => {
    cache.current = pages;
    return () => { if (pages.source.length > 256_000) cache.current = undefined; };
  }, [cache, pages]);

  const firstVisible = fromEnd.current ? blocks.length - 1 : 0;
  return <div ref={panel} className={s.content}>
    <div className={s.pages}>
      {blocks.length > 1 ? <VirtualRowsContext.Provider value={viewport}>
        {blocks.map((block, index) => <ReasoningPage key={block.start} block={block}
          pinned={index === firstVisible} onImageClick={onImageClick} />)}
      </VirtualRowsContext.Provider> : isPlainReasoning(content)
        ? <div className={markdown.md}>{content}</div>
        : <MarkdownRenderer content={content} onImageClick={onImageClick} deferOffscreen={!streaming} />}
    </div>
  </div>;
}

export function ReasoningDisclosure({content,streaming,open,onToggle,tokens,onImageClick}: {
  content: string; streaming: boolean; open: boolean; onToggle:()=>void;
  tokens?:number; onImageClick?:(src:string)=>void;
}) {
 const {t}=useTranslation();
 const contentRef = useRef<HTMLDivElement>(null);
 const cache = useRef<ReasoningPages | undefined>(undefined);
 useLayoutEffect(() => {
  const panel = contentRef.current;
  if (!open || !streaming || !panel?.firstElementChild) return;

  // A smooth wheel scroll can reach its original destination after more lines arrive.
  let follow = true;
  let followedTop = 0;
  let navigating = false;
  const navigate = (event: Event) => {
   if (event instanceof WheelEvent) navigating = event.deltaY < 0;
   else if (event instanceof KeyboardEvent) navigating = ['ArrowUp', 'PageUp', 'Home'].includes(event.key);
   else navigating = event.type === 'pointerdown' || event.type === 'touchmove';
  };
  let endAtStart: number | undefined;
  const track = () => {
   if (follow && panel.scrollTop >= followedTop - 1) return;
   const end = panel.scrollHeight - panel.clientHeight;
   // Measuring a page can clamp scrollTop, then a new block can extend the range
   // before 'scroll' fires. Let ResizeObserver follow that reflow unless the reader moved.
   // A jump all the way to the start (e.g. Home) must still pause following.
   if (follow && !navigating && panel.scrollTop > 0 && Math.abs(end - followedTop) > 1) return;
   endAtStart ??= end;
   follow = Math.min(endAtStart, end) - panel.scrollTop <= 4;
   panel.style.overflowAnchor = follow ? 'none' : '';
  };
  const followLatest = () => {
   if (!follow) return;
   panel.style.overflowAnchor = 'none';
   panel.scrollTop = panel.scrollHeight;
   followedTop = panel.scrollTop;
  };
  const settle = () => {
   navigating = false;
   endAtStart = undefined;
   followLatest();
  };
  // Observe rendered lines and reflows without measuring on every token.
  const observer = new ResizeObserver(followLatest);
  observer.observe(panel.firstElementChild);
  observer.observe(panel);
  followLatest();
  const inputs = ['wheel', 'touchmove', 'pointerdown', 'pointerup', 'pointercancel', 'keydown'];
  for (const event of inputs) panel.addEventListener(event, navigate, { passive: true });
  panel.addEventListener('scroll', track);
  panel.addEventListener('scrollend', settle);
  return () => {
   panel.style.overflowAnchor = '';
   for (const event of inputs) panel.removeEventListener(event, navigate);
   panel.removeEventListener('scroll', track);
   panel.removeEventListener('scrollend', settle);
   observer.disconnect();
  };
 }, [open, streaming]);

 return <div className={s.reasoning} data-appearance-part="reasoning">
  <button type="button" className={s.toggle} data-reasoning-toggle aria-expanded={open} onClick={onToggle}>
   {streaming?<Loader size={12} />:<svg className={open?s.open:''} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>}
   <span>{streaming?t('reasoningDisclosure.thinking'):t('chat.message.reasoningLabel')}</span>
   {!streaming&&typeof tokens==='number'&&tokens>0&&<span className={s.tokens}>· {tokens} tk</span>}
  </button>
  <AnimatedCollapse open={open}>
   <ReasoningContent panel={contentRef} cache={cache} content={content} streaming={streaming} onImageClick={onImageClick} />
  </AnimatedCollapse>
 </div>;
}
