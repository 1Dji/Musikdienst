const SB_URL = 'https://fuuhllcjrkdlrfmecidq.supabase.co';
const SB_KEY = 'sb_publishable_GwlolBDZPq4KQO8ZnQXP3w_G54tNR0D';
const CLIENT_ID = '79f05be5';
const YT_KEY = 'AIzaSyBf3jaVCLsIRv9sKQ2BUHKjGHyMRQLpSA4';

const $ = s => document.querySelector(s), audio = $('#audio');
let db, sb, uid = '', songs = [], lists = [], results = [], tab = 'library', openList = null;
let queue = [], pos = -1, url = null, shuffle = false, repeat = false;

audio.preload = 'auto';
audio.setAttribute('playsinline', '');
const lockNext = new Audio();
lockNext.preload = 'metadata';

const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const store = (name, mode = 'readonly') => db.transaction(name, mode).objectStore(name);
const save = (name, v) => req(store(name, 'readwrite').put(v));
const say = t => $('#status').textContent = t;

function el(tag, text, onclick, cls) {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (onclick) e.onclick = onclick;
  if (cls) e.className = cls;
  return e;
}

/* ---------- Sperrbildschirm für Audio & YouTube ---------- */
let lockLast = 0;
function updateLockScreen() {
  if (!('mediaSession' in navigator)) return;
  try {
    const s = queue[pos];
    if (!s) return;
    const art = s.image && s.image.startsWith('http')
      ? [{ src: s.image, sizes: '512x512' }]
      : [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }];
    navigator.mediaSession.metadata = new MediaMetadata({
      title: s.title || 'Plattenfach',
      artist: s.artist || '',
      album: 'Plattenfach',
      artwork: art
    });

    if (ytOn && ytReady && yt) {
      const state = yt.getPlayerState();
      navigator.mediaSession.playbackState = state === 1 ? 'playing' : 'paused';
      const dur = yt.getDuration();
      if (dur && isFinite(dur)) {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: yt.getPlaybackRate?.() || 1,
          position: Math.min(yt.getCurrentTime() || 0, dur)
        });
      }
      return;
    }

    navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
    if (audio.duration && isFinite(audio.duration)) {
      navigator.mediaSession.setPositionState({
        duration: audio.duration,
        playbackRate: audio.playbackRate || 1,
        position: Math.min(audio.currentTime || 0, audio.duration)
      });
    }
  } catch (e) {}
}
function preloadNext() {
  try {
    if (!queue.length) return;
    const next = queue[(pos + 1) % queue.length];
    if (next && !next.yt && next.stream && lockNext.src !== next.stream) {
      lockNext.src = next.stream;
      lockNext.load();
    }
  } catch (e) {}
}

/* ---------- Anmeldung ---------- */
function loadLib() {
  return new Promise(ok => {
    const s = el('script');
    s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js';
    s.onload = () => { sb = supabase.createClient(SB_URL, SB_KEY); ok(); };
    s.onerror = ok;
    document.head.append(s);
  });
}

function loginScreen() {
  const box = el('div'), title = el('h1', 'Plattenfach'), msg = el('p');
  box.style.cssText = 'position:fixed;inset:0;z-index:9;background:#0d0b12;display:flex;flex-direction:column;justify-content:center;gap:12px;padding:28px;overflow:auto';
  const field = (type, label) => {
    const i = el('input'); i.type = type; i.placeholder = label; i.autocapitalize = 'off';
    i.style.cssText = 'height:48px;border-radius:14px;border:1px solid #fff2;background:#ffffff12;padding:0 16px;font-size:16px';
    return i;
  };
  const mail = field('email', 'E-Mail'), pass = field('password', 'Passwort (mind. 6 Zeichen)'), code = field('password', 'Einladungscode (nur zum Registrieren)');
  const run = async register => {
    if (!sb) return msg.textContent = 'Keine Verbindung. Bitte Seite neu laden.';
    msg.textContent = 'Bitte warten …';
    const cred = { email: mail.value.trim(), password: pass.value };
    const { data, error } = register
      ? await sb.auth.signUp({ ...cred, options: { data: { code: code.value.trim() } } })
      : await sb.auth.signInWithPassword(cred);
    if (error || !data.session) return msg.textContent = register ? 'Registrierung abgelehnt. Prüfe Code, E-Mail und Passwort.' : 'E-Mail oder Passwort ist falsch.';
    localStorage.setItem('uid', data.session.user.id);
    location.reload();
  };
  const login = el('button', 'Anmelden', () => run(false)), reg = el('button', 'Neues Konto erstellen', () => run(true));
  login.style.cssText = 'height:48px;border-radius:24px;background:#ff5478;font-weight:700';
  reg.style.cssText = 'height:44px';
  box.append(title, mail, pass, login, code, reg, msg);
  document.body.append(box);
}

async function logout() {
  if (!confirm('Abmelden?')) return;
  await sb?.auth.signOut();
  localStorage.removeItem('uid');
  location.reload();
}

/* ---------- Daten ---------- */
async function openDb(name) {
  const r = indexedDB.open(name, 1);
  r.onupgradeneeded = () => ['songs', 'lists'].forEach(n => r.result.createObjectStore(n, { keyPath: 'id' }));
  return req(r);
}

async function saveList(l) {
  l.dirty = true;
  if (sb) {
    const { error } = await sb.from('playlists').upsert({ id: l.id, name: l.name, songs: l.songs });
    l.dirty = !!error;
  }
  await save('lists', l);
}

async function syncLists() {
  if (!sb) return;
  for (const l of lists.filter(l => l.dirty)) await saveList(l);
  if (lists.some(l => l.dirty)) return;
  const { data, error } = await sb.from('playlists').select('id,name,songs');
  if (error) return;
  await req(store('lists', 'readwrite').clear());
  for (const l of data) await save('lists', l);
  lists = data;
}

async function init() {
  await loadLib();
  uid = localStorage.getItem('uid') || '';
  if (sb && navigator.onLine) {
    const { data } = await sb.auth.getSession();
    uid = data.session?.user.id || '';
  }
  if (!uid) return loginScreen();
  db = await openDb('plattenfach-' + uid);
  if (!localStorage.getItem('moved')) {
    const main = db;
    db = await openDb('plattenfach');
    const old = await req(store('songs').getAll());
    db = main;
    for (const s of old) await save('songs', s);
    localStorage.setItem('moved', '1');
  }
  songs = await req(store('songs').getAll());
  lists = await req(store('lists').getAll());
  navigator.storage?.persist?.();
  render();
  await syncLists();
  if (tab === 'lists') render();
}

/* ---------- Oberfläche ---------- */
const eid = e => typeof e === 'string' ? e : e.id;

function row(song, from, buttons) {
  const li = el('li');
  const pic = song.image ? el('img') : el('div', '', null, 'noimg');
  if (song.image) { pic.src = song.image; pic.alt = ''; pic.onerror = () => pic.style.visibility = 'hidden'; }
  const info = el('button', '', () => start(from, song), 'info');
  info.append(el('b', song.title), el('span', song.source ? `${song.artist} · ${song.source}` : song.artist));
  li.append(pic, info);
  if (song.license) { const a = el('a', 'CC'); a.href = song.license; a.target = '_blank'; a.rel = 'noopener'; li.append(a); }
  li.append(...buttons);
  return li;
}

function render() {
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  $('#searchForm').hidden = tab === 'lists';
  const tools = $('#tools'), list = $('#list');
  tools.replaceChildren(); list.replaceChildren(); say('');
  const q = $('#q').value.trim().toLowerCase();

  if (tab === 'search') {
    results.forEach(s => {
      const have = songs.some(x => x.id === s.id);
      const b = el('button', have ? 'Gespeichert' : s.download ? 'Speichern' : 'Nur anhören', () => download(s, b));
      b.disabled = have || !s.download;
      list.append(row(s, results, [b, el('button', '+', () => addToList(s))]));
    });
    if (!results.length) say('Gib oben Titel oder Künstler ein.');
  } else if (tab === 'library') {
    const pick = el('input');
    pick.type = 'file'; pick.accept = 'audio/*,.mp3,.m4a'; pick.multiple = true; pick.hidden = true;
    pick.onchange = () => importFiles(pick.files);
    tools.append(el('button', 'Dateien importieren', () => pick.click()), pick, el('button', 'Abmelden', logout));
    const shown = songs.filter(s => (s.title + s.artist).toLowerCase().includes(q));
    shown.forEach(s => list.append(row(s, shown, [el('button', '+', () => addToList(s)), el('button', '✕', () => remove(s))])));
    if (!songs.length) say('Noch keine Songs. Importiere Dateien oder speichere welche über die Suche.');
  } else if (openList) {
    const items = openList.songs.map(e => songs.find(x => x.id === eid(e)) || (typeof e === 'object' ? e : null)).filter(Boolean);
    tools.append(el('button', 'Alle Playlists', () => { openList = null; render(); }),
      el('button', 'Playlist löschen', async () => {
        if (!confirm('Playlist löschen?')) return;
        const res = sb && await sb.from('playlists').delete().eq('id', openList.id);
        if (!res || res.error) return say('Löschen geht nur mit Internet.');
        await req(store('lists', 'readwrite').delete(openList.id));
        lists = lists.filter(l => l !== openList); openList = null; render();
      }));
    items.forEach(s => list.append(row(s, items, [el('button', '✕', async () => {
      openList.songs = openList.songs.filter(e => eid(e) !== s.id);
      await saveList(openList); render();
    })])));
    if (!items.length) say('Diese Playlist ist leer.');
  } else {
    tools.append(el('button', 'Neue Playlist', async () => { if (await newList()) render(); }));
    lists.forEach(l => { const li = el('li'); li.append(el('button', `${l.name} (${l.songs.length})`, () => { openList = l; render(); }, 'info')); list.append(li); });
    if (!lists.length) say('Lege deine erste Playlist an.');
  }
}

async function newList() {
  const name = prompt('Name der Playlist');
  if (!name) return null;
  const l = { id: crypto.randomUUID(), name, songs: [] };
  await saveList(l); lists.push(l);
  return l;
}

async function addToList(s) {
  const menu = lists.map((l, i) => `${i + 1}: ${l.name}`).join('\n');
  const n = lists.length ? prompt(`Nummer wählen (0 = neue Playlist)\n${menu}`) : '0';
  if (n === null) return;
  const l = n === '0' ? await newList() : lists[n - 1];
  if (!l) return;
  const { id, title, artist, image, stream, source } = s;
  const item = s.blob ? id : { id, title, artist, image, stream, source, yt: s.yt };
  if (!l.songs.some(e => eid(e) === id)) l.songs.push(item);
  await saveList(l);
  say(`Zu „${l.name}“ hinzugefügt.`);
}

/* ---------- Suche ---------- */
const key = s => (s.title + '|' + s.artist).toLowerCase().replace(/[^\p{L}\p{N}|]/gu, '');
const json = async u => (await fetch(u)).json();

async function jamendo(term) {
  const p = new URLSearchParams({ client_id: CLIENT_ID, format: 'json', limit: 40, search: term, include: 'licenses', audioformat: 'mp32' });
  const data = await json('https://api.jamendo.com/v3.0/tracks/?' + p);
  return data.results.map(t => ({
    id: 'j' + t.id, title: t.name, artist: t.artist_name, image: t.image || t.album_image, source: 'Jamendo',
    stream: t.audio, download: t.audiodownload_allowed ? t.audiodownload : '', license: t.license_ccurl
  }));
}

async function audius(term) {
  const base = 'https://api.audius.co/v1/tracks/';
  const data = await json(`${base}search?app_name=Plattenfach&limit=50&query=${encodeURIComponent(term)}`);
  return data.data.map(t => ({
    id: 'a' + t.id, title: t.title, artist: t.user.name, image: t.artwork?.['480x480'] || '', source: 'Audius',
    stream: `${base}${t.id}/stream?app_name=Plattenfach`,
    download: t.is_downloadable ? `${base}${t.id}/download?app_name=Plattenfach` : ''
  }));
}

async function youtube(term) {
  const p = new URLSearchParams({ key: YT_KEY, part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true', maxResults: 50, q: term });
  const data = await json('https://www.googleapis.com/youtube/v3/search?' + p);
  if (data.error || !data.items) throw 0;
  const plain = t => new DOMParser().parseFromString(t, 'text/html').documentElement.textContent;
  return data.items.map(v => ({
    id: 'y' + v.id.videoId, yt: v.id.videoId, title: plain(v.snippet.title),
    artist: plain(v.snippet.channelTitle).replace(/ - Topic$/, ''),
    image: v.snippet.thumbnails.medium?.url || v.snippet.thumbnails.default.url,
    download: '', source: 'YouTube'
  }));
}

async function search() {
  const term = $('#q').value.trim();
  if (!term) return;
  say('Suche läuft …');
  const answers = await Promise.allSettled([youtube(term), jamendo(term), audius(term)]);
  const rank = s => s.download ? 3 : s.yt ? 1 : 2;
  const found = new Map();
  for (const a of answers)
    for (const s of a.value || [])
      if (!found.has(key(s)) || rank(s) > rank(found.get(key(s)))) found.set(key(s), s);
  results = [...found.values()];
  if (tab !== 'search') return;
  render();
  if (answers.some(a => a.status === 'rejected')) say('Eine Quelle ist gerade nicht erreichbar.');
  else if (!results.length) say('Nichts gefunden.');
}

/* ---------- Songs ---------- */
const toData = blob => new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); });

async function download(s, button) {
  if (!s.download) return;
  button.disabled = true; button.textContent = 'Lädt …';
  try {
    const res = await fetch(s.download);
    if (!res.ok) throw 0;
    const blob = await res.blob();
    let image = '';
    try { image = await toData(await (await fetch(s.image)).blob()); } catch {}
    const song = { id: s.id, title: s.title, artist: s.artist, source: s.source, license: s.license, image, blob };
    await save('songs', song); songs.push(song);
    button.textContent = 'Gespeichert';
  } catch {
    button.disabled = false; button.textContent = 'Speichern';
    say('Dieser Song konnte nicht gespeichert werden.');
  }
}

async function importFiles(files) {
  try {
    for (const f of files) {
      const name = f.name.replace(/\.[^.]+$/, ''), [a, ...rest] = name.split(' - ');
      const song = { id: crypto.randomUUID(), title: rest.join(' - ') || name, artist: rest.length ? a : 'Unbekannt', blob: f };
      await save('songs', song); songs.push(song);
    }
    render();
  } catch { say('Import fehlgeschlagen. Ist genug Speicher frei?'); }
}

async function remove(s) {
  if (!confirm(`„${s.title}“ löschen?`)) return;
  await req(store('songs', 'readwrite').delete(s.id));
  songs = songs.filter(x => x !== s);
  render();
}

/* ---------- Video Player, Video bleibt sichtbar ---------- */
let yt, ytReady = false, ytOn = false, ytPending = '';
const ytBox = el('div'), ytHost = el('div'), ytDiv = el('div');
ytBox.hidden = true;
ytBox.style.cssText = 'position:fixed;z-index:5;top:calc(8px + env(safe-area-inset-top));left:12px;right:12px;max-width:576px;margin:auto;border-radius:22px;overflow:hidden;background:#2a2634;border:1px solid #ffffff1f;box-shadow:0 12px 36px #000a';
ytHost.style.height = '200px';
ytHost.append(ytDiv);
const ytClose = el('button', 'Video schließen', () => stopYt());
ytClose.style.cssText = 'width:100%;padding:8px;font-size:.8rem;font-weight:600';
ytBox.append(ytHost, ytClose);
document.body.append(ytBox);

function stopYt() {
  ytOn = false;
  ytPending = '';
  if (ytReady && yt) { try { yt.stopVideo(); } catch (e) {} }
  ytBox.hidden = true;
  document.body.style.paddingTop = '';
  document.body.classList.remove('playing');
  $('#play').textContent = '▶';
}

window.onYouTubeIframeAPIReady = () => {
  yt = new YT.Player(ytDiv, {
    width: '100%', height: '100%',
    playerVars: { playsinline: 1, rel: 0, origin: location.origin },
    events: {
      onReady: () => {
        ytReady = true;
        if (ytOn && ytPending) yt.loadVideoById(ytPending);
      },
      onStateChange: e => {
        if (!ytOn) return;
        if (e.data === 1) { document.body.classList.add('playing'); $('#play').textContent = '⏸'; }
        if (e.data === 2) { document.body.classList.remove('playing'); $('#play').textContent = '▶'; }
        if (e.data === 0) {
          if (repeat) { yt.seekTo(0, true); yt.playVideo(); }
          else step(1);
        }
        updateLockScreen();
      },
      onError: () => say('Dieses Video geht hier nicht. Tippe auf Weiter.')
    }
  });
};
const ytApi = el('script');
ytApi.src = 'https://www.youtube.com/iframe_api';
document.head.append(ytApi);

/* ---------- Player ---------- */
function start(from, song) { queue = [...from]; pos = queue.indexOf(song); play(); }

function play() {
  const s = queue[pos];
  if (!s) return;
  $('#title').textContent = s.title; $('#artist').textContent = s.artist;
  $('#disc').style.backgroundImage = s.image ? `url("${s.image}")` : '';
  if (s.yt) {
    ytOn = true;
    ytPending = s.yt;
    audio.pause();
    ytBox.hidden = false;
    document.body.style.paddingTop = '240px';
    updateLockScreen();
    if (ytReady && yt) yt.loadVideoById(s.yt);
    else say('Video lädt noch, einen Moment.');
    return;
  }
  stopYt();
  if (url) URL.revokeObjectURL(url);
  url = s.blob ? URL.createObjectURL(s.blob) : null;
  audio.src = url || s.stream;
  audio.play().catch(() => say('Wiedergabe nicht möglich. Tippe auf ▶.'));
  updateLockScreen();
  preloadNext();
}

function step(d) {
  if (!queue.length) return;
  if (shuffle && queue.length > 1) {
    let n;
    do n = Math.floor(Math.random() * queue.length); while (n === pos);
    pos = n;
  } else {
    pos = (pos + d + queue.length) % queue.length;
  }
  play();
}

function skip(sec) {
  if (ytOn) {
    if (ytReady && yt) yt.seekTo(Math.max(0, yt.getCurrentTime() + sec), true);
    return;
  }
  if (audio.duration) audio.currentTime = Math.min(audio.duration, Math.max(0, audio.currentTime + sec));
}
[[-10, '−10 s', 1], [10, '+10 s', 5]].forEach(([sec, label, col]) => {
  const b = el('button', label, () => skip(sec));
  b.style.cssText = `grid-area:3/${col};font-size:.7rem;font-weight:700;white-space:nowrap`;
  $('#controls').append(b);
});

const progress = part => { $('#seek').value = part * 1000; $('#seek').style.setProperty('--p', part * 100 + '%'); };
$('#play').onclick = () => {
  if (ytOn) {
    if (ytReady && yt) yt.getPlayerState() === 1 ? yt.pauseVideo() : yt.playVideo();
    return;
  }
  if (!queue.length) { if (songs.length) start(songs, songs[0]); return; }
  if (queue[pos]?.yt) return play();
  audio.paused ? audio.play() : audio.pause();
};
$('#next').onclick = () => step(1);
$('#prev').onclick = () => {
  if (ytOn) {
    if (ytReady && yt && yt.getCurrentTime() > 3) yt.seekTo(0, true);
    else step(-1);
    return;
  }
  audio.currentTime > 3 ? audio.currentTime = 0 : step(-1);
};
$('#shuffle').onclick = e => e.target.classList.toggle('on', shuffle = !shuffle);
$('#repeat').onclick = e => e.target.classList.toggle('on', repeat = !repeat);
audio.onplay = audio.onpause = () => {
  if (ytOn) { updateLockScreen(); return; }
  document.body.classList.toggle('playing', !audio.paused);
  $('#play').textContent = audio.paused ? '▶' : '⏸';
  updateLockScreen();
  if (!audio.paused) preloadNext();
};
audio.addEventListener('loadedmetadata', updateLockScreen);
audio.addEventListener('seeked', updateLockScreen);
audio.addEventListener('ratechange', updateLockScreen);
document.addEventListener('visibilitychange', updateLockScreen);
audio.ontimeupdate = () => {
  if (ytOn) return;
  progress(audio.currentTime / audio.duration || 0);
  const now = Date.now();
  if (now - lockLast > 5000) { lockLast = now; updateLockScreen(); }
};
audio.onended = () => { if (repeat) play(); else step(1); };
$('#seek').oninput = e => {
  const part = e.target.value / 1000;
  if (ytOn) {
    if (ytReady && yt && yt.getDuration()) yt.seekTo(part * yt.getDuration(), true);
  } else if (audio.duration) {
    audio.currentTime = part * audio.duration;
  }
};
setInterval(() => {
  if (ytOn && ytReady && yt && yt.getDuration()) {
    progress(yt.getCurrentTime() / yt.getDuration() || 0);
    const now = Date.now();
    if (now - lockLast > 5000) { lockLast = now; updateLockScreen(); }
  }
}, 500);
if ('mediaSession' in navigator) {
  const m = navigator.mediaSession;
  const set = (name, fn) => { try { m.setActionHandler(name, fn); } catch (e) {} };
  set('play', () => {
    if (ytOn) { if (ytReady && yt) yt.playVideo(); }
    else audio.play();
  });
  set('pause', () => {
    if (ytOn) { if (ytReady && yt) yt.pauseVideo(); }
    else audio.pause();
  });
  set('nexttrack', () => step(1));
  set('previoustrack', () => {
    if (ytOn) {
      if (ytReady && yt && yt.getCurrentTime() > 3) yt.seekTo(0, true);
      else step(-1);
    } else {
      audio.currentTime > 3 ? audio.currentTime = 0 : step(-1);
    }
  });
  set('seekbackward', d => skip(-(d.seekOffset || 10)));
  set('seekforward', d => skip(d.seekOffset || 10));
  set('seekto', d => {
    if (d.seekTime == null) return;
    if (ytOn) { if (ytReady && yt) yt.seekTo(d.seekTime, true); }
    else audio.currentTime = d.seekTime;
  });
  set('stop', () => {
    if (ytOn) stopYt();
    else { audio.pause(); audio.currentTime = 0; }
  });
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => { tab = b.dataset.tab; openList = null; $('#q').value = ''; render(); });
$('#searchForm').onsubmit = e => { e.preventDefault(); tab === 'search' ? search() : render(); };
$('#q').oninput = () => { if (tab === 'library') render(); };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
init().catch(() => say('Speicher nicht verfügbar. Nutze keinen privaten Modus.'));
