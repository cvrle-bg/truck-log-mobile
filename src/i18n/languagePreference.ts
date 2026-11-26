import AsyncStorage from '@react-native-async-storage/async-storage';

import { deviceLocale } from '@/device/locale';

import type { Locale } from './t';

/** What the driver picked in Settings: a language, or `system` to follow the phone. */
export type LanguageChoice = 'system' | Locale;

export const LANGUAGE_CHOICES: LanguageChoice[] = ['system', 'sr', 'en'];

const LANGUAGE_KEY = 'language-choice';

export function resolveLocale(choice: LanguageChoice): Locale {
  return choice === 'system' ? deviceLocale() : choice;
}

export async function loadLanguageChoice(): Promise<LanguageChoice> {
  try {
    const saved = await AsyncStorage.getItem(LANGUAGE_KEY);
    return LANGUAGE_CHOICES.find((choice) => choice === saved) ?? 'system';
  } catch {
    return 'system';
  }
}

export async function saveLanguageChoice(choice: LanguageChoice): Promise<void> {
  try {
    await AsyncStorage.setItem(LANGUAGE_KEY, choice);
  } catch {
    // the choice simply is not remembered
  }
}
