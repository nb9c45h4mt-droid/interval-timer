import { DeadlineClock, phaseAt } from './timing.js';
import { ForegroundSound, makeTrack, MAX_TRACK_SECONDS } from './sound.js';

const STALL_SECONDS = 2;

export class Player {
  status = 'idle';
  position = 0;
  mode = 'clock';
  notice = '';
  clock = new DeadlineClock();
  foreground = new ForegroundSound();
  generation = 0;

  constructor(audio, changed) {
    this.audio = audio;
    this.changed = changed;
    for (const event of ['timeupdate', 'pause', 'seeked', 'ended', 'error']) {
      audio.addEventListener(event, () => {
        if (!this.url) return;
        if (this.status === 'done' && (audio.ended || audio.error || audio.paused)) this.releaseTrack();
        else if (this.status === 'running') this.update();
        changed();
      });
    }
  }

  start(timeline, options) {
    this.reset();
    this.timeline = timeline;
    this.options = options;
    this.status = 'running';
    this.clock.set(0);
    if (!options.sound || !options.volume) return;
    if (timeline.total <= MAX_TRACK_SECONDS) {
      try {
        this.url = URL.createObjectURL(makeTrack(timeline, options.volume / 100));
        this.audio.src = this.url;
        this.playTrack(0);
        return;
      } catch {
        this.switchToClock(0);
        this.releaseTrack();
      }
    }
    this.notice = timeline.total > MAX_TRACK_SECONDS
      ? '4時間を超えるため、通知音は画面を開いている間に鳴ります。'
      : '連続音声を作成できませんでした。通知音は画面を開いている間に鳴ります。';
    this.startForeground();
  }

  setAudioSession(type) {
    try { if (navigator.audioSession) navigator.audioSession.type = type; }
    catch { /* The browser selects its default audio policy. */ }
  }

  playTrack(position) {
    const token = ++this.generation;
    this.mode = 'audio';
    this.waiting = true;
    this.position = position;
    this.clock.set(position);
    this.foreground.stop();
    this.setAudioSession(this.options.mix ? 'ambient' : 'playback');
    this.configureMedia(true);
    if (position > 0 || this.audio.readyState) this.audio.currentTime = position;
    this.audio.play().then(() => {
      if (token !== this.generation || this.status !== 'running') return;
      this.waiting = false;
      this.notice = '';
      this.clock.set(position);
      this.update();
      this.changed();
    }).catch(() => {
      if (token !== this.generation || this.status !== 'running') return;
      this.switchToClock(this.clock.elapsed());
      this.update();
      this.changed();
    });
  }

  update() {
    if (this.status !== 'running') return;
    const now = Date.now();
    const expected = this.clock.elapsed(now);
    if (this.mode === 'audio') {
      const mediaTime = this.audio.currentTime;
      if (this.audio.ended || (!this.waiting && !this.audio.seeking && mediaTime >= this.timeline.total)) {
        this.position = this.timeline.total;
        this.finish();
        return;
      }
      const buffering = this.waiting || this.audio.seeking;
      const stalled = buffering ? now - this.clock.timestamp > STALL_SECONDS * 1000 : expected - mediaTime > STALL_SECONDS;
      if (this.audio.error || (!this.waiting && this.audio.paused) || stalled) {
        this.switchToClock(Math.max(this.position, expected));
      } else if (!this.waiting && !this.audio.seeking && mediaTime > this.position) {
        this.position = mediaTime;
        this.clock.set(mediaTime, now);
      }
    }
    if (this.mode !== 'clock') return;

    this.position = Math.min(this.timeline.total, this.clock.elapsed(now));
    const second = Math.floor(this.position);
    if (this.foregroundEnabled && second !== this.lastCue) {
      const tooLate = this.clock.elapsed(now) - second >= .35;
      if (tooLate || this.foreground.play(this.timeline, second, this.options.volume / 100)) this.lastCue = second;
    }
    if (this.position >= this.timeline.total) this.finish();
  }

  switchToClock(position) {
    this.mode = 'clock';
    this.waiting = false;
    this.generation++;
    this.position = Math.min(this.timeline.total, position);
    this.clock.set(this.position);
    if (this.audio.error) this.releaseTrack();
    else this.audio.pause();
    this.configureMedia(false);
    this.notice = '通知音が中断されました。タイマーは継続しています。';
  }

  startForeground() {
    const token = this.generation;
    this.foregroundEnabled = true;
    this.lastCue = Math.floor(this.position) - 1;
    this.setAudioSession(this.options.mix ? 'ambient' : 'auto');
    this.foreground.enable()?.then(() => {
      if (token === this.generation) this.update();
    });
  }

  get canRecover() {
    return this.status === 'running' && this.mode === 'clock' && Boolean(this.notice) && !this.foregroundEnabled;
  }

  recover() {
    if (!this.canRecover) return;
    this.update();
    if (this.status !== 'running') return;
    if (this.url) this.playTrack(this.position);
    else {
      this.notice = '通知音は画面を開いている間に鳴ります。';
      this.startForeground();
    }
  }

  pause() {
    if (this.status !== 'running') return;
    this.update();
    if (this.status !== 'running') return;
    this.status = 'paused';
    this.generation++;
    this.audio.pause();
    this.foreground.stop();
    this.refreshMedia();
  }

  resume() {
    if (this.status !== 'paused') return;
    this.status = 'running';
    this.clock.set(this.position);
    if (this.url) this.playTrack(this.position);
    else if (this.foregroundEnabled) {
      this.lastCue = Math.floor(this.position);
      this.foreground.enable();
    }
  }

  skip() {
    if (this.status === 'running') this.update();
    if (this.status !== 'running' && this.status !== 'paused') return;
    this.seek(phaseAt(this.timeline, this.position).end);
  }

  seek(seconds) {
    if (this.status !== 'running' && this.status !== 'paused') return;
    const target = Math.max(0, Math.min(seconds, this.timeline.total));
    this.position = target;
    this.clock.set(target);
    if (this.mode === 'audio') {
      this.audio.currentTime = target;
    } else if (this.foregroundEnabled) {
      this.lastCue = Math.floor(target) - 1;
    }
    if (this.status === 'paused' && target === this.timeline.total) {
      this.releaseTrack();
      this.finish();
    } else if (this.status === 'running') this.update();
    this.refreshMedia();
  }

  finish() {
    this.status = 'done';
    this.notice = '';
    if (this.mode === 'audio' && !this.audio.ended && !this.audio.paused) return;
    this.releaseTrack();
    if (this.foregroundEnabled) {
      const token = this.generation;
      setTimeout(() => { if (token === this.generation) this.foreground.stop(); }, 750);
    }
  }

  reset() {
    this.status = 'idle';
    this.position = 0;
    this.mode = 'clock';
    this.notice = '';
    this.waiting = false;
    this.foregroundEnabled = false;
    this.generation++;
    this.releaseTrack();
    this.foreground.stop();
  }

  releaseTrack() {
    if (this.url) {
      URL.revokeObjectURL(this.url);
      this.url = null;
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
    }
    this.configureMedia(false);
    this.setAudioSession('auto');
  }

  configureMedia(active) {
    const session = navigator.mediaSession;
    if (!session) return;
    if (globalThis.MediaMetadata) session.metadata = active ? new MediaMetadata({
      title: 'インターバルタイマー',
      artwork: [{ src: new URL('./icon-192.png', location.href).href, sizes: '192x192', type: 'image/png' }],
    }) : null;
    const action = callback => active ? () => { callback(); this.changed(); } : null;
    const handlers = {
      play: action(() => this.resume()),
      pause: action(() => this.pause()),
      stop: action(() => this.reset()),
      nexttrack: action(() => this.skip()),
      seekto: active ? ({ seekTime }) => { if (Number.isFinite(seekTime)) this.seek(seekTime); this.changed(); } : null,
    };
    for (const [key, handler] of Object.entries(handlers)) {
      try { session.setActionHandler(key, handler); } catch { /* Optional OS control. */ }
    }
    if (active) this.refreshMedia();
    else {
      session.playbackState = 'none';
      try { session.setPositionState(); } catch { /* Optional OS control. */ }
    }
  }

  refreshMedia() {
    const session = navigator.mediaSession;
    if (!session || this.mode !== 'audio' || !this.url) return;
    session.playbackState = this.status === 'paused' ? 'paused' : 'playing';
    try { session.setPositionState({ duration: this.timeline.total, playbackRate: 1, position: this.position }); }
    catch { /* Optional OS control. */ }
  }
}
