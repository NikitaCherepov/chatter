export const cardIconProps = {
  width: '16',
  height: '16',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'var(--accent-icon)',
  strokeWidth: '2',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

export const secondaryButtonStyle = {
  background: 'var(--bg-modal-hover)',
  color: 'var(--text-primary)',
  border: '1px solid var(--border-input)',
};

export const previewStyle = {
  fontSize: 'calc(12px * var(--appearance-ui-scale, 1))',
  color: 'var(--text-muted)',
  padding: 'calc(8px * var(--appearance-density, 1))',
  background: 'var(--bg-modal-hover)',
  borderRadius: 'var(--appearance-radius, 6px)',
  marginTop: '6px',
};

export const labelStyle = {
  fontSize: 'calc(11px * var(--appearance-ui-scale, 1))',
  color: 'var(--text-muted)',
};
