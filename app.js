'use strict';
(() => {      // private names: pyodide has globals of its own, such as API
// Lab: the lab programs on the iPhone, with the computer off.
//
// This page holds no data. It reads an encrypted snapshot of each program
// from a private GitHub repository, keeps it on the phone, and draws the
// program's own pages with engine.py. What is typed here is stored on the
// phone first and sent when there is signal; the computer applies it and
// says so in its next snapshot, and only then is it removed from the phone.

const API = 'https://api.github.com';
const REPO = 'dbcgoncalves/lab-data';     // a code for another one is refused
const NAMES = {runsheet: 'Runsheet', samples: 'Samples', paperflow: 'PaperFlow', masks: 'Masks',
  analysis: 'Bancada Analysis'};      // the order on the first page; a newer program says its own name
const nameOf = app => NAMES[app] || (S.snaps[app] || {}).name || app;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

// ------------------------------------------------------------- phone storage
const db = new Promise((ok, no) => {
  const r = indexedDB.open('lab', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('ops', {keyPath: 'id'}); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
async function tx(store, mode, fn) {
  const t = (await db).transaction(store, mode), req = fn(t.objectStore(store));
  return new Promise((ok, no) => {
    t.oncomplete = () => ok(req && req.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}
const get = k => tx('kv', 'readonly', s => s.get(k));
const put = (k, v) => tx('kv', 'readwrite', s => s.put(v, k));
const del = k => tx('kv', 'readwrite', s => s.delete(k));
const allOps = async app => (await tx('ops', 'readonly', s => s.getAll()))
  .filter(o => !app || o.app === app).sort((a, b) => a.name < b.name ? -1 : 1);
const putOp = o => tx('ops', 'readwrite', s => s.put(o));
const delOp = id => tx('ops', 'readwrite', s => s.delete(id));

// ---------------------------------------------------------------- encryption
const enc = new TextEncoder(), dec = new TextDecoder();
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
  return btoa(s);
}
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
let cfg = null, key = null;
async function useConfig(c) {
  key = await crypto.subtle.importKey('raw', unb64(c.k), 'AES-GCM', false, ['encrypt', 'decrypt']);
  cfg = c;
}
async function seal(path, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const out = new Uint8Array(await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: enc.encode(path)}, key, bytes));
  const all = new Uint8Array(12 + out.length);
  all.set(iv); all.set(out, 12);
  return all;
}
const unseal = async (path, blob) => new Uint8Array(await crypto.subtle.decrypt(
  {name: 'AES-GCM', iv: blob.subarray(0, 12), additionalData: enc.encode(path)}, key, blob.subarray(12)));
const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
const zip = t => pipe(enc.encode(t), new CompressionStream('gzip'));
const unzip = async b => dec.decode(await pipe(b, new DecompressionStream('gzip')));
function readCode(text) {
  try {
    const c = JSON.parse(dec.decode(unb64(text.trim().split('#c=').pop())));
    return c.r === REPO && c.t && unb64(c.k).length === 32 ? c : null;
  } catch (e) { return null; }
}

// -------------------------------------------------------------------- GitHub
class Problem extends Error {}
async function hub(method, path, body, raw) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 60000);
  let r;
  try {
    r = await fetch(`${API}/repos/${cfg.r}${path}`, {method, cache: 'no-store', signal: ctl.signal,
      headers: {Authorization: 'Bearer ' + cfg.t, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json'},
      body: body && JSON.stringify(body)});
    if (r.ok) return raw ? new Uint8Array(await r.arrayBuffer()) : await r.json();
  } catch (e) { throw new Error('no signal'); } finally { clearTimeout(timer); }
  if (r.status === 401) throw new Problem('The GitHub key is no longer valid. On the computer, disconnect and connect again, then scan the new code.');
  if (r.status === 403) throw new Problem('GitHub refused the key, or asks to wait a little.');
  if (r.status === 404) throw new Problem('GitHub does not find the data with this key.');
  const e = new Error('GitHub answered ' + r.status);
  e.status = r.status;
  throw e;
}

// ---------------------------------------------------------------------- sync
const S = {files: {}, snaps: {}, blobs: {}, busy: false, again: false, note: '', problem: '', opened: {}};
let syncSoon = 0;
function kick(ms) { clearTimeout(syncSoon); syncSoon = setTimeout(sync, ms || 0); }

async function sync() {
  if (!cfg) return;
  if (S.busy) { S.again = true; return; }
  S.busy = true;
  try {
    let head;
    try { head = (await hub('GET', '/git/ref/heads/main')).object.sha; }
    catch (e) { if (e.status === 409) throw new Problem('The computer has not sent anything yet.'); throw e; }
    const tree = await hub('GET', `/git/trees/${head}?recursive=1`);
    const files = {}, sizes = {};
    for (const f of tree.tree) if (f.type === 'blob') { files[f.path] = f.sha; sizes[f.path] = f.size || 0; }
    S.files = files;
    await put('files', files);
    const bad = [];
    let states = 0;
    for (const path of Object.keys(files)) {
      const m = path.match(/^state\/(\w+)\.bin$/);
      if (!m) continue;
      const app = m[1];
      states++;
      if (!S.snaps[app] || S.snaps[app].sha !== files[path]) {
        const blob = await hub('GET', '/git/blobs/' + files[path], null, true);
        let text;       // one damaged file must not stop the other programs
        try { text = await unzip(await unseal(path, blob)); } catch (e) { bad.push(app); continue; }
        await newSnapshot(app, files[path], text);
      }
    }
    if (bad.length && bad.length === states) throw new Problem('The data was written with another key. Scan the code on the computer again.');
    // entries: sent once, and again if the repository lost one
    for (const op of await allOps()) {
      const path = `inbox/${op.app}/${op.name}.bin`;
      if (files[path]) { if (!op.sent) await putOp({...op, sent: true}); continue; }
      const body = {message: 'Entry', branch: 'main', content: b64(await seal(path, await zip(JSON.stringify(op.entry))))};
      for (let n = 0; ; n++) {
        try { await hub('PUT', '/contents/' + path, body); break; }
        catch (e) {
          if (e.status === 422) break;                    // already there
          if (e.status !== 409 || n > 4) throw e;         // another writer: try again
          await new Promise(r => setTimeout(r, 400 * (n + 1)));
        }
      }
      await putOp({...op, sent: true});
    }
    S.problem = bad.length ? `The data of ${bad.map(nameOf).join(', ')} on GitHub cannot be read. Open the program on the computer to send it again.` : '';
    S.offline = false;
    pictures(files, sizes);
  } catch (e) {
    S.offline = !(e instanceof Problem);
    S.problem = e instanceof Problem ? e.message : e.name === 'OperationError' ?
      'The data was written with another key. Scan the code on the computer again.' : '';
  }
  S.busy = false;
  await showBar();
  if (location.hash.length < 3) route();
  if (S.again) { S.again = false; kick(200); }
}

// pictures are fetched ahead, so that they are there with no signal
const AHEAD = 40e6;
let fetching = false;
async function pictures(files, sizes) {
  if (fetching) return;
  fetching = true;
  try {
    const have = new Set((await tx('kv', 'readonly', s => s.getAllKeys())).filter(k => k.startsWith('blob:')));
    for (const k of have) if (!files[k.slice(5)]) await del(k);
    let room = AHEAD;
    for (const path of Object.keys(files)) {
      if (!path.startsWith('files/')) continue;
      room -= sizes[path];
      if (room < 0) break;
      if (!have.has('blob:' + path)) await put('blob:' + path, await unseal(path, await hub('GET', '/git/blobs/' + files[path], null, true)));
    }
  } catch (e) { /* the next sync goes on */ }
  fetching = false;
}

async function newSnapshot(app, sha, text) {
  const snap = JSON.parse(text), done = new Set(snap.applied), refused = new Set(snap.refused || []);
  await put('snap:' + app, text);
  const meta = {sha, made: snap.made, name: String(snap.name || '')};
  await put('meta:' + app, meta);
  for (const op of await allOps(app)) if (done.has(op.id)) await delOp(op.id);
  S.snaps[app] = meta;
  S.refused = S.refused || {};
  S.refused[app] = refused.size;
  if (S.opened[app]) { S.opened[app] = 'old'; refreshIfIdle(); }
}

// -------------------------------------------------------------------- engine
let py = null;
const sqlDbs = [];
window.labOpen = b => sqlDbs.push(new SQL.Database(b ? unb64(b) : undefined)) - 1;
window.labClose = i => { sqlDbs[i].close(); sqlDbs[i] = null; };
window.labQuery = (i, sql, args) => {
  let st;
  try {
    st = sqlDbs[i].prepare(sql, JSON.parse(args));
    const rows = [], cols = [];
    while (st.step()) rows.push(st.get());
    cols.push(...st.getColumnNames());
    return JSON.stringify({rows, cols, changed: sqlDbs[i].getRowsModified()});
  } catch (e) { return JSON.stringify({error: String(e.message || e)}); }
  finally { if (st) st.free(); }
};
let SQL = null, engineLoad = null;
function engine() {
  return engineLoad = engineLoad || (async () => {
    await new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = 'vendor/pyodide.js'; s.onload = ok; s.onerror = () => no(new Error('The page is not complete on this phone yet. Open it once with internet.'));
      document.head.append(s);
    });
    const [p, sql, code] = await Promise.all([
      loadPyodide({indexURL: new URL('vendor/', location.href.split('#')[0]).href}),
      initSqlJs({locateFile: f => 'vendor/' + f}),
      fetch('engine.py').then(r => r.text())]);
    SQL = sql;
    p.FS.mkdirTree('/engine');
    p.FS.writeFile('/engine/engine.py', code);
    p.runPython('import sys; sys.path.insert(0, "/engine")');
    py = p.pyimport('engine');
    return py;
  })().catch(e => { engineLoad = null; throw e; });
}
async function openProgram(app) {
  if (S.opened[app] && S.opened[app] !== 'old') return true;
  const text = await get('snap:' + app);
  if (!text) return false;
  await engine();
  const done = new Set(JSON.parse(text).applied), ops = [];
  for (const o of await allOps(app)) if (done.has(o.id)) await delOp(o.id); else ops.push(o.entry);
  const res = JSON.parse(py.boot(app, text, JSON.stringify(ops)));
  S.opened[app] = {css: res.css, failed: res.failed};
  return true;
}

// --------------------------------------------------------------------- pages
let current = '', drawn = 0;
const scrolls = {};
const ranScripts = new Set();
function dirty() {
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return true;
  return [...document.querySelectorAll('#main input:not([type=hidden]):not([type=file]), #main textarea')]
    .some(e => e.type === 'checkbox' || e.type === 'radio' ? e.checked !== e.defaultChecked : e.value !== e.defaultValue);
}
let answer = false;     // the page is an answer to an entry that was not saved: keep it
function refreshIfIdle() { if (!answer && !dirty()) route(true); }

async function route(keep) {
  const turn = ++drawn;
  if (location.hash.startsWith('#c=')) return;
  const m = location.hash.match(/^#\/(\w+)\/?([^?]*)(?:\?(.*))?$/);
  if (!cfg) return pageConnect();
  if (!m) return pageHome();
  const [, app, path, qs] = m;
  try {
    if (!S.opened[app]) { $('main').innerHTML = '<div class="wait">Opening…</div>'; $('top').innerHTML = ''; await new Promise(r => setTimeout(r, 30)); }
    if (!await openProgram(app)) return pageHome();
    if (turn !== drawn) return;
    const page = JSON.parse(py.render(app, decodeURIComponent(path), JSON.stringify(Object.fromEntries(new URLSearchParams(qs || '')))));
    show(app, page, keep);
  } catch (e) {
    $('top').innerHTML = '<a class="back" href="#/">‹ Lab</a>';
    $('main').innerHTML = `<h1>${esc(nameOf(app))}</h1><div class="card">This page could not be shown.<br><span class="small muted">${esc(String(e.message || e).slice(-400))}</span></div>`;
  }
  showBar();
}
function show(app, page, keep) {
  const old = scrolls[location.hash] || 0;
  current = app;
  const head = document.createElement('template');
  head.innerHTML = page.head || '';
  $('program').textContent = [...head.content.querySelectorAll('style')].map(s => s.textContent).join('\n');
  const sub = /^#\/\w+\/?$/.test(location.hash);
  $('top').innerHTML = sub ? '<a class="back" href="#/">‹ Lab</a>' : '<a class="back" href="#" data-back>‹ Back</a>';
  const y = keep ? scrollY : old;
  answer = false;
  const {content, scripts} = clean(page.body);
  $('main').innerHTML = `<h1>${esc(page.title)}</h1>`;
  $('main').append(content);
  document.title = page.title;
  // a script in the head of a page adds listeners to the document: once only
  for (const s of head.content.querySelectorAll('script')) if (!s.src && !ranScripts.has(s.textContent)) { ranScripts.add(s.textContent); runScript(s.textContent); }
  for (const s of scripts) runScript(s);
  $('main').querySelectorAll('textarea').forEach(t => {
    const fit = () => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 4 + 'px'; };
    t.addEventListener('input', fit); fit();
    const c = $('main').querySelector('[data-count]'), lim = +t.dataset.limit;
    if (!c || !lim) return;
    const count = () => { const n = t.value.trim().length; c.textContent = n; c.style.color = n > lim ? 'var(--red)' : ''; };
    t.addEventListener('input', count); count();
  });
  $('main').querySelectorAll('img[src]').forEach(e => { if (isFile(e.getAttribute('src'))) picture(app, e, 'src'); });
  scrollTo(0, y);
}
// The rules in index.html let no script inside a page run, so that a text
// with HTML in it (a paper or a file from somebody else) can do nothing.
// Only scripts that are in the program's own code are run, from here.
function runScript(text) { if (py.trusted(current, text)) (0, eval)(text); }
function clean(html) {
  const t = document.createElement('template'), scripts = [];
  t.innerHTML = html;
  t.content.querySelectorAll('script').forEach(s => { if (/json/.test(s.type)) return; if (!s.src) scripts.push(s.textContent); s.remove(); });
  t.content.querySelectorAll('iframe, object, embed, base, meta, link').forEach(e => e.remove());
  t.content.querySelectorAll('*').forEach(e => {
    const on = e.getAttribute('onchange') || '';        // programs before 23/12/2026
    const to = on.match(/^location='(step\?[^'"]*)'\+this\.value$/), photo = on.match(/^(rsPhoto|sPhoto)\(this\)$/);
    if (to) e.addEventListener('change', () => go(to[1] + e.value));
    if (photo) e.addEventListener('change', () => window[photo[1]](e));
    for (const a of [...e.attributes]) if (/^on/i.test(a.name)) e.removeAttribute(a.name);
  });
  return {content: t.content, scripts};
}
Object.defineProperty(window, 'labGo', {set: go});
// links inside a page are relative to its address, as in a browser
function rel(url) {
  const h = location.hash.match(/^#\/\w+\/([^?]*)(\?.*)?$/);
  const u = new URL(url, 'http://lab/' + (h ? h[1] + (h[2] || '') : ''));
  return u.pathname.slice(1) + u.search;
}
const isFile = url => !/^[a-z]+:/i.test(url) && rel(url).startsWith('file/');
function go(url) {
  if (/^https?:|^mailto:/.test(url)) { window.open(url, '_blank', 'noopener'); return; }
  location.hash = '#/' + current + '/' + rel(url);
}
async function fileUrl(app, k) {
  const f = JSON.parse(py.file(app, k));
  let bytes = f.b64 && unb64(f.b64);
  if (!bytes && f.blob) {
    const path = `files/${app}/${f.blob}.bin`;
    bytes = await get('blob:' + path);
    if (!bytes && S.files[path]) {
      bytes = await unseal(path, await hub('GET', '/git/blobs/' + S.files[path], null, true));
      await put('blob:' + path, bytes);
    }
  }
  if (!bytes) return null;
  const png = bytes[0] === 0x89, svg = bytes[0] === 0x3c;
  return URL.createObjectURL(new Blob([bytes], {type: png ? 'image/png' : svg ? 'image/svg+xml' : bytes[0] === 0x25 ? 'application/pdf' : 'image/jpeg'}));
}
async function picture(app, e, attr) {
  const k = decodeURIComponent(rel(e.getAttribute(attr)).slice(5));
  e.removeAttribute(attr);
  try { const u = await fileUrl(app, k); if (u) e.setAttribute(attr, u); else e.alt = 'On the computer only'; } catch (x) { e.alt = 'Needs signal'; }
}

// -------------------------------------------------------------- what is typed
const rnd = () => [...crypto.getRandomValues(new Uint8Array(10))].map(x => x.toString(16).padStart(2, '0')).join('');
let saving = Promise.resolve();
function submit(form) {
  const data = {};
  for (const [k, v] of new FormData(form)) if (typeof v === 'string') data[k] = v.replace(/\r\n?/g, '\n');
  const action = form.getAttribute('action') || '';
  if ((form.getAttribute('method') || 'get').toLowerCase() === 'get') { go((action || '.').split('?')[0] + '?' + new URLSearchParams(data)); return; }
  const path = rel(action).split('?')[0];
  form.querySelectorAll('button').forEach(b => { b.disabled = true; });
  saving = saving.then(() => save(current, path, data)).catch(e => {
    form.querySelectorAll('button').forEach(b => { b.disabled = false; });
    alert('This was NOT saved: ' + (e.message || e));
  });
}
async function save(app, path, data) {
  // also when newer data has arrived: the entry has to say what was on the
  // screen when it was typed. The new data is opened right after it.
  if (!S.opened[app]) await openProgram(app);
  const at = Date.now(), id = rnd();
  const res = JSON.parse(py.act(app, path, JSON.stringify(data), id, at / 1000));
  if (res.page) { scrolls[location.hash] = 0; show(app, res.page); answer = true; return; }
  if (!res.op) { route(true); throw new Error(res.why || 'refused'); }
  try { await putOp({id, app, name: String(at).padStart(14, '0') + '-' + id, entry: res.op, sent: false}); }
  catch (e) { S.opened[app] = 'old'; throw new Error('the iPhone has no room left'); }
  const to = '#/' + app + '/' + (res.go || '');
  if (res.go && location.hash !== to) location.hash = to; else route(true);
  showBar();
  kick(300);
}
document.addEventListener('submit', e => {      // before the page's own scripts
  const q = e.target.dataset.confirm;
  if (q && !confirm(q)) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
window.addEventListener('submit', e => {        // after them
  if (e.defaultPrevented) return;
  e.preventDefault();
  if (current && location.hash.startsWith('#/')) submit(e.target);
});
HTMLFormElement.prototype.submit = function () { submit(this); };
document.addEventListener('click', async e => {
  const a = e.target.closest('a[href]');
  if (!a || e.defaultPrevented) return;
  const h = a.getAttribute('href');
  if (a.hasAttribute('data-back')) { e.preventDefault(); history.length > 1 ? history.back() : (location.hash = '#/'); return; }
  if (h.startsWith('#')) return;
  e.preventDefault();
  if (isFile(h)) {
    const img = a.querySelector('img');
    const u = img && img.src || await fileUrl(current, decodeURIComponent(rel(h).slice(5))).catch(() => null);
    if (u) {
      $('main').insertAdjacentHTML('beforeend', `<div style="position:fixed;inset:0;z-index:20;background:#000;display:flex;align-items:center"><img src="${esc(u)}" style="width:100%;max-height:100%;object-fit:contain"></div>`);
      const shown = $('main').lastElementChild;
      shown.onclick = () => shown.remove();
    }
    return;
  }
  go(h);
});
addEventListener('scroll', () => { scrolls[location.hash] = scrollY; }, {passive: true});

// ------------------------------------------------------------ home and status
const when = t => {
  const d = new Date(t * 1000), day = d.toDateString() === new Date().toDateString();
  return (day ? 'today' : d.toLocaleDateString('en-GB', {day: 'numeric', month: 'short'})) + ' at ' + d.toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'});
};
async function showBar() {
  const ops = await allOps(), n = ops.filter(o => !o.sent).length, m = ops.length - n;
  const things = k => `${k} ${k === 1 ? 'entry' : 'entries'}`;
  let t = '';
  const bad = Object.values(S.opened).reduce((x, o) => x + (o.failed ? Object.keys(o.failed).length : 0), 0);
  if (S.problem) t = `<b>${esc(S.problem)}</b>`;
  else if (n) t = `<b>${things(n)}</b> saved on this iPhone, ${S.offline || !navigator.onLine ? 'waiting for signal' : 'sending'}`;
  else if (m) t = `<b>${things(m)}</b> sent, waiting for the computer`;
  else if (S.offline || !navigator.onLine) t = 'No signal. You can keep working.';
  if (bad) t += `<br>${things(bad)} could not be shown here; the computer will list ${bad === 1 ? 'it' : 'them'}.`;
  $('bar').hidden = !t;
  $('bar').innerHTML = t;
}
async function pageHome() {
  current = '';
  $('program').textContent = '';
  $('top').innerHTML = '';
  document.title = 'Lab';
  const place = a => (Object.keys(NAMES).indexOf(a) + 100) % 100;       // one that is not in the list goes last
  const apps = Object.keys(S.snaps).sort((a, b) => place(a) - place(b));
  $('main').innerHTML = '<h1>Lab</h1>' + (apps.length ? '<div class="group">' + apps.map(a =>
    `<a class="row" href="#/${a}/"><div class="grow">${esc(nameOf(a))}<div class="sub">From the computer, ${when(S.snaps[a].made)}</div></div><span class="chev">›</span></a>`).join('') + '</div>' :
    `<div class="card muted">${S.busy ? 'Getting your data…' : 'Nothing here yet. Open the program on the computer and leave it open for a minute.'}</div>`) +
    '<div class="btns"><button class="btn" id="now">Sync now</button><button class="btn danger" id="out">Disconnect</button></div>';
  $('now').onclick = () => { $('now').disabled = true; sync().then(() => pageHome()); };
  $('out').onclick = async () => {
    const n = (await allOps()).length;
    if (!confirm(n ? `${n} entries have not reached the computer and would be LOST. Disconnect and erase the data on this iPhone?` : 'Erase the lab data on this iPhone and disconnect it?')) return;
    (await db).close();
    indexedDB.deleteDatabase('lab');
    history.replaceState(null, '', location.pathname);
    location.reload();
  };
}
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
function pageConnect(msg) {
  $('top').innerHTML = '';
  $('main').innerHTML = `<h1>Lab</h1><div class="card">Connect this iPhone: on the computer, open the program, then File, <b>iPhone Without This Computer</b>, and scan the code there with the Camera.</div>
<h2>Or paste the connection code</h2><div class="field"><input class="code" id="code" type="text" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
<div class="btns"><button class="btn primary" id="use">Connect</button></div><div class="hint">${esc(msg || '')}</div>`;
  $('use').onclick = async () => {
    const c = readCode($('code').value);
    if (!c) return pageConnect('This is not a connection code.');
    await connect(c);
    location.hash = '#/'; route(); sync();
  };
}
async function connect(c) {
  // with another key the computer cannot read what was sent before: send it again
  if (cfg && cfg.k !== c.k) for (const o of await allOps()) await putOp({...o, name: o.name + 'r', sent: false});
  await useConfig(c);
  await put('config', c);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
}
function pageInstall() {      // opened in Safari from the code
  $('top').innerHTML = '';
  $('main').innerHTML = `<h1>Lab</h1><div class="card"><b>Almost done.</b><br>Tap Share, then <b>Add to Home Screen</b>, and open Lab from there. Do it on this page: the connection goes along with it.</div>
<h2>If Lab asks for a code</h2><div class="card small">Copy it here, then paste it in Lab.</div>
<div class="btns"><button class="btn" id="copy">Copy the code</button><button class="btn" id="here">Use it here</button></div>`;
  $('copy').onclick = async () => { await navigator.clipboard.writeText(location.href); $('copy').textContent = 'Copied'; };
  $('here').onclick = async () => { await connect(readCode(location.hash)); await put('urlCode', location.hash); location.hash = '#/'; kick(50); };
}

// --------------------------------------------------------------------- start
async function start() {
  const saved = await get('config');
  if (saved) await useConfig(saved);
  if (location.hash.startsWith('#c=')) {
    const c = readCode(location.hash);
    if (c && standalone()) {
      // the icon carries the code it was made with: use it once, so that it
      // never replaces a newer connection
      if (await get('urlCode') !== location.hash) { await connect(c); await put('urlCode', location.hash); }
      history.replaceState(null, '', location.pathname + '#/');
    } else if (c) { pageInstall(); return; }
    else history.replaceState(null, '', location.pathname + '#/');
  }
  S.files = await get('files') || {};
  for (const k of await tx('kv', 'readonly', s => s.getAllKeys())) if (String(k).startsWith('meta:')) S.snaps[k.slice(5)] = await get(k);
  await route();
  sync().then(() => { if (Object.keys(S.snaps).length) engine().catch(() => {}); });
}
addEventListener('hashchange', () => { if (location.hash.startsWith('#c=')) location.reload(); else route(); });
addEventListener('online', () => kick(300));
addEventListener('offline', () => { S.offline = true; showBar(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(100); });
setInterval(() => { if (!document.hidden && cfg && navigator.onLine) sync(); }, 30000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
start().catch(e => { $('main').innerHTML = `<h1>Lab</h1><div class="card">${esc(e.message || e)}</div>`; });
window.labSync = sync;
})();
