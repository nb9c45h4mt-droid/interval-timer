export const INITIAL_SETTINGS = Object.freeze({ prep: 10, work: 20, rest: 10, sets: 8, lastRest: false });
export const TIME_KEYS = ['prep', 'work', 'rest', 'sets'];
const MAX_SECONDS = Math.floor(Number.MAX_SAFE_INTEGER / 2000);

export function validSettings(settings) {
  if (!settings || !TIME_KEYS.every(key => Number.isSafeInteger(settings[key]) &&
      settings[key] >= (key === 'work' || key === 'sets' ? 1 : 0) && settings[key] <= MAX_SECONDS)) return false;
  return totalTime(settings) <= MAX_SECONDS;
}

export function totalTime({ prep, work, rest, sets, lastRest }) {
  return prep + work * sets + rest * (lastRest ? sets : sets - 1);
}

export function makeTimeline(settings) {
  return { ...settings, total: totalTime(settings) };
}

export function phaseAt(timeline, elapsed) {
  const { prep, work, rest, total } = timeline;
  if (elapsed >= total) return null;
  if (elapsed < prep) return { kind: 'prep', set: 0, start: 0, end: prep };
  const cycle = work + rest;
  const set = Math.floor((elapsed - prep) / cycle) + 1;
  const start = prep + (set - 1) * cycle;
  const workEnd = start + work;
  return elapsed < workEnd
    ? { kind: 'work', set, start, end: workEnd }
    : { kind: 'rest', set, start: workEnd, end: Math.min(start + cycle, total) };
}

export function formatTime(seconds) {
  const rounded = Math.max(0, Math.ceil(seconds));
  const hours = Math.floor(rounded / 3600);
  const minutes = String(Math.floor(rounded / 60) % 60).padStart(2, '0');
  const remainder = String(rounded % 60).padStart(2, '0');
  return hours ? `${hours}:${minutes}:${remainder}` : `${minutes}:${remainder}`;
}

export class DeadlineClock {
  constructor(now = Date.now) {
    this.now = now;
    this.set(0);
  }

  set(elapsed, timestamp = this.now()) {
    this.anchor = elapsed;
    this.timestamp = timestamp;
  }

  elapsed(now = this.now()) {
    return this.anchor + Math.max(0, now - this.timestamp) / 1000;
  }
}
