import sr from './sr.json';

export type Locale = 'sr' | 'en';

const dictionaries: Record<Locale, Record<string, string>> = { en: {}, sr };

let locale: Locale = 'en';
const listeners = new Set<() => void>();

export function getLocale(): Locale {
  return locale;
}

export function setLocale(next: Locale): void {
  if (next === locale) {
    return;
  }
  locale = next;
  listeners.forEach((listener) => listener());
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function t(key: string, params: Record<string, string | number> = {}): string {
  let text = dictionaries[locale][key] ?? key;
  const names = Object.keys(params).sort((a, b) => b.length - a.length);
  for (const name of names) {
    text = text.split(`:${name}`).join(String(params[name]));
  }
  return text;
}

export type T = typeof t;
