import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import enTranslation from './locales/en/translation.json';
import {
  DEFAULT_LANGUAGE,
  getLanguageDisplayName,
  normalizeSupportedLanguage,
  SUPPORTED_LANGUAGES,
  type SupportedLanguage,
} from './languages';
import {
  isLanguagePreference,
  SUPPORTED_LANGUAGE_CODES,
  type LanguagePreference,
} from './languages-desktop';

export {
  DEFAULT_LANGUAGE,
  getLanguageDisplayName,
  isLanguagePreference,
  normalizeSupportedLanguage,
  SUPPORTED_LANGUAGE_CODES,
  SUPPORTED_LANGUAGES,
  type LanguagePreference,
  type SupportedLanguage,
};

const LANGUAGE_PREFERENCE_STORAGE_KEY = 'chatter_language_preference';
let detectedSystemLanguage: SupportedLanguage = DEFAULT_LANGUAGE;

// English is always available, including offline or while a new locale loads.
const dictionaries = import.meta.glob<{ default: typeof enTranslation }>(
  ['./locales/*/translation.json', '!./locales/en/translation.json'],
);

async function loadLanguage(language: SupportedLanguage) {
  if (language === DEFAULT_LANGUAGE || i18n.hasResourceBundle(language, 'translation')) return;
  const load = dictionaries[`./locales/${language}/translation.json`];
  if (!load) throw new Error('missing_locale: ' + language);
  const { default: translations } = await load();
  i18n.addResourceBundle(language, 'translation', translations);
}

export function getLanguagePreference(): LanguagePreference {
  try {
    const stored = localStorage.getItem(LANGUAGE_PREFERENCE_STORAGE_KEY);
    if (stored && isLanguagePreference(stored)) return stored;
  } catch {
    // Fall back to system language when storage is unavailable.
  }
  return 'system';
}

async function getSystemLanguages(): Promise<string[]> {
  try {
    const languages = await window.electronAPI?.getSystemLanguages?.();
    if (Array.isArray(languages) && languages.length > 0) return languages;
  } catch {
    // Fall back to Chromium language preferences outside Electron or on IPC failure.
  }

  if (navigator.languages?.length) return [...navigator.languages];
  return navigator.language ? [navigator.language] : [];
}

async function detectSystemLanguage(): Promise<SupportedLanguage> {
  const systemLanguages = await getSystemLanguages();
  for (const language of systemLanguages) {
    const supported = normalizeSupportedLanguage(language);
    if (supported) {
      detectedSystemLanguage = supported;
      return supported;
    }
  }

  detectedSystemLanguage = DEFAULT_LANGUAGE;
  return detectedSystemLanguage;
}

export function getDetectedSystemLanguage(): SupportedLanguage {
  return detectedSystemLanguage;
}

async function resolveLanguagePreference(
  preference: LanguagePreference,
): Promise<SupportedLanguage> {
  if (preference !== 'system') return preference;
  return detectSystemLanguage();
}

function syncDocumentLanguage(language: string): void {
  const supported = normalizeSupportedLanguage(language) ?? DEFAULT_LANGUAGE;
  document.documentElement.lang = supported;
}

export async function initializeI18n() {
  let preference = getLanguagePreference();
  try {
    const stored = localStorage.getItem(LANGUAGE_PREFERENCE_STORAGE_KEY);
    if (!stored || !isLanguagePreference(stored)) {
      const initial = normalizeSupportedLanguage(await window.electronAPI?.getInstallationLanguage?.());
      if (initial) {
        localStorage.setItem(LANGUAGE_PREFERENCE_STORAGE_KEY, initial);
        preference = initial;
      }
    }
  } catch {
    // Existing/system language remains available if the installer default cannot be read.
  }
  const systemLanguage = await detectSystemLanguage();
  const language = preference === 'system' ? systemLanguage : preference;

  if (!i18n.isInitialized) {
    await i18n
      .use(initReactI18next)
      .init({
        resources: { [DEFAULT_LANGUAGE]: { translation: enTranslation } },
        lng: DEFAULT_LANGUAGE,
        fallbackLng: DEFAULT_LANGUAGE,
        supportedLngs: SUPPORTED_LANGUAGE_CODES,
        load: 'currentOnly',
        interpolation: { escapeValue: false },
      });
    i18n.on('languageChanged', syncDocumentLanguage);
  }

  // A missing generated dictionary must not prevent startup.
  await loadLanguage(language).catch(() => {});
  await i18n.changeLanguage(language);
  syncDocumentLanguage(i18n.resolvedLanguage ?? language);
  return i18n;
}

export async function setLanguagePreference(
  preference: LanguagePreference,
  current: () => boolean = () => true,
): Promise<SupportedLanguage> {
  const language = await resolveLanguagePreference(preference);
  await loadLanguage(language);
  if (!current()) throw new Error('settings_scope_changed');
  try {
    localStorage.setItem(LANGUAGE_PREFERENCE_STORAGE_KEY, preference);
  } catch {
    // Apply the preference for the current session even if persistence fails.
  }

  await i18n.changeLanguage(language);
  syncDocumentLanguage(i18n.resolvedLanguage ?? language);
  return language;
}

export default i18n;
