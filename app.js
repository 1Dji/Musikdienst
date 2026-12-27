const SB_URL = 'https://fuuhllcjrkdlrfmecidq.supabase.co';
const SB_KEY = 'sb_publishable_GwlolBDZPq4KQO8ZnQXP3w_G54tNR0D';
const CLIENT_ID = '79f05be5';

const $ = s => document.querySelector(s), audio = $('#audio');
let db, sb, uid = '', songs = [], lists = [], results = [], tab = 'library', openList = null;
let queue = [], pos = -1, url = null, shuffle = false, repeat = false;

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
  l.dirty = !!SB_URL;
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
  if (SB_URL) {
    await loadLib();
    uid = localStorage.getItem('uid') || '';
    if (sb && navigator.onLine) {
      const { data } = await sb.auth.getSession();
      uid = data.session?.user.id || '';
    }
    if (!uid) return loginScreen();
  }
  db = await openDb(uid ? 'plattenfach-' + uid : 'plattenfach');
  if (uid && !localStorage.getItem('moved')) {
    // Bisher gespeicherte Songs ins erste Konto übernehmen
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
function row(song, from, buttons) {
  const li = el('li');
  const pic = song.image ? el('img') : el('div', '', null, 'noimg');
  if (song.image) { pic.src = song.image; pic.alt = ''; pic.onerror = () => pic.style.visibility = 'hidden'; }
  const info = el('button', '', () => start(from, song), 'info');
  info.append(el('b', song.title), el('span', song.artist));
  li.append(pic, info);
  if (song.license) { const a = el('a', 'CC'); a.href = song.license; a.target = '_blank'; a.rel = 'noopener'; a.title = 'Lizenz'; li.append(a); }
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
      list.append(row(s, results, [b]));
    });
    if (!results.length) say('Gib oben etwas ein, um bei Jamendo zu suchen.');
  } else if (tab === 'library') {
    const pick = el('input');
    pick.type = 'file'; pick.accept = 'audio/*,.mp3,.m4a'; pick.multiple = true; pick.hidden = true;
    pick.onchange = () => importFiles(pick.files);
    tools.append(el('button', 'Dateien importieren', () => pick.click()), pick);
    if (uid) tools.append(el('button', 'Abmelden', logout));
    const shown = songs.filter(s => (s.title + s.artist).toLowerCase().includes(q));
    shown.forEach(s => list.append(row(s, shown, [el('button', '+', () => addToList(s)), el('button', '✕', () => remove(s))])));
    if (!songs.length) say('Noch keine Songs. Importiere Dateien oder speichere welche über die Suche.');
  } else if (openList) {
    const inList = openList.songs.map(id => songs.find(s => s.id === id)).filter(Boolean);
    tools.append(el('button', 'Alle Playlists', () => { openList = null; render(); }),
      el('button', 'Playlist löschen', async () => {
        if (!confirm('Playlist löschen?')) return;
        if (SB_URL) {
          const res = sb && await sb.from('playlists').delete().eq('id', openList.id);
          if (!res || res.error) return say('Löschen geht nur mit Internet.');
        }
        await req(store('lists', 'readwrite').delete(openList.id));
        lists = lists.filter(l => l !== openList); openList = null; render();
      }));
    inList.forEach(s => list.append(row(s, inList, [el('button', 'Entfernen', async () => {
      openList.songs = openList.songs.filter(id => id !== s.id); await saveList(openList); render();
    })])));
    if (!inList.length) say('Keine Songs auf diesem Gerät. Füge welche unter „Meine Musik“ mit + hinzu.');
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
  if (!l.songs.includes(s.id)) l.songs.push(s.id);
  await saveList(l);
  say(`Zu „${l.name}“ hinzugefügt.`);
}

/* ---------- Suche und Songs ---------- */
async function search() {
  say('Suche läuft …');
  const p = new URLSearchParams({ client_id: CLIENT_ID, format: 'json', limit: 50, search: $('#q').value, include: 'licenses', audioformat: 'mp32' });
  try {
    const data = await (await fetch('https://api.jamendo.com/v3.0/tracks/?' + p)).json();
    if (data.headers.status !== 'success') throw new Error(data.headers.error_message);
    results = data.results.map(t => ({
      id: 'j' + t.id, title: t.name, artist: t.artist_name, image: t.image || t.album_image,
      stream: t.audio, download: t.audiodownload_allowed ? t.audiodownload : '', license: t.license_ccurl
    }));
    render();
    if (!results.length) say('Nichts gefunden. Probiere einen anderen Begriff.');
  } catch (e) { say('Suche fehlgeschlagen: ' + (e.message || 'keine Verbindung')); }
}

const toData = blob => new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); });

async function download(s, button) {
  button.disabled = true; button.textContent = 'Lädt …';
  try {
    const res = await fetch(s.download);
    if (!res.ok) throw 0;
    const blob = await res.blob();
    let image = '';
    try { image = await toData(await (await fetch(s.image)).blob()); } catch {}
    const song = { id: s.id, title: s.title, artist: s.artist, license: s.license, image, blob };
    await save('songs', song); songs.push(song);
    button.textContent = 'Gespeichert';
  } catch {
    button.disabled = false; button.textContent = 'Speichern';
    say('Speichern fehlgeschlagen. Prüfe Internet und freien Speicher.');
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

/* ---------- Player ---------- */
function start(from, song) { queue = [...from]; pos = queue.indexOf(song); play(); }

function play() {
  const s = queue[pos];
  if (!s) return;
  if (url) URL.revokeObjectURL(url);
  url = s.blob ? URL.createObjectURL(s.blob) : null;
  audio.src = url || s.stream;
  audio.play().catch(() => say('Wiedergabe nicht möglich. Tippe auf ▶.'));
  $('#title').textContent = s.title; $('#artist').textContent = s.artist;
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: s.title, artist: s.artist, artwork: s.image ? [{ src: s.image }] : [] });
}

function step(d) {
  if (!queue.length) return;
  if (shuffle && queue.length > 1) { let n; do n = Math.floor(Math.random() * queue.length); while (n === pos); pos = n; }
  else pos = (pos + d + queue.length) % queue.length;
  play();
}

function skip(seconds) {
  if (audio.duration) audio.currentTime = Math.min(audio.duration, Math.max(0, audio.currentTime + seconds));
}
[[-10, '−10 s', 1], [10, '+10 s', 5]].forEach(([sec, label, col]) => {
  const b = el('button', label, () => skip(sec));
  b.style.cssText = `grid-area:3/${col};font-size:.7rem;font-weight:700;white-space:nowrap`;
  $('#controls').append(b);
});

$('#play').onclick = () => { if (!queue.length) { if (songs.length) start(songs, songs[0]); } else audio.paused ? audio.play() : audio.pause(); };
$('#next').onclick = () => step(1);
$('#prev').onclick = () => audio.currentTime > 3 ? audio.currentTime = 0 : step(-1);
$('#shuffle').onclick = e => e.target.classList.toggle('on', shuffle = !shuffle);
$('#repeat').onclick = e => e.target.classList.toggle('on', repeat = !repeat);
audio.onplay = audio.onpause = () => { document.body.classList.toggle('playing', !audio.paused); $('#play').textContent = audio.paused ? '▶' : '⏸'; };
audio.ontimeupdate = () => $('#seek').value = audio.currentTime / audio.duration * 1000 || 0;
audio.onended = () => { if (repeat || shuffle || pos < queue.length - 1) repeat ? play() : step(1); };
$('#seek').oninput = e => { if (audio.duration) audio.currentTime = e.target.value / 1000 * audio.duration; };
if ('mediaSession' in navigator) {
  const m = navigator.mediaSession;
  m.setActionHandler('play', () => audio.play()); m.setActionHandler('pause', () => audio.pause());
  m.setActionHandler('nexttrack', () => step(1)); m.setActionHandler('previoustrack', () => step(-1));
}
document.querySelectorAll('nav button').forEach(b => b.onclick = () => { tab = b.dataset.tab; openList = null; $('#q').value = ''; render(); });
$('#searchForm').onsubmit = e => { e.preventDefault(); tab === 'search' ? search() : render(); };
$('#q').oninput = () => { if (tab === 'library') render(); };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
init().catch(() => say('Speicher nicht verfügbar. Nutze keinen privaten Modus.'));
