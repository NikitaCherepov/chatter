import { useId } from 'react';
import s from './TourDemo.module.scss';

// These previews run no shell code and use no personal data.
const scenes = ['Mainframe', 'Saloon', 'Ember', 'Orbit'] as const;
export const shellPreviews = scenes.map(name => [name === 'Mainframe' ? 'terminal' : name === 'Orbit' ? 'globe' : 'disc', name]);

export function SceneArt({ index, paused }: { index: number; paused: boolean }) {
  const scene = scenes[index];
  return <svg viewBox="0 0 480 240" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" data-paused={paused}>
    {scene === 'Mainframe' ? <Mainframe /> : scene === 'Saloon' ? <Saloon /> : <Backdrop orbit={scene === 'Orbit'} />}
  </svg>;
}

function Backdrop({ orbit }: { orbit: boolean }) {
  const id = useId();
  return <>
    <defs>
      <radialGradient id={id} cx="68%" cy="35%" r="80%">
        <stop stopColor={orbit ? '#29577b' : '#9a4032'} />
        <stop offset="1" stopColor={orbit ? '#081020' : '#22162b'} />
      </radialGradient>
      <linearGradient id={id + 'planet'} x2=".8" y2="1">
        <stop stopColor="#f4dc9b"/><stop offset=".46" stopColor="#de7b5d"/><stop offset="1" stopColor="#502847"/>
      </linearGradient>
    </defs>
    <rect width="480" height="240" fill={'url(#' + id + ')'} />
    {orbit ? <>
      {Array.from({ length: 95 }, (_, i) =>
        <circle key={i} cx={(61*i) % 481} cy={(i*i*13) % 239} r={i%4 === 1 ? 1 : .55} fill="#b9e8ff" />)}
      <g transform="translate(319 112) rotate(-23)">
        <g fill="none" stroke="#90d5e0" opacity=".6">
          <circle r="92" strokeDasharray="1 5" /><ellipse rx="159" ry="55" />
          <ellipse rx="133" ry="29" strokeWidth="9" />
        </g>
        <circle r="65" fill={'url(#' + id + 'planet)'} />
        <path d="M-133 0a133 29 0 0 0 266 0" fill="none" stroke="#ffd99d" strokeWidth="9"/>
        <circle cx="158" r="6" fill="#feebce"/>
      </g>
      <g fill="#e1fbff" fontFamily="monospace">
        <text x="34" y="58" fontSize="12" letterSpacing="4">VEGA / 04</text>
        <text x="31" y="102" fontSize="39">ORBIT</text>
        <text x="35" y="128" fontSize="13">21° 07′ N · 48° E</text>
        <path d="M35 158h118m-118 12h74" stroke="#70bfcf" strokeWidth="3" />
        <text x="36" y="211" fontSize="15">◀　 04 / 09　 ▶</text>
      </g>
    </> : <>
      {[0, 318].map(x => <g key={x} transform={'translate(' + x + ' 0)'}>
        {[74, 128].map(y => <g key={y} transform={'translate(0 ' + y + ')'}>
          <rect y="0" width="162" height="7" fill="#351d28"/>
          {Array.from({ length: 8 }, (_, i) => <path key={i} d="M-3 -32h6v10l3 4v17h-12v-17l3-4z"
            transform={'translate(' + (10 + 20*i) + ') scale(1 ' + (.72 + ((i+y)%4)*.11) + ')'}
            fill={['#eb9e54','#326362','#974433','#502838'][(i+y)%4]} />)}
        </g>)}
        <path d="M81 0V37" stroke="#291724" strokeWidth="3" />
        <circle cx="81" cy="48" r="16" fill="#ffca70"/>
        <path d="M51 46l17-23h26l17 23z" fill="#20192a"/>
      </g>)}
      <rect x="163" y="19" width="154" height="69" rx="8" fill="#381a32" stroke="#eb805a" strokeWidth="2"/>
      <text x="240" y="65" textAnchor="middle" fill="#ffdb8d" fontFamily="Georgia" fontStyle="italic" fontSize="37">Ember</text>
      <path d="M0 164h480v76H0z" fill="#572432"/>
      <path d="M0 161h480" stroke="#ec9a52" strokeWidth="9"/>
      {[95,237,390].map((x,i) => <g key={x} transform={'translate(' + x + ' 0)'}>
        <path d="M-32 202v-32q0-24 32-24t32 24v32" fill={['#29223c','#205052','#412232'][i]} />
        <circle cy="131" r="21" fill="#1e1627"/>
        <path d="M-28 204h56l-4 36h-48z" fill="#241425" stroke="#a04739" strokeWidth="5"/>
        <path d="M34 144h16l-3 13H37z" fill="#fec771"/>
      </g>)}
    </>}
  </>;
}

// Original miniature illustrations inspired by the Mainframe '84 and Saloon shells.
function Mainframe() {
  const id = useId();
  return <>
    <defs>
      <radialGradient id={id}><stop stopColor="#0b3824"/><stop offset="1" stopColor="#02110a"/></radialGradient>
      <pattern id={id+'scan'} width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 0h4" stroke="#001509" opacity=".52"/></pattern>
    </defs>
    <rect width="480" height="240" fill={'url(#'+id+')'} />
    <g fill="#78ffae" fontFamily="monospace" fontSize="12">
      <path d="M19 39H461M19 202H461M268 52V190" stroke="#2bff88" opacity=".42"/>
      <text x="20" y="26" letterSpacing="2">MAINFRAME / 84</text>
      <text x="398" y="26">● ONLINE</text>
      <text x="21" y="67">usr@mainframe:~$ ./vega</text>
      <text x="21" y="103" fontSize="31" fontWeight="bold" letterSpacing="5" fill="#b8ffcd">CHATTER</text>
      <text x="21" y="131">[ OK ] uplink established</text>
      <text x="21" y="153">[ OK ] channel 07</text>
      <text x="21" y="182" fill="#b8ffcd">&gt; Hello, Vega_</text>
      <text x="21" y="226">F1 HELP　 F2 FILES　 F3 CHAT</text>
      <text x="394" y="226">SYS 98%</text>
    </g>
    <g transform="translate(363 120)">
      <g fill="none" stroke="#2bff88" opacity=".6">
        {[20,40,60,67].map(r => <circle key={r} r={r}/>)}
        <path d="M-78 0H78M0-72V72M-47-47L47 47M-47 47L47-47" strokeDasharray="2 3"/>
      </g>
      <g className={s.sweep}>
        <path d="M0 0L-60 0A60 60 0 0 1 0-60Z" fill="#2bff881e"/>
        <path d="M0 0V-60" stroke="#79ffb1" strokeWidth="2"/>
      </g>
      {[[31,-29],[-22,43],[-14,-8],[13,26]].map(([x,y]) =>
        <g key={x} fill="#adffcb"><circle cx={x} cy={y} r="7" opacity=".15"/><circle cx={x} cy={y} r="2.7"/></g>)}
    </g>
    <rect width="480" height="240" fill={'url(#'+id+'scan)'} pointerEvents="none" />
  </>;
}

function Saloon() {
  const id = useId();
  return <>
    <defs>
      <radialGradient id={id}><stop stopColor="#206151"/><stop offset="1" stopColor="#092521"/></radialGradient>
      <linearGradient id={id+'rim'} x2="0" y2="1"><stop stopColor="#e4a866"/><stop offset=".35" stopColor="#854227"/><stop offset="1" stopColor="#311817"/></linearGradient>
    </defs>
    <rect width="480" height="240" fill="#1e110f"/>
    <ellipse cx="240" cy="154" rx="271" ry="138" fill={'url(#'+id+')'} stroke={'url(#'+id+'rim)'} strokeWidth="18"/>
    <ellipse cx="240" cy="154" rx="248" ry="126" fill="none" stroke="#e9b56b" strokeDasharray="3 3" opacity=".55"/>
    <g fontFamily="Georgia, serif" fill="#ffda91" textAnchor="middle">
      <text x="240" y="57" fontSize="17" letterSpacing="4">✦ SALOON ✦</text>
      <text x="240" y="78" fontSize="11" letterSpacing="2">TEXAS HOLD’EM</text>
    </g>
    {['10','J','Q','K','A'].map((value,i) =>
      <g key={value} transform={'translate('+(116+i*51)+' 91)'}>
        <g className={s.deal} style={{animationDelay:i*0.12+'s'}}>
          <rect y="3" width="44" height="61" rx="4" fill="#00100d88"/>
          <rect width="44" height="61" rx="4" fill="#ffefce"/>
          <text x="5" y="18" fontFamily="Georgia" fontWeight="bold" fontSize="16" fill="#a72e29">{value}</text>
          <text x="22" y="45" textAnchor="middle" fontSize="27" fill="#b13227">♥</text>
        </g>
      </g>)}
    {[[61,137,6],[82,160,4],[396,169,7],[422,143,4],[359,197,3]].map(([x,y,n],i) =>
      <g key={x} transform={'translate('+x+' '+y+')'}>
        {Array.from({ length:n },(_,j) => <ellipse key={j} cy={-j*4} rx="15" ry="9" stroke="#1a1317" fill={i%2 ? '#3d6792':'#ac3930'}/>)}
        <ellipse cy={4-n*4} rx="12" ry="7" stroke="#ffdfa2" strokeWidth="3" strokeDasharray="5 5" fill="none"/>
      </g>)}
    {['♣','♠'].map((suit,i)=><g key={suit} transform={'translate('+(i ? 242:169)+' 185) rotate('+(i ? 10:-10)+' 36 42)'}>
      <rect width="72" height="101" rx="6" fill="#fff3db" stroke="#bc9762"/>
      <text x="6" y="26" fontSize="23" fontFamily="Georgia" fontWeight="bold" fill="#292032">A{suit}</text>
    </g>)}
  </>;
}
