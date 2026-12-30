export const builtinClock = {
  id: 'clock',
  name: 'Часы',
  defaultSize: { width: 280, height: 160 },
  legacyDrafts: [
    'c929145633bd3818837b0ac11c1ad2dc414efde40d01e72cbca5ca5ae6eb8ce5',
    '2b9fc84fe7b68ac6a8e16def87e9edf443db58ad4f7da609e160bb24e791fad1',
    'e60b00e5de1ce4ae4a277d87a34cf44f509d3ec937a6aee8e5d08586ff2a5619',
  ],
  source: `import React from 'react';
import { Button, defineWidget, useClock, useThemeStorage, useWidget } from '@chatter/ui';

const modes = ['digital', 'dots', 'dial', 'ascii'];
const labels = ['Цифровые', 'Точечные', 'Аналоговые', 'ASCII'];
const two = (n: number) => String(n).padStart(2, '0');
const styles = \`.clock {
  --ink: var(--text-primary);
  --paper: var(--bg-primary);
  --tint: #9673ff;
  --lit: color-mix(in srgb, var(--tint) 62%, var(--ink));
  display:grid; grid-template-rows:auto minmax(0,1fr); position:relative;
  width:100%; height:100%; overflow:hidden; color:var(--ink);
  background:radial-gradient(ellipse at 75% 140%,color-mix(in srgb,var(--tint) 33%,transparent),transparent 72%),var(--paper);
  font:var(--font-ui); user-select:none;
}
.clock--dots { --tint:#ff9739; }
.clock--dial { --tint:#ee6845; }
.clock--ascii { --tint:#00bc8d; font-family:Consolas,monospace; }
.clock__header {
  display:flex; align-items:center; justify-content:space-between;
  padding:clamp(4px,4cqmin,20px) 5cqw 0; gap:4px;
}
.clock__date { font-size:clamp(11px,5cqmin,22px); font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.clock__date::first-letter { text-transform:uppercase; }
.clock__modes { display:flex; border-radius:20px; background:color-mix(in srgb,var(--ink) 6%,transparent); padding:2px; }
.clock .clock__mode {
  padding:0; border:none; color:inherit; border-radius:20px;
  font:600 12px/1 Consolas,monospace; width:clamp(23px,9cqw,38px); height:clamp(20px,10cqh,32px);
}
.clock .clock__mode:hover { background:color-mix(in srgb,var(--ink) 10%,transparent); }
.clock .clock__mode[aria-pressed=true] { color:var(--paper); background:var(--ink); }
.clock .clock__face {
  display:flex; align-items:center; justify-content:center; gap:4cqmin;
  padding:2cqh 5cqw max(14cqh,20px); min-height:0; width:100%; height:100%; border:none;
  background:none; color:inherit; border-radius:0; font:inherit; cursor:pointer;
}
.clock .clock__face:focus-visible { outline-offset:-3px; }
.clock__face > time { display:contents; }
.clock__digital { display:flex; align-items:center; font:500 min(26cqw,47cqh)/1 "Segoe UI Variable Display","Segoe UI",sans-serif;
  letter-spacing:-.055em; font-variant-numeric:tabular-nums; }
.clock__digital i { width:.12em; height:.12em; border-radius:50%; margin:0 .105em 0 .145em; background:currentColor;
  color:var(--lit); transform:translateY(-.065em); box-shadow:0 .25em; }
.clock__seconds { font:600 min(9cqw,16cqh)/1 Consolas,monospace; color:var(--lit); }
.clock__grid { width:73cqw; height:100%; max-width:192cqh; color:var(--lit); }
.clock__dial { width:100%; height:100%; max-width:90cqh; }
.clock__short-date, .clock__short-time { display:none; }
.clock__track { position:absolute; bottom:5%; left:6%; width:88%; height:clamp(4px,4cqh,16px);
  display:flex; align-items:end; justify-content:space-between; color:var(--lit); pointer-events:none; }
.clock__track i { height:50%; width:max(1px,.5cqw); background:currentColor; border-radius:4px; }
.clock__track i:nth-child(5n+1) { height:100%; }
.clock__track i[data-off] { opacity:.22; }
.clock__runner { display:none; position:absolute; bottom:105%; left:0; white-space:pre; color:var(--lit);
  font:700 clamp(9px,6cqmin,22px)/1 Consolas,monospace; }
@media (prefers-reduced-motion:no-preference) {
  .clock:hover .clock__runner { display:block; animation:clock-run 3.8s linear infinite; }
  .clock__cat { display:inline-block; animation:clock-hop .24s ease-in-out infinite alternate; }
  .clock__star { display:inline-block; animation:clock-hop .54s ease-in-out infinite alternate-reverse; }
}
@keyframes clock-run { from { transform:translateX(calc(-100% - 6cqw)); } to { transform:translateX(94cqw); } }
@keyframes clock-hop { to { transform:translateY(-.35em) rotate(-6deg); } }
@container widgetViewport (width < 172px) or (height < 110px) {
  .clock { grid-template-rows:minmax(0,1fr); }
  .clock__header { display:none; }
  .clock .clock__face { padding:2cqh 4cqw max(14cqh,15px); }
  .clock__digital { font-size:min(27cqw,62cqh); }
  .clock__seconds { font-size:min(9cqw,22cqh); }
}
@container widgetViewport (width < 128px) {
  .clock__seconds { display:none; }
  .clock__grid { width:89cqw; }
  .clock__digital { font-size:min(34cqw,66cqh); }
  .clock__runner { font-size:8px; }
}
@container widgetViewport (height < 68px) {
  .clock .clock__face { padding:2cqh 3cqw 11px; }
  .clock__grid { max-width:208cqh; }
  .clock__digital { font-size:min(27cqw,60cqh); }
  .clock__track { bottom:2%; height:5cqh; }
  .clock__runner { font-size:7px; }
  .clock__seconds { font-size:clamp(10px,23cqh,14px); }
}
@container widgetViewport (height < 110px) and (width >= 210px) {
  .clock__short-date { display:block; font-size:clamp(10px,23cqh,14px); margin-left:3cqw; white-space:nowrap; min-width:0; overflow:hidden; text-overflow:ellipsis; }
  .clock__grid { width:49cqw; }
  .clock__digital { font-size:min(19cqw,60cqh); }
  .clock__dial { width:46cqw; max-width:77cqh; }
}
@container widgetViewport (height < 68px) and (width >= 128px) {
  .clock__short-time { display:block; font-size:min(40cqh,12cqw); font-variant-numeric:tabular-nums; }
}
@container widgetViewport (height < 44px) {
  .clock__track { height:0; bottom:0; }
  .clock__track i { display:none; }
  .clock .clock__face { gap:3cqw; padding-block:0 10px; }
}\`;

// One 5×7 typeface for the LED panel and terminal, encoded row by row.
const glyphs = [
  [14,17,19,21,25,17,14], [4,12,4,4,4,4,14], [14,17,1,2,4,8,31],
  [30,1,1,14,1,1,30], [2,6,10,18,31,2,2], [31,16,16,30,1,1,30],
  [14,16,16,30,17,17,14], [31,1,2,4,8,8,8], [14,17,17,14,17,17,14],
  [14,17,17,15,1,1,14],
];

const Grid = React.memo(function Grid({ value, ascii }: { value: string; ascii: boolean }) {
  const rows = Array.from({ length: 7 }, (_, y) => Array.from(value, digit =>
    digit === ':' ? (y === 2 || y === 4 ? '#' : ' ') :
      [16,8,4,2,1].map(bit => glyphs[Number(digit)][y] & bit ? '#' : ' ').join('')
  ).join(' '));
  return <svg className="clock__grid" viewBox="0 0 250 70" fill="currentColor">
    {rows.map((row, y) => ascii ?
      <text key={y} x="0" y={y * 10 + 9} fontFamily="Consolas,monospace" fontSize="13"
        textLength="250" lengthAdjust="spacingAndGlyphs" style={{ whiteSpace:'pre' }}>{row}</text> :
      Array.from(row, (pixel, x) => <circle key={x} cx={x * 10 + 5} cy={y * 10 + 5} r="4" opacity={pixel === '#' ? 1 : .11} />)
    )}
  </svg>;
});

const ticks = Array.from({ length:60 }, (_, i) => i);

function Dial({ now, small }: { now: Date; small: boolean }) {
  const minutes = now.getMinutes() + now.getSeconds() / 60;
  return <svg className="clock__dial" viewBox="-50 -50 100 100" fill="currentColor">
    <circle r="49" fill="var(--paper)" stroke="currentColor" strokeOpacity=".15" />
    {ticks.map(i => <rect key={i} x={i % 5 ? -.35 : -1} y="-46" rx=".45" width={i % 5 ? .7 : 2}
      height={i % 5 ? 2 : 5} opacity={i % 5 ? .38 : 1} transform={'rotate(' + i * 6 + ')'} />)}
    {!small && <g textAnchor="middle" dominantBaseline="central" fontSize="9" fontWeight="600">
      <text y="-33">12</text><text x="33">3</text><text y="33">6</text><text x="-33">9</text>
    </g>}
    <g stroke="currentColor" strokeLinecap="round">
      <path d="M0 3 V-23" strokeWidth="4" transform={'rotate(' + (now.getHours() * 30 + minutes / 2) + ')'} />
      <path d="M0 4 V-37" strokeWidth="2.6" transform={'rotate(' + minutes * 6 + ')'} />
    </g>
    <g fill="var(--tint)" transform={'rotate(' + now.getSeconds() * 6 + ')'}>
      <path d="M0 10 V-41" stroke="var(--tint)" strokeWidth="1.2" />
      <circle r="2.6" /><circle cy="-38" r="2" />
    </g>
  </svg>;
}

const icons = [
  '12',
  <svg width="14" height="14" viewBox="0 0 15 15" fill="currentColor">
    {Array.from({ length:9 }, (_, i) => <circle key={i} cx={2.5 + (i % 3) * 5} cy={2.5 + Math.floor(i / 3) * 5} r="1.4" />)}
  </svg>,
  <svg width="15" height="15" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.4" fill="none">
    <circle cx="8" cy="8" r="6.4" /><path d="M8 4 V8 L11 10" />
  </svg>,
  '>_',
];

export default defineWidget({
  controller() {
    const [mode, setMode, storage] = useThemeStorage('clock.face', modes[0]);
    return {
      timestamp: useClock().getTime(), mode, error: storage.error, ready: storage.ready,
      select: (value: string) => { if (modes.includes(value)) { setMode(value); void storage.flush(); } },
    };
  },
  view({ timestamp, mode, error, ready, select }) {
    const now = new Date(timestamp);
    const layout = useWidget()?.layout;
    const width = layout?.width ?? 280;
    const height = layout?.height ?? 160;
    const small = width < 128 || height < 110;
    const index = Math.max(0, modes.indexOf(mode));
    const next = (index + 1) % modes.length;
    const hours = two(now.getHours()), minutes = two(now.getMinutes()), seconds = two(now.getSeconds());
    const time = hours + ':' + minutes;
    const date = now.toLocaleDateString(undefined, { weekday:width < (height < 110 ? 260 : 210) ? undefined : 'short', day:'numeric', month:'short' });
    const label = date + ' · ' + time + ':' + seconds;
    const action = 'Сменить стиль на «' + labels[next] + '»';

    return <section className={'clock clock--' + modes[index]} aria-label="Часы">
      <style>{styles}</style>
      <div className="clock__header">
        <span className="clock__date" title={date}>{date}</span>
        <div className="clock__modes" role="group" aria-label="Стиль часов">
          {modes.map((value, i) => <Button className="clock__mode" variant="ghost" key={value}
            disabled={!ready} title={labels[i]} aria-label={labels[i]} aria-pressed={i === index}
            onClick={() => select(value)}>{icons[i]}</Button>)}
        </div>
      </div>
      <button className="clock__face" type="button" disabled={!ready} onClick={() => select(modes[next])}
        aria-label={label + '. ' + labels[index] + '. ' + action} title={error || label + ' · ' + action}>
        <time dateTime={now.toISOString()}>
          {mode === 'dial' ? <>
            <Dial now={now} small={small} />
            <span className="clock__short-time">{time}</span>
          </> : <>
            {mode === 'dots' || mode === 'ascii' ? <Grid value={time} ascii={mode === 'ascii'} /> :
              <span className="clock__digital">{hours}<i />{minutes}</span>}
            <span className="clock__seconds">{seconds}</span>
          </>}
          <span className="clock__short-date">{date}</span>
        </time>
      </button>
      <span className="clock__track" aria-hidden="true">
        {ticks.map(i => <i key={i} data-off={i > now.getSeconds() || undefined} />)}
        <span className="clock__runner"><span className="clock__cat">~(=^.^=)</span> · <span className="clock__star">✦</span></span>
      </span>
    </section>;
  },
});
`,
};
