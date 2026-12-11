/**
 * What the background tracking logs about one delivery of locations (owner 11.12.: every step of the movement check
 * must be traceable). Never a coordinate: counts, speeds, times, accuracies, and the distance from where the pause
 * started rounded to 10 m (owner 11.12.).
 */
import { distanceMeters, type Sample, type SampleNote, type TrackingTarget } from './rules';

type Attributes = Record<string, string | number | boolean>;

/** The distance from the pause's start point, rounded to 10 m; null without a start point or a sample. */
export function metersFromPauseStart(target: TrackingTarget, sample: Sample | undefined): number | null {
  if (!target.pause?.center || !sample) return null;
  return Math.round(distanceMeters(target.pause.center, sample.coords) / 10) * 10;
}

/** One attribute map for a whole delivery: how many samples proved what, the fastest, and the last sample's reason. */
export function batchAttributes(target: TrackingTarget, samples: Sample[], notes: SampleNote[]): Attributes {
  const out: Attributes = {
    samples: samples.length,
    moving: notes.filter((n) => n.verdict === 'moving').length,
    standing: notes.filter((n) => n.verdict === 'standing').length,
    unknown: notes.filter((n) => n.verdict === 'unknown').length,
    alerts_silent: notes.filter((n) => n.reason === 'alert_silent').length,
    alerts_loud: notes.filter((n) => n.reason === 'alert_loud').length,
    speed_threshold_kmh: target.tracking.pause_speed_kmh,
    sustain_min: target.tracking.pause_sustain_min,
    repeat_min: target.tracking.driver_repeat_min,
    pause_has_start_point: target.pause?.center != null,
  };
  const speeds = notes.map((n) => n.kmh).filter((k): k is number => k !== null);
  if (speeds.length > 0) out.max_kmh = Math.max(...speeds);
  const accuracies = samples.map((s) => s.accuracyM).filter((a): a is number => a !== null);
  if (accuracies.length > 0) {
    out.accuracy_best_m = Math.round(Math.min(...accuracies));
    out.accuracy_worst_m = Math.round(Math.max(...accuracies));
  }
  if (accuracies.length < samples.length) out.no_accuracy = samples.length - accuracies.length;
  const last = notes[notes.length - 1];
  if (last) {
    out.reason = last.reason;
    if (last.movingForS !== null) out.moving_for_s = last.movingForS;
    if (last.runNetKmh !== null) out.run_net_kmh = last.runNetKmh;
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
