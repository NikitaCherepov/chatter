import { useEffect, useState, type CSSProperties, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { TourScene } from '../lib/announcements';
import { examples, TourExample } from './TourExamples';
import { Icon } from './Icon';
import { WindowGrip } from './ChatWindowPicker';
import { widgetCollisionTargets } from '../lib/widget-arrangement';
import { SceneArt, shellPreviews } from './TourSceneArt';
import { ReaderChatDock } from './newspaper/ReaderChatDock';
import reader from './newspaper/Newspaper.module.scss';
import assistant from './SettingsAssistant.module.scss';
import s from './TourDemo.module.scss';

function Title({ name, movable }: { name: string; movable: boolean }) {
  const { t } = useTranslation();
  const content = <><WindowGrip /><b>{name}</b></>;
  if (!movable) return content;
  return <button type="button" className={s.grip} data-grab={name}
    title={t('chatWindows.move')} aria-label={t('chatWindows.move') + ' · ' + name}>
    {content}
  </button>;
}

function Chat({ detached = false, toggle, name = 'Vega', movable = false }: { movable?: boolean; detached?: boolean; toggle?: () => void; name?: string }) {
  const { t } = useTranslation();
  const action = (icon: string, label: string) => toggle
    ? <button type="button" className={s.action} onClick={toggle} title={t(label)} aria-label={t(label)}><Icon name={icon} /></button>
    : <Icon name={icon} />;
  return <div className={s.chat}>
    <div className={s.caption}>
      {detached ? <>{action('sidebar', 'workspace.dockChat')}<b>{name}</b></> : <Title name={name} movable={movable} />}
      {!detached && <><Icon name="split" />{action('external', 'widget.external')}</>}
      <Icon name="close" />
    </div>
    <div className={s.question}><i /><i /></div>
    <div className={s.answer}>
      <strong>{name[0]}</strong>
      <div><b>{name}</b><i /><i /><i /></div>
    </div>
    <div className={s.input}><Icon name="plus" /><i /><Icon name="mic" /></div>
  </div>;
}

function Panel({ index }: { index: number }) {
  const { t } = useTranslation();
  if (index === 3) return <div className={s.widget}>
    <Title name={t('workspace.widgets')} movable /><b>09:41</b>
    <div>{[3, 5, 4, 7, 6, 9, 8].map((h, i) => <i key={i} style={{ height: h + 'cqw' }} />)}</div>
  </div>;
  return <div className={s.panel}>
    <div className={s.caption}><Title name={t(index === 1 ? 'workLog.title' : 'terminal.title')} movable />
    </div>
    {index === 1 ? ['globe', 'file', 'code'].map(icon =>
      <div className={s.task} key={icon}><Icon name={icon} /><i /><Icon name="check" /></div>)
      : <div className={s.terminal}>$ npm run dev<br /><br /><b>✓ ready</b><br />&gt; localhost:5173<br /><br />$ ▍</div>}
  </div>;
}

// The same divider can be dragged or adjusted with the arrow keys.
function Split({ auto, stop, panel }: { panel?: number; auto: boolean; stop: () => void }) {
  const { t } = useTranslation();
  const [ratio, setRatio] = useState(54);
  const [filled, setFilled] = useState(false);
  const adjust = (value: number) => {
    stop();
    setRatio(Math.max(34, Math.min(68, value)));
  };
  const resize = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.parentElement!.getBoundingClientRect();
    adjust(Math.round(100 * (event.clientX - left) / width));
  };
  const [swapped, setSwapped] = useState(false);
  const [drag, setDrag] = useState<{ name: string; x: number; y: number; right: boolean; flip: boolean }>();
  const layout = panel !== undefined;
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const frame = event.currentTarget;
    const grip = event.target as HTMLElement;
    if (!grip.hasPointerCapture(event.pointerId) || !grip.dataset.grab) return;
    const box = frame.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width * 100;
    const y = (event.clientY - box.top) / box.height * 100;
    const right = x >= ratio;
    setDrag({ name: grip.dataset.grab, x, y, right, flip: right !== !!grip.closest('[data-right]') });
  };
  const swap = () => {
    stop();
    setSwapped(value => !value);
    setRatio(value => 100 - value);
  };
  const primary = <Chat movable />;
  const other = layout ? <Panel index={panel} /> : filled && !auto ? <Chat name="Chatter" movable /> :
    <button type="button" className={s.empty} title={t('chat.sidebar.newChat')} aria-label={t('chat.sidebar.newChat')}
      onClick={() => { stop(); setFilled(true); }}><Icon name="plus" /></button>;
  return <div className={s.split} data-auto={auto}
    style={{ '--cut': ratio + '%' } as CSSProperties}
    onPointerDown={event => {
      const grip = (event.target as Element).closest<HTMLElement>('[data-grab]');
      if (!grip || event.button !== 0) return;
      stop();
      grip.setPointerCapture(event.pointerId);
    }}
    onPointerMove={move}
    onPointerUp={event => {
      const box = event.currentTarget.getBoundingClientRect();
      if (drag?.flip && event.clientX >= box.left && event.clientX <= box.right &&
          event.clientY >= box.top && event.clientY <= box.bottom) swap();
      setDrag(undefined);
    }}
    onLostPointerCapture={() => setDrag(undefined)}
    onClick={event => {
      if (!event.detail && (event.target as Element).closest('[data-grab]')) swap();
    }}>
    <div className={s.right} data-right>{swapped && !auto ? primary : other}</div>
    <div className={s.left}>{swapped && !auto ? other : primary}</div>
    <div className={s.target} style={drag && { opacity: 1, left: drag.right ? ratio + '%' : undefined,
      right: drag.right ? undefined : (100 - ratio) + '%' }} />
    <div className={s.ghost} style={drag && { opacity: 1, left: Math.max(1, Math.min(74, drag.x - 3)) + '%',
      top: Math.max(1, Math.min(82, drag.y - 7)) + '%' }}><WindowGrip />{drag?.name ?? 'Vega'}</div>
    <div className={s.divider} role="slider" tabIndex={0} aria-label={t('chatWindows.resize')}
      aria-valuenow={ratio} aria-valuemin={34} aria-valuemax={68}
      onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); resize(event); }}
      onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) resize(event); }}
      onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.stopPropagation();
        event.preventDefault();
        adjust(ratio + (event.key === 'ArrowRight' ? 3 : -3));
      }} />
    <span className={s.cursor}><Icon name="pointer" /></span>
  </div>;
}

// The light only controls the miniature. Use Chatter's own dock hit testing.
function WidgetDemo({ index, select }: { index: number; select: (i: number) => void }) {
  const { t } = useTranslation();
  const [lit, setLit] = useState(true);
  const [drag, setDrag] = useState<{ x: number; y: number; target: number }>();
  const move = (event: PointerEvent<HTMLSpanElement>) => {
    const handle = event.currentTarget;
    if (!handle.hasPointerCapture(event.pointerId)) return;
    const frame = handle.closest<HTMLElement>('[data-place]')!;
    const box = frame.getBoundingClientRect();
    const x = event.clientX, y = event.clientY;
    const zones = Array.from(frame.querySelectorAll('[data-slot]'), el => ({
      id: Number(el.getAttribute('data-slot')), ...el.getBoundingClientRect().toJSON(),
    }));
    const target = zones.length ? Number(widgetCollisionTargets({ x, y }, zones)[0]?.id ?? 0) : index;
    setDrag({ x: Math.max(2, Math.min(78, (x - box.left) * 100 / box.width)),
      y: Math.max(7, Math.min(93, (y - box.top) * 100 / box.height)), target });
  };
  return <div className={s.lampScene} data-place={index} data-lit={lit} data-dragging={!!drag}>
    <Chat />
    {drag && [1, 2].map(slot => <div key={slot} className={s.slot} data-slot={slot} data-over={drag.target === slot} />)}
    <div className={s.lamp} style={drag && { left: drag.x + '%', top: drag.y + '%' }}>
      <span title={t('onboarding.tour.widgets.drag')}
        onPointerDown={e => {
          select(index);
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e);
        }}
        onPointerMove={move}
        onPointerUp={() => { if (drag) select(drag.target); }}
        onLostPointerCapture={() => setDrag(undefined)}><WindowGrip /></span>
      <button type="button" aria-pressed={lit} onClick={() => { select(index); setLit(!lit); }}>
        <Icon name="idea" />{t('onboarding.tour.widgets.light')}<i />
      </button>
    </div>
  </div>;
}

function Assistant({ step, select }: { step: number; select: (i: number) => void }) {
  const { t } = useTranslation();
  const appearance = t('settings.app.layout.appearance');
  const sections = [t('settings.sections.app'), appearance, t('settings.sections.widgets'), t('settings.sections.learning')];
  const active = step === 2 ? 1 : 0;
  return <div className={s.preview} data-open={step > 0}>
    <div className={assistant.assistant + ' ' + s.dock}>
      <ReaderChatDock open={step > 0} onOpen={() => select(1)} onClose={() => select(0)}
        skin="settings" handle={<Icon name="chat" size={19} />} label={t('settings.assistant.title')}
        caption={t('settings.assistant.short')} title={sections[active]}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); select(0); }
        }}>
        <div className={reader.readerChatMessages} role="log">
          <div data-role="user">{t('onboarding.tour.ask')}</div>
          <div data-role="assistant">
            <button type="button" className={assistant.assistant__target} onClick={() => select(2)}>
              {t('settings.assistant.showTarget', { target: appearance })}
            </button>
          </div>
        </div>
        <div className={reader.readerChatComposer}>
          <div className={s.mockInput}>{t('settings.assistant.prompt')}</div>
        </div>
      </ReaderChatDock>
    </div>
    <div className={s.settings}>
      <header>{t('settings.title')}<Icon name="close" /></header>
      <aside>
        {sections.map((label, i) => <span key={label} data-active={active === i}>
          <Icon name={['settings','image','widgets','book'][i]} />{label}
        </span>)}
      </aside>
      {active ? <div className={s.swatches}><b>{t('settings.sections.themes')}</b><div /><div /><div /></div>
        : <div className={s.fields}><b>{sections[active]}</b><i/><i/><i/></div>}
    </div>
  </div>;
}

export function TourDemo({ demo, paused, stop, preview = false }: { demo: TourScene; preview?: boolean; paused: boolean; stop: () => void }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(demo === 'shells' || (preview && ['themes', 'detach', 'panels', 'rooms-bots'].includes(demo)) ? 1 : 0);
  const select = (i: number) => { stop(); setIndex(i); };
  const example = demo in examples ? demo as keyof typeof examples : null;
  const options = {
    split: [],
    detach: [['workspace', t('workspace.inPane')], ['external', t('widgets.place.desktop')]],
    panels: [['journal', t('workLog.title')], ['terminal', t('terminal.title')], ['widgets', t('workspace.widgets')]],
    widgets: [['floating', t('widgets.place.floating')], ['sidebar', t('widgets.place.top')], ['split', t('widgets.place.composer-right')]],
    themes: [['image', 'Sakura'], ['image', 'Midnight'], ['image', 'Forest']],
    shells: [['chat', t('activityPane.chat')], ...shellPreviews],
    helper: [],
    ...examples,
  }[demo];
  const count = demo === 'helper' ? 3 : options.length;
  useEffect(() => {
    if (!count || paused) return;
    const id = window.setInterval(() => setIndex(i => (i + 1) % count), 2900);
    return () => window.clearInterval(id);
  }, [count, paused]);

  return <div className={s.demo} data-scene={demo} data-preview={preview || undefined}>
    <div className={s.stage}>
      {example && <TourExample demo={example} index={index} select={select} />}
      {demo === 'split' && <Split auto={!paused} stop={stop} />}
      {demo === 'detach' && <div className={s.desktop} data-out={!!index}>
        <div className={s.home}><b>Chatter</b><Icon name="chat" /><Icon name="folder" /><Icon name="settings" /></div>
        <div className={s.popout}><Chat detached={!!index} toggle={() => select(1 - index)} /></div>
        <span className={s.pointer}><Icon name="pointer" /></span>
      </div>}
      {demo === 'widgets' && <WidgetDemo index={index} select={select} />}
      {demo === 'panels' && <div className={s.layout}>
        <div className={s.bar}><Icon name="workspace" />{t('workspace.layouts')} <Icon name="next" /></div>
        <Split auto={false} panel={index + 1} stop={stop} />
      </div>}
      {(demo === 'themes' || demo === 'shells') && <div className={s.sample}
        data-theme-sample={demo === 'themes' ? index : undefined} aria-hidden>
        {demo === 'shells' && index > 0 ? <SceneArt index={index - 1} paused={paused} /> : <Chat />}
      </div>}
      {demo === 'helper' && <Assistant step={index} select={select} />}
    </div>
    {!preview && !!options.length && <div className={s.options}>
      {options.map(([icon, label], i) => <button key={icon + i} type="button" aria-pressed={i === index}
        onClick={() => select(i)}>
        {demo === 'themes' ? <i data-swatch={i} /> : <Icon name={icon} size={14} />}{example && label.includes('.') ? t(label) : label}
      </button>)}
    </div>}
  </div>;
}
