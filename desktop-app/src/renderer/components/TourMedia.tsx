import { useTranslation } from 'react-i18next';
import { formatTranscript } from '../lib/transcript';
import { Icon } from './Icon';
import s from './TourMedia.module.scss';

export const mediaExamples = {
  newspapers: [['settings', 'tools.newspapers.interests'], ['newspaper', 'tools.newspapers.create'], ['chat', 'activityPane.chat']],
  transcription: [['mic', 'OGG'], ['voice', 'MP3'], ['play', 'MP4']],
  subtitles: [['play', 'appearance.preview'], ['file', 'SRT'], ['code', 'VTT']],
};

const waveform = [2,3,6,9,6,3,2,4,8,6,3,1,2,5,9,12,8,4,6,3,2,5,4,2,1,2,6,8,4,6,9,5,4,2,3,1];

export function TourMedia({ demo, index, select }: {
  demo: keyof typeof mediaExamples; index: number; select: (i: number) => void;
}) {
  const { t } = useTranslation();
  const line = t('onboarding.tour.subtitles.line');
  const [icon, label] = mediaExamples[demo][index];
  return <button type="button" className={s.media} onClick={() => select((index + 1) % mediaExamples[demo].length)}
    aria-label={t('onboarding.next')}>
    {demo === 'newspapers' ? <>
      {index === 2 && <span className={s.question}><Icon name="chat" />{t('onboarding.tour.newspapers.question')}</span>}
      <span className={s.paper}>
        <b>Chatter Daily</b>
        <span className={s.sky} />
        <span>{t('onboarding.tour.newspapers.headline')}</span>
        <i />
      </span>
      {index === 0 && <span className={s.preferences}><b>{t('tools.newspapers.interests')}</b>
        {t('tools.newspapers.interestsPlaceholder')}<strong>{t('common.save')}</strong></span>}
    </> : demo === 'transcription' ? <span className={s.audio}>
      <b><Icon name={icon} />{label}</b>
      <span className={s.wave}>{waveform.map((h, i) =>
        <i key={i} style={{height: h * 7 + '%', opacity: i < (index + 1) * 12 ? 1 : .22}} />)}</span>
      <span><Icon name="text" />{line}</span>
    </span> : <span className={s.sky}>
      {index === 0 ? <b>{line}</b> : <code>{formatTranscript([{ start: 1200, end: 3650, text: line }], index === 1 ? 'srt' : 'vtt', true)}</code>}
    </span>}
  </button>;
}
