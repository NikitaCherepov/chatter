import { Icon } from './Icon';
import { Tooltip } from './Tooltip';
import styles from './VoiceSettings.module.scss';

export function ModelActionButton({ icon, label, caption, disabled, onClick }: {
  icon: 'download' | 'trash' | 'check' | 'close';
  label: string;
  caption?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip content={label}>
      <button type="button" className={styles.modelAction} aria-label={label} disabled={disabled} onClick={onClick}>
        <Icon name={icon} size={16} />
        {caption && <span>{caption}</span>}
      </button>
    </Tooltip>
  );
}
