import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SkillReview } from '../../main/local-skills';
import { FileEditDiff } from './FileEditDiff/FileEditDiff';
import { Select } from './Select';
import s from './MacroSettings.module.scss';
import styles from './SkillSettings.module.scss';

export function SkillChanges({ review, source }: { review: SkillReview; source?: string }) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState('');
  const before = new Map(review.previous.map(f => [f.path, f.text]));
  const after = new Map(review.files.map(f => [f.path, f.text]));
  const files = [...new Set([...after.keys(), ...before.keys()])].filter(p => before.get(p) !== after.get(p));
  const file = files.includes(selected) ? selected : files[0];
  const oldContent = before.get(file) ?? '', newContent = after.get(file) ?? '';
  const label = (path: string) => (!after.has(path) ? '− ' : before.has(path) ? '~ ' : '+ ') + path;
  return <div className={styles.skill__changes}>
    {source && <p className={s.description}>{source}</p>}
    {review.conflict && <p role="alert">{t('skills.conflict')}</p>}
    {!!review.skipped && <p>{t('skills.skipped', { count: review.skipped })}</p>}
    {!file ? <p>{t('skills.noChanges')}</p> : <>
      <div className={styles.skill__files}>
        <Select value={file} ariaLabel={t('skills.files')} onChange={setSelected} searchable={files.length > 6}
          options={files.map(path => ({ value: path, label: label(path) }))} />
        {files.length > 1 && <span>{files.indexOf(file) + 1} / {files.length}</span>}
      </div>
      {oldContent && newContent && oldContent.length + newContent.length < 64000
        ? <FileEditDiff oldContent={oldContent} newContent={newContent} />
        : <div className={s.result}>{oldContent && <pre>{oldContent}</pre>}{newContent && <pre>{newContent}</pre>}</div>}
    </>}
  </div>;
}
