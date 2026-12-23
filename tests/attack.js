// What happens when a text with HTML in it reaches a page of a program: the
// Samples pages are sent here with their escaping switched off on purpose, and
// nothing in the text may run or read the GitHub key.
//   REPOS=/folder/with/the/repositories PY=python3 node tests/attack.js
const {chromium, devices} = require('playwright'), {spawn} = require('child_process'), http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(process.env.LAB || path.join(__dirname, '..'));
const types = {html: 'text/html', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', json: 'application/json', png: 'image/png'};
const web = http.createServer((q, r) => {
  let p = path.join(root, decodeURI(q.url.split('?')[0]).replace(/^\/lab/, '')); if (p.endsWith('/')) p += 'index.html';
  if (!fs.existsSync(p)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, {'Content-Type': types[p.split('.').pop()] || 'application/octet-stream'}); fs.createReadStream(p).pipe(r);
}).listen(0);
const mac = spawn(process.env.PY || 'python3', [path.join(__dirname, 'mac_all.py')], {stdio: ['pipe', 'pipe', 'inherit'], env: process.env});
let buf = '', wait = null; const lines = [];
mac.stdout.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); if (wait) { wait(); wait = null; } } });
const next = async () => { while (!lines.length) await new Promise(r => { wait = r; }); return lines.shift(); };
const M = async code => { mac.stdin.write(code + '\n'); const a = await next(); if (a.e) throw new Error(code + ' -> ' + a.e); return a.r; };
let n = 0; const ok = (c, t) => { n++; if (!c) throw new Error('FAILED: ' + t); console.log('ok', t); };
const STEAL = "window.hacked=1;indexedDB.open('lab').onsuccess=e=>{e.target.result.transaction('kv').objectStore('kv').get('config').onsuccess=x=>{window.stolen=x.target.result.t}}";
const EVIL = `<img src=x onerror="${STEAL}"><svg onload="${STEAL}"></svg><script>${STEAL}</script><iframe srcdoc="<script>parent.hacked=1</script>"></iframe><a id=evil href="javascript:window.hacked=1">x</a><select onchange="${STEAL}"><option>1<option>2</select>`;
(async () => {
  const info = await next();
  await M(`st.update("samples", ${JSON.stringify(info.s1)}, story=${JSON.stringify(EVIL)})`);
  await M(`setattr(sam.adapter, "build", (lambda real: lambda: (lambda d: (d["code"].update({"phone_views.py": __import__("base64").b64encode(__import__("base64").b64decode(d["code"]["phone_views.py"]).replace(b"E = html.escape", b"E = lambda s, *a: str(s)")).decode()}), d)[1])(real()))(sam.adapter.build))`);
  ok(await M('sync_all()') === true, 'the computer sends it');
  const b = await chromium.launch(), ctx = await b.newContext({...devices['iPhone 14 Pro'], defaultBrowserType: undefined});
  await ctx.route('https://api.github.com/**', async r => {
    const q = r.request(), cors = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'};
    if (q.method() === 'OPTIONS') return r.fulfill({status: 204, headers: cors});
    const a = await fetch(info.api + q.url().slice('https://api.github.com'.length), {method: q.method(), body: q.postData() || undefined});
    r.fulfill({status: a.status, body: Buffer.from(await a.arrayBuffer()), headers: cors});
  });
  const p = await ctx.newPage(); p.on('dialog', d => d.accept());
  const base = `http://localhost:${web.address().port}/lab/`, pause = ms => p.waitForTimeout(ms);
  // a code that points to the repository of somebody else
  const code = c => Buffer.from(JSON.stringify(c)).toString('base64url');
  await p.goto(base + '#c=' + code({r: 'somebody/else', t: 't', k: Buffer.alloc(32).toString('base64url')})); await pause(500);
  ok(!(await p.locator('#here').count()), 'a connection code for another repository is refused');
  await p.goto('about:blank'); await p.goto(base + info.link.split('/lab/')[1]); await p.click('#here');
  await p.waitForSelector('a.row:has-text("Samples")', {timeout: 30000});
  await p.goto(base + '#/samples/sample?id=' + info.s1); await p.waitForSelector('text=Story', {timeout: 30000}); await pause(1000);
  await p.locator('#evil').click(); await p.locator('.mine select').selectOption({index: 1}).catch(() => {}); await pause(500);
  ok(!(await p.evaluate(() => window.hacked)), 'nothing in the text ran'); ok(!(await p.evaluate(() => window.stolen)), 'the GitHub key was not read');
  // one damaged file on GitHub does not stop the others
  await M('(lambda f: (f.update({"state/zzz.bin": repo.blob(b"garbage")}), setattr(repo, "head", repo.commit(repo.tree(f), [repo.head]))))(dict(repo.files())) and None');
  await M(`change(lambda q: q["meta"].update(working_title="After the damage")) and None`); await M('pap.once(force=True)');
  await p.evaluate(() => labSync()); await pause(2000); await p.goto(base + '#/paperflow/'); await p.waitForSelector('text=After the damage', {timeout: 30000});
  ok(/cannot be read/.test(await p.locator('#bar').innerText()), 'a damaged file is reported and the other programs still arrive');
  console.log(n, 'checks passed'); await b.close(); mac.kill(); web.close(); process.exit(0);
})().catch(e => { console.error(e); mac.kill(); process.exit(1); });
