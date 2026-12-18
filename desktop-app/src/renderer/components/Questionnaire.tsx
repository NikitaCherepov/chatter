import React, { createContext, useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { extractQuestionnaires, formatQuestionnaireAnswer, parseQuestionnaireSource, questionnaireSchema, validateQuestionnaireAnswers, type Questionnaire, type QuestionnaireAnswer, type QuestionnaireAnswers, type QuestionnaireResponse, type QuestionnaireSubmission } from '../lib/message-questionnaires';
import s from './Questionnaire.module.scss';
import Checkbox from './Checkbox';
import { Icon } from './Icon';
import { RadioGroup } from './RadioGroup';
import { Select, type SelectOption } from './Select';
import { MessageImage } from './MessageImage';

export type QuestionnaireContextValue = {
  scope: string;
  messageId: number;
  variantIndex: number;
  content: string;
  disabled: boolean;
  responses: QuestionnaireResponse[];
  onSubmit: (submission: QuestionnaireSubmission) => Promise<void>;
};
export const QuestionnaireContext = createContext<QuestionnaireContextValue | undefined>(undefined);

// Keeping schema in the value avoids sharing a draft after an in-place edit.
export function loadQuestionnaireDraft(key: string, schema: string): QuestionnaireAnswers {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    return saved?.schema === schema && saved.answers && typeof saved.answers === 'object' && !Array.isArray(saved.answers) ? saved.answers : {};
  } catch { return {}; }
}

export function QuestionnaireBlock({ source, closed, fallback }: { source: string; closed: boolean; fallback: React.ReactNode }) {
  const context = useContext(QuestionnaireContext);
  const { t } = useTranslation();
  if (!closed) return <p>{t('questionnaire.waiting')}</p>;
  let form: Questionnaire;
  try { form = parseQuestionnaireSource(source); } catch { return <>{fallback}</>; }
  if (!context || context.messageId <= 0) return <>{fallback}</>;
  const schema = questionnaireSchema(form);
  // Same parser and duplicate-id policy as the server. Never submit an example or half-streamed block.
  if (!extractQuestionnaires(context.content).some(f => questionnaireSchema(f) === schema)) return <>{fallback}</>;
  const key = `chatter:questionnaire:${context.scope}:${context.messageId}:${context.variantIndex}:${form.id}`;
  const submitted = context.responses.find(r => r.source_message_id === context.messageId && r.source_variant_index === context.variantIndex && r.form_id === form.id && r.schema === schema);
  return <QuestionnaireCard key={`${key}:${schema}`} form={form} storageKey={key} disabled={context.disabled} submitted={submitted?.answers}
    onSubmit={answers => context.onSubmit({ source_message_id: context.messageId, source_variant_index: context.variantIndex, form_id: form.id, schema, answers })} />;
}

function validAnswer(form: Questionnaire, question: Questionnaire['questions'][number], answers: QuestionnaireAnswers) {
  if (!Object.prototype.hasOwnProperty.call(answers, question.id)) return !question.required;
  try {
    validateQuestionnaireAnswers({ ...form, questions: [question] }, { [question.id]: answers[question.id] });
    return true;
  } catch { return false; }
}

function QuestionNavigator({ form, step, answers, disabled, goTo }: {
  form: Questionnaire; step: number; answers: QuestionnaireAnswers; disabled: boolean; goTo: (index: number) => void;
}) {
  const { t } = useTranslation();
  const total = form.questions.length;
  const progress = t('questionnaire.progress', { current: step + 1, total });
  if (total === 1) return <span className={s.counter} role="status" aria-label={progress}>1 / 1</span>;

  const missing: number[] = [];
  const options: SelectOption[] = form.questions.map((question, index) => {
    const answered = validAnswer(form, { ...question, required: true }, answers);
    if (!answered && question.required && index !== step) missing.push(index);
    return {
      value: String(index + 1),
      label: `${index + 1}. ${question.label}`,
      badge: answered ? { text: t('questionnaire.answered'), icon: <Icon name="check" size={14} /> }
        : question.required ? { text: t('questionnaire.required'), color: 'info', icon: '*' } : undefined,
    };
  });
  // Wrap once so a skipped question before the current one is still reachable.
  const next = missing.find(index => index > step) ?? missing[0];
  if (next !== undefined) options.unshift({ value: 'next', label: t('questionnaire.nextRequired'), hint: options[next].label });
  return <Select className={s.counter} floating floatingMinWidth={360} compact maxVisibleItems={6}
    ariaLabel={`${t('questionnaire.jump')}. ${progress}`} displayLabel={`${step + 1} / ${total}`}
    options={options} value={String(step + 1)} disabled={disabled}
    searchable={total > 6} searchPlaceholder={t('questionnaire.search')}
    onChange={value => goTo(value === 'next' ? next : Number(value) - 1)} />;
}

export function QuestionnaireCard({ form, storageKey, disabled = false, submitted, onSubmit }: {
  form: Questionnaire; storageKey: string; disabled?: boolean; submitted?: QuestionnaireAnswers; onSubmit: (answers: QuestionnaireAnswers) => Promise<void>;
}) {
  const schema = questionnaireSchema(form);
  const { t } = useTranslation();
  const id = useId();
  const [answers, setAnswers] = useState<QuestionnaireAnswers>(() => loadQuestionnaireDraft(storageKey, schema));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unsaved, setUnsaved] = useState(false);
  const [transitioning, setTransitioning] = useState(false);
  const reduceMotion = useReducedMotion();
  const [step, setStep] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
      return saved?.schema === schema && Number.isInteger(saved.step) ? Math.max(0, Math.min(form.questions.length - 1, saved.step)) : 0;
    } catch { return 0; }
  });
  const legendRef = useRef<HTMLLegendElement>(null);
  const total = form.questions.length;
  const q = form.questions[step];
  const last = step === total - 1;
  const scale = q.type === 'single' && !q.allowOther && q.options!.length >= 3 && q.options!.length <= 11
    && q.options!.every((option, i, all) => /^\d{1,2}$/.test(option) && (!i || Number(option) === Number(all[i - 1]) + 1));
  const currentValue = answers[q.id];
  const focusOther = useRef(false);
  const [backward, setBackward] = useState(false);
  const review = useRef<HTMLDetailsElement>(null);
  const focusAfterTransition = useRef(false);
  useLayoutEffect(() => {
    if (transitioning || !focusAfterTransition.current) return;
    focusAfterTransition.current = false;
    const legend = legendRef.current;
    if (!legend) return;
    const field = legend.closest('fieldset')?.querySelector<HTMLElement>('input[type="text"], textarea');
    (field ?? legend).focus({ preventScroll: true });
    const card = legend.closest('form');
    const viewport = card?.closest('[data-chat-messages]');
    if (!card || !viewport) return;
    // The composer floats over the bottom of the message scroller.
    const dock = viewport.parentElement?.querySelector('[data-chat-composer-dock]')?.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    const bounds = viewport.getBoundingClientRect();
    if (box.top < bounds.top || box.bottom > (dock?.top || bounds.bottom)) card.scrollIntoView({ block: 'start' });
  }, [transitioning]);
  if (submitted) return <AnswerSummary form={form} answers={submitted} completed />;
  const other = currentValue && typeof currentValue === 'object' && !Array.isArray(currentValue) ? currentValue : null;
  const selected = other?.selected ?? (Array.isArray(currentValue) ? currentValue : []);
  const controlsDisabled = busy || transitioning || disabled;
  const persist = (next: QuestionnaireAnswers, nextStep: number) => {
    try { localStorage.setItem(storageKey, JSON.stringify({ schema, answers: next, step: nextStep })); setUnsaved(false); }
    catch { setUnsaved(true); }
  };
  const update = (questionId: string, value: QuestionnaireAnswer) => {
    focusOther.current = !other && typeof value === 'object' && !Array.isArray(value);
    const next = { ...answers, [questionId]: value };
    setAnswers(next); setError('');
    persist(next, step);
  };
  const goTo = (nextStep: number) => {
    if (nextStep === step) return;
    if (review.current) review.current.open = false;
    focusOther.current = false;
    setBackward(nextStep < step);
    focusAfterTransition.current = true;
    setTransitioning(true);
    setStep(nextStep); setError(''); persist(answers, nextStep);
  };
  return <form className={s.form} aria-label={form.title} aria-busy={busy || transitioning} noValidate onSubmit={async event => {
    event.preventDefault();
    if (controlsDisabled) return;
    if (!validAnswer(form, q, answers)) {
      setError(t(other && !other.other.trim() ? 'questionnaire.otherRequired' : 'questionnaire.invalid'));
      return;
    }
    if (!last) { goTo(step + 1); return; }
    let validated: QuestionnaireAnswers;
    try { validated = validateQuestionnaireAnswers(form, answers); }
    catch {
      const invalidStep = form.questions.findIndex(question => !validAnswer(form, question, answers));
      if (invalidStep >= 0) goTo(invalidStep);
      setError(t('questionnaire.invalid')); return;
    }
    setBusy(true); setError('');
    try {
      await onSubmit(validated);
      // Only an actual persisted user-message acknowledgement completes submission.
      try { localStorage.removeItem(storageKey); } catch { /* draft cleanup is best effort */ }
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      setError(t(code === 'questionnaire_stale' ? 'questionnaire.stale' : code === 'questionnaire_already_submitted' ? 'questionnaire.alreadySubmitted' : 'questionnaire.sendFailed'));
    } finally { setBusy(false); }
  }}>
    <div className={s.header}>
      <Icon name="survey" size={17} />
      <h3>{form.title}</h3>
      <QuestionNavigator form={form} step={step} answers={answers} disabled={controlsDisabled} goTo={goTo} />
    </div>
    {total > 1 && <div className={s.progress} aria-hidden="true">
      <div style={{ width: ((step + 1) / total * 100) + '%' }} />
    </div>}
    <fieldset disabled={controlsDisabled}>
      <AnimatePresence initial={false} mode="wait">
      <motion.fieldset key={q.id} className={s.question}
        variants={{ hidden: { opacity: 0, x: reduceMotion ? 0 : backward ? -9 : 9 }, visible: { opacity: 1, x: 0 }, exit: { opacity: 0 } }}
        initial="hidden" animate="visible" exit="exit" transition={{ duration: reduceMotion ? 0 : .12, ease: 'easeOut' }}
        onAnimationStart={definition => {
          if (definition === 'visible') setTransitioning(false);
        }}>
        <legend ref={legendRef} tabIndex={-1}>{q.label}{q.required && <span className={s.required}> *</span>}</legend>
        <div className={s.hint}>
          {t(q.type === 'multiple' ? 'questionnaire.multiple' : q.type === 'single' ? 'questionnaire.single' : 'questionnaire.write')}
          {!q.required && <span> · {t('questionnaire.optional')}</span>}
          {!q.required && q.type === 'single' && currentValue && <button className={s.clear} type="button" onClick={() => update(q.id, '')}>
            {t('questionnaire.clear')}
          </button>}
        </div>
        <div className={s.questionContent}>
        {q.image && <div className={s.questionImage}><MessageImage src={q.image.url} alt={q.image.alt} /></div>}
        <div className={s.questionFields}>
        {q.type === 'single' || q.type === 'multiple' ? <>
          {q.type === 'single' ? <RadioGroup key={q.id} layout="inline" className={scale ? s.scale : s.choices} name={`${id}-${q.id}`} disabled={controlsDisabled}
            options={[...q.options!.map((option, index) => ({ value: `option:${index}`, label: option })), ...(q.allowOther ? [{ value: 'other', label: t('questionnaire.other') }] : [])]}
            value={other ? 'other' : typeof currentValue === 'string' && q.options!.includes(currentValue) ? `option:${q.options!.indexOf(currentValue)}` : ''}
            onChange={value => update(q.id, value === 'other' ? { other: '' } : q.options![Number(value.slice(7))])} />
            : <div className={s.choices}>{q.options!.map(option => <Checkbox key={option} label={option}
              checked={selected.includes(option)} disabled={controlsDisabled} onChange={checked => {
                const next = checked ? [...selected, option] : selected.filter(v => v !== option);
                update(q.id, other ? { other: other.other, selected: next } : next);
              }} />)}
              {q.allowOther && <Checkbox label={t('questionnaire.other')} checked={!!other} disabled={controlsDisabled}
                onChange={checked => update(q.id, checked ? { other: '', selected } : selected)} />}
            </div>}
          {q.allowOther && other && <input className={s.otherText} type="text" autoFocus={focusOther.current} aria-label={t('questionnaire.otherText')} placeholder={t('questionnaire.otherText')} maxLength={1000}
              value={other.other} onChange={e => update(q.id, q.type === 'single' ? { other: e.target.value } : { other: e.target.value, selected })} />}
        </> : q.type === 'textarea'
          ? <textarea aria-label={q.label} rows={3} maxLength={4000} required={q.required} value={typeof currentValue === 'string' ? currentValue : ''} onChange={e => update(q.id, e.target.value)} />
          : <input type="text" aria-label={q.label} maxLength={1000} required={q.required} value={typeof currentValue === 'string' ? currentValue : ''} onChange={e => update(q.id, e.target.value)} />}
        </div>
        </div>
      </motion.fieldset>
      </AnimatePresence>
    </fieldset>
    {error && <p className={s.error} role="alert">{error}</p>}
    {unsaved && <p className={s.error} role="status">{t('questionnaire.unsaved')}</p>}
    {step > 0 && <details ref={review} className={s.review}>
      <summary>{t('questionnaire.review')}<Icon name="next" size={14} /></summary>
      <AnswerList questions={form.questions.slice(0, step)} answers={answers} onEdit={controlsDisabled ? undefined : goTo} />
    </details>}
    <div className={s.navigation}>
      {step > 0 && <button className={s.back} type="button" disabled={controlsDisabled} onClick={() => goTo(step - 1)}>
        <Icon name="back" size={15} />{t('questionnaire.back')}
      </button>}
      {!unsaved && <small title={t('questionnaire.localDraft')}><Icon name="lock" size={13} />{t('questionnaire.draft')}</small>}
      <button className={s.primary} type="submit" disabled={controlsDisabled}>
        {t(busy ? 'questionnaire.sending' : last ? 'questionnaire.submit' : 'questionnaire.next')}
        {!busy && <Icon name={last ? 'sendNow' : 'next'} size={15} />}
      </button>
    </div>
  </form>;
}

type AnswerProps = { answers: QuestionnaireAnswers; onImageClick?: (src: string) => void };

function AnswerList({ questions, answers, onEdit, onImageClick }: AnswerProps & {
  questions: Questionnaire['questions']; onEdit?: (index: number) => void;
}) {
  const { t } = useTranslation();
  return <dl className={s.answerList}>{questions.map((q, index) => <div key={q.id}>
    <dt><span>{index + 1}.</span> {q.label}
      {onEdit && <button type="button" title={t('questionnaire.edit')} aria-label={t('questionnaire.edit') + ' ' + (index + 1)}
        onClick={() => onEdit(index)}><Icon name="edit" size={15} /></button>}
    </dt>
    <dd>{q.image && <div className={s.questionImage}><MessageImage src={q.image.url} alt={q.image.alt} onImageClick={onImageClick} /></div>}
      {formatQuestionnaireAnswer(answers[q.id])}
    </dd>
  </div>)}</dl>;
}

function AnswerSummary({ form, answers, completed, onImageClick }: AnswerProps & { form: Questionnaire; completed?: boolean }) {
  const { t } = useTranslation();
  return <details className={s.result} data-response={!completed || undefined}>
    <summary>
      <span className={s.done}><Icon name={completed ? 'check' : 'survey'} size={17} /></span>
      <span>{completed ? form.title : t('questionnaire.result', { title: form.title })}
        {completed && <small role="status">{t('questionnaire.submitted')}</small>}
      </span>
      <Icon name="next" size={16} />
    </summary>
    <AnswerList questions={form.questions} answers={answers} onImageClick={onImageClick} />
  </details>;
}

export function QuestionnaireResult({ response, onImageClick }: { response: QuestionnaireResponse; onImageClick?: (src: string) => void }) {
  return <AnswerSummary form={response.questionnaire} answers={response.answers} onImageClick={onImageClick} />;
}
