import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { timecode } from '../lib/transcript';

export function TranscriptElapsed({ started, elapsed = 0, running }: { started: number; elapsed?: number; running: boolean }) {
  const { t, i18n } = useTranslation();
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(performance.now()), 500);
    return () => clearInterval(timer);
  }, [running, started]);
  const time = !running && elapsed < 10_000 ? new Intl.NumberFormat(i18n.resolvedLanguage, {
    style: 'unit', unit: 'second', maximumFractionDigits: 1,
  }).format(elapsed / 1000) : timecode(running ? now - started : elapsed);
  return <span>{t('tools.transcription.elapsed')} {time}</span>;
}
