export const ANIMATION_OPTIONS = {
  modalAnimation: ['standard', 'center'],
  sendAnimation: ['standard', 'flight'],
} as const;

export type AnimationField = keyof typeof ANIMATION_OPTIONS;

export function getAnimationPreference(field: AnimationField) {
  const [standard, defaultValue] = ANIMATION_OPTIONS[field];
  try {
    return localStorage.getItem('chatter_' + field) === standard ? standard : defaultValue;
  } catch {
    return defaultValue;
  }
}

export function setAnimationPreference(field: AnimationField, value: unknown) {
  if (!ANIMATION_OPTIONS[field].some(option => option === value)) throw new Error('invalid_setting_value');
  localStorage.setItem('chatter_' + field, String(value));
}

export function readAnimationPreferences() {
  return {
    modalAnimation: getAnimationPreference('modalAnimation'),
    sendAnimation: getAnimationPreference('sendAnimation'),
  };
}
