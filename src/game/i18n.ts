/**
 * Lightweight zero-dependency i18n dictionary for core UI shell strings.
 */
import { useSyncExternalStore } from 'react';
import { readStorage, writeStorage } from './storage';

export type LocaleId = 'en' | 'es' | 'ca';

const LOCALE_STORAGE_KEY = 'apex_locale_v1';

const DICTIONARIES: Record<LocaleId, Record<string, string>> = {
  en: {
    'nav.race': 'Race',
    'nav.modes': 'Modes & Career',
    'nav.garage': 'Garage',
    'nav.multiplayer': 'Multiplayer',
    'nav.settings': 'Settings',
    'pause.title': 'Session Paused',
    'pause.resume': 'Resume Race',
    'pause.restart': 'Restart Session',
    'pause.settings': 'Settings',
    'pause.exit': 'Return to Paddock',
    'settings.language': 'Interface Language',
    'settings.saveBackup': 'Save Data Backup & Cloud Sync',
  },
  es: {
    'nav.race': 'Carrera',
    'nav.modes': 'Modos y Carrera',
    'nav.garage': 'Garaje',
    'nav.multiplayer': 'Multijugador',
    'nav.settings': 'Ajustes',
    'pause.title': 'Sesión en Pausa',
    'pause.resume': 'Reanudar Carrera',
    'pause.restart': 'Reiniciar Sesión',
    'pause.settings': 'Ajustes',
    'pause.exit': 'Volver al Paddock',
    'settings.language': 'Idioma de la Interfaz',
    'settings.saveBackup': 'Copia de Seguridad y Sincronización',
  },
  ca: {
    'nav.race': 'Cursa',
    'nav.modes': 'Modes i Carrera',
    'nav.garage': 'Garatge',
    'nav.multiplayer': 'Multijugador',
    'nav.settings': 'Configuració',
    'pause.title': 'Sessió en Pausa',
    'pause.resume': 'Reprendre la Cursa',
    'pause.restart': 'Reiniciar Sessió',
    'pause.settings': 'Configuració',
    'pause.exit': 'Tornar al Paddock',
    'settings.language': 'Idioma de la Interfície',
    'settings.saveBackup': 'Còpia de Seguretat i Núvol',
  },
};

export const LOCALE_LABELS: Record<LocaleId, string> = {
  en: 'English',
  es: 'Español',
  ca: 'Català',
};

let currentLocale: LocaleId = readStorage<LocaleId>(
  LOCALE_STORAGE_KEY,
  'en',
  (v): v is LocaleId => v === 'en' || v === 'es' || v === 'ca',
);
const localeListeners = new Set<() => void>();

export function getLocale(): LocaleId {
  return currentLocale;
}

export function setLocale(next: LocaleId): void {
  if (next === currentLocale) return;
  currentLocale = next;
  writeStorage(LOCALE_STORAGE_KEY, next);
  for (const fn of localeListeners) fn();
}

export function t(key: string, locale: LocaleId = currentLocale): string {
  return DICTIONARIES[locale]?.[key] ?? DICTIONARIES.en[key] ?? key;
}

export function useI18n(): { locale: LocaleId; setLocale: (next: LocaleId) => void; t: (key: string) => string } {
  const locale = useSyncExternalStore(
    (cb) => {
      localeListeners.add(cb);
      return () => localeListeners.delete(cb);
    },
    getLocale,
    getLocale,
  );
  return {
    locale,
    setLocale,
    t: (key: string) => t(key, locale),
  };
}
