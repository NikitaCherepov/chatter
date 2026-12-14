import { Loader } from './Loader';
import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { MarkdownRenderer } from './MarkdownRenderer';
import s from './ReasoningDisclosure.module.scss';
import { AnimatedCollapse } from './AnimatedDisclosure';

export function ReasoningDisclosure({content,streaming,open,onToggle,tokens,onImageClick}: {
  content: string; streaming: boolean; open: boolean; onToggle:()=>void;
  tokens?:number; onImageClick?:(src:string)=>void;
}) {
 const {t}=useTranslation();
 const contentRef = useRef<HTMLDivElement>(null);
 useLayoutEffect(() => {
  const panel = contentRef.current;
  if (!open || !streaming || !panel?.firstElementChild) return;

  // A smooth wheel scroll can reach its original destination after more lines arrive.
  let follow = true;
  let endAtStart: number | undefined;
  const track = () => {
   const end = panel.scrollHeight - panel.clientHeight;
   endAtStart ??= end;
   follow = Math.min(endAtStart, end) - panel.scrollTop <= 4;
  };
  const followLatest = () => {
   if (follow) panel.scrollTop = panel.scrollHeight;
  };
  const settle = () => {
   endAtStart = undefined;
   followLatest();
  };
  // Observe rendered lines and reflows without measuring on every token.
  const observer = new ResizeObserver(followLatest);
  observer.observe(panel.firstElementChild);
  observer.observe(panel);
  panel.addEventListener('scroll', track);
  panel.addEventListener('scrollend', settle);
  return () => {
   panel.removeEventListener('scroll', track);
   panel.removeEventListener('scrollend', settle);
   observer.disconnect();
  };
 }, [open, streaming]);

 return <div className={s.reasoning}>
  <button type="button" className={s.toggle} data-reasoning-toggle aria-expanded={open} onClick={onToggle}>
   {streaming?<Loader size={12} />:<svg className={open?s.open:''} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>}
   <span>{streaming?t('reasoningDisclosure.thinking'):t('chat.message.reasoningLabel')}</span>
   {!streaming&&typeof tokens==='number'&&tokens>0&&<span className={s.tokens}>· {tokens} tk</span>}
  </button>
  <AnimatedCollapse open={open}>
   <div ref={contentRef} className={s.content}>
    <MarkdownRenderer content={content} onImageClick={onImageClick} deferOffscreen={!streaming}/>
   </div>
  </AnimatedCollapse>
 </div>;
}
