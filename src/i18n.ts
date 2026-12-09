import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import hi from './locales/hi.json';
import mr from './locales/mr.json';

let initialized = false;

export function initializeI18n(language?: string) {
  if (!initialized) {
    i18n.use(initReactI18next).init({
      resources: { en: { translation: en }, hi: { translation: hi }, mr: { translation: mr } },
      lng: language ?? 'en',
      fallbackLng: 'en',
      interpolation: { escapeValue: false },
      returnNull: false,
    });
    initialized = true;
  } else if (language && i18n.language !== language) {
    void i18n.changeLanguage(language);
  }
}

export default i18n;
