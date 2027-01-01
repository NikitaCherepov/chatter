import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import * as prefs from '../lib/player-instructions-api';
import { API_BASE } from '../lib/api';
import { instanceKey } from '../lib/storage-identity';
import { useAuth } from '../lib/auth';
import { formatQuestionnaireAnswer, type QuestionnaireAnswers } from '../lib/message-questionnaires';
import { QuestionnaireCard } from './Questionnaire';
import {useUtilityGeneration,isGenerationCanceled} from '../lib/use-utility-generation';
import {UtilityGeneration, type GenerationKind} from './UtilityGeneration';
import Checkbox from './Checkbox';
import { MessageImage } from './MessageImage';
import { Select } from './Select';
import { AnimatePresence, motion } from 'framer-motion';
import s from './PlayerInstructionsEditor.module.scss';
import settingsStyles from './SettingsModal.module.scss';

export function PlayerInstructionsEditor({ scope, targetId, modelId, onDirtyChange, appearance = 'default' }: { scope: 'persona' | 'chat'; targetId: number; modelId?: string | null; onDirtyChange?: (dirty: boolean) => void; appearance?: 'default' | 'settings' }) {
  const { t } = useTranslation();
  const target = { scope, target_id: targetId };
  const [data, setData] = useState<prefs.PlayerInstructions | null>(null);
  const [text, setText] = useState('');
  const [mode, setMode] = useState<prefs.InstructionsMode>('both');
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    setData(null); setOpen(false); setError('');
    void prefs.getPlayerInstructions(target).then(result => { if (active) { setData(result); setText(result.text); setMode(result.mode ?? (result.enabled ? 'both' : 'off')); } }, () => { if (active) setError(t('playerInstructions.loadFailed')); });
    return () => { active = false; };
  }, [scope, targetId, t]);
  const dirty = Boolean(data && (text !== data.text || mode !== (data.mode ?? (data.enabled ? 'both' : 'off'))));
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  const applied = (result: prefs.InstructionState) => {
    setText(result.text); setMode(result.mode ?? (result.enabled ? 'both' : 'off')); setData(prev => prev ? { ...prev, ...result } : null); setSaved(true);
  };
  return <section className={`${s.editor} ${appearance === 'settings' ? s.settingsEditor : ''}`}>
    <label className={s.label}>
      <strong>{t(scope === 'persona' ? 'playerInstructions.general' : 'playerInstructions.chat')}</strong>
      {appearance === 'settings' && <small>{t(scope === 'persona' ? 'playerInstructions.generalHelp' : 'playerInstructions.chatHelp')}</small>}
      <textarea aria-label={t(scope === 'persona' ? 'playerInstructions.general' : 'playerInstructions.chat')} rows={appearance === 'settings' ? 5 : 4} maxLength={12000} value={text} disabled={!data || saving}
        placeholder={t('playerInstructions.placeholder')} onChange={e => { setText(e.target.value); setSaved(false); }} />
    </label>
    {appearance !== 'settings' && <small>{t(scope === 'persona' ? 'playerInstructions.generalHelp' : 'playerInstructions.chatHelp')}</small>}
    {scope === 'chat' && <div className={s.label}>
      <span>{t('playerInstructions.modeLabel')}</span>
      <Select value={mode} disabled={!data || saving} onChange={value => { setMode(value as prefs.InstructionsMode); setSaved(false); }} options={(['both','persona','chat','off'] as const).map(value => ({value,label:t(`playerInstructions.mode${value}`)}))} />
    </div>}
    <div className={s.actions}>
      <button className={settingsStyles.saveBtn} type="button" disabled={!data || saving || !dirty} onClick={async () => {
        if (!data || saving || !dirty) return;
        setSaving(true); setError('');
        try { applied(await prefs.savePlayerInstructions(target, text, mode, data.text)); }
        catch (e) { setError(t(e instanceof Error && e.message.includes('instructions_changed') ? 'playerInstructions.changed' : 'playerInstructions.saveFailed')); }
        finally { setSaving(false); }
      }}>{t(saving ? 'common.saving' : 'common.save')}</button>
      <button className={settingsStyles.saveBtn} type="button" disabled={!data || saving} onClick={() => setOpen(true)}>{t('playerInstructions.takeSurvey')}</button>
      {saved && <span role="status">{t('playerInstructions.saved')}</span>}
    </div>
    {error && <><p role="alert">{error}</p><button className={settingsStyles.cancelBtn} type="button" disabled={saving} onClick={async () => {
      try { const result = await prefs.getPlayerInstructions(target); setData(result); setText(result.text); setMode(result.mode ?? (result.enabled ? 'both' : 'off')); setError(''); setSaved(false); }
      catch { setError(t('playerInstructions.loadFailed')); }
    }}>{t('playerInstructions.reload')}</button></>}
    <AnimatePresence>{open && data && <PlayerSurveyModal key={`${scope}:${targetId}`} target={target} modelId={modelId} currentText={text} onApplied={applied} onClose={() => {
      setOpen(false);
      void prefs.getPlayerInstructions(target).then(result => {
        setData(prev => prev ? { ...prev, surveys: result.surveys } : result);
        if (result.text !== data.text) setError(t('playerInstructions.changed'));
      }).catch(() => {});
    }} />}</AnimatePresence>
  </section>;
}

function PlayerSurveyModal({ target, modelId, currentText, onApplied, onClose }: {
  target: prefs.InstructionTarget; modelId?: string | null; currentText: string; onApplied: (result: prefs.InstructionState) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [brief, setBrief] = useState('');
  const [questionCount, setQuestionCount] = useState('10');
  const validQuestionCount = questionCount.trim() !== '' && Number.isInteger(Number(questionCount)) && Number(questionCount) >= 1 && Number(questionCount) <= 100;
  const [includeHistory, setIncludeHistory] = useState(false);
  const [includePrompt, setIncludePrompt] = useState(target.scope === 'chat');
  const [personalize, setPersonalize] = useState(false);
  const [surveys, setSurveys] = useState<prefs.PlayerSurvey[]>([]);
  const [selected, setSelected] = useState<prefs.PlayerSurvey | null>(null);
  const [draft, setDraft] = useState('');
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [generationKind, setGenerationKind] = useState<GenerationKind>('questionnaire');
  const generation = useUtilityGeneration(JSON.stringify([API_BASE,user?.id,target.scope,target.target_id]));
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [removeApplied, setRemoveApplied] = useState(false);
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [followUpBrief, setFollowUpBrief] = useState('');
  const generationError = (error: unknown) => {
    const code = error instanceof Error ? error.message : '';
    return t(code.includes('quota_exceeded') ? 'playerInstructions.quotaError'
      : code.includes('survey_timeout') ? 'playerInstructions.timeoutError'
      : code.includes('survey_context_too_large') ? 'playerInstructions.contextError'
      : code.includes('model_not_available') ? 'playerInstructions.modelError'
      : code.includes('survey_busy') ? 'playerInstructions.busyError' : 'playerInstructions.generationFailed');
  };
  const select = (survey: prefs.PlayerSurvey | null) => { setSelected(survey); setDraft(survey?.draft || ''); setReview(false); setError(''); setDeleting(false); setRemoveApplied(false); setFollowUpOpen(false); setFollowUpBrief(''); };
  const refresh = async () => { const result = await prefs.getPlayerInstructions(target); setSurveys(result.surveys); return result; };
  useEffect(() => { let active = true; void prefs.getPlayerInstructions(target).then(result => { if (active) setSurveys(result.surveys); }, () => { if (active) setError(t('playerInstructions.loadFailed')); }); return () => { active = false; }; }, [target.scope, target.target_id, t]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCloseRef.current(); }
      if (event.key === 'Tab') {
        const nodes = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled),textarea:not(:disabled),input:not(:disabled),[tabindex="0"]') ?? []).filter(node => node.getClientRects().length);
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialogRef.current)) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', keyDown, true);
    return () => { document.removeEventListener('keydown', keyDown, true); if (previous?.isConnected) previous.focus(); };
  }, []);
  const draftApplied = selected?.applied_text != null && selected.applied_text === draft.trim();
  const completeAnswers = async (answers: QuestionnaireAnswers) => {
    if (!selected) return;
    setGenerationKind('instructions');
    setBusy(true); setError('');
    try { const result = await generation.run(options => prefs.answerPlayerSurvey(selected.id, answers, options)); select(result.survey); await refresh(); }
    catch (e) {
      if (!isGenerationCanceled(e)) setError(generationError(e));
      const restored = await refresh().catch(() => null);
      const savedSurvey = restored?.surveys.find(item => item.id === selected.id);
      if (savedSurvey) { setSelected(savedSurvey); setDraft(savedSurvey.draft || ''); }
      throw e;
    } finally { setBusy(false); }
  };
  return createPortal(<motion.div className={s.overlay} initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} transition={{duration:.15}} data-native-overlay onMouseDown={event => { event.stopPropagation(); if (event.target === event.currentTarget) onClose(); }} onPointerDown={event => event.stopPropagation()}>
    <motion.div className={s.modal} initial={{opacity:0,y:16}} animate={{opacity:1,y:0}} exit={{opacity:0,y:16}} transition={{duration:.2,ease:'easeOut'}} ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <header><h3 id={titleId}>{t(target.scope === 'persona' ? 'playerInstructions.surveyGeneral' : 'playerInstructions.surveyChat')}</h3><button className={`${settingsStyles.closeBtn} ${s.closeButton}`} type="button" aria-label={t('common.close')} onClick={onClose}>×</button></header>
      {error && <p role="alert">{error}</p>}
      <UtilityGeneration generation={generation} kind={generationKind} />
      {!selected ? <>
        <label className={s.label}>{t('playerInstructions.brief')}<textarea rows={3} maxLength={2000} value={brief} disabled={busy} onChange={e => setBrief(e.target.value)} placeholder={t('playerInstructions.briefPlaceholder')} /></label>
        <label className={s.label}>{t('playerInstructions.questionCount')}
          <input className={settingsStyles.fieldInput} type="number" min={1} max={100} step={1} value={questionCount} disabled={busy} aria-invalid={!validQuestionCount} onChange={e => setQuestionCount(e.target.value)} />
        </label>
        <small>{t('playerInstructions.questionCountHelp')}</small>
        <Checkbox checked={includePrompt} disabled={busy} onChange={setIncludePrompt} label={t('playerInstructions.includePrompt')} />
        <small>{t(target.scope === 'chat' ? 'playerInstructions.promptChatHelp' : 'playerInstructions.promptGeneralHelp')}</small>
        {target.scope === 'chat' && <>
          <Checkbox checked={includeHistory} disabled={busy} onChange={setIncludeHistory} label={t('playerInstructions.includeHistory')} />
          <small>{t('playerInstructions.historyHelp')}</small>
        </>}
        <Checkbox checked={personalize} disabled={busy} onChange={setPersonalize} label={t('playerInstructions.personalize')} />
        <small>{t('playerInstructions.personalizeHelp')}</small>
        <button className={settingsStyles.saveBtn} type="button" disabled={busy || !validQuestionCount} onClick={async () => {
          setBusy(true); setError('');
          setGenerationKind('questionnaire');
          try { const result = await generation.run(options => prefs.createPlayerSurvey(target, brief, includeHistory, currentText, modelId, personalize, includePrompt, Number(questionCount), options)); select(result.survey); await refresh(); }
          catch (e) { if (!isGenerationCanceled(e)) setError(generationError(e)); }
          finally { setBusy(false); }
        }}>{t('playerInstructions.generate')}</button>
        {!!surveys.length && <section className={s.history}><h4>{t('playerInstructions.history')}</h4>{surveys.map(survey => <button className={`${settingsStyles.cancelBtn} ${s.historyButton}`} key={survey.id} type="button" disabled={busy} onClick={() => select(survey)}>{survey.questionnaire.title} · {new Date(survey.created_at * 1000).toLocaleDateString()} {survey.applied_text !== null ? '✓' : ''}</button>)}</section>}
      </> : <>
        <div className={s.surveyToolbar}>
          <button className={settingsStyles.cancelBtn} type="button" disabled={busy} onClick={() => select(null)}>← {t('playerInstructions.allSurveys')}</button>
          <button className={`${settingsStyles.cancelBtn} ${s.deleteButton}`} type="button" disabled={busy} aria-expanded={deleting} onClick={() => setDeleting(value => !value)}>{t('common.delete')}</button>
        </div>
        <section className={s.surveyHeading}>
          <div><h4>{selected.questionnaire.title}</h4><small>{new Date(selected.created_at * 1000).toLocaleDateString()}</small></div>
          <span className={s.status} data-applied={draftApplied}>{t(draftApplied ? 'playerInstructions.statusApplied' : selected.draft !== null ? 'playerInstructions.statusDraft' : selected.answers ? 'playerInstructions.statusAnswered' : 'playerInstructions.statusPending')}</span>
        </section>
        {(selected.brief || selected.follow_up_request) && <details className={s.requestDetails}>
          <summary>{t('playerInstructions.originalRequest')}</summary>
          {selected.brief && <p>{selected.brief}</p>}
          {selected.follow_up_request && <><strong>{t('playerInstructions.followUpBrief')}</strong><p>{selected.follow_up_request}</p></>}
        </details>}
        {selected.answers && <nav className={s.viewTabs} aria-label={t('playerInstructions.views')}>
          <button className={settingsStyles.cancelBtn} type="button" aria-pressed={!review} disabled={busy} onClick={() => setReview(false)}>{t('playerInstructions.instructionTab')}</button>
          <button className={settingsStyles.cancelBtn} type="button" aria-pressed={review} disabled={busy} onClick={() => setReview(true)}>{t('playerInstructions.answersTab', { count: selected.questionnaire.questions.length })}</button>
        </nav>}
        {deleting && <section className={s.deletePanel}>
          <p>{t('playerInstructions.deleteHelp')}</p>
          {selected.applied_text !== null && <Checkbox checked={removeApplied} onChange={setRemoveApplied} label={t('playerInstructions.restorePrevious')} />}
          <div className={s.actions}><button className={settingsStyles.cancelBtn} type="button" disabled={busy} onClick={async () => {
            setBusy(true); setError('');
            try { const result = await prefs.deletePlayerSurvey(selected.id, removeApplied); if (removeApplied) onApplied(result); select(null); await refresh(); }
            catch (e) { setError(t(e instanceof Error && e.message.includes('instructions_changed') ? 'playerInstructions.changed' : 'playerInstructions.saveFailed')); }
            finally { setBusy(false); }
          }}>{t('common.delete')}</button><button className={settingsStyles.cancelBtn} type="button" disabled={busy} onClick={() => setDeleting(false)}>{t('common.cancel')}</button></div>
        </section>}
        {selected.draft !== null && !review ? <section className={s.resultPanel}>
          <label className={s.label}>{t('playerInstructions.draft')}<textarea className={s.draftText} rows={12} maxLength={12000} value={draft} disabled={busy} onChange={e => setDraft(e.target.value)} /></label>
          <small>{t('playerInstructions.draftHelp')}</small>
          <div className={s.resultActions}>
          <button className={settingsStyles.saveBtn} type="button" disabled={busy || draftApplied} onClick={async () => {
            setBusy(true); setError('');
            try { const result = await prefs.applyPlayerSurvey(selected.id, draft); onApplied(result); setDraft(result.text); setSelected({ ...selected, draft: result.text, applied_text: result.text }); await refresh(); }
            catch (e) { setError(t(e instanceof Error && e.message.includes('instructions_changed') ? 'playerInstructions.changed' : 'playerInstructions.saveFailed')); }
            finally { setBusy(false); }
          }}>{t(draftApplied ? 'playerInstructions.statusApplied' : busy ? 'common.saving' : 'playerInstructions.apply')}</button>
          <button className={settingsStyles.cancelBtn} type="button" title={t('playerInstructions.regenerateHelp')} disabled={busy} onClick={async () => {
            setBusy(true); setError('');
            setGenerationKind('instructions');
          try { const result = await generation.run(options => prefs.regeneratePlayerSurvey(selected.id, options)); select(result.survey); await refresh(); }
            catch (e) { if (!isGenerationCanceled(e)) setError(generationError(e)); }
            finally { setBusy(false); }
          }}>{t('playerInstructions.regenerate')}</button>
          </div>
        </section> : selected.answers && review ? <section className={s.answerList} aria-label={t('playerInstructions.review')}>
          <ol>{selected.questionnaire.questions.map(question => <li key={question.id}>
            <strong>{question.label}</strong>
            {question.image && <MessageImage src={question.image.url} alt={question.image.alt} />}
            <p>{formatQuestionnaireAnswer(selected.answers![question.id])}</p>
          </li>)}</ol>
        </section> : <>
          {!selected.answers && <QuestionnaireCard key={selected.id} form={selected.questionnaire} storageKey={`chatter:player-survey:${JSON.stringify([instanceKey(), user?.id, selected.id])}`} disabled={busy} submitted={selected.answers || undefined} onSubmit={completeAnswers} />}
          {selected.answers && selected.draft === null && <p>{t('playerInstructions.noDraft')}</p>}
          {selected.answers && selected.draft === null && <button className={settingsStyles.cancelBtn} type="button" disabled={busy} onClick={() => void completeAnswers(selected.answers!).catch(() => {})}>{t(busy ? 'playerInstructions.generating' : 'playerInstructions.retryDraft')}</button>}
        </>}
        {selected.answers && <section className={s.nextSteps}>
          <h4>{t('playerInstructions.nextSteps')}</h4>
          <div className={s.nextStepGrid}>
          <div className={s.nextStep}>
          <h4>{t('playerInstructions.followUp')}</h4><small>{t('playerInstructions.followUpShortHelp')}</small>
          {!followUpOpen ? <button className={settingsStyles.cancelBtn} type="button" disabled={busy} onClick={() => setFollowUpOpen(true)}>{t('playerInstructions.startFollowUp')}</button> : <>
          <label className={s.label}>{t('playerInstructions.followUpBrief')}
            <textarea rows={3} maxLength={2000} value={followUpBrief} disabled={busy} autoFocus onChange={e => setFollowUpBrief(e.target.value)} placeholder={t('playerInstructions.followUpBriefPlaceholder')} />
          </label>
          <div className={s.actions}>
          <button className={settingsStyles.saveBtn} type="button" disabled={busy} onClick={async () => {
            setBusy(true); setError('');
            setGenerationKind('questionnaire');
          try { const result = await generation.run(options => prefs.followUpPlayerSurvey(selected.id, followUpBrief, options)); select(result.survey); await refresh(); }
            catch (e) { if (!isGenerationCanceled(e)) setError(generationError(e)); }
            finally { setBusy(false); }
          }}>{t('playerInstructions.startFollowUp')}</button>
          <button className={settingsStyles.cancelBtn} type="button" disabled={busy} onClick={() => setFollowUpOpen(false)}>{t('common.cancel')}</button>
          </div>
          </>}
          </div>
          <div className={s.nextStep}>
            <h4>{t('playerInstructions.retake')}</h4><small>{t('playerInstructions.retakeHelp')}</small>
            <button className={settingsStyles.cancelBtn} type="button" disabled={busy} onClick={async () => {
              setBusy(true); setError('');
              try { const result = await prefs.retakePlayerSurvey(selected.id); select(result.survey); await refresh(); }
              catch { setError(t('playerInstructions.saveFailed')); }
              finally { setBusy(false); }
            }}>{t('playerInstructions.retake')}</button>
          </div>
          </div>
        </section>}
      </>}
      <details className={s.serviceNote}><summary>{t('playerInstructions.generationInfo')}</summary><p>{t('playerInstructions.surveyHelp')}</p></details>
    </motion.div>
  </motion.div>, document.body);
}
