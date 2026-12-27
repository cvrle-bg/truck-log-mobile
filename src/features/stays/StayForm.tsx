import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { queryKeys, useApiMutation } from '@/api/queries';
import type { Day, EuStay, Schengen, StayInput, Ulid } from '@/api/types';
import { useT } from '@/i18n/useT';
import { BigButton } from '@/ui/BigButton';
import { SwitchRow } from '@/ui/SwitchRow';
import { useColors } from '@/ui/theme';

import { StayCalendar } from './StayCalendar';
import { dayLabel, fixedEnd, fixedStay, markings, stillInEuOffered, tap, type FormMode, type Selection } from './rules';
import { stayErrorText, type StayErrorText } from './stayErrors';

interface StayFormProps {
  schengen: Schengen;
  /** The stay the pencil opened; null to add one (or the exit of the open stay). */
  editing: EuStay | null;
  /** The change is over (saved, cancelled or the stay changed meanwhile): the screen clears `editing`. */
  onDone: () => void;
  /** The driver sends a choice: the screen drops an older refusal of its own (the trash's). */
  onSend?: () => void;
}

type Send = { kind: 'add'; input: StayInput } | { kind: 'change'; ulid: Ulid; input: StayInput; exit: boolean };

/** After "Save exit": the exit day; the next new stay opens on its month with the calendar open, so it follows. */
type Next = Day | null;

/**
 * The stay form at the top of the EU modal, as on the web: one field opens the calendar; nothing is saved before
 * "Add" / "Save". It adds a stay, picks the exit of the open stay, or changes the stay the pencil opened. Refusals
 * show inside it (a toast would sit under the sheet on iOS).
 */
export function StayForm({ schengen, editing, onDone, onSend }: StayFormProps) {
  const t = useT();
  const [error, setError] = useState<StayErrorText | null>(null);
  /** Bumped after a save or a reload, to start the next choice fresh. */
  const [round, setRound] = useState(0);
  const [next, setNext] = useState<Next>(null);
  /**
   * The stay the pencil opened last. Another stay drops the shown refusal (a reload, back to adding, keeps it) and the
   * calendar kept for the next new stay: however the change ends (saved, cancelled, the stay removed), it is gone.
   */
  const [errorFor, setErrorFor] = useState(editing);
  if (editing !== errorFor) {
    setErrorFor(editing);
    if (editing) {
      setError(null);
      setNext(null);
    }
  }
  /** Set from the press until the request settles: a second press sends nothing. */
  const sending = useRef(false);

  /** Leaves the change; the calendar opened after "Save exit" was for the next new stay only. */
  function done(): void {
    setNext(null);
    onDone();
  }

  function fail(e: unknown): void {
    const shown = stayErrorText(e, t);
    setError(shown);
    if (shown.reload) {
      done();
      setRound((r) => r + 1);
    }
  }

  const options = { invalidate: [queryKeys.schengen, queryKeys.cabin], toastError: false as const, onError: fail };
  const add = useApiMutation<StayInput, void>((input, api) => api.addStay(input), {
    ...options,
    area: 'stay.add',
    success: 'Stay added.',
    onSuccess: () => {
      setNext(null);
      setRound((r) => r + 1);
    },
  });
  const change = useApiMutation<Extract<Send, { kind: 'change' }>, void>(({ ulid, input }, api) => api.changeStay(ulid, input), {
    ...options,
    area: 'stay.change',
    success: (_result, sent) => t(sent.exit ? 'Exit saved.' : 'Stay saved.'),
    onSuccess: (_result, sent) => {
      setNext(sent.exit ? sent.input.exited_on : null);
      if (!sent.exit) {
        onDone();
      }
      setRound((r) => r + 1);
    },
  });
  // The stable `mutate` functions, not the mutation objects (new on every render), so `send` stays the same.
  const { mutate: addStay } = add;
  const { mutate: changeStay } = change;
  const busy = add.isPending || change.isPending;

  function send(what: Send): void {
    if (sending.current || busy) {
      return;
    }
    sending.current = true;
    setError(null);
    onSend?.();
    const settled = { onSettled: () => (sending.current = false) };
    if (what.kind === 'add') {
      addStay(what.input, settled);
    } else {
      changeStay(what, settled);
    }
  }

  return (
    <StayFormBody
      key={`${editing?.ulid ?? 'new'}-${round}`}
      schengen={schengen}
      editing={editing}
      next={next}
      error={error}
      busy={busy}
      onSend={send}
      onTouch={() => setError(null)}
      onCancel={() => {
        setError(null);
        done();
      }}
    />
  );
}

interface BodyProps {
  schengen: Schengen;
  editing: EuStay | null;
  next: Next;
  error: StayErrorText | null;
  busy: boolean;
  onSend: (what: Send) => void;
  /** The driver touched the choice: an earlier refusal goes away. */
  onTouch: () => void;
  onCancel: () => void;
}

function startOfEdit(stay: EuStay): Selection {
  return stay.entered_on === null ? null : { from: stay.entered_on, to: stay.exited_on, waiting: false };
}

/** One choice: started fresh for every stay the pencil opens and after every save (its key). */
function StayFormBody({ schengen, editing, next, error, busy, onSend, onTouch, onCancel }: BodyProps) {
  const t = useT();
  const colors = useColors();
  const today = schengen.window_end;
  const { stays } = schengen;
  const [older, setOlder] = useState(false);
  const [selection, setSelection] = useState<Selection>(() => (editing ? startOfEdit(editing) : null));
  const [stillInEu, setStillInEu] = useState(() => editing !== null && editing.entered_on !== null && editing.exited_on === null);
  const [calendarOpen, setCalendarOpen] = useState(!editing && next !== null);
  /** The month the calendar shows and its markings are made for; it opens on it again after closing. */
  const [month, setMonth] = useState<Day>(() => (editing ? (editing.entered_on ?? editing.exited_on ?? today) : (next ?? today)));

  const open = stays.find((s) => s.open) ?? null;
  const mode: FormMode = editing
    ? { kind: 'edit', stay: editing }
    : open && !older
      ? { kind: 'exit', open }
      : { kind: 'add', older: open !== null };
  const offered = stillInEuOffered(stays, mode, selection?.from ?? null);
  const still = stillInEu && offered;
  const fixed = fixedEnd(mode);
  const lock = { stays, mode, today, first: selection?.waiting ? selection.from : null, stillInEu: still };

  function pressDay(day: Day): void {
    onTouch();
    const chosen = tap(selection, day, { stillInEu: still, fixed, stay: fixedStay(mode) });
    setSelection(chosen);
    if (chosen && !chosen.waiting) {
      setCalendarOpen(false);
    }
  }

  /** Between the exit of the open stay and an older stay: a choice made for one is never sent as the other. */
  function switchOlder(value: boolean): void {
    onTouch();
    setOlder(value);
    setSelection(null);
    setStillInEu(false);
    setCalendarOpen(false);
  }

  function switchStill(value: boolean): void {
    onTouch();
    setStillInEu(value);
    if (selection) {
      setSelection({ from: selection.from, to: value ? null : selection.from, waiting: false });
    }
  }

  function input(): StayInput | null {
    if (!selection) {
      return null;
    }
    if (mode.kind === 'exit') {
      return mode.open.entered_on && selection.to ? { entered_on: mode.open.entered_on, exited_on: selection.to } : null;
    }
    return { entered_on: selection.from, exited_on: still ? null : (selection.to ?? selection.from) };
  }

  const ready = input();
  function save(): void {
    if (!ready) {
      return;
    }
    if (mode.kind === 'add') {
      onSend({ kind: 'add', input: ready });
    } else {
      onSend({ kind: 'change', ulid: mode.kind === 'exit' ? mode.open.ulid : mode.stay.ulid, input: ready, exit: mode.kind === 'exit' });
    }
  }

  const field = selection
    ? `${dayLabel(selection.from)} – ${selection.to ? dayLabel(selection.to) : t('still in the EU')}`
    : t('Choose the days');
  const errorLine = (testID: string) => (
    <Text testID={testID} style={[styles.error, { color: colors.danger }]}>
      {error?.text}
    </Text>
  );

  return (
    <View testID="stay-form" style={[styles.card, { backgroundColor: colors.card }]}>
      {mode.kind === 'exit' && mode.open.entered_on ? (
        <Text style={[styles.title, { color: colors.text }]}>{t('In the EU since :day', { day: dayLabel(mode.open.entered_on) })}</Text>
      ) : null}
      <Text style={[styles.caption, { color: colors.secondaryText }]}>{t('Stay in the EU')}</Text>
      <Pressable
        testID="stay-field"
        onPress={() => setCalendarOpen((shown) => !shown)}
        accessibilityRole="button"
        accessibilityState={{ expanded: calendarOpen }}
        style={[styles.field, { borderColor: colors.border }]}
      >
        <Text style={[styles.fieldText, { color: selection ? colors.text : colors.secondaryText }]}>{field}</Text>
      </Pressable>
      {error?.underExit ? errorLine('stay-field-error') : null}
      {calendarOpen ? (
        <StayCalendar
          month={month}
          today={today}
          marked={markings(lock, selection, month, { accent: colors.tint as string, onAccent: colors.onTint as string })}
          onDayPress={pressDay}
          onMonthChange={setMonth}
        />
      ) : null}
      {offered ? <SwitchRow testID="stay-still-in-eu" title={t('Still in the EU')} value={still} onValueChange={switchStill} /> : null}
      {mode.kind === 'exit' ? (
        <>
          <BigButton testID="stay-save-exit" label={t('Save exit')} disabled={!ready} loading={busy} onPress={save} />
          <Pressable testID="stay-older" onPress={() => switchOlder(true)} accessibilityRole="button" style={styles.link}>
            <Text style={[styles.linkText, { color: colors.tint }]}>{t('Add an older stay')}</Text>
          </Pressable>
        </>
      ) : (
        <BigButton
          testID={mode.kind === 'edit' ? 'stay-save' : 'stay-add'}
          label={mode.kind === 'edit' ? t('Save') : t('Add')}
          disabled={!ready}
          loading={busy}
          onPress={save}
        />
      )}
      {mode.kind === 'edit' || older ? (
        <Pressable testID="stay-cancel" onPress={mode.kind === 'edit' ? onCancel : () => switchOlder(false)} accessibilityRole="button" style={styles.link}>
          <Text style={[styles.linkText, { color: colors.tint }]}>{t('Cancel')}</Text>
        </Pressable>
      ) : null}
      {error && !error.underExit ? errorLine('stay-error') : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 16, borderRadius: 16, paddingVertical: 16, gap: 10 },
  title: { marginHorizontal: 16, fontSize: 20, fontWeight: '600' },
  caption: { marginHorizontal: 16, fontSize: 13 },
  field: { minHeight: 52, marginHorizontal: 16, justifyContent: 'center', paddingHorizontal: 14, borderWidth: 1, borderRadius: 12 },
  fieldText: { fontSize: 17, fontVariant: ['tabular-nums'] },
  link: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  linkText: { fontSize: 17 },
  error: { marginHorizontal: 16, fontSize: 15 },
});
