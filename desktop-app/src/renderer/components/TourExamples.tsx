import { useTranslation } from 'react-i18next';
import Telegram from '../assets/integrations/telegram.webp';
import { TourMedia, mediaExamples } from './TourMedia';
import { Icon } from './Icon';
import s from './TourExamples.module.scss';

export const examples = {
  ...mediaExamples,
  telegram: [['monitor', 'settings.sections.connections'], ['chat', '/link'], ['check', 'Telegram']],
  features: [['shield', 'settings.sections.restrictions'], ['idea', 'settings.sections.smartHome'], ['mic', 'settings.sections.voice']],
  experimental: [['terminal', 'SSH'], ['map', 'tools.panel.map'], ['disc', 'd20']],
  'rooms-bots': [['user', 'chat.room.you'], ['agent', 'Vega'], ['agent', 'Jeeves']],
  'rooms-create': [['plus', 'chat.room.createRoom'], ['agent', 'chat.room.addBot'], ['user', 'chat.room.joinRoom']],
  'rooms-invite': [['user', 'chat.room.addHuman'], ['copy', 'chat.room.copyInvite'], ['check', 'chat.room.joinRoom']],
  'rooms-nuances': [['pointer', 'chat.room.manual'], ['queue', 'chat.room.round'], ['shield', 'chat.room.makeShared']],
};

type Example = keyof typeof examples;

export function TourExample({ demo, index, select }: { demo: Example; index: number; select: (i: number) => void }) {
  const { t } = useTranslation();
  const [icon, key] = examples[demo][index];
  const hint = t('onboarding.tour.examples.' + demo + '.' + index);
  const title = key.includes('.') ? t(key) : key;
  const names = [t('chat.room.you'), 'Vega', 'Jeeves'];
  const dialogue = demo === 'rooms-bots';
  const invite = demo === 'rooms-invite';

  return <div className={s.scene} data-example={demo} data-step={index}>
    {demo === 'newspapers' || demo === 'transcription' || demo === 'subtitles' ? <>
      <TourMedia demo={demo} index={index} select={select} />
      <div className={s.hint} key={index}>{hint}</div>
    </> : demo === 'telegram' ? <>
      <button type="button" className={s.screen} onClick={() => select(index === 0 ? 1 : 0)}>
        <b><Icon name="settings" />{t('settings.sections.connections')}</b>
        <span><img src={Telegram} alt="" />Telegram</span>
        <strong>{index === 0 ? t('settings.connections.link') : index === 1 ? '••• •••' : <Icon name="check" />}</strong>
      </button>
      <div className={s.bridge}><Icon name={index === 2 ? 'check' : 'next'} /></div>
      <button type="button" className={s.phone} onClick={() => select(index === 1 ? 2 : 1)}>
        <img src={Telegram} alt="" />
        <b>Chatter</b>
        <strong>{index === 2 ? <Icon name="check" /> : '/link'}</strong>
      </button>
      <div className={s.hint} key={index}>{hint}</div>
    </> : demo === 'features' || demo === 'experimental' ? <>
      {examples[demo].map(([symbol, label], i) =>
        <button type="button" key={label} className={s.tile} aria-pressed={index === i} onClick={() => select(i)}>
          <span>{label === 'd20' ? '20' : <Icon name={symbol} />}</span>
          <b>{label.includes('.') ? t(label) : label}</b>
        </button>)}
      <div className={s.hint} key={index}>{hint}</div>
    </> : <div className={s.room}>
      <div className={s.thread}>
        <b><Icon name="chat" />{t('chat.room.title')}</b>
        {dialogue ? names.map((name, i) => <button key={name} type="button" aria-pressed={index === i} onClick={() => select(i)}>
          <strong>{name.charAt(0)}</strong>
          <span><b>{name}</b>{t('onboarding.tour.examples.rooms-bots.' + i)}</span>
        </button>) : <div className={s.action} key={index}>
          <strong><Icon name={icon} /></strong><b>{title}</b><span>{hint}</span>
        </div>}
      </div>
      <aside>
        <b>{t('chat.room.participants')}</b>
        {(invite ? [names[0], 'Vega', 'Alex'] : names).map((name, i) =>
          <span key={name} data-current={dialogue ? i === index : invite ? i === 2 && index === 2 : i === 1}
            data-wait={invite && i === 2 && index < 2}>
            <strong>{name.charAt(0)}</strong>{name}
            {demo === 'rooms-nuances' && index === 2 && i === 1 && <Icon name="globe" />}
          </span>)}
        <small><Icon name="plus" />{t('chat.room.addParticipant')}</small>
      </aside>
    </div>}
  </div>;
}
