import { phaseAt } from './timing.js';

const RATE = 8000;
const FRAME_BYTES = 2;
const FINISH_TAIL = 0.75;
export const MAX_TRACK_SECONDS = 4 * 3600;

// Notes are [offset, duration, frequency, gain]. The same cues drive both playback paths.
const CUES = {
  work: [[0, .09, 880, .68], [.105, .14, 1320, .62]],
  rest: [[0, .18, 440, .74]],
  count: [[0, .07, 660, .53]],
  end: [[0, .13, 660, .60], [.15, .14, 880, .61], [.31, .31, 1100, .62]],
};

function cuesAtSecond(kind, length, second) {
  const starts = second === 0 && (kind === 'work' || kind === 'rest');
  const counts = second >= length - 3 && second < length;
  const notes = starts ? CUES[kind] : [];
  return counts ? notes.concat(CUES.count.map(([offset, ...note]) => [offset + (starts ? .32 : 0), ...note])) : notes;
}

function pcm(notes, seconds, volume) {
  const samples = new ArrayBuffer(Math.round(seconds * RATE) * FRAME_BYTES);
  const data = new DataView(samples);
  for (const [offset, duration, frequency, gain] of notes) {
    const start = Math.round(offset * RATE);
    for (let index = 0; index < Math.round(duration * RATE); index++) {
      const time = index / RATE;
      const envelope = Math.min(1, time / .005, (duration - time) / .023);
      const sample = Math.sin(2 * Math.PI * frequency * time) * envelope * gain * volume;
      data.setInt16((start + index) * FRAME_BYTES, Math.round(sample * 32767), true);
    }
  }
  return new Blob([samples]);
}

function waveHeader(seconds) {
  const dataBytes = Math.round(seconds * RATE) * FRAME_BYTES;
  const header = new Uint8Array(44);
  const data = new DataView(header.buffer);
  const ascii = new TextEncoder();
  header.set(ascii.encode('RIFF'), 0);
  data.setUint32(4, dataBytes + 36, true);
  header.set(ascii.encode('WAVEfmt '), 8);
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, RATE, true);
  data.setUint32(28, RATE * FRAME_BYTES, true);
  data.setUint16(32, FRAME_BYTES, true);
  data.setUint16(34, FRAME_BYTES * 8, true);
  header.set(ascii.encode('data'), 36);
  data.setUint32(40, dataBytes, true);
  return header;
}

const SILENT_MINUTE = new Blob([new Uint8Array(60 * RATE * FRAME_BYTES)]);

function phaseAudio(kind, length, volume) {
  if (!length) return new Blob();
  const parts = [];
  const countStart = Math.max(0, length - 3);
  let second = 0;
  if (kind !== 'prep') {
    parts.push(pcm(cuesAtSecond(kind, length, 0), 1, volume));
    second = 1;
  }
  // Long stretches reuse a single zero-filled backing buffer.
  let silence = Math.max(0, countStart - second);
  second += silence;
  while (silence >= 60) {
    parts.push(SILENT_MINUTE);
    silence -= 60;
  }
  if (silence) parts.push(SILENT_MINUTE.slice(0, silence * RATE * FRAME_BYTES));
  for (; second < length; second++) parts.push(pcm(cuesAtSecond(kind, length, second), 1, volume));
  return new Blob(parts);
}

export function makeTrack(timeline, volume) {
  const { prep, work, rest, sets, lastRest, total } = timeline;
  if (total > MAX_TRACK_SECONDS) throw new RangeError('Audio track exceeds four hours');
  const workAudio = phaseAudio('work', work, volume);
  const restAudio = (sets > 1 || lastRest) && rest ? phaseAudio('rest', rest, volume) : null;
  const parts = [waveHeader(total + FINISH_TAIL)];
  if (prep) parts.push(phaseAudio('prep', prep, volume));
  for (let set = 1; set <= sets; set++) {
    parts.push(workAudio);
    if (restAudio && (set < sets || lastRest)) parts.push(restAudio);
  }
  parts.push(pcm(CUES.end, FINISH_TAIL, volume));
  return new Blob(parts, { type: 'audio/wav' });
}

export class ForegroundSound {
  enable() {
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Context) return;
    try {
      this.context ??= new Context();
      return this.context.resume().catch(() => {});
    } catch { /* Audio may be unavailable in this browser. */ }
  }

  play(timeline, second, volume) {
    const context = this.context;
    if (context?.state !== 'running' || document.hidden) return false;
    const phase = phaseAt(timeline, second);
    const notes = phase ? cuesAtSecond(phase.kind, phase.end - phase.start, second - phase.start) : CUES.end;
    for (const [offset, duration, frequency, gain] of notes) {
      const start = context.currentTime + .01 + offset;
      const oscillator = context.createOscillator();
      const level = context.createGain();
      oscillator.frequency.value = frequency;
      level.gain.setValueAtTime(0, start);
      level.gain.linearRampToValueAtTime(gain * volume, start + .005);
      level.gain.setValueAtTime(gain * volume, start + duration - .023);
      level.gain.linearRampToValueAtTime(0, start + duration);
      oscillator.connect(level).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + duration);
    }
    return true;
  }

  stop() {
    const context = this.context;
    this.context = null;
    context?.close().catch(() => {});
  }
}
