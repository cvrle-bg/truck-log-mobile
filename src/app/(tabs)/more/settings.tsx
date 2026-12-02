import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { loadSavedScenario, mock, saveScenario } from '@/api';
import { SCENARIO_IDS, SCENARIOS, type ScenarioId } from '@/api/mock/scenarios';
import { queryKeys, useApiMutation, useMe, usePrefs } from '@/api/queries';
import type { NotificationPrefs } from '@/api/types';
import { EmptyMessage } from '@/features/more/QueryMessage';
import { haptic } from '@/device/haptics';
import { cancelPauseReminder } from '@/device/notifications';
import { LANGUAGE_CHOICES, loadLanguageChoice, rememberedLanguageChoice, resolveLocale, saveLanguageChoice, type LanguageChoice } from '@/i18n/languagePreference';
import { setLocale } from '@/i18n/t';
import { useT } from '@/i18n/useT';
import { ListRow } from '@/ui/ListRow';
import { ListSection } from '@/ui/ListSection';
import { Screen } from '@/ui/Screen';
import { SwitchRow } from '@/ui/SwitchRow';

const CHECKED = '✓';

/** Language names are written in their own language, so they are not translated. */
const LANGUAGE_LABELS: Record<LanguageChoice, string> = { system: 'System', sr: 'Srpski', en: 'English' };

/** Notification kinds the driver can switch off; the server keeps the values. */
const PREF_LABELS: Array<{ key: keyof NotificationPrefs; label: string }> = [
  { key: 'trips', label: 'Trips' },
  { key: 'status_checks', label: 'Status checks' },
  { key: 'company', label: 'Company requests' },
];

/** Name, language (a phone preference, applied at once), notification switches and, in test mode, the scenario picker. */
export default function SettingsScreen() {
  const t = useT();
  const queryClient = useQueryClient();
  const { data: me } = useMe();
  const { data: prefs } = usePrefs();
  const [language, setLanguage] = useState<LanguageChoice>(() => rememberedLanguageChoice() ?? 'system');
  const [scenario, setScenario] = useState<ScenarioId | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (rememberedLanguageChoice() === null) {
      void loadLanguageChoice().then((choice) => !cancelled && setLanguage(choice));
    }
    if (mock) {
      void loadSavedScenario().then((id) => !cancelled && setScenario(id));
    }
    return () => {
      cancelled = true;
    };
  }, []);

  // Each toggle sends the whole object: one at a time, so a later toggle can never be overtaken by an earlier one.
  const savePrefs = useApiMutation((next: NotificationPrefs, api) => api.setNotificationPrefs(next), { invalidate: [queryKeys.prefs], scope: 'prefs', area: 'notifications.prefs_save' });
  /** While a change is on its way the switch shows the value being sent; otherwise what the server has. */
  const shownPrefs = savePrefs.isPending ? savePrefs.variables : prefs;

  function chooseLanguage(choice: LanguageChoice): void {
    setLanguage(choice);
    setLocale(resolveLocale(choice));
    void saveLanguageChoice(choice);
  }

  /**
   * Every tab reloads for the new scenario; queries are refreshed rather than dropped so the login (`me`) stays.
   * The old scenario's pause reminder goes; the new scenario's running pause (if any) gets its own on refetch.
   */
  function chooseScenario(id: ScenarioId): void {
    if (!mock) {
      return;
    }
    haptic('select');
    void cancelPauseReminder();
    mock.reset(id);
    setScenario(id);
    void saveScenario(id);
    void queryClient.invalidateQueries();
  }

  return (
    <Screen title={t('Settings')} refreshable={false}>
      <ListSection header={t('Profile')}>
        <ListRow testID="settings-name" title={t('Name')} value={me?.name} />
        <ListRow title={t('Email address')} value={me?.email} />
      </ListSection>

      <ListSection header={t('Language')}>
        {LANGUAGE_CHOICES.map((choice) => (
          <ListRow
            key={choice}
            testID={`language-${choice}`} chevron={false}
            title={choice === 'system' ? t(LANGUAGE_LABELS[choice]) : LANGUAGE_LABELS[choice]}
            value={language === choice ? CHECKED : undefined}
            onPress={() => chooseLanguage(choice)}
          />
        ))}
      </ListSection>

      <ListSection header={t('Notifications')}>
        {shownPrefs ? (
          PREF_LABELS.map(({ key, label }) => (
            <SwitchRow
              key={key}
              testID={`pref-${key}`}
              title={t(label)}
              value={shownPrefs[key]}
              onValueChange={(value) => savePrefs.mutate({ ...shownPrefs, [key]: value })}
            />
          ))
        ) : (
          <EmptyMessage text={t('Loading…')} />
        )}
      </ListSection>

      <ListSection header={t('Security')}>
        <ListRow testID="settings-security" title={t('Security settings are on the web')} />
      </ListSection>

      {mock ? (
        <ListSection header={t('Test scenario')} footer={t('Resets the demo data to the chosen scenario.')}>
          {SCENARIO_IDS.map((id) => (
            <ListRow key={id} testID={`scenario-${id}`} chevron={false} title={t(SCENARIOS[id].label)} value={scenario === id ? CHECKED : undefined} onPress={() => chooseScenario(id)} />
          ))}
        </ListSection>
      ) : null}
    </Screen>
  );
}
