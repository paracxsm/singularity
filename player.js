// One player over three engines: Spotify Web Playback SDK (this device),
// Spotify Connect (any other device: phone app, desktop app, speakers),
// and the SoundCloud widget.
import * as sp from './spotify.js';

export const isIOS = /iP(hone|ad|od)/.test(navigator.platform) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const deviceLabel = isIOS ? 'iPhone' : /Win/.test(navigator.platform) ? 'Windows' : /Mac/.test(navigator.platform) ? 'Mac' : 'Web';

export const state = {
  source: null,            // 'spotify' | 'soundcloud'
  track: null,             // normalised track
  playing: false,
  positionMs: 0, at: 0,    // position at timestamp `at`
  device: null,            // { id, name, type } for Spotify
  shuffle: false, repeat: 'off',
  localId: null,           // SDK device id when this browser can play Spotify
  liked: false,
};
export const events = new EventTarget();
const emit = () => events.dispatchEvent(new Event('change'));
export const position = () => Math.min(state.positionMs + (state.playing ? Date.now() - state.at : 0), state.track?.durationMs || Infinity);
const setPos = (ms) => { state.positionMs = ms; state.at = Date.now(); };

// ---------------- Spotify: SDK on desktop ----------------
let sdk = null;
export function initSpotify() {
  if (!sp.signedIn()) return;
  if (!isIOS && !window.Spotify) {
    window.onSpotifyWebPlaybackSDKReady = () => {
      sdk = new window.Spotify.Player({ name: `Singularity · ${deviceLabel}`, getOAuthToken: (cb) => sp.accessToken().then(cb), volume: 0.8 });
      sdk.addListener('ready', ({ device_id }) => { state.localId = device_id; emit(); });
      sdk.addListener('not_ready', () => { state.localId = null; emit(); });
      for (const e of ['initialization_error', 'authentication_error', 'account_error']) {
        sdk.addListener(e, () => { state.localId = null; sdk = null; emit(); });
      }
      sdk.addListener('player_state_changed', (s) => {
        if (!s) return;
        state.source = 'spotify';
        state.track = sp.track(s.track_window.current_track);
        state.playing = !s.paused;
        state.shuffle = s.shuffle;
        state.repeat = ['off', 'context', 'track'][s.repeat_mode] || 'off';
        setPos(s.position);
        state.device = { id: state.localId, name: 'This device', type: 'Computer' };
        checkLiked();
        emit();
      });
      sdk.connect();
    };
    const s = document.createElement('script');
    s.src = 'https://sdk.scdn.co/spotify-player.js';
    document.head.append(s);
  }
  poll();
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && poll());
}

// Connect state: what is playing anywhere on the account. This is the cross-device link.
let pollTimer;
export async function poll(delay = 0) {
  clearTimeout(pollTimer);
  if (delay) { pollTimer = setTimeout(() => poll(), delay); return; }
  try {
    if (sp.signedIn() && !(state.source === 'soundcloud' && state.playing)) {
      const s = await sp.api('/me/player');
      if (s?.item) {
        const prevUri = state.track?.uri;
        state.source = 'spotify';
        state.track = sp.track(s.item);
        state.playing = s.is_playing;
        state.shuffle = s.shuffle_state;
        state.repeat = s.repeat_state;
        setPos(s.progress_ms || 0);
        state.device = s.device ? { id: s.device.id, name: s.device.id === state.localId ? 'This device' : s.device.name, type: s.device.type } : null;
        if (state.track?.uri !== prevUri) checkLiked();
        emit();
      } else if (state.source === 'spotify' && state.playing) {
        state.playing = false; emit();
      }
    }
  } catch { /* offline or signed out: keep last state */ }
  if (document.visibilityState === 'visible') pollTimer = setTimeout(() => poll(), state.playing ? 4000 : 8000);
}

async function checkLiked() {
  if (state.source !== 'spotify' || !state.track) return;
  try {
    const [v] = await sp.api('/me/library/contains', { query: { uris: state.track.uri } });
    state.liked = !!v; emit();
  } catch { state.liked = false; }
}

export async function devices() {
  const r = await sp.api('/me/player/devices');
  return (r?.devices || []).map((d) => ({ ...d, name: d.id === state.localId ? `This ${deviceLabel}` : d.name }));
}

async function targetDevice() {
  if (state.localId) return state.localId;              // play right here when this device can
  const list = await devices();
  const pick = list.find((d) => d.is_active) || list[0];
  if (!pick) {
    const e = new Error(isIOS ? 'Open the Spotify app once, then try again.' : 'No Spotify device found. Open Spotify on any device.');
    e.openSpotify = true;
    throw e;
  }
  return pick.id;
}

export async function playSpotify({ context, uris, offset }) {
  if (state.source === 'soundcloud') sc.pause();
  sdk?.activateElement?.();
  const device_id = await targetDevice();
  await sp.api('/me/player/play', { method: 'PUT', query: { device_id }, body: { context_uri: context, uris, offset } });
  state.source = 'spotify';
  poll(700);
}

export async function transfer(id) {
  if (state.source === 'soundcloud') sc.pause();
  sdk?.activateElement?.();
  await sp.api('/me/player', { method: 'PUT', body: { device_ids: [id], play: true } });
  state.source = 'spotify';
  poll(900);
}

// ---------------- SoundCloud widget ----------------
// shortcut: widget-only (no API key: SoundCloud gates registration). No search; upgrade to the API if you get credentials.
let scApi = null;
const loadScApi = () => (scApi ??= new Promise((res, rej) => {
  const s = document.createElement('script');
  s.src = 'https://w.soundcloud.com/player/api.js';
  s.onload = () => res(window.SC);
  s.onerror = () => { scApi = null; rej(new Error('Could not reach SoundCloud.')); };
  document.head.append(s);
}));

function widget(id) {
  let w, ready;
  return async () => {
    const SC = await loadScApi();
    if (!w) {
      const el = document.getElementById(id);
      el.src = 'https://w.soundcloud.com/player/?url=' + encodeURIComponent('https://soundcloud.com/discover') + '&auto_play=false';
      w = SC.Widget(el);
      ready = new Promise((r) => w.bind(SC.Widget.Events.READY, r));
    }
    await ready;
    return w;
  };
}
const browseWidget = widget('sc-browse');
const playWidget = widget('sc-play');

export const scTrack = (s) => s && s.title ? {
  source: 'soundcloud', id: s.id, uri: 'sc:' + s.id, title: s.title, artist: s.user?.username || '',
  art: (s.artwork_url || s.user?.avatar_url || '').replace('-large', '-t300x300'),
  artBig: (s.artwork_url || s.user?.avatar_url || '').replace('-large', '-t500x500'),
  durationMs: s.duration || 0, url: s.permalink_url, playable: true,
} : null;

const loadInto = (w, url, auto) => new Promise((res) => w.load(url, { auto_play: auto, visual: false, callback: res }));

// Read a SoundCloud URL (likes page, playlist, track, profile) into a track list.
let browsing = Promise.resolve();
export function scList(url) {
  const job = browsing.then(async () => {
    const w = await browseWidget();
    await loadInto(w, url, false);
    // The widget fills metadata lazily; give it a moment, then read what it has.
    await new Promise((r) => setTimeout(r, 400));
    return new Promise((res) => w.getSounds((list) => res(list.map(scTrack).filter(Boolean))));
  });
  browsing = job.catch(() => {});
  return job;
}

let scBound = false;
export const sc = {
  async play(url, index) {
    const w = await playWidget();
    if (!scBound) bindSc(w);
    if (state.source === 'spotify' && state.playing) sp.api('/me/player/pause', { method: 'PUT' }).catch(() => {});
    state.source = 'soundcloud';
    await loadInto(w, url, false);
    if (index > 0) w.skip(index); else w.play();
  },
  pause() { playWidget().then((w) => w.pause()); },
  toggle() { playWidget().then((w) => w.toggle()); },
  next() { playWidget().then((w) => w.next()); },
  prev() { playWidget().then((w) => (position() > 3000 ? w.seekTo(0) : w.prev())); },
  seek(ms) { playWidget().then((w) => w.seekTo(ms)); },
};

function bindSc(w) {
  scBound = true;
  const E = window.SC.Widget.Events;
  const refresh = () => w.getCurrentSound((s) => {
    if (state.source !== 'soundcloud') return;
    state.track = scTrack(s);
    state.device = null;
    state.liked = false;
    emit();
  });
  w.bind(E.PLAY, () => { state.source = 'soundcloud'; state.playing = true; state.at = Date.now(); refresh(); });
  w.bind(E.PAUSE, () => { if (state.source !== 'soundcloud') return; state.playing = false; emit(); });
  w.bind(E.FINISH, () => { if (state.source !== 'soundcloud') return; state.playing = false; emit(); });
  w.bind(E.PLAY_PROGRESS, (e) => { if (state.source === 'soundcloud') setPos(e.currentPosition); });
}

// ---------------- Transport (source-agnostic) ----------------
const optimistic = (fn) => { fn(); emit(); };
export async function toggle() {
  if (state.source === 'soundcloud') return sc.toggle();
  sdk?.activateElement?.();
  const was = state.playing;
  optimistic(() => { setPos(position()); state.playing = !was; });
  try {
    if (was) await sp.api('/me/player/pause', { method: 'PUT' });
    else if (state.device) await sp.api('/me/player/play', { method: 'PUT' });
    else await transfer(await targetDevice());
  } catch (e) { state.playing = was; emit(); throw e; }
  poll(800);
}
export async function next() {
  if (state.source === 'soundcloud') return sc.next();
  await sp.api('/me/player/next', { method: 'POST' }); poll(600);
}
export async function prev() {
  if (state.source === 'soundcloud') return sc.prev();
  await sp.api('/me/player/previous', { method: 'POST' }); poll(600);
}
export async function seek(ms) {
  optimistic(() => setPos(ms));
  if (state.source === 'soundcloud') return sc.seek(ms);
  await sp.api('/me/player/seek', { method: 'PUT', query: { position_ms: Math.round(ms) } });
}
export async function setShuffle() {
  if (state.source !== 'spotify') return;
  const v = !state.shuffle;
  optimistic(() => { state.shuffle = v; });
  await sp.api('/me/player/shuffle', { method: 'PUT', query: { state: v } });
}
export async function cycleRepeat() {
  if (state.source !== 'spotify') return;
  const v = { off: 'context', context: 'track', track: 'off' }[state.repeat];
  optimistic(() => { state.repeat = v; });
  await sp.api('/me/player/repeat', { method: 'PUT', query: { state: v } });
}
export async function toggleLike() {
  if (state.source !== 'spotify' || !state.track) return;
  const v = !state.liked;
  optimistic(() => { state.liked = v; });
  const uris = state.track.uri;
  try { await sp.api('/me/library', { method: v ? 'PUT' : 'DELETE', query: { uris } }); }
  catch (e) { state.liked = !v; emit(); throw e; }
  return v;
}

// Lock screen / media keys
events.addEventListener('change', () => {
  if (!('mediaSession' in navigator) || !state.track) return;
  const t = state.track;
  if (navigator.mediaSession.metadata?.title !== t.title) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, artwork: t.artBig ? [{ src: t.artBig, sizes: '640x640' }] : [] });
  }
  navigator.mediaSession.playbackState = state.playing ? 'playing' : 'paused';
});
if ('mediaSession' in navigator) {
  const h = { play: toggle, pause: toggle, nexttrack: next, previoustrack: prev };
  for (const [k, fn] of Object.entries(h)) { try { navigator.mediaSession.setActionHandler(k, () => fn().catch(() => {})); } catch {} }
}
