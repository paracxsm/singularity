import * as sp from './spotify.js';
import * as player from './player.js';
import { state, position } from './player.js';
import { mount, lens } from './blackhole.js';

const $ = (s, r = document) => r.querySelector(s);
const view = $('#view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const time = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const img = (src, cls = '', ph = 'library') => (src ? `<img src="${esc(src)}" alt="" loading="lazy" class="${cls}">` : `<span class="ph ${cls}">${icon(ph)}</span>`);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

// ---------------- Toasts ----------------
export function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 250); }, 3500);
}
const fail = (e) => {
  toast(e?.message || 'Something went wrong.');
  if (e?.openSpotify && player.isIOS) setTimeout(() => { location.href = 'spotify:'; }, 600);
};

// Section heading on a hairline, with an optional count in mono at the right.
const sectionTitle = (title, n) => `<h2 class="section-title">${title}${n ? `<span class="count">${n}</span>` : ''}</h2>`;
// Placeholder shelf: holds a section's space until its data lands.
const skeleton = () => `<div class="skel" aria-hidden="true"><h2 class="section-title">&nbsp;</h2><div class="shelf">${'<span class="tile"><span class="ph"></span><span class="t1">&nbsp;</span></span>'.repeat(7)}</div></div>`;
// Stat numbers count up once (ease-out); reduced motion sets them straight away.
function countUp(key, n) {
  const el = view.querySelector(`[data-n="${key}"]`);
  if (!el) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = n.toLocaleString(); return; }
  const t0 = performance.now();
  (function step(now) {
    const k = Math.min(1, (now - t0) / 900), e = 1 - Math.pow(1 - k, 3);
    el.textContent = Math.round(n * e).toLocaleString();
    if (k < 1) requestAnimationFrame(step);
  })(t0);
}
const ago = (iso) => {
  const m = Math.round((Date.now() - new Date(iso)) / 6e4);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

// ---------------- Playlists by genre ----------------
// Spotify has no playlist genres, so each playlist is sorted by its name first ("house sessions"),
// then by the genres of the artists in it (owned and collaborative playlists only: Spotify hides the
// tracks of others). Artist genres come from your top artists, then single /artists/{id} lookups
// (the batch endpoint is gone), capped and cached so this stays a handful of requests.
const GENRES = [
  ['Hip-hop', /hip hop|rap|trap|drill|grime|boom bap/], ['R&B and soul', /r&b|rnb|soul|funk/],
  ['Electronic', /house|techno|edm|electro|dubstep|drum and bass|dnb|trance|garage|dance|bass music|indietronica/],
  ['Rock', /rock|metal|punk|grunge|emo/], ['Indie', /indie|alternative|shoegaze|dream pop|bedroom|folk/],
  ['Pop', /pop/], ['Jazz and blues', /jazz|blues/], ['Latin', /latin|reggaeton|bachata|salsa|cumbia/],
  ['Calm', /ambient|classical|lo-?fi|piano|chill|sleep|focus|study/],
];
const genreOf = (text) => GENRES.find(([, re]) => re.test(text))?.[0];
async function genreShelves() {
  const cache = store.get('lw.plGenre', {}), artistG = store.get('lw.artistG', {});
  const top = await Promise.all(['short_term', 'medium_term'].map((r) => sp.api('/me/top/artists', { query: { limit: 50, time_range: r } }).catch(() => null)));
  for (const a of top.flatMap((x) => x?.items || [])) artistG[a.id] = a.genres || [];
  const pls = ((await sp.api('/me/playlists', { query: { limit: 50 } }))?.items || []).filter(Boolean);
  let lookups = 40;
  const classify = async (p) => {
    if (cache[p.id] && cache[p.id].snap === p.snapshot_id) return cache[p.id].g;
    let g = genreOf(p.name.toLowerCase());
    if (!g && (p.owner?.id === me?.id || p.collaborative)) {
      const r = await sp.api(`/playlists/${p.id}/items`, { query: { limit: 30 } }).catch(() => null);
      const ids = {};
      for (const x of r?.items || []) for (const a of (x.item || x.track)?.artists || []) if (a.id) ids[a.id] = (ids[a.id] || 0) + 1;
      const ranked = Object.keys(ids).sort((a, b) => ids[b] - ids[a]);
      for (const id of ranked.filter((id) => !(id in artistG)).slice(0, 3)) {
        if (lookups-- <= 0) break;
        artistG[id] = (await sp.api(`/artists/${id}`).catch(() => null))?.genres || [];
      }
      const votes = {};
      for (const id of ranked) for (const x of artistG[id] || []) { const b = genreOf(x); if (b) votes[b] = (votes[b] || 0) + ids[id]; }
      g = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0];
    }
    cache[p.id] = { snap: p.snapshot_id, g: g || null };
    return g;
  };
  const out = {};
  for (let i = 0; i < pls.length; i += 4) { // four at a time, to stay clear of rate limits
    const gs = await Promise.all(pls.slice(i, i + 4).map(classify));
    gs.forEach((g, k) => { if (g) (out[g] ||= []).push(pls[i + k]); });
  }
  store.set('lw.plGenre', cache); store.set('lw.artistG', artistG);
  // A genre with one playlist doesn't make a shelf: those share one at the end, labelled by genre.
  const groups = Object.entries(out).sort((a, b) => b[1].length - a[1].length);
  const big = groups.filter(([, l]) => l.length > 1), rest = groups.filter(([, l]) => l.length === 1).map(([g, [p]]) => ({ ...p, genre: g }));
  return rest.length ? [...big, [big.length ? 'Other genres' : 'By genre', rest]] : big;
}
const brand = () => `<span class="brand"><svg class="logo" aria-hidden="true"><use href="#logo"/></svg>singularity</span>`;

// Tape-counter numeral: each digit wheel rolls to its value once, left to right.
// Leading zeros are dimmed so the real number reads first, like a tape deck's counter.
const counter = (n) => [...String(Math.max(0, n)).padStart(5, '0')].map((d, k, a) =>
  `<span class="digit${k < a.length - String(Math.max(0, n)).length ? ' lead' : ''}"><span data-to="${d}" style="--d:${k * 70}ms">${[...'0123456789'].map((x) => `<i>${x}</i>`).join('')}</span></span>`).join('');
function rollCounter(el) {
  requestAnimationFrame(() => requestAnimationFrame(() =>
    el.querySelectorAll('[data-to]').forEach((s) => { s.style.transform = `translateY(calc(${-s.dataset.to} * 1.18em))`; })));
}

// ---------------- Track lists ----------------
// Every rendered list registers how to play row i.
const lists = new Map();
let listSeq = 0;
function trackRows(tracks, play, { numbered = false } = {}) {
  const id = 'l' + listSeq++;
  lists.set(id, { tracks, play });
  return { id, html: tracks.map((t, i) => trackRow(t, id, i, numbered)).join('') };
}
const trackRow = (t, list, i, numbered) => `
  <button class="row ${numbered ? 'numbered' : ''} ${t.uri === state.track?.uri ? 'is-playing' : ''}" data-list="${list}" data-i="${i}" data-uri="${esc(t.uri)}" ${t.playable === false ? 'disabled style="opacity:.4"' : ''}>
    ${numbered ? `<span class="num">${i + 1}</span>` : img(t.art)}
    <span class="txt"><span class="t1">${esc(t.title)}</span><span class="t2">${esc(t.artist)}</span></span>
    <span class="vu" aria-hidden="true"><i></i><i></i><i></i></span>
    <span class="end">${t.durationMs ? time(t.durationMs) : ''}</span>
  </button>`;

const navRow = (href, art, t1, t2, ph) => `
  <a class="row" href="${href}">${art === 'liked' ? `<span class="ph liked">${icon('heart')}</span>` : img(art, '', ph)}
    <span class="txt"><span class="t1">${esc(t1)}</span><span class="t2">${esc(t2)}</span></span>
    <svg class="i chev" aria-hidden="true"><use href="#i-chev"/></svg></a>`;

const tile = (href, art, t1, t2, round = false) => `
  <a class="tile ${round ? 'round' : ''}" href="${href}">${img(art)}<span class="t1">${esc(t1)}</span>${t2 ? `<span class="t2">${esc(t2)}</span>` : ''}</a>`;
const tileBtn = (attrs, art, t1, t2, round = false) => `
  <button class="tile ${round ? 'round' : ''}" ${attrs}>${img(art)}<span class="t1">${esc(t1)}</span>${t2 ? `<span class="t2">${esc(t2)}</span>` : ''}</button>`;

// Infinite list: renders a pager into a group, loads more as the sentinel scrolls in.
async function mountPager(container, pg, play) {
  const group = $('.group', container);
  const sentinel = $('.sentinel', container);
  const id = 'l' + listSeq++;
  lists.set(id, { tracks: pg.items, play });
  const load = async () => {
    const before = pg.items.length;
    const got = await pg.more();
    group.insertAdjacentHTML('beforeend', got.map((t, k) => trackRow(t, id, before + k)).join(''));
    if (!pg.items.length) group.innerHTML = '<p class="empty">Nothing in orbit yet.</p>';
    return got;
  };
  await load();
  if (pg.done) return;
  const io = new IntersectionObserver(async ([e]) => {
    if (!e.isIntersecting || pg.loading) return;
    pg.loading = true;
    try { await load(); } catch (err) { fail(err); } finally { pg.loading = false; }
    if (pg.done) io.disconnect();
  }, { rootMargin: '600px' });
  io.observe(sentinel);
  cleanup.push(() => io.disconnect());
}

// ---------------- SoundCloud sources (per device) ----------------
const scSources = () => store.get('lw.sc', []);
const SC_URL = /^https:\/\/(www\.|m\.)?soundcloud\.com\/[^\s?#]+/i;
function addScSource(raw) {
  const v = raw.trim();
  let url;
  if (/^[a-z0-9_-]{2,40}$/i.test(v)) url = `https://soundcloud.com/${v}/likes`;
  else if (SC_URL.test(v)) url = v.match(SC_URL)[0].replace('//m.', '//').replace('//www.', '//');
  else throw new Error('Paste a soundcloud.com link or a SoundCloud username.');
  const list = scSources();
  if (list.some((s) => s.url === url)) throw new Error('Already in your library.');
  const parts = new URL(url).pathname.split('/').filter(Boolean);
  const title = parts[1] === 'likes' ? `${parts[0]} · Likes` : parts[1] === 'sets' ? (parts[2] || parts[0] + ' playlists').replace(/-/g, ' ') : parts.slice(-1)[0].replace(/-/g, ' ');
  list.push({ url, title });
  store.set('lw.sc', list);
  return list.length - 1;
}

// ---------------- Views ----------------
let cleanup = [];
let me = null;
let homeRecent = null; // Home's recently played: { tracks, at, id }, for the deck's resume and running order
const LABELS = { playlists: 'Playlists', albums: 'Albums', artists: 'Artists', soundcloud: 'SoundCloud' };

const views = {
  async welcome() {
    const ok = sp.configured();
    view.innerHTML = `<div class="topbar">${brand()}</div><div class="hero-space"></div>
    <section class="welcome">
      <h1>Spotify and SoundCloud, <span class="dim">pulled into one</span></h1>
      <p>Your whole library on your Mac, PC and iPhone. Start a song on one and move it to another.</p>
      <div class="btn-row">
        <button class="btn primary" data-act="login" ${ok ? '' : 'disabled style="opacity:.4"'}>Connect Spotify</button>
        <a class="btn" href="#/library/soundcloud">${icon('cloud')} Add SoundCloud</a>
      </div>
      <dl class="facts">
        <div><dt>Spotify</dt><dd>Playlists, liked songs and albums, played through Spotify Connect</dd></div>
        <div><dt>SoundCloud</dt><dd>Likes, sets or any track link, saved on each device</dd></div>
        <div><dt>Mac, PC, iPhone</dt><dd>Start a song on one, pick it up on another</dd></div>
      </dl>
      ${ok ? '' : `<div class="setup">Add your Spotify Client ID to <code>config.js</code>. Register this redirect URI on the Spotify dashboard: <code>${esc(sp.redirectUri())}</code></div>`}
    </section>
    ${scSources().length ? `<h2 class="section-title">SoundCloud</h2><div class="shelf">${scSources().map((s, i) => tile(`#/sc/${i}`, '', s.title, 'SoundCloud')).join('')}</div>` : ''}`;
  },

  async home() {
    if (!sp.signedIn()) return views.welcome();
    const h = new Date().getHours();
    const part = h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
    const name = (me?.display_name || '').split(' ')[0];
    homeRecent = null;
    view.innerHTML = `<div class="topbar">${brand()}</div>
      <section class="station">
        <div class="station-copy">
          <h1>${part}${name ? `, <span class="dim">${esc(name)}</span>` : ''}</h1>
          <dl class="stats" id="stats"><div><dt>Liked songs</dt><dd data-n="liked">–</dd></div><div><dt>Playlists</dt><dd data-n="pl">–</dd></div><div><dt>Played today</dt><dd data-n="today">–</dd></div></dl>
        </div>
      </section>
      <div class="deck" id="deck"></div>
      <div id="h-recent">${skeleton()}</div><div id="h-mixes">${skeleton()}</div><div id="h-artists"></div><div id="h-tracks"></div><div id="h-sc"></div><div id="h-genres"></div>`;
    paintDeck();
    // Sections keep their place while loading (skeletons), so nothing jumps when a slow one lands.
    const shelf = (sel, title, html, n) => { const el = $(sel); if (el) el.innerHTML = html ? `${sectionTitle(title, n)}<div class="shelf stagger">${html}</div>` : ''; };
    const tasks = [
      sp.api('/me/player/recently-played', { query: { limit: 50 } }).then((r) => {
        const items = r?.items || [];
        const day = new Date(); day.setHours(0, 0, 0, 0);
        countUp('today', items.filter((x) => new Date(x.played_at) >= day).length);
        const seen = new Set(), tracks = [], at = [];
        for (const x of items) { const t = sp.track(x.track); if (t && !seen.has(t.uri)) { seen.add(t.uri); tracks.push(t); at.push(x.played_at); } }
        const id = 'l' + listSeq++;
        lists.set(id, { tracks, play: (i) => player.playSpotify({ uris: tracks.map((t) => t.uri), offset: { position: i } }) });
        homeRecent = { tracks, at, id };
        paintDeck();
        shelf('#h-recent', 'Recently played', tracks.map((t, i) => tileBtn(`data-list="${id}" data-i="${i}"`, t.art, t.title, t.artist)).join(''), tracks.length);
      }),
      sp.api('/me/playlists', { query: { limit: 12 } }).then((r) => {
        countUp('pl', r?.total ?? 0);
        shelf('#h-mixes', 'Your playlists', (r?.items || []).filter(Boolean).map((p) => tile(`#/playlist/${p.id}`, sp.imageOf(p.images), p.name, p.owner?.display_name)).join(''), r?.total);
      }),
      sp.api('/me/tracks', { query: { limit: 1 } }).then((r) => countUp('liked', r?.total ?? 0)),
      sp.api('/me/top/artists', { query: { limit: 12, time_range: 'short_term' } }).then((r) =>
        shelf('#h-artists', 'On repeat lately', (r?.items || []).map((a) => tileBtn(`data-play-context="${esc(a.uri)}"`, sp.imageOf(a.images), a.name, '', true)).join(''))),
      sp.api('/me/top/tracks', { query: { limit: 20, time_range: 'medium_term' } }).then((r) => {
        const tracks = (r?.items || []).map(sp.track).filter(Boolean);
        if (!tracks.length) return;
        const rows = trackRows(tracks.slice(0, 8), (i) => player.playSpotify({ uris: tracks.map((t) => t.uri), offset: { position: i } }));
        $('#h-tracks').innerHTML = `${sectionTitle('Your top songs')}<div class="group stagger">${rows.html}</div>`;
      }),
    ];
    const sources = scSources();
    if (sources.length) shelf('#h-sc', 'SoundCloud', sources.map((s, i) => tile(`#/sc/${i}`, '', s.title, 'SoundCloud')).join(''), sources.length);
    const settled = await Promise.allSettled(tasks);
    for (const r of settled) if (r.status === 'rejected') fail(r.reason);
    for (const sel of ['#h-recent', '#h-mixes']) if ($(sel)?.querySelector('.skel')) $(sel).innerHTML = '';
    // Genre shelves come last and never block the page; failures just leave them out.
    genreShelves().then((groups) => {
      const el = $('#h-genres');
      if (!el || !groups.length) return;
      el.innerHTML = groups.map(([g, pls]) => `${sectionTitle(g, pls.length)}<div class="shelf stagger">${pls.map((p) => tile(`#/playlist/${p.id}`, sp.imageOf(p.images), p.name, p.genre || p.owner?.display_name)).join('')}</div>`).join('');
    }).catch((e) => console.warn('Genre shelves skipped:', e));
  },

  async search() {
    view.innerHTML = `<label class="searchbox">${icon('search')}<span class="sr-only">Search</span>
        <input id="q" type="search" placeholder="Songs, artists, albums, playlists" autocomplete="off" enterkeyhint="search" value="${esc(lastQuery)}"></label>
      <div id="results"></div>`;
    const q = $('#q'), box = $('#results');
    if (!sp.signedIn()) {
      q.disabled = true;
      box.innerHTML = `<div class="empty-state"><h2>Search runs on Spotify. <span class="dim">Connect it to search everything.</span></h2>
        <p>Songs, artists, albums and playlists. SoundCloud tracks come from the links you add in Library.</p>
        <div class="btn-row"><button class="btn primary" data-act="login">Connect Spotify</button><a class="btn" href="#/library/soundcloud">${icon('cloud')} Add SoundCloud</a></div></div>`;
      return;
    }
    // Recent searches: saved when a search is committed (Enter or leaving the field).
    q.addEventListener('change', () => {
      const v = q.value.trim();
      if (v.length > 1) store.set('lw.recent', [v, ...store.get('lw.recent', []).filter((x) => x !== v)].slice(0, 8));
    });
    box.addEventListener('click', (e) => {
      const c = e.target.closest('[data-q]');
      if (c) { q.value = c.dataset.q; runSearch(c.dataset.q); }
    });
    if (matchMedia('(pointer: fine)').matches) q.focus();
    let timer;
    q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => runSearch(q.value), 280); });
    runSearch(lastQuery);
  },

  async library(tab = store.get('lw.libtab', 'playlists')) {
    if (!sp.signedIn() && tab !== 'soundcloud') tab = 'soundcloud';
    const tabs = sp.signedIn() ? ['playlists', 'albums', 'artists', 'soundcloud'] : ['soundcloud'];
    view.innerHTML = `<h1 class="page-title">Library</h1>
      <div class="counter-big" id="lib-num"><span class="digits" aria-hidden="true">${counter(0)}</span><span class="c-label"></span></div>
      <div class="seg" role="tablist" ${tabs.length > 1 ? '' : 'hidden'}>${tabs.map((t) => `<button role="tab" data-tab="${t}" aria-selected="${t === tab}"><span class="led" aria-hidden="true"></span>${LABELS[t]}</button>`).join('')}</div>
      <div id="lib"></div>`;
    const setCount = (n, label) => {
      const el = $('#lib-num');
      if (!el) return;
      $('.digits', el).innerHTML = counter(n);
      $('.c-label', el).textContent = label;
      el.setAttribute('aria-label', `${n} ${label}`);
      rollCounter(el);
    };
    $('.seg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tab]');
      if (!b) return;
      store.set('lw.libtab', b.dataset.tab);
      $('.seg').querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', x === b));
      libTab(b.dataset.tab);
    });
    if (sp.signedIn()) {
      sp.api('/me/tracks', { query: { limit: 1 } }).then((r) => setCount(r?.total ?? 0, 'songs you’ve liked')).catch(fail);
    } else {
      setCount(scSources().length, scSources().length === 1 ? 'SoundCloud source' : 'SoundCloud sources');
    }
    libTab(tab);
    const waiting = [['heart', 'Liked songs'], ['library', 'Playlists'], ['play', 'Albums'], ['speaker', 'Artists you follow']];
    const out = sp.signedIn() ? `<p style="margin-top:40px"><button class="btn" data-act="logout">Sign out of Spotify</button></p>`
      : `<h2 class="section-title">From Spotify</h2><p class="hint">Shows up here once you connect Spotify.</p><div class="group" style="margin-top:12px">${waiting.map(([i, t]) => `<div class="row waiting">${img('', '', i)}<span class="txt"><span class="t1">${t}</span></span></div>`).join('')}</div>
        <p style="margin-top:16px"><button class="btn primary" data-act="login">Connect Spotify</button></p>`;
    view.insertAdjacentHTML('beforeend', out);
  },

  async playlist(id) {
    view.innerHTML = '<p class="loading">Loading…</p>';
    const p = await sp.api(`/playlists/${id}`);
    const total = p.items?.total ?? p.tracks?.total;
    const ctx = p.uri;
    view.innerHTML = header(sp.imageOf(p.images, true), p.name, [p.owner?.display_name, total != null && `${total} songs`].filter(Boolean).join('  ·  '), ctx)
      + `<div id="pl"><div class="group stagger"></div><div class="sentinel"></div></div>`;
    const pg = sp.pager(`/playlists/${id}/items`, (x) => sp.track(x.item || x.track));
    try {
      await mountPager($('#pl'), pg, (i) => player.playSpotify({ context: ctx, offset: { uri: pg.items[i].uri } }));
    } catch (e) {
      if (e.status !== 403 && e.status !== 404) throw e;
      $('#pl').innerHTML = `<p class="hint">Spotify only lists the songs of playlists you own or collaborate on. Press Play to listen to the whole thing.</p>`;
    }
  },

  async album(id) {
    view.innerHTML = '<p class="loading">Loading…</p>';
    const a = await sp.api(`/albums/${id}`);
    const tracks = (a.tracks?.items || []).map((t) => sp.track({ ...t, album: a })).filter(Boolean);
    const rows = trackRows(tracks, (i) => player.playSpotify({ context: a.uri, offset: { uri: tracks[i].uri } }), { numbered: true });
    const mins = Math.round(tracks.reduce((n, t) => n + t.durationMs, 0) / 60000);
    view.innerHTML = header(sp.imageOf(a.images, true), a.name, [a.artists.map((x) => x.name).join(', '), (a.release_date || '').slice(0, 4), `${tracks.length} songs`, `${mins} min`].filter(Boolean).join('  ·  '), a.uri)
      + `<div class="group stagger">${rows.html}</div>`;
  },

  async liked() {
    view.innerHTML = header('', 'Liked Songs', 'Everything you’ve hearted on Spotify', null, true)
      + `<div id="lk"><div class="group stagger"></div><div class="sentinel"></div></div>`;
    const pg = sp.pager('/me/tracks', (x) => sp.track(x.track));
    // shortcut: Liked Songs has no playable context; queue the next 100 from the tapped row.
    const play = (i) => player.playSpotify({ uris: pg.items.slice(i, i + 100).map((t) => t.uri) });
    $('[data-act="play-all"]')?.addEventListener('click', () => play(0));
    $('[data-act="shuffle-all"]')?.addEventListener('click', async () => {
      try { await player.playSpotify({ uris: [...pg.items].sort(() => Math.random() - 0.5).slice(0, 100).map((t) => t.uri) }); } catch (e) { fail(e); }
    });
    await mountPager($('#lk'), pg, play);
  },

  async sc(i) {
    const src = scSources()[+i];
    if (!src) return go('#/library/soundcloud');
    view.innerHTML = header('', src.title, 'SoundCloud', null, false, src.url) + `<div class="group" id="scl"><p class="loading" style="padding:16px">Loading from SoundCloud…</p></div>`;
    const tracks = await player.scList(src.url);
    const rows = trackRows(tracks, (k) => player.sc.play(src.url, k));
    $('#scl').classList.add('stagger');
    $('#scl').innerHTML = rows.html || '<p class="empty">SoundCloud returned nothing for this link. Check that it is public.</p>';
    const firstArt = tracks.find((t) => t.artBig)?.artBig;
    if (firstArt) $('.hero-art').outerHTML = `<img class="hero-art" src="${esc(firstArt)}" alt="">`;
    $('[data-act="play-all"]')?.addEventListener('click', () => player.sc.play(src.url, 0).catch(fail));
  },
};

function header(art, title, meta, context, liked = false, scUrl = null) {
  const artHtml = liked ? `<span class="hero-art ph liked" style="display:grid;place-items:center;color:var(--accent);background:var(--accent-subtle)">${icon('heart')}</span>`
    : art ? `<img class="hero-art" src="${esc(art)}" alt="">` : `<span class="hero-art ph">${icon(scUrl ? 'cloud' : 'library')}</span>`;
  const playAttr = context ? `data-play-context="${esc(context)}"` : 'data-act="play-all"';
  return `<div class="topbar"><button class="icon-btn" data-act="back" aria-label="Back">${icon('back')}</button><span class="spacer"></span>
      ${scUrl ? `<a class="icon-btn" href="${esc(scUrl)}" target="_blank" rel="noopener" aria-label="Open on SoundCloud">${icon('external')}</a>` : ''}</div>
    <div class="hero">${artHtml}<div><h1>${esc(title)}</h1><p class="meta">${esc(meta)}</p>
      <div class="btn-row" style="margin-top:20px"><button class="btn primary" ${playAttr}>${icon('play')} Play</button>
      ${context ? `<button class="btn" data-shuffle-context="${esc(context)}">${icon('shuffle')} Shuffle</button>` : liked ? `<button class="btn" data-act="shuffle-all">${icon('shuffle')} Shuffle</button>` : ''}</div></div></div>`;
}

async function libTab(tab) {
  const el = $('#lib');
  if (!el) return;
  el.innerHTML = '<p class="loading">Loading…</p>';
  try {
    if (tab === 'playlists') {
      const pg = sp.pager('/me/playlists', (p) => p);
      while (!pg.done && pg.items.length < 500) await pg.more();
      el.innerHTML = `<div class="group stagger">${navRow('#/liked', 'liked', 'Liked Songs', 'Playlist')}${pg.items.map((p) => navRow(`#/playlist/${p.id}`, sp.imageOf(p.images), p.name, `${p.owner?.display_name || ''}`)).join('')}</div>`;
    } else if (tab === 'albums') {
      const pg = sp.pager('/me/albums', (x) => x.album);
      while (!pg.done && pg.items.length < 500) await pg.more();
      el.innerHTML = pg.items.length
        ? `<div class="group stagger">${pg.items.map((a) => navRow(`#/album/${a.id}`, sp.imageOf(a.images), a.name, a.artists.map((x) => x.name).join(', '))).join('')}</div>`
        : '<p class="empty">No saved albums yet.</p>';
    } else if (tab === 'artists') {
      const r = await sp.api('/me/following', { query: { type: 'artist', limit: 50 } });
      const items = r?.artists?.items || [];
      el.innerHTML = items.length
        ? `<div class="group stagger">${items.map((a) => `<button class="row" data-play-context="${esc(a.uri)}">${img(sp.imageOf(a.images), 'round-img')}<span class="txt"><span class="t1">${esc(a.name)}</span><span class="t2">Artist · tap to play</span></span></button>`).join('')}</div>`
        : '<p class="empty">You don’t follow any artists yet.</p>';
    } else {
      const list = scSources();
      el.innerHTML = `<form class="inline-form" id="sc-add" novalidate>
          <input class="input" name="v" placeholder="SoundCloud username or link" aria-label="SoundCloud username or link" autocomplete="off" autocapitalize="off">
          <button class="btn primary" type="submit">${icon('plus')} Add</button></form>
        <p class="err" id="sc-err" hidden></p>
        <p class="hint" style="margin:10px 0 20px">A username adds their likes. A link can be a track, playlist or profile. Saved on this device.</p>
        ${list.length ? `<div class="group stagger">${list.map((s, i) => `<div class="row" style="padding-right:4px">${img('', '', 'cloud')}
          <a class="txt" href="#/sc/${i}"><span class="t1">${esc(s.title)}</span><span class="t2">${esc(s.url.replace('https://', ''))}</span></a>
          <button class="icon-btn" data-sc-remove="${i}" aria-label="Remove ${esc(s.title)}">${icon('x')}</button></div>`).join('')}</div>` : ''}`;
      $('#sc-add').addEventListener('submit', (e) => {
        e.preventDefault();
        try { const i = addScSource(e.target.v.value); go(`#/sc/${i}`); }
        catch (err) { const m = $('#sc-err'); m.hidden = false; m.textContent = err.message; }
      });
    }
  } catch (e) { el.innerHTML = ''; fail(e); }
}

let lastQuery = '';
// What Search shows before you type: your recent searches and the artists you have played most.
async function searchStart(box) {
  const recent = store.get('lw.recent', []);
  box.innerHTML = (recent.length ? `<h2 class="section-title">Recent searches</h2><div class="chips">${recent.map((x) => `<button class="chip" data-q="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : '')
    + '<div id="s-artists"></div>';
  const r = await sp.api('/me/top/artists', { query: { limit: 12, time_range: 'long_term' } }).catch(() => null);
  const el = $('#s-artists'), a = (r?.items || []).filter(Boolean);
  if (el && a.length && !lastQuery) el.innerHTML = `<h2 class="section-title">Artists you always come back to</h2><div class="shelf stagger">${a.map((x) => tileBtn(`data-play-context="${esc(x.uri)}"`, sp.imageOf(x.images), x.name, '', true)).join('')}</div>`;
}
let searchSeq = 0;
async function runSearch(q) {
  lastQuery = q.trim();
  const box = $('#results');
  if (!box || !sp.signedIn()) return;
  if (!lastQuery) { searchStart(box); return; }
  const seq = ++searchSeq;
  try {
    const r = await sp.api('/search', { query: { q: lastQuery, type: 'track,artist,album,playlist', limit: 10 } });
    if (seq !== searchSeq) return;
    const tracks = (r.tracks?.items || []).map(sp.track).filter(Boolean);
    const rows = trackRows(tracks, (i) => player.playSpotify({ uris: tracks.map((t) => t.uri), offset: { position: i } }));
    const artists = (r.artists?.items || []).filter(Boolean);
    const albums = (r.albums?.items || []).filter(Boolean);
    const pls = (r.playlists?.items || []).filter(Boolean);
    box.innerHTML = (tracks.length ? `${sectionTitle('Songs', tracks.length)}<div class="group">${rows.html}</div>` : '')
      + (artists.length ? `${sectionTitle('Artists', artists.length)}<div class="shelf">${artists.map((a) => tileBtn(`data-play-context="${esc(a.uri)}"`, sp.imageOf(a.images), a.name, '', true)).join('')}</div>` : '')
      + (albums.length ? `${sectionTitle('Albums', albums.length)}<div class="shelf">${albums.map((a) => tile(`#/album/${a.id}`, sp.imageOf(a.images), a.name, a.artists?.[0]?.name)).join('')}</div>` : '')
      + (pls.length ? `${sectionTitle('Playlists', pls.length)}<div class="shelf">${pls.map((p) => tile(`#/playlist/${p.id}`, sp.imageOf(p.images), p.name, p.owner?.display_name)).join('')}</div>` : '')
      || `<p class="hint">No results for “${esc(lastQuery)}”.</p>`;
  } catch (e) { if (seq === searchSeq) fail(e); }
}

// ---------------- Router ----------------
const go = (h) => { location.hash = h; };
const navStack = [];
async function route() {
  cleanup.forEach((f) => f()); cleanup = []; lists.clear();
  const [, name = 'home', arg] = location.hash.match(/^#\/([a-z]+)\/?([^/]*)/) || [];
  const tab = ['home', 'search', 'library'].includes(name) ? name : null;
  document.body.dataset.view = name === 'library' || views[name] ? name : 'home';
  if (document.body.dataset.view === 'home') space?.flyIn();
  if (tab) setTab(tab);
  navStack.push(location.hash);
  window.scrollTo(0, 0);
  try {
    if (name === 'library') await views.library(arg || undefined);
    else await (views[name] || views.home)(arg);
  } catch (e) { fail(e); }
  markPlaying();
  paintDeck();
  view.querySelectorAll('h1').forEach((h) => kinetic(h, view.querySelector('.welcome') ? 700 : 80));
  view.focus({ preventScroll: true });
}
function setTab(tab) {
  const links = [...document.querySelectorAll('.tabs a')];
  const i = links.findIndex((a) => a.dataset.tab === tab);
  links.forEach((a, k) => (k === i ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  $('.tabs-led').style.transform = `translateX(${i * 100}%)`;
}

// ---------------- Global clicks ----------------
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-list], [data-act], [data-play-context], [data-shuffle-context], [data-sc-remove]');
  if (!t) return;
  if (t.dataset.list || t.dataset.playContext) pullIn(t);
  try {
    if (t.dataset.list) {
      const l = lists.get(t.dataset.list);
      if (l) await l.play(+t.dataset.i);
    } else if (t.dataset.playContext) {
      await player.playSpotify({ context: t.dataset.playContext });
    } else if (t.dataset.shuffleContext) {
      await player.playSpotify({ context: t.dataset.shuffleContext });
      if (!state.shuffle) await player.setShuffle();
    } else if (t.dataset.scRemove != null) {
      const list = scSources(); list.splice(+t.dataset.scRemove, 1); store.set('lw.sc', list); libTab('soundcloud');
    } else {
      await actions[t.dataset.act]?.(t, e);
    }
  } catch (err) { fail(err); }
});

const actions = {
  login: () => sp.login(),
  logout: () => { sp.logout(); location.hash = '#/home'; location.reload(); },
  back: () => (navStack.length > 1 ? window.history.back() : go('#/home')),
  open: () => openSheet(),
  close: () => closeSheet(),
  toggle: () => player.toggle(),
  next: () => player.next(),
  prev: () => player.prev(),
  shuffle: () => player.setShuffle(),
  repeat: () => player.cycleRepeat(),
  like: async (btn) => {
    const v = await player.toggleLike();
    if (v && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop');
    }
  },
  devices: () => openDevices(),
};

// ---------------- Devices (handoff) ----------------
async function openDevices() {
  const pop = $('#devices'), scrim = $('#scrim'), list = $('#device-list');
  list.innerHTML = '<p class="empty">Looking for devices…</p>';
  pop.hidden = false; scrim.hidden = false;
  const close = () => { pop.hidden = true; scrim.hidden = true; };
  scrim.onclick = close;
  pop.onkeydown = (e) => e.key === 'Escape' && close();
  try {
    const ds = await player.devices();
    const glyph = (t) => ({ Smartphone: 'phone', Computer: 'laptop', Speaker: 'speaker' }[t] || 'speaker');
    list.innerHTML = ds.length ? ds.map((d) => `<button class="row" data-dev="${esc(d.id)}" aria-current="${d.is_active}">
        <svg class="i" aria-hidden="true"><use href="#i-${glyph(d.type)}"/></svg>
        <span class="txt"><span class="t1">${esc(d.name)}</span><span class="t2">${d.is_active ? 'Playing now' : esc(d.type)}</span></span></button>`).join('')
      : `<p class="empty">No devices online. Open Spotify on your phone or computer${player.isIOS ? ', or <a href="spotify:" style="color:var(--accent)">open Spotify here</a>' : ''}.</p>`;
    list.querySelector('button')?.focus();
    list.onclick = async (e) => {
      const b = e.target.closest('[data-dev]');
      if (!b) return;
      close();
      try { await player.transfer(b.dataset.dev); toast(`Playing on ${b.querySelector('.t1').textContent}`); } catch (err) { fail(err); }
    };
  } catch (e) { close(); fail(e); }
}

// ---------------- Now Playing sheet ----------------
const np = $('#np');
let lastFocus = null;
function openSheet() {
  npHole?.flyIn();
  lastFocus = document.activeElement;
  np.classList.remove('closing');
  np.classList.add('open');
  np.removeAttribute('inert'); np.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  $('[data-act="close"]', np).focus({ preventScroll: true });
}
function closeSheet() {
  np.classList.add('closing');
  np.classList.remove('open');
  np.style.transform = '';
  np.setAttribute('inert', ''); np.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
  setTimeout(() => np.classList.remove('closing'), 320);
  lastFocus?.focus?.({ preventScroll: true });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && np.classList.contains('open') && $('#devices').hidden) closeSheet();
  const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
  if (e.code === 'Space' && !typing && !e.target.closest('button, a') && state.track) { e.preventDefault(); player.toggle().catch(fail); }
});

// Drag down to dismiss: follows the finger, flick or 1/4 height closes.
(() => {
  let y0 = 0, t0 = 0, dy = 0, dragging = false;
  np.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.scrub, button, a') || !np.classList.contains('open')) return;
    dragging = true; y0 = e.clientY; t0 = performance.now(); dy = 0;
    np.setPointerCapture(e.pointerId);
    np.classList.add('dragging');
  });
  np.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    dy = e.clientY - y0;
    const d = dy > 0 ? dy : -Math.pow(-dy, 0.7); // friction when pulling up
    np.style.transform = `translateY(${d}px)`;
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    np.classList.remove('dragging');
    const v = dy / (performance.now() - t0);
    if (dy > innerHeight / 4 || v > 0.5) closeSheet(); else np.style.transform = '';
  };
  np.addEventListener('pointerup', end);
  np.addEventListener('pointercancel', end);
})();

// Scrubber
let scrubDrag = () => null;
(() => {
  const s = $('.scrub', np);
  let drag = null;
  const ratio = (e) => { const r = s.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  s.addEventListener('pointerdown', (e) => { if (!state.track) return; drag = ratio(e); s.classList.add('dragging'); s.setPointerCapture(e.pointerId); paintProgress(); });
  s.addEventListener('pointermove', (e) => { if (drag != null) { drag = ratio(e); paintProgress(); } });
  const up = () => {
    if (drag == null) return;
    const ms = drag * (state.track?.durationMs || 0);
    drag = null; s.classList.remove('dragging');
    player.seek(ms).catch(fail);
  };
  s.addEventListener('pointerup', up);
  s.addEventListener('pointercancel', () => { drag = null; s.classList.remove('dragging'); });
  s.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowRight' ? 5000 : e.key === 'ArrowLeft' ? -5000 : 0;
    if (step && state.track) { e.preventDefault(); player.seek(Math.max(0, position() + step)).catch(fail); }
  });
  scrubDrag = () => drag;
})();

// ---------------- Paint player state ----------------
const mini = $('#mini');
function paint() {
  const t = state.track;
  mini.hidden = !t;
  paintDeck();
  if (!t) return;
  const playIcon = icon(state.playing ? 'pause' : 'play');
  $('.mini-art', mini).src = t.art || '';
  $('#mini-orbit').classList.toggle('on', state.playing);
  for (const s of [space, npHole]) s?.setSpeed(state.playing ? 1.8 : 1);
  $('.mini-title', mini).textContent = t.title;
  $('.mini-sub', mini).textContent = state.device && state.device.name !== 'This device' ? `${t.artist} · ${state.device.name}` : t.artist;
  $('[data-act="toggle"]', mini).innerHTML = playIcon;
  $('[data-act="toggle"]', mini).setAttribute('aria-label', state.playing ? 'Pause' : 'Play');

  np.classList.toggle('is-playing', state.playing);
  if ($('.np-art', np).getAttribute('src') !== (t.artBig || t.art)) {
    const art = $('.np-art', np);
    art.src = t.artBig || t.art || '';
    // New track: the cover resolves out of a blur instead of snapping in.
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) { art.classList.remove('swap'); void art.offsetWidth; art.classList.add('swap'); }
    $('.np-field', np).src = t.art || '';
  }
  $('.np-title', np).textContent = t.title;
  $('.np-sub', np).textContent = t.artist;
  const pb = $('.key-play', np);
  pb.innerHTML = playIcon;
  pb.setAttribute('aria-label', state.playing ? 'Pause' : 'Play');
  const isSp = state.source === 'spotify';
  const like = $('.like', np);
  like.hidden = !isSp;
  like.setAttribute('aria-pressed', state.liked);
  like.setAttribute('aria-label', state.liked ? 'Remove from Liked Songs' : 'Add to Liked Songs');
  for (const k of ['shuffle', 'repeat']) $(`[data-act="${k}"]`, np).disabled = !isSp;
  $('[data-act="shuffle"]', np).setAttribute('aria-pressed', state.shuffle);
  $('[data-act="repeat"]', np).setAttribute('aria-pressed', state.repeat !== 'off');
  $('[data-act="repeat"]', np).setAttribute('aria-label', `Repeat: ${state.repeat}`);
  const chip = $('.device-chip', np);
  chip.hidden = !isSp;
  const remote = isSp && state.device && state.device.name !== 'This device';
  chip.classList.toggle('remote', !!remote);
  $('.led', chip).classList.toggle('on', !!state.device && state.playing);
  $('.device-name', chip).textContent = remote ? `Playing on ${state.device.name}` : state.device ? 'Playing on this device' : 'Choose a device';
  const srcLink = $('.np-source', np);
  srcLink.hidden = isSp;
  if (!isSp && t.url) { srcLink.href = t.url; srcLink.innerHTML = `${icon('cloud')} Listen on SoundCloud`; }
  $('.scrub', np).setAttribute('aria-valuemax', Math.round(t.durationMs / 1000));
  markPlaying();
}
// Home's deck: what is playing on any of your devices, or the last thing you played, ready to resume.
function paintDeck() {
  const deck = $('#deck');
  if (!deck) return;
  const t = state.track, rec = homeRecent;
  const where = state.source === 'soundcloud' ? 'SoundCloud' : state.device ? (state.device.name === 'This device' ? 'this device' : state.device.name) : 'Spotify';
  const last = !t && rec?.tracks[0];
  const shown = t || last;
  const order = (rec?.tracks || []).map((x, i) => [x, i]).filter(([x]) => x.uri !== shown?.uri).slice(0, 3);
  deck.classList.toggle('is-playing', !!t && state.playing);
  deck.innerHTML = shown ? `
    <div class="deck-main">
      ${t ? `<button class="deck-art orbit ${state.playing ? 'on' : ''}" data-act="open" aria-label="Open Now Playing">${img(t.art)}</button>`
          : `<span class="deck-art">${img(last.art)}</span>`}
      <div class="deck-wrap">
        <span class="d-label"><span class="led ${t && state.playing ? 'on' : ''}"></span>${t ? `${state.playing ? 'Playing on' : 'Paused on'} ${esc(where)}` : `Last played ${esc(ago(rec.at[0]))}`}</span>
        <span class="d-title">${esc(shown.title)}</span><span class="d-sub">${esc(shown.artist)}</span>
        ${t ? '<span class="deck-bar" aria-hidden="true"><span></span></span>' : ''}
      </div>
      ${t ? `<button class="deck-play" data-act="toggle" aria-label="${state.playing ? 'Pause' : 'Play'}">${icon(state.playing ? 'pause' : 'play')}</button>`
          : `<button class="deck-play" data-list="${rec.id}" data-i="0" aria-label="Play ${esc(last.title)}">${icon('play')}</button>`}
    </div>
    ${order.length ? `<ol class="order">${order.map(([x, i], k) => `<li><button class="order-row" data-list="${rec.id}" data-i="${i}">
      <span class="o-n">${String(k + 1).padStart(2, '0')}</span><span class="o-t"><span class="t1">${esc(x.title)}</span><span class="t2">${esc(x.artist)}</span></span><span class="o-d">${time(x.durationMs)}</span></button></li>`).join('')}</ol>` : ''}`
    : `<div class="deck-main"><span class="deck-art">${img('')}</span><div class="deck-wrap"><span class="d-label"><span class="led"></span>Idle</span>
       <span class="d-title">Nothing playing</span><span class="d-sub">Pick a song below, or start one on any device</span></div></div>`;
}
function markPlaying() {
  const uri = state.track?.uri;
  document.querySelectorAll('.row[data-uri]').forEach((r) => {
    r.classList.toggle('is-playing', r.dataset.uri === uri);
    r.classList.toggle('paused', !state.playing);
  });
}
function paintProgress() {
  const t = state.track;
  if (!t) return;
  const dur = t.durationMs || 1;
  const d = scrubDrag();
  const pos = d != null ? d * dur : position();
  const r = Math.min(1, pos / dur);
  $('.mini-progress span').style.transform = `scaleX(${r})`;
  const db = $('#deck .deck-bar span');
  if (db) db.style.transform = `scaleX(${r})`;
  if (!np.classList.contains('open')) return;
  $('.scrub-fill', np).style.transform = `scaleX(${r})`;
  $('.scrub-head', np).style.left = `${r * 100}%`;
  $('.t-pos', np).textContent = time(pos);
  $('.t-dur', np).textContent = time(dur);
  $('.scrub', np).setAttribute('aria-valuenow', Math.round(pos / 1000));
}
player.events.addEventListener('change', paint);

// ---------------- Page motion ----------------
// Signature: what you play is pulled into the player along a curve, speeding up as it falls in.
function pullIn(from) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const src = from.querySelector('img') || (from.closest('.hero') && $('.hero img'));
  if (!src) return;
  const a = src.getBoundingClientRect();
  if (!a.width) return;
  const mini = $('#mini'), m = !mini.hidden && $('.mini-art', mini).getBoundingClientRect();
  const tx = m ? m.left + m.width / 2 : innerWidth / 2, ty = m ? m.top + m.height / 2 : innerHeight - 120;
  const c = src.cloneNode();
  c.className = 'pull';
  Object.assign(c.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` });
  document.body.append(c);
  const dx = tx - (a.left + a.width / 2), dy = ty - (a.top + a.height / 2);
  const bx = dx * 0.5 + dy * 0.35, by = dy * 0.5 - dx * 0.35; // control point bends the path into an arc
  const end = 40 / a.width;
  const frames = Array.from({ length: 9 }, (_, i) => {
    const t = i / 8, u = 1 - t, x = 2 * u * t * bx + t * t * dx, y = 2 * u * t * by + t * t * dy;
    return { transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${(-140 * t * t).toFixed(1)}deg) scale(${(1 + (end - 1) * t).toFixed(3)})`,
      filter: `blur(${(2 * t * t).toFixed(2)}px)`, opacity: t > 0.85 ? 1 - (t - 0.85) / 0.15 : 1 };
  });
  c.animate(frames, { duration: 700, easing: 'cubic-bezier(0.5, 0, 0.9, 0.4)' }).finished.then(() => {
    c.remove();
    $('#mini-orbit')?.animate([{ transform: 'scale(1.14)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
  });
}
// Headline words roll up through a clipped baseline, one after another.
function kinetic(el, delay) {
  if (el.dataset.k) return;
  el.dataset.k = '1';
  const text = el.textContent.trim();
  el.setAttribute('aria-label', text);
  // Words inside a .dim span (the muted second half of a two-tone headline) stay muted.
  const words = [...el.childNodes].flatMap((n) => n.textContent.trim().split(/\s+/).filter(Boolean).map((w) => [w, n.classList?.contains('dim')]));
  el.innerHTML = words.map(([w, dim], i) => `<span class="kw${dim ? ' dim' : ''}" aria-hidden="true"><span style="--i:${i}">${esc(w)}</span></span>`).join(' ');
  el.style.setProperty('--k0', `${delay}ms`);
}
// Sections rise in as they scroll into view; ones arriving together go one after another.
const REVEAL = '.section-title, .shelf, .group, .station, .deck, .hero, .counter-big, .seg, .welcome > p, .welcome > .btn-row, .welcome > .facts, .setup';
const revealIO = new IntersectionObserver((entries) => {
  entries.filter((e) => e.isIntersecting).forEach((e, i) => {
    e.target.style.setProperty('--rd', `${i * 70}ms`);
    e.target.classList.add('in');
    revealIO.unobserve(e.target);
  });
}, { rootMargin: '0px 0px -6% 0px' });
new MutationObserver(() => view.querySelectorAll(REVEAL).forEach((el) => {
  if (el.dataset.rv) return;
  el.dataset.rv = '1';
  el.classList.add('reveal');
  revealIO.observe(el);
})).observe(view, { childList: true, subtree: true });

// ---------------- Black hole ----------------
// Home has it in front of the page: content scrolls up behind it, bends around it (lens) and
// disappears behind the shadow. It drifts up at half the scroll speed, so it leaves after one screen.
const onHome = () => document.body.dataset.view === 'home' && !np.classList.contains('open');
// Framing per page: big and in front on Home, smaller and behind the content elsewhere. The hole glides between them.
const framing = () => {
  const v = document.body.dataset.view, w = wide();
  if (v === 'home') return w ? [[0.7, 0.42], 0.12] : [[0.62, 0.4], 0.1];
  if (v === 'search') return w ? [[0.8, 0.52], 0.08] : [[0.76, 0.62], 0.07];
  return w ? [[0.84, 0.17], 0.07] : [[0.84, 0.07], 0.04];
};
const wide = () => innerWidth >= 900;
const space = mount($('#space'), { clear: true, pixels: 1.2e6, tilt: true, incl: () => 0.1 + Math.min(scrollY / 700, 1) * 0.5, center: () => framing()[0], size: () => framing()[1], active: () => !np.classList.contains('open') });
const npHole = mount($('#np-bh'), { center: [0.28, 0.5], size: 0.2, incl: 0.12, bg: [17, 17, 22], pixels: 6e4, active: () => np.classList.contains('open') });
if (space) {
  lens(space, $('#lens'), onHome);
  // Cursor warp: a small light trails the pointer and bends toward the hole, stretching as it nears
  // and fading where the shadow would swallow it. The system cursor stays. Fine pointers only.
  if (matchMedia('(pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const dot = document.createElement('div');
    dot.className = 'cursor'; dot.setAttribute('aria-hidden', 'true'); document.body.append(dot);
    let mx = 0, my = 0, x = 0, y = 0, raf = 0;
    const step = () => {
      const h = space.hole(), dx = h.x - mx, dy = h.y - my, d = Math.hypot(dx, dy) || 1;
      const pull = Math.min(d * 0.3, (h.r * h.r * 0.6) / d);
      const tx = mx + (dx / d) * pull, ty = my + (dy / d) * pull;
      x += (tx - x) * 0.22; y += (ty - y) * 0.22;
      const st = 1 + Math.min(1.2, pull / 40);
      dot.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${Math.atan2(dy, dx).toFixed(3)}rad) scale(${st.toFixed(2)}, ${(1 / Math.sqrt(st)).toFixed(2)})`;
      dot.style.opacity = Math.min(1, Math.max(0, (d - h.r * 0.9) / (h.r * 0.8))).toFixed(2);
      raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.2 ? requestAnimationFrame(step) : 0;
    };
    addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      if (!dot.classList.contains('on')) { x = e.clientX; y = e.clientY; dot.classList.add('on'); }
      mx = e.clientX; my = e.clientY;
      if (!raf) raf = requestAnimationFrame(step);
    }, { passive: true });
    document.documentElement.addEventListener('mouseleave', () => dot.classList.remove('on'));
  }
  const drift = () => {
    $('#space').style.transform = `translateY(${(-0.55 * scrollY).toFixed(1)}px)`;
  };
  addEventListener('scroll', drift, { passive: true });
  addEventListener('hashchange', drift);
}
(function tick() { paintProgress(); requestAnimationFrame(tick); })();

// ---------------- Boot ----------------
(async () => {
  try {
    if (await sp.handleRedirect()) toast('Spotify connected');
  } catch (e) { toast(e.message); }
  if (sp.signedIn()) {
    me = await sp.api('/me').catch(() => null);
    player.initSpotify();
  }
  addEventListener('hashchange', route);
  if (!location.hash) window.history.replaceState(null, '', '#/home');
  route();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
