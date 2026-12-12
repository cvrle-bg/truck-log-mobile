/**
 * What the background tracking logs about one delivery of locations (owner 11.12.: every step of the movement check
 * must be traceable; 12.12.: in one line that reads on its own). Never a coordinate: distances, times, accuracies, and
 * the distance from where the pause started rounded to 10 m (owner 11.12.).
 */
import { distanceMeters, neededMeters, PRECISE_FIX_M, type Sample, type SampleNote, type TrackingTarget } from './rules';

type Attributes = Record<string, string | number | boolean>;

/** The distance from the pause's start point, rounded to 10 m; null without a start point or a sample. */
export function metersFromPauseStart(target: TrackingTarget, sample: Sample | undefined): number | null {
  if (!target.pause?.center || !sample) return null;
  return Math.round(distanceMeters(target.pause.center, sample.coords) / 10) * 10;
}

/** The note that tells the most: an alert if there was one, else the longest move, else the last. */
function keyNote(notes: SampleNote[]): SampleNote | undefined {
  const alert = notes.find((n) => n.reason === 'alert_first' || n.reason === 'alert_repeat');
  if (alert) return alert;
  const moves = notes.filter((n) => n.movedM !== null);
  if (moves.length > 0) return moves.reduce((a, b) => ((b.movedM ?? 0) > (a.movedM ?? 0) ? b : a));
  return notes[notes.length - 1];
}

/** The delivery's verdict in one line, e.g. `moved 1610 m in 180 s (32 km/h); driving needs 1500 m within 3 min: alert_first`. */
export function batchMessage(target: TrackingTarget, notes: SampleNote[]): string {
  const note = keyNote(notes);
  if (!note) return 'locations judged: no locations';
  if (note.reason === 'no_pause') return 'locations judged: no pause watched';
  const needs = `driving needs ${Math.round(neededMeters(target.tracking))} m within ${target.tracking.pause_sustain_min} min`;
  if (note.reason === 'too_coarse') return `locations judged: too coarse (${note.accuracyM ?? 'no'} m, needs ${PRECISE_FIX_M} m or better); ${needs}: too_coarse`;
  const moved = note.movedM === null ? 'no move measured yet' : `moved ${note.movedM} m in ${note.overS} s (${note.kmh} km/h)`;
  return `locations judged: ${moved}; ${needs}: ${note.reason}`;
}

/** The numbers behind the line, to filter on. */
export function batchAttributes(target: TrackingTarget, samples: Sample[], notes: SampleNote[]): Attributes {
  const note = keyNote(notes);
  const out: Attributes = {
    samples: samples.length,
    too_coarse: notes.filter((n) => n.reason === 'too_coarse').length,
    needed_m: Math.round(neededMeters(target.tracking)),
    window_min: target.tracking.pause_sustain_min,
  };
  if (note) out.reason = note.reason;
  if (note?.movedM != null) {
    out.moved_m = note.movedM;
    out.over_s = note.overS ?? 0;
    out.kmh = note.kmh ?? 0;
  }
  const accuracies = samples.map((s) => s.accuracyM).filter((a): a is number => a !== null);
  if (accuracies.length > 0) {
    out.accuracy_best_m = Math.round(Math.min(...accuracies));
    out.accuracy_worst_m = Math.round(Math.max(...accuracies));
  }
  const meters = metersFromPauseStart(target, samples[samples.length - 1]);
  if (meters !== null) out.from_pause_start_m = meters;
  return out;
}

/** What is watched, without a position or an id: for the start, the sync and the end of tracking. */
export function targetAttributes(target: TrackingTarget | null): Attributes {
  if (!target) return { watch_pause: false, watch_status: false };
  return {
    watch_pause: target.pause !== null,
    pause_has_start_point: target.pause?.center != null,
    watch_status: target.fence !== null,
    ...(target.fence ? { status_zone_m: target.tracking.static_fence_m } : {}),
  };
}
