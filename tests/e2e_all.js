// Samples, PaperFlow, Masks and Bancada Analysis on one Lab page, with no signal and
// with changes on both sides.
//   REPOS=/folder/with/the/repositories PY=python3 node tests/e2e_all.js [folder for screenshots]
const {chromium, devices} = require('playwright'), {spawn} = require('child_process'), http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..'), shots = process.argv[2];
const types = {html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', json: 'application/json', png: 'image/png'};
let hosting = true;
const web = http.createServer((q, r) => {
  let p = path.join(root, decodeURI(q.url.split('?')[0]).replace(/^\/lab/, '')); if (p.endsWith('/')) p += 'index.html';
  if (!hosting || !fs.existsSync(p)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, {'Content-Type': types[p.split('.').pop()] || 'application/octet-stream'}); fs.createReadStream(p).pipe(r);
}).listen(0);
const mac = spawn(process.env.PY || 'python3', [path.join(__dirname, 'mac_all.py')], {env: process.env, stdio: ['pipe', 'pipe', 'inherit']});
const lines = []; let wait = null, buf = '';
mac.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); if (wait) { wait(); wait = null; } } });
const next = async () => { while (!lines.length) await new Promise(r => { wait = r; }); return lines.shift(); };
const M = async code => { mac.stdin.write(code.replace(/\n/g, ' ') + '\n'); const a = await next(); if (a.e) throw new Error(code + ' -> ' + a.e); return a.r; };
let n = 0; const ok = (c, t) => { n++; if (!c) throw new Error('FAILED: ' + t); console.log('ok', t); };
(async () => {
  const info = await next(), sent = await M('sync_all()');
  ok(sent === true, 'the computer sends the four programs ' + (sent === true ? '' : sent));
  ok(await M('sync_new()') === true, 'and one that the page was not made for');
  const b = await chromium.launch(), ctx = await b.newContext({...devices['iPhone 14 Pro'], defaultBrowserType: undefined, timezoneId: 'Europe/Lisbon'});
  let net = true;
  await ctx.route('https://api.github.com/**', async r => {
    if (!net) return r.abort();
    const q = r.request(), cors = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'};
    if (q.method() === 'OPTIONS') return r.fulfill({status: 204, headers: cors});
    const a = await fetch(info.api + q.url().slice('https://api.github.com'.length), {method: q.method(), body: q.postData() || undefined});
    r.fulfill({status: a.status, body: Buffer.from(await a.arrayBuffer()), headers: cors});
  });
  const p = await ctx.newPage(), errors = []; p.on('dialog', d => { console.log('  dialog:', d.message()); errors.push(d.message()); d.accept(); });
  p.on('pageerror', e => { console.log('  error:', e.message); errors.push(e.message); });
  const base = `http://localhost:${web.address().port}/lab/`;
  await p.goto(base + info.link.split('/lab/')[1]); await p.click('#here');
  const shot = async f => shots && p.screenshot({path: path.join(shots, f + '.png')});
  const pause = ms => p.waitForTimeout(ms), act = async sel => { await p.locator(sel).first().click(); await pause(700); };
  const open = async h => { await p.goto(base + '#/' + h); await pause(700); }, text = () => p.locator('#main').innerText();
  const has = async (t, what) => { const x = await text(); ok(x.toLowerCase().includes(t.toLowerCase()), what + (x.toLowerCase().includes(t.toLowerCase()) ? '' : ': ' + x.slice(0, 300))); };
  await p.waitForSelector('text=Bancada Analysis', {timeout: 30000}); await shot('all-home');
  ok((await text()).trimEnd().split('\n').some(x => x === 'New Tool'), 'a new program is listed by its own name');
  await p.evaluate(() => navigator.serviceWorker.ready); await pause(2500);
  net = false; hosting = false; await ctx.setOffline(true); await p.reload();      // no signal from here

  await p.click('a.row:has-text("Samples")'); await p.waitForSelector('text=Quick note', {timeout: 40000}); await has('MS1', 'Samples opens with no signal'); await shot('samples');
  await p.fill('input[name=q]', 'MS2'); await p.keyboard.press('Enter'); await pause(600);
  ok(/q=MS2/.test(p.url()) && !(await text()).includes('MS1'), 'search'); await open('samples/'); await act('a:has-text("Quick note")');
  await p.fill('textarea[name=text]', 'no code in this one'); await act('button:has-text("Add to the log")');
  await has('No sample code was found', 'a note without a code is asked about'); ok(await p.inputValue('textarea[name=text]') === 'no code in this one', 'its text is kept');
  await p.fill('textarea[name=text]', 'MS1 L2 exposed, 110'); await act('button:has-text("Add to the log")'); await has('L2 exposed', 'and goes to the log with the code');
  await has('TMR 80 %', 'results of Bancada in the log'); await act('.seg a:has-text("Plots")');
  ok((await p.locator('#main img').first().getAttribute('src') || '').startsWith('blob:'), 'a plot never opened before shows with no signal');
  await act('.seg a:has-text("Overview")'); await p.fill('input[name=next]', 'mill 200 s'); await p.selectOption('select[name=status]', 'process'); await act('button:has-text("Save")');
  const jpg = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 300; c.height = 200; c.getContext('2d').fillStyle = '#08c'; c.getContext('2d').fillRect(0, 0, 300, 200); return c.toDataURL('image/png').split(',')[1]; });
  await p.locator('input[type=file]').setInputFiles({name: 'w.png', mimeType: 'image/png', buffer: Buffer.from(jpg, 'base64')}); await pause(1200);
  ok(await p.locator('#main img[src^="blob:"]').count() === 2, 'photo beside the plot'); await shot('samples-photo');

  await open(''); await p.click('a.row:has-text("PaperFlow")'); await p.waitForSelector('text=In progress', {timeout: 40000, state: 'attached'}); await has('Pillars at 300 K', 'PaperFlow opens with no signal'); await shot('paper-list');
  await act('a.row:has-text("Pillars")'); for (const [t, w] of [['3-Point', 'Value'], ['Logic', 'Cause'], ['Slides', 'Add slide'], ['Paper', 'Preview'], ['Figures', 'Fig. 1'], ['Review', '']]) { await act(`.seg a:text-is("${t}")`); await has(w, 'tab ' + t); if (t === 'Paper') { ok(await p.locator('.paper img[alt="T_c"]').count() === 1, 'formula drawn'); await shot('paper'); } if (t === 'Figures') ok((await p.locator('#main img').first().getAttribute('src') || '').startsWith('blob:'), 'figure shown'); }
  await act('.seg a:text-is("3-Point")'); await act('a.row:has-text("A. Value")'); await p.fill('textarea[name=value]', 'Largest TMR'); ok(await p.locator('[data-count]').innerText() === '11', 'counts characters'); await act('button:has-text("Save")'); await has('Largest TMR', 'text saved, and back on its tab');
  await act('.seg a:text-is("Status")'); const field = async (f, v) => { await open('paperflow/edit?id=pillars&f=' + f); await p.fill('[name=value]', v); await act('button:has-text("Save")'); };
  await field('meta.working_title', 'Pillars, from the phone'); await field('meta.deadline', '2027-03-31');
  await act('.seg a:text-is("Slides")'); await act('button:has-text("Add slide")'); await act('a.row:has-text("Slide title")'); await p.fill('[name=value]', 'Made offline'); await act('button:has-text("Save")');
  await open('paperflow/'); await act('a:has-text("New Paper")'); await p.fill('[name=title]', 'Second'); await act('button:has-text("Create")'); await has('Second', 'new paper');

  await open(''); await p.click('a.row:has-text("Bancada")'); await p.waitForSelector('text=Samples', {timeout: 40000}); await pause(800); await shot('bancada');
  await act('.seg a:has-text("Recent")'); await has('Most recent', 'Bancada, tabs'); await act('a.row'); ok(await p.locator('.bplot canvas').count() === 1, 'plot'); await pause(300); await shot('bancada-plot');
  const inked = () => p.evaluate(() => { const c = document.querySelector('.bplot canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) k++; return k; });
  ok(await inked() > 500, 'plot drawn'); await act('.seg a >> nth=1'); ok(/\?y=/.test(p.url()) && await inked() > 500, 'other way to plot it');
  await act('[data-act=in]'); await open('analysis/'); await act(`a.row >> nth=0`); ok(/#\/analysis\/s\//.test(p.url()), 'a sample'); await act('a.row >> nth=0'); ok(/#\/analysis\/m\/\d+$/.test(p.url()), 'and a measurement of it');
  ok(await p.locator('#main form').count() === 0, 'Bancada has nothing to change');

  await open(''); ok((await text()).includes('New Tool'), 'the new program is still listed with no signal');
  await p.click('a.row:has-text("Masks")'); await p.waitForSelector('text=Crossed ellipses', {timeout: 40000}); await act('a.row:has-text("Crossed")'); await pause(600);
  ok(await p.locator('#main img[src^="blob:"]').count() === 2, 'the whole mask and its element show with no signal'); await has('Element, close up', 'close up'); await has('No problem found', 'checks'); await shot('masks');
  await p.fill('textarea[name=text]', 'Written, dose 110'); await act('button:has-text("Add the note")'); await has('Written, dose 110', 'the note is there at once'); await p.evaluate(() => scrollTo(0, 700)); await shot('masks-note');
  await open('newtool/'); await p.waitForSelector('text=Crossed ellipses', {timeout: 20000}); ok(true, 'the new program opens');

  // meanwhile on the computer
  await M(`st.update("samples", s1, next="anneal", location="box 3")`); await M(`change(lambda q: q["meta"].update(working_title="Pillars, from the Mac", journal="APL"))`);
  await p.reload(); await p.waitForSelector('#bar:not([hidden])'); const waiting = await p.locator('#bar').innerText(); ok(/10 entries saved/.test(waiting), waiting);
  net = true; await ctx.setOffline(false); await pause(4000); const r = await M('sync_all()'); ok(r === true, 'the computer takes them ' + (r === true ? '' : r));
  ok(!(await M('any(x.refused() for x in ALL)')), 'none refused');
  ok(await M('[(s["status"], s["next"], s["location"], s["conflicts"][0]["phone"]) for s in [st.sample(s1)]] == [("process", "anneal", "box 3", "mill 200 s")]'), 'sample: status taken, next step on both sides kept twice');
  ok(await M('any("L2 exposed" in r["text"] for r in st.all("log")) and len(st.files(s1)) == 2'), 'note and photo arrived');
  ok(await M('[(q["meta"]["journal"], q["meta"]["deadline"], q["meta"]["working_title"], q["three_point"]["value"], q["slides"][-1]["title"], q["phone_versions"][0]["text"]) for q in [read()]] == [("APL", "2027-03-31", "Pillars, from the Mac", "Largest TMR", "Made offline", "Pillars, from the phone")]'), 'paper: everything there, the title on both sides kept twice');
  ok(await M('ms.load(mask)["notes"].endswith(": Written, dose 110")'), 'the note is in the mask on the computer');
  ok(await M('len(LIB.scan())') === 2, 'the new paper'); ok(await M('len(lib.rows())') === info.n, 'Bancada as it was');
  ok(!(await M('any(w in x for w in (b"MS1", b"Pillars", b"SQLite", b"def ") for k, x in repo.blobs.items() if k not in repo.files().values() or not repo.files().get("README.md") == k)')), 'nothing readable on GitHub');
  await p.evaluate(() => labSync()); await pause(3000);
  await open('samples/sample?id=' + info.s1); await has('was changed on the computer and on the iPhone', 'the phone shows both next steps'); await shot('samples-both'); await act('button:has-text("iPhone: mill 200 s")');
  await open('paperflow/paper?id=pillars'); await has('Pillars, from the phone', 'and both titles'); await shot('paper-both'); await act('button:has-text("Keep the iPhone")');
  await pause(2500); ok(await M('sync_all()') === true, 'sent'); ok(await M('(st.sample(s1)["next"], st.sample(s1)["conflicts"], read()["meta"]["working_title"], read()["phone_versions"]) == ("mill 200 s", [], "Pillars, from the phone", [])'), 'choosing on the phone settles both');
  await p.evaluate(() => labSync()); await pause(2500); ok(await p.locator('#bar').isHidden(), 'nothing left waiting'); ok(!errors.length, 'no errors on the page ' + errors);
  console.log(n, 'checks passed'); await b.close(); mac.kill(); web.close(); process.exit(0);
})().catch(e => { console.error(e); mac.kill(); process.exit(1); });
