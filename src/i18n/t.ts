import sr from './sr.json';

export type Locale = 'sr' | 'en';

export type TranslationParams = Record<string, string | number>;

/**
 * A translator: `t(key, params)` plus the language it translates into. Components get one from `useT()`; its
 * identity changes with the language, so the React Compiler re-runs every `t(…)` (and every formatter given
 * `t.locale`) after a language switch instead of reusing the cached text.
 */
export type T = ((key: string, params?: TranslationParams) => string) & { readonly locale: Locale };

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

/** The text of `key` in `into` with `:name` placeholders filled; the key itself when there is no translation. */
function translate(into: Locale, key: string, params: TranslationParams = {}): string {
  if (typeof key !== 'string') {
    return '';
  }
  const dictionary = dictionaries[into];
  const text = Object.hasOwn(dictionary, key) ? dictionary[key] : key;
  const names = Object.keys(params).sort((a, b) => b.length - a.length);
  if (names.length === 0) {
    return text;
  }
  // One pass, the longest name first: a value put in (an order number from the server, say) is never read again, so
  // a `:route` inside it stays as it is.
  const placeholder = new RegExp(`:(${names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
  return text.replace(placeholder, (_match, name: string) => String(params[name]));
}

function makeTranslator(into: Locale): T {
  return Object.assign((key: string, params?: TranslationParams) => translate(into, key, params), { locale: into });
}

/** One stable translator per language. */
const translators: Record<Locale, T> = { en: makeTranslator('en'), sr: makeTranslator('sr') };

export function translatorFor(into: Locale): T {
  return translators[into];
}

/**
 * The current language's translation, for code outside a component's render (event handlers, the CMR picker,
 * notification texts). Inside render use `useT()`.
 */
export const t: T = Object.defineProperty((key: string, params?: TranslationParams) => translate(locale, key, params), 'locale', {
  get: getLocale,
  enumerable: true,
}) as T;
