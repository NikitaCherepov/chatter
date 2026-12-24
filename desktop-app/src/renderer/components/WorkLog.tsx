import { Loader } from './Loader';
import { memo, useContext, useEffect, useMemo, useState, type ContextType } from 'react';
import { ActivitySource, OpenActivity } from './ActivityPaneContext';
import { useTranslation } from 'react-i18next';
import type { SubagentTrace, ToolCall, WorkLogStep } from '../lib/api';
import { describeToolCall, groupImageInspections } from '../lib/tool-activity';
import { workLogSteps, workLogSubagents } from '../lib/work-log-content';
import { MarkdownRenderer } from './MarkdownRenderer';
import { Icon } from './Icon';
import { ToolActivityCall } from './ToolActivity';
import s from './WorkLog.module.scss';
import { AnimatedDetails } from './AnimatedDisclosure';
import { VirtualRow } from './VirtualRows';

export function WorkLog({ chatId, messageId, messages, entries, calls, subagents, showTokens, current, generating, answering, onImageClick }: {
  chatId?: number | null; messageId?: number;
  messages: string[]; entries?: WorkLogStep[]; calls?: ToolCall[] | null;
  subagents?: SubagentTrace[] | null; showTokens?: boolean;
  current?: string | null; generating: boolean; answering: boolean; onImageClick?: (src: string) => void;
}) {
  const { t } = useTranslation();
  const openActivity = useContext(OpenActivity);
  const [open, setOpen] = useState(false);
  const steps = workLogSteps(messages, entries, calls);
  const { rows, unmatched } = useMemo(() => workLogSubagents(steps, subagents ?? []), [steps, subagents]);
  const counts = useMemo(() => ({
    actions: steps.filter(step => step.type !== 'message').length,
    errors: steps.filter(step => step.type === 'tool' && describeToolCall(step.call).status === 'error').length,
    running: steps.some(step => step.type === 'tool' && step.call.running),
  }), [steps]);
  const actionCount = counts.actions + unmatched.size;
  // A preface can become a work-log step when the model calls another tool.
  const autoOpen = generating && (!answering || !!current || counts.running);
  useEffect(() => { if (autoOpen) setOpen(false); }, [autoOpen]);
  const errorCount = counts.errors;
  const source = useMemo<ContextType<typeof ActivitySource>>(() => {
    if (!chatId) return null;
    const savedId = generating ? undefined : messageId;
    return { chatId, messageId: savedId, open: openActivity ? action => openActivity(chatId, savedId, action) : undefined };
  }, [chatId, generating, messageId, openActivity]);
  if (!steps.length && !unmatched.size && !current) return null;
  return <ActivitySource.Provider value={source}>
    <div className={s.workLog} data-work-log data-appearance-part="work-log">
    <AnimatedDetails lazy open={autoOpen || open} onOpenChange={setOpen} locked={autoOpen}
      collapseTransition={{ duration: .32, ease: 'easeInOut' }} summary={<>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
        <span>{t('workLog.title')}</span>
        {actionCount > 0 && <span className={s.count}>· {t('workLog.actions', { count: actionCount })}</span>}
        {errorCount > 0 && <span className={s.error} data-appearance-part="work-log-error">· {t('workLog.errors', { count: errorCount })}</span>}
        {openActivity && chatId && <button type="button" className={s.openPanel} title={t('activityPane.open')}
          aria-label={t('activityPane.open')} onClick={event => {
            event.preventDefault();
            event.stopPropagation();
            openActivity(chatId, generating ? undefined : messageId);
          }}><Icon name="journal" size={15} /></button>}
      </>}>
      <div className={s.entries}>
        <WorkLogRows rows={rows} generating={generating} unmatched={unmatched} showTokens={showTokens}
          current={generating ? current : null} onImageClick={onImageClick} />
        {generating && current && !counts.running && steps.at(-1)?.type !== 'activity' &&
          <div className={s.status} role="status"><Loader size={14} />{current}</div>}
      </div>
    </AnimatedDetails>
  </div></ActivitySource.Provider>;
}

type LogRows = ReturnType<typeof workLogSubagents>;
type RowOptions = { showTokens?: boolean; onImageClick?: (src: string) => void };

// Keep the streaming draft outside the list so text deltas skip the entire history.
const WorkLogRows = memo(function WorkLogRows({ rows, unmatched, current, generating, ...options }:
  LogRows & RowOptions & { generating: boolean; current?: string | null }) {
  const grouped = useMemo(() => groupImageInspections(rows), [rows]);
  return <>
    {grouped.map((row, index) => <WorkLogEntry key={index} {...row} {...options}
      deferMount={index >= 32}
      active={generating && index === grouped.length - 1 && (row.step.type !== 'activity' || row.step.text === current)} />)}
    {[...unmatched].map((trace, index) => <AgentWork key={trace.tool_call_id ?? index} trace={trace} showTokens={options.showTokens} />)}
  </>;
});

const WorkLogEntry = memo(function WorkLogEntry({ step, trace, agentName, task, showTokens, onImageClick, active, deferMount, inspections }:
  LogRows['rows'][number] & RowOptions & { active: boolean; deferMount: boolean; inspections?: ToolCall[] }) {
  // Commands can have multiline descriptions, agents their own live output.
  const simple = step.type === 'tool' && !trace && task === undefined
    && !step.call.image_views?.length && step.call.name !== 'execute_pc_command' && step.call.name !== 'execute_ssh_command';
  // ToolActivity stacks the label and target below 560px.
  return <VirtualRow className={s.entry} revision={trace ?? step} deferAtWidth={deferMount && simple ? 560 : undefined}
    keepMounted={active || (step.type === 'tool' && step.call.running)}>
    {step.type === 'tool'
      ? trace || (task !== undefined && (step.call.running || step.call.agent_tools?.length))
        ? <AgentWork trace={trace} agentName={agentName} showTokens={showTokens} call={step.call} task={task} />
        : <ToolActivityCall call={step.call} inspections={inspections} active={active} />
      : step.type === 'message'
        ? <div data-log-message><MarkdownRenderer content={step.text} onImageClick={onImageClick} deferOffscreen /></div>
        : <div className={s.status}>{active && <Loader size={14} />}<span>{step.text}</span></div>}
  </VirtualRow>;
});

export function AgentWork({ trace, agentName, showTokens, call, task, expanded = false }: {
  expanded?: boolean;
  trace?: SubagentTrace; agentName?: string; showTokens?: boolean; call?: ToolCall; task?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(expanded);
  const source = useContext(ActivitySource);
  const count = trace?.iterations?.reduce((total, iteration) => total + (iteration.tool_calls?.length ?? 0), 0) ?? 0;

  const tools = trace?.current_tools ?? call?.agent_tools ?? [];
  const current = tools.filter(tool => tool.running);

  return <div className={s.agentRow}><div className={s.agent}>
    <AnimatedDetails lazy open={open} onOpenChange={setOpen} summary={<>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
      <Icon name="agent" size={16} />
      <strong>{agentName?.replace(/_/g, ' ') || t('toolActivity.names.spawn_subagent')}</strong>
      {source?.open && <button type="button" className={s.openPanel} title={t('activityPane.open')}
        aria-label={t('activityPane.open')} onClick={event => {
          event.preventDefault(); event.stopPropagation();
          source.open?.({ key: call?.id || trace?.tool_call_id || '', call, trace, task, agentName });
        }}><Icon name="journal" size={15} /></button>}
      <span className={s.count}>{call?.running || trace?.background_status === 'running' ? <Loader size={14} /> : <>{trace?.aborted || trace?.background_status === 'cancelled' ? t('chat.message.interruptedSuffix') : trace?.background_status === 'failed' || describeToolCall(call ?? { name: '', arguments: {} }).status === 'error' ? '!' : '✓'} · {t('workLog.actions', { count: trace ? count : tools.length })}</>}</span>
    </>}>
      <div className={s.entries}>
        <div><strong>{t('chat.message.task')}</strong><MarkdownRenderer content={trace?.task || task || ''} /></div>
        {(!trace || trace.background_status === 'running') && tools.map(tool => <ToolActivityCall key={tool.id} call={tool} />)}
        {trace?.iterations?.map((iteration, index) => <div className={s.agentSteps} key={index}>
          {iteration.content && !iteration.is_final && iteration.content !== trace.answer && <MarkdownRenderer content={iteration.content} />}
          {iteration.tool_calls?.map((call, callIndex) => {
            const result = call.id
              ? iteration.results?.find(item => item.id === call.id)
              : iteration.results?.[callIndex];
            return <ToolActivityCall key={call.id ?? callIndex} call={{ ...call, result_preview: result?.content, image_views: result?.image_views, assessment: result?.assessment, output_id: result?.output_id }} />;
          })}
        </div>)}
        {trace?.answer && <div><strong>{t('chat.message.answer')}</strong><MarkdownRenderer content={trace.answer} /></div>}
        {trace && <details>
          <summary>{t('chat.message.systemPrompt')}</summary>
          <pre className={s.agentPrompt}>{trace.system_prompt}</pre>
          {showTokens && trace.usage?.aggregate && <span>{trace.usage.aggregate.total_tokens.toLocaleString()} tk · {trace.usage.calls?.[0]?.model}</span>}
        </details>}
      </div>
    </AnimatedDetails>
  </div>
    {!open && current.length > 0 && <div className={s.agentCurrent}>{current.map(tool => <ToolActivityCall key={tool.id} call={tool} />)}</div>}
  </div>;
}
