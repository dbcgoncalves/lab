// The whole way: computer -> GitHub (a fake one) -> iPhone page -> back.
//   RUNSHEET=/path/to/runsheet PY=python3 node tests/e2e.js [folder for screenshots]
const {chromium, devices} = require('playwright'), {spawn} = require('child_process'), http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..'), shots = process.argv[2];
const types = {html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', json: 'application/json', png: 'image/png'};
let hosting = true;
const web = http.createServer((q, r) => {
  let p = path.join(root, decodeURI(q.url.split('?')[0]).replace(/^\/lab/, '')); if (p.endsWith('/')) p += 'index.html';
  if (!hosting || !fs.existsSync(p)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, {'Content-Type': types[p.split('.').pop()] || 'application/octet-stream'}); fs.createReadStream(p).pipe(r);
}).listen(0);
const mac = spawn(process.env.PY || 'python3', [path.join(__dirname, 'mac.py')], {env: process.env, stdio: ['pipe', 'pipe', 'inherit']});
const lines = []; let wait = null, buf = '';
mac.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); if (wait) { wait(); wait = null; } } });
const next = async () => { while (!lines.length) await new Promise(r => { wait = r; }); return lines.shift(); };
const M = async code => { mac.stdin.write(code.replace(/\n/g, ' ') + '\n'); const a = await next(); if (a.e) throw new Error(code + ' -> ' + a.e); return a.r; };
let n = 0; const ok = (c, t) => { n++; if (!c) throw new Error('FAILED: ' + t); console.log('ok', t); };
(async () => {
  const info = await next();
  ok(await M('sync.once(force=True)'), 'the computer sends its first state: ' + await M('sync.status or sync.error'));
  const b = await chromium.launch(), ctx = await b.newContext({...devices['iPhone 14 Pro'], defaultBrowserType: undefined, timezoneId: 'Europe/Lisbon'});
  let net = true;
  await ctx.route('https://api.github.com/**', async r => {
    if (!net) return r.abort();
    const q = r.request(), cors = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'};
    if (q.method() === 'OPTIONS') return r.fulfill({status: 204, headers: cors});
    const a = await fetch(info.api + q.url().slice('https://api.github.com'.length), {method: q.method(), body: q.postData() || undefined});
    r.fulfill({status: a.status, body: Buffer.from(await a.arrayBuffer()), headers: cors});
  });
  const p = await ctx.newPage(); p.on('dialog', d => { console.log('  dialog:', d.message()); d.accept(); });
  p.on('console', m => m.type() === 'error' && console.log('  console:', m.text())); p.on('pageerror', e => console.log('  error:', e.message));
  const base = `http://localhost:${web.address().port}/lab/`;
  await p.goto(base + info.link.split('/lab/')[1]);
  await p.click('#here');
  const shot = async f => shots && p.screenshot({path: path.join(shots, f + '.png')});
  const act = async (sel, scope) => { const h = p.url(); await p.locator(sel).first().click(); await p.waitForTimeout(900); };
  await p.waitForSelector('text=Runsheet', {timeout: 30000}); await shot('home');
  let t = Date.now(); await p.click('a.row:has-text("Runsheet")'); await p.waitForSelector('text=Live runs', {timeout: 30000}); console.log('  first open', Date.now() - t, 'ms');
  await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(1500);
  // no signal at all from here: not even the page itself
  net = false; hosting = false; await ctx.setOffline(true);
  t = Date.now(); await p.reload(); await p.waitForSelector('text=Live runs', {timeout: 30000}); ok(true, `opens with no signal (${Date.now() - t} ms)`);
  await p.click('text=Runsheets (drafts)'); await p.click('a.row:has-text("Example")'); await act('button:has-text("Start run")');
  await p.waitForSelector('text=Go to step 1'); ok(true, 'a draft can be started on the phone'); await shot('run');
  const s0 = info.steps[0], step = s => p.goto(base + `#/runsheet/step?id=${s}`).then(() => p.waitForTimeout(500));
  await act('a:has-text("Go to step 1")'); await act('button:has-text("Check in")');
  ok(await p.locator('.pill:has-text("In progress")').count(), 'check in with no signal');
  const name = await p.locator('input[name^="v:"]').first().getAttribute('name');
  await p.locator('input[name^="v:"]').first().fill('77'); await act('button:has-text("Save values")');
  ok(await p.locator('input[name^="v:"]').first().inputValue() === '77', 'value kept on the page');
  await p.locator('textarea[name=text]').fill('made in the cleanroom, 5 µm'); await act('button:has-text("Save"):right-of(select[name=kind])');
  await p.locator('form.edit input[name=value]').fill('3.3'); await p.locator('input[name=what]').fill('Sheet R'); await p.locator('select[name=control]').selectOption('-1'); await act('button:has-text("Add measurement")');
  const png = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 300; c.height = 200; c.getContext('2d').fillStyle = '#08c'; c.getContext('2d').fillRect(0, 0, 300, 200); return c.toDataURL('image/png').split(',')[1]; });
  await p.locator('input[type=file]').setInputFiles({name: 'wafer.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64')}); await p.waitForTimeout(1500);
  ok((await p.locator('.thumbs img').first().getAttribute('src') || '').startsWith('blob:'), 'photo shown with no signal');
  await p.evaluate(() => scrollTo(0, 0)); await shot('step');
  const waiting = await p.locator('#bar').innerText(); ok(/6 entries saved/.test(waiting), waiting);
  t = Date.now(); await p.reload(); await p.waitForSelector('.thumbs img[src^="blob:"]', {timeout: 30000});
  ok(await p.locator('input[name^="v:"]').first().inputValue() === '77', `everything still there after closing (${Date.now() - t} ms)`);
  // the computer changes the same value meanwhile, and adds a note
  await M(`st.start_run(run["id"])`); await M(`st.set_actual("${s0}", "A", {"${name.slice(2)}": "55"})`); await M(`st.add_note("${s0}", "from the computer")`);
  ok(await M('len(st.evidence("measurements", run["id"]))') === 0, 'nothing reached the computer yet');
  net = true; await ctx.setOffline(false); await p.waitForTimeout(3500);
  console.log('  bar:', await p.locator('#bar').innerText());
  await M('sync.once(force=True)'); ok(!(await M('sync.error')), 'computer takes the entries: ' + await M('sync.status'));
  const S = `st.get("steps", "${s0}")`;
  ok(await M(`${S}["status"]`) === 'in_progress', 'status arrived');
  ok(await M(`${S}["actual"]["A"]["${name.slice(2)}"]`) === '55', "the computer's value was not overwritten");
  ok(await M(`${S}["conflicts"][0]["phone"]`) === '77', "the phone's value is kept beside it");
  ok(await M(`"5 µm" in ${S}["notes"] and "from the computer" in ${S}["notes"]`), 'both notes are there');
  ok(await M(`[m["value"] for m in st.evidence("measurements", run["id"])] == [3.3]`), 'one measurement');
  ok(await M(`[st.file_path(a).stat().st_size > 100 for a in st.evidence("attachments", run["id"])] == [True]`), 'the photo');
  ok(await M('phone.changes') > 0, 'the window will redraw');
  ok(await M('sorted(p.split("/")[0] for p in repo.files())') + '' === 'README.md,files,state', 'inbox emptied');
  ok(!(await M('any(b"Example" in x or b"runsheet" in x or b"SQLite" in x for k,x in repo.blobs.items())')), 'nothing readable on GitHub');
  await p.evaluate(() => labSync()); await p.waitForTimeout(2500);
  ok(await p.locator('text=was changed on').count() === 1, 'the phone shows the conflict'); await p.evaluate(() => scrollTo(0, 0)); await p.locator('text=was changed on').scrollIntoViewIfNeeded(); await shot('conflict');
  await act('button:has-text("iPhone: 77")'); await p.waitForTimeout(2500); await M('sync.once(force=True)');
  ok(await M(`${S}["actual"]["A"]["${name.slice(2)}"]`) === '77' && !(await M(`${S}["conflicts"]`)).length, 'choosing on the phone settles it');
  // repeat a step and work on the new one, offline, then twice through the computer
  await p.evaluate(() => labSync()); await p.waitForTimeout(2000); net = false;
  await act('button:has-text("Check out")'); await step(s0); await act('button:has-text("Repeat this step")');
  const id = new URL(p.url().replace('#/', '')).searchParams.get('id'); ok(id && id !== s0, 'step repeated offline');
  await act('button:has-text("Check in")'); await p.locator('textarea[name=text]').fill('second time'); await act('button:has-text("Save"):right-of(select[name=kind])');
  net = true; await p.evaluate(() => labSync()); await p.waitForTimeout(3000); await M('sync.once(force=True)');
  ok(await M(`"second time" in st.get("steps", "${id}")["notes"]`), 'entries on the repeated step found it on the computer');
  // screen shows old data while newer arrives: the entry says what was on the screen
  await p.evaluate(() => labSync()); await p.waitForTimeout(2500); await p.goto(base + `#/runsheet/step?id=${id}`); await p.waitForTimeout(800);
  const nm = await p.locator('input[name^="v:"]').first().getAttribute('name'); await p.locator('input[name^="v:"]').first().fill('91');
  await M(`st.set_actual("${id}", "A", {"${nm.slice(2)}": "44"})`); await M('sync.once(force=True)'); await p.evaluate(() => labSync()); await p.waitForTimeout(1500);
  ok(await p.locator('input[name^="v:"]').first().inputValue() === '91', 'what is being typed is not wiped by new data');
  await act('button:has-text("Save values")'); await p.waitForTimeout(2500); await M('sync.once(force=True)');
  ok(await M(`st.get("steps", "${id}")["actual"]["A"]["${nm.slice(2)}"]`) === '44' && (await M(`len(st.get("steps", "${id}")["conflicts"])`)) === 1, 'late entry becomes a conflict, not an overwrite');
  // the run is archived while the phone is away
  await p.evaluate(() => labSync()); await p.waitForTimeout(2000); net = false;
  await p.locator('textarea[name=text]').fill('too late'); await act('button:has-text("Save"):right-of(select[name=kind])'); await M('st.finish_run(run["id"])');
  net = true; await p.evaluate(() => labSync()); await p.waitForTimeout(2500); await M('sync.once(force=True)');
  const ref = await M('[(r["text"], r["why"]) for r in sync.refused()]'); ok(ref.length === 1 && /too late/.test(ref[0][0]), 'kept as not applied: ' + ref);
  await p.evaluate(() => labSync()); await p.waitForTimeout(2000); ok(await p.locator('#bar').isHidden(), 'nothing left waiting');
  console.log(n, 'checks passed'); await b.close(); mac.kill(); web.close(); process.exit(0);
})().catch(e => { console.error(e); mac.kill(); process.exit(1); });
