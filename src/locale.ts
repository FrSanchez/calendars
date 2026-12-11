import type { Language } from './types.js';

interface Locale {
  months: string[];
  weekdays: string[]; // Sunday first
  coverSubtitle: string;
  obligation: string;
}

const LOCALES: Record<Language, Locale> = {
  en: {
    months: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    coverSubtitle: 'Calendar',
    obligation: 'Holy Day of Obligation',
  },
  es: {
    months: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
    weekdays: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'],
    coverSubtitle: 'Calendario',
    obligation: 'Día de precepto',
  },
};

export function getLocale(lang: Language): Locale {
  return LOCALES[lang];
}
