import { useTranslation } from 'react-i18next';

/** Host control; opens review without applying a draft or changing the widget's contents. */
export function WidgetUpdateButton({ onClick, className }: { onClick: () => void; className?: string }) {
  const { t } = useTranslation();
  const label = `${t('appearance.draftChanged')}. ${t('appearance.library.reviewDraft')}`;
  return <button type="button" className={className} data-widget-update-button aria-label={label} title={label} onClick={onClick}>
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" /><path d="M12 17V7m-4 4 4-4 4 4" />
    </svg>
  </button>;
}
