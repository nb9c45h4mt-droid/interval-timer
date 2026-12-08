import { formatTime, INITIAL_SETTINGS, makeTimeline, phaseAt, TIME_KEYS, validSettings } from './timing.js';
import { Player } from './player.js';

const $ = id => document.getElementById(id);
const form = $('settings-form');
const fields = form.elements;
const storageKey = 'interval-timer-v1';
const defaultPresets = [
  { id: 'tabata', name: 'タバタ', settings: { ...INITIAL_SETTINGS } },
  { id: 'circuit', name: 'サーキット', settings: { ...INITIAL_SETTINGS, work: 30, rest: 10, sets: 20 } },
  { id: 'bicycle', name: '自転車', settings: { ...INITIAL_SETTINGS, work: 8, rest: 60, sets: 10 } },
];
const names = { prep: '準備', work: 'セッション', rest: 'レスト' };

let stored = {};
try { stored = JSON.parse(localStorage.getItem(storageKey)) || {}; } catch { /* Use built-in values. */ }
let settings = validSettings(stored.settings) ? stored.settings : { ...INITIAL_SETTINGS };
const savedOptions = stored.options || {};
let options = {
  sound: savedOptions.sound !== false,
  volume: Number.isInteger(savedOptions.volume) && savedOptions.volume >= 0 && savedOptions.volume <= 100 ? savedOptions.volume : 70,
  mix: savedOptions.mix === true,
  wake: savedOptions.wake !== false,
};
let presets = Array.isArray(stored.presets) ? stored.presets.filter(preset =>
  preset && typeof preset.id === 'string' && typeof preset.name === 'string' && validSettings(preset.settings)) : defaultPresets;
let selected = presets.some(preset => preset.id === stored.selected) ? stored.selected : '';
let valid = true;
let storageError = false;
const mediaMix = Boolean(navigator.audioSession);
let updateWorker;

function snapshotSettings() {
  const next = Object.fromEntries(TIME_KEYS.map(key => [key, fields.namedItem(key).valueAsNumber]));
  return { ...next, lastRest: fields.lastRest.checked };
}

function applySettings() {
  for (const key of TIME_KEYS) fields.namedItem(key).value = settings[key];
  fields.lastRest.checked = Boolean(settings.lastRest);
  fields.sound.checked = options.sound;
  fields.volume.value = options.volume;
  fields.mix.checked = options.mix;
  fields.wake.checked = options.wake;
  valid = true;
}

function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ settings, options, presets, selected }));
    storageError = false;
  } catch {
    storageError = true;
    message('端末に保存できませんでした。');
  }
}

function message(value) {
  $('saved').textContent = value;
  $('saved').hidden = !value;
}

function listPresets() {
  $('preset').replaceChildren(new Option('メニューを選択', ''), ...presets.map(preset => new Option(preset.name, preset.id)));
  $('preset').value = selected;
}

function put(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

const player = new Player($('track'), sync);
const view = {
  timer: $('timer'), phase: $('phase'), sets: $('sets'), ring: $('ring'), remaining: $('remaining'), next: $('next'),
  primary: $('primary'), reset: $('reset'), skip: $('skip'), total: $('total'), validation: $('validation'),
  fields: $('fields'), notice: $('notice'), recover: $('recover'), update: $('update'),
};
let wakeLock;
let wakePending = false;
let wakeDenied = false;

function manageWakeLock() {
  const required = options.wake && player.status === 'running' && !document.hidden;
  if (!required) {
    wakeLock?.release().catch(() => {});
    wakeLock = null;
    return;
  }
  if (!navigator.wakeLock || wakeLock || wakePending || wakeDenied) return;
  wakePending = true;
  navigator.wakeLock.request('screen').then(lock => {
    if (!options.wake || player.status !== 'running' || document.hidden) {
      lock.release().catch(() => {});
      return;
    }
    wakeLock = lock;
    lock.addEventListener('release', () => {
      if (wakeLock !== lock) return;
      wakeLock = null;
      wakeDenied = !document.hidden;
      render();
    });
  }).catch(() => { wakeDenied = !document.hidden; }).finally(() => {
    wakePending = false;
    render();
  });
}

function render() {
  const state = player.status;
  const active = state === 'running' || state === 'paused';
  const timeline = active || state === 'done' ? player.timeline : makeTimeline(settings);
  const first = phaseAt(timeline, 0);
  const phase = active ? phaseAt(timeline, player.position) : first;
  const next = active && phase ? phaseAt(timeline, phase.end) : state === 'idle' ? first : null;
  const remaining = state === 'done' || !phase ? 0 : phase.end - player.position;
  const progress = state === 'done' || !phase ? 0 : remaining / (phase.end - phase.start);
  const text = !valid && state === 'idle' ? '–:––' : formatTime(remaining);
  const phaseName = active && phase ? names[phase.kind] : state === 'done' ? '完了' : '開始前';
  const progressValue = `${Math.max(0, Math.min(1, progress)).toFixed(4)}turn`;
  if (view.ring.style.getPropertyValue('--progress') !== progressValue) view.ring.style.setProperty('--progress', progressValue);
  view.timer.dataset.phase = active && phase ? phase.kind : 'ready';
  put(view.phase, state === 'paused' ? `${phaseName}・一時停止` : phaseName);
  put(view.sets, `セット ${state === 'done' ? timeline.sets : active && phase ? phase.set : 0} / ${timeline.sets}`);
  put(view.remaining, text);
  view.remaining.toggleAttribute('data-long', text.length > 5);
  view.remaining.toggleAttribute('data-extra-long', text.length > 9);
  put(view.next, next && valid ? `${names[next.kind]} ${formatTime(next.end - next.start)}` : active ? '終了' : '—');
  put(view.primary, state === 'running' ? '一時停止' : state === 'paused' ? '再開' : state === 'done' ? 'もう一度開始' : '開始');
  view.primary.disabled = !active && !valid;
  view.reset.disabled = state === 'idle';
  view.skip.disabled = !active;
  view.fields.disabled = active;
  put(view.total, valid ? formatTime(timeline.total) : '—');
  view.validation.hidden = valid;
  put(view.validation, '準備・レストは0秒以上、セッション・セット数は1以上の整数を入力してください。');
  if (!active) {
    $('edit').disabled = !selected || !valid;
    $('delete').disabled = !selected;
    $('add').disabled = !valid;
  }
  $('volume-row').hidden = !options.sound;
  put($('volume-value'), `${options.volume}%`);
  $('mix-row').hidden = !options.sound || !mediaMix;
  $('mix-hint').hidden = $('mix-row').hidden || !options.mix;
  $('wake-hint').hidden = !options.wake || (navigator.wakeLock && !wakeDenied);
  put(view.notice, player.notice);
  view.notice.hidden = !player.notice;
  view.recover.hidden = !player.canRecover;
  view.update.hidden = !updateWorker || active;
}

let pulse;
function sync() {
  player.update();
  render();
  manageWakeLock();
  if (player.status === 'running' && !document.hidden && !pulse) {
    pulse = setTimeout(() => { pulse = null; sync(); }, 65);
  }
}

function applyInputs() {
  const candidate = snapshotSettings();
  valid = validSettings(candidate);
  if (valid) settings = candidate;
  options = {
    sound: fields.sound.checked, volume: fields.volume.valueAsNumber,
    mix: fields.mix.checked, wake: fields.wake.checked,
  };
  if (player.status === 'done') player.reset();
  persist();
  render();
}

form.addEventListener('input', event => { if (event.target !== $('preset')) applyInputs(); });
form.addEventListener('submit', event => event.preventDefault());
view.primary.addEventListener('click', () => {
  if (player.status === 'running') player.pause();
  else if (player.status === 'paused') { wakeDenied = false; player.resume(); }
  else if (valid) {
    wakeDenied = false;
    player.start(makeTimeline(settings), { ...options, mix: mediaMix && options.mix });
  }
  sync();
});
view.skip.addEventListener('click', () => { player.skip(); sync(); });
view.reset.addEventListener('click', () => { player.reset(); sync(); });
view.recover.addEventListener('click', () => { player.recover(); sync(); });

$('preset').addEventListener('change', event => {
  selected = event.target.value;
  const preset = presets.find(item => item.id === selected);
  if (preset) {
    settings = { ...preset.settings };
    applySettings();
    if (player.status === 'done') player.reset();
    message('メニューを読み込みました。');
  } else message('');
  persist();
  render();
});

const dialog = $('preset-dialog');
const nameInput = $('preset-name');
let dialogMode;

function openMenuDialog(mode) {
  dialogMode = mode;
  const preset = presets.find(item => item.id === selected);
  const deleting = mode === 'delete';
  const adding = mode === 'add';
  $('dialog-title').textContent = deleting ? 'メニューを削除' : adding ? 'メニューを追加' : 'メニューを編集・上書き';
  $('dialog-description').hidden = !deleting;
  $('dialog-description').textContent = deleting ? `「${preset.name}」を削除しますか？` : '';
  $('name-label').hidden = deleting;
  nameInput.hidden = deleting;
  nameInput.required = !deleting;
  nameInput.value = adding ? '' : preset.name;
  nameInput.setCustomValidity('');
  $('confirm').textContent = deleting ? '削除' : '保存';
  dialog.showModal();
  if (!deleting) nameInput.select();
}

for (const mode of ['add', 'edit', 'delete']) $(mode).addEventListener('click', () => openMenuDialog(mode));
nameInput.addEventListener('input', () => nameInput.setCustomValidity(''));
$('preset-form').addEventListener('submit', event => {
  if (event.submitter?.value === 'cancel') return;
  event.preventDefault();
  if (dialogMode === 'delete') {
    presets = presets.filter(item => item.id !== selected);
    selected = '';
  } else {
    const name = nameInput.value.trim();
    if (!name) {
      nameInput.setCustomValidity('メニュー名を入力してください。');
      nameInput.reportValidity();
      return;
    }
    if (dialogMode === 'add') {
      selected = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
      presets = [...presets, { id: selected, name, settings: { ...settings } }];
    } else {
      presets = presets.map(item => item.id === selected ? { id: selected, name, settings: { ...settings } } : item);
    }
  }
  persist();
  if (!storageError) message(dialogMode === 'delete' ? 'メニューを削除しました。' : 'メニューを保存しました。');
  listPresets();
  render();
  dialog.close();
});

function registerOffline() {
  if (!navigator.serviceWorker) return;
  const status = $('offline');
  status.hidden = false;
  put(status, 'オフライン準備中');
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(registration => {
    const checkWaiting = () => {
      if (registration.waiting && navigator.serviceWorker.controller) updateWorker = registration.waiting;
      render();
    };
    registration.addEventListener('updatefound', () => {
      registration.installing?.addEventListener('statechange', checkWaiting);
    });
    checkWaiting();
    let reloading = false;
    view.update.addEventListener('click', () => {
      reloading = true;
      updateWorker?.postMessage('activate-update');
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) location.reload();
      else { updateWorker = null; render(); }
    });
    let checkedAt = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && navigator.onLine && Date.now() - checkedAt > 60_000) {
        checkedAt = Date.now();
        registration.update().catch(() => {});
      }
    });
    return navigator.serviceWorker.ready;
  }).then(() => {
    status.dataset.ready = '';
    put(status, 'オフライン対応済み');
  }).catch(() => { put(status, 'オフライン準備未完了'); });
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) wakeDenied = false;
  sync();
});
window.addEventListener('pageshow', sync);
applySettings();
listPresets();
render();
registerOffline();
