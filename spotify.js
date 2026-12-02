// Spotify auth (Authorization Code + PKCE, no secret) and Web API client.
import { SPOTIFY_CLIENT_ID } from './config.js';

const AUTH = 'https://accounts.spotify.com';
const API = 'https://api.spotify.com/v1';
const KEY = 'lw.spotify';
const SCOPES = [
  'streaming', 'user-read-private',
  'user-read-playback-state', 'user-modify-playback-state', 'user-read-currently-playing',
  'user-library-read', 'user-library-modify',
  'playlist-read-private', 'playlist-read-collaborative',
  'user-top-read', 'user-read-recently-played', 'user-follow-read',
].join(' ');

const store = {
  get(k, s = localStorage) { try { return JSON.parse(s.getItem(k)); } catch { return null; } },
  set(k, v, s = localStorage) { try { v == null ? s.removeItem(k) : s.setItem(k, JSON.stringify(v)); } catch {} },
};
let tok = store.get(KEY);

export const redirectUri = () => location.origin + location.pathname;
export const configured = () => !!SPOTIFY_CLIENT_ID;
export const signedIn = () => !!tok?.refresh_token;

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function login() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(64)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  store.set('lw.pkce', { verifier, state }, sessionStorage);
  const q = new URLSearchParams({
    client_id: SPOTIFY_CLIENT_ID, response_type: 'code', redirect_uri: redirectUri(),
    code_challenge_method: 'S256', code_challenge: challenge, scope: SCOPES, state,
  });
  location.assign(`${AUTH}/authorize?${q}`);
}

// Finishes the redirect back from Spotify. Returns true when a sign-in just completed.
export async function handleRedirect() {
  const p = new URLSearchParams(location.search);
  if (!p.has('code') && !p.has('error')) return false;
  history.replaceState(null, '', redirectUri() + location.hash);
  const saved = store.get('lw.pkce', sessionStorage);
  store.set('lw.pkce', null, sessionStorage);
  if (p.get('error') || !saved || saved.state !== p.get('state')) {
    throw new Error('Spotify sign-in was cancelled or timed out. Try again.');
  }
  await token({ grant_type: 'authorization_code', code: p.get('code'), redirect_uri: redirectUri(), code_verifier: saved.verifier });
  return true;
}

async function token(body) {
  const r = await fetch(`${AUTH}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: SPOTIFY_CLIENT_ID, ...body }),
  });
  if (!r.ok) {
    if (body.grant_type === 'refresh_token' && r.status === 400) { tok = null; store.set(KEY, null); }
    throw new Error(`Spotify sign-in failed (${r.status}). Sign in again.`);
  }
  const j = await r.json();
  tok = { access_token: j.access_token, refresh_token: j.refresh_token || tok?.refresh_token, expires: Date.now() + (j.expires_in - 60) * 1000 };
  store.set(KEY, tok);
}

let refreshing = null;
export async function accessToken() {
  tok = store.get(KEY) || tok; // another copy (the iPhone app's CarPlay side) may have refreshed it
  if (!tok) throw new Error('Not signed in to Spotify.');
  if (Date.now() < tok.expires) return tok.access_token;
  refreshing ??= token({ grant_type: 'refresh_token', refresh_token: tok.refresh_token }).finally(() => { refreshing = null; });
  await refreshing;
  return tok.access_token;
}

export function logout() { tok = null; store.set(KEY, null); }

export async function api(path, { method = 'GET', body, query, retries = 2 } = {}) {
  const url = new URL(path.startsWith('http') ? path : API + path);
  for (const [k, v] of Object.entries(query || {})) if (v != null) url.searchParams.set(k, v);
  const r = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 429 && retries > 0) {
    await new Promise((res) => setTimeout(res, Math.min(+r.headers.get('Retry-After') || 1, 10) * 1000));
    return api(path, { method, body, query, retries: retries - 1 });
  }
  if (!r.ok) {
    let msg = '';
    try { msg = (await r.json()).error?.message || ''; } catch {}
    const e = new Error(msg || `Spotify returned ${r.status}.`);
    e.status = r.status;
    throw e;
  }
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}

// ---- Normalisers: one track shape for the whole app ----
export const imageOf = (images, big) => (big ? images?.[0] : images?.[1] || images?.[0])?.url || '';

export function track(t) {
  if (!t || !t.uri) return null;
  return {
    source: 'spotify', id: t.id, uri: t.uri, title: t.name,
    artist: (t.artists || []).map((a) => a.name).join(', ') || (t.show?.name ?? ''),
    art: imageOf(t.album?.images || t.images), artBig: imageOf(t.album?.images || t.images, true),
    durationMs: t.duration_ms || 0, playable: t.is_playable !== false && !t.is_local,
  };
}

// Paged loader: returns { items, total, next() }
export function pager(path, map, query = {}) {
  let next = API + path + '?' + new URLSearchParams({ limit: 50, ...query });
  const out = { items: [], total: 0, done: false, async more() {
    if (!next) { out.done = true; return []; }
    const page = await api(next);
    next = page.next;
    out.total = page.total ?? out.items.length;
    const got = (page.items || []).map(map).filter(Boolean);
    out.items.push(...got);
    out.done = !next;
    return got;
  } };
  return out;
}
