import AsyncStorage from '@react-native-async-storage/async-storage';

import { deviceLocale } from '@/device/locale';

import type { Locale } from './t';
import { log } from '@/log/logger';

/** What the driver picked in Settings: a language, or `system` to follow the phone. */
export type LanguageChoice = 'system' | Locale;

export const LANGUAGE_CHOICES: LanguageChoice[] = ['system', 'sr', 'en'];

const LANGUAGE_KEY = 'language-choice';

/** The choice once read or saved this session, so Settings opens with the right checkmark (no flicker). */
let remembered: LanguageChoice | null = null;

/** The choice read or saved this session, or `null` before the first read. */
export function rememberedLanguageChoice(): LanguageChoice | null {
  return remembered;
}

/** Tests only: forget the session's choice, as on a fresh launch. */
export function resetLanguageChoiceMemory(): void {
  remembered = null;
}

export function resolveLocale(choice: LanguageChoice): Locale {
  return choice === 'system' ? deviceLocale() : choice;
}

export async function loadLanguageChoice(): Promise<LanguageChoice> {
  try {
    const saved = await AsyncStorage.getItem(LANGUAGE_KEY);
    remembered = LANGUAGE_CHOICES.find((choice) => choice === saved) ?? 'system';
  } catch (e) {
    log.error({ source: 'os', area: 'settings.language', message: 'language choice could not be read', cause: e });
    remembered = 'system';
  }
  return remembered;
}

export async function saveLanguageChoice(choice: LanguageChoice): Promise<void> {
  remembered = choice;
  try {
    await AsyncStorage.setItem(LANGUAGE_KEY, choice);
  } catch (e) {
    // the choice simply is not remembered
    log.error({ source: 'os', area: 'settings.language', message: 'language choice could not be saved', cause: e });
  }
}
