// Drives the real app in Chromium: an emulated phone and a desktop sharing one simulated GitHub.
const { chromium, devices } = require('playwright');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const shots = process.env.SHOTS;
const PORT = 8124, URL_ = `http://127.0.0.1:${PORT}/`;

(async () => {
  const { FakeGitHub } = await import('./fake-github.js');
  const server = spawn(process.execPath, ['test/serve.js'], { env: { ...process.env, PORT }, stdio: 'inherit' });
  await new Promise(r => setTimeout(r, 400));
  const browser = await chromium.launch();
  const errors = [];
  const hubOf = () => new FakeGitHub({
    'Inbox.md': '- [ ] Try a darker map border\n',
    'Game todos.md': '# Polish\n- [x] Fix the freeze on long turns\n- [ ] Polish the store page\n- [ ] Landmarks\n\t- [ ] Show descriptions in setup\n\t- [ ] Allow random picks\n- [ ] [[Multiplayer]]\n\nSome **bold** thoughts about [[Scenarios]], and a longer line that has to wrap on a phone screen.\n',
    'Multiplayer.md': 'Brainstorm\n- [ ] 1v2\n- [ ] 2v2\n',
  });
  const device = async (hub, opts, connect = true) => {
    const ctx = await browser.newContext({ ...opts });
    const d = { ctx, offline: false };
    await ctx.route('https://api.github.com/**', async route => {
      if (d.offline) return route.abort();
      const q = route.request(), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization', 'access-control-allow-methods': '*' };
      if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const { status, data } = hub.handle(q.method(), q.url(), q.headers(), q.postDataJSON());
      await route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(data) });
    });
    const p = d.p = await ctx.newPage();
    p.on('pageerror', e => errors.push(e.stack)); p.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED|ERR_INTERNET|status of 4(01|22)/.test(m.text())) errors.push(m.text()); });
    await p.goto(URL_);
    d.badge = t => p.locator('.sync:visible', { hasText: t }).first().waitFor({ timeout: 8000 });
    d.open = async n => { await p.goto(URL_ + '#/note/' + encodeURIComponent(n + '.md')); await p.locator('#title', { hasText: n }).waitFor(); };
    d.sync = async () => { await p.locator('.sync:visible').first().click(); await d.badge('Synced'); };
    d.row = t => p.locator('.row', { hasText: t }).first();
    d.type = async (t) => { await p.keyboard.type(t); };
    d.net = async on => { d.offline = !on; await ctx.setOffline(!on); };
    if (connect) {
      await p.goto(URL_ + '#/setup'); await p.fill('#repo', 'me/notes'); await p.fill('#key', 'test-key'); await p.click('#connect-go');
      await d.badge('Synced');
    }
    return d;
  };
  const phoneOpts = devices['Pixel 7'], pcOpts = { viewport: { width: 1200, height: 800 } };
  const until = async (f, what) => { for (let i = 0; i < 80; i++) { if (await f()) return; await new Promise(r => setTimeout(r, 100)); } assert.fail('Timed out: ' + what); };

  const tests = {
    async 'typing makes and ends lists'() {
      const hub = hubOf(), { p, ...d } = await device(hub, pcOpts);
      await p.click('#new'); await p.fill('#ask-input', 'Ideas'); await p.click('#ask-yes');
      await p.locator('#title', { hasText: 'Ideas' }).waitFor();
      await p.click('#tail');
      await d.type('# Title\nplain\n- one\ntwo\n\n[] task\nnext'); await p.keyboard.press('Tab'); await d.type('\nsub\n\n\nend');
      await until(() => hub.files['Ideas.md'] !== undefined && /end$/.test(hub.files['Ideas.md']), 'upload');
      assert.equal(hub.files['Ideas.md'], '# Title\nplain\n- one\n- two\n- [ ] task\n\t- [ ] next\n\t- [ ] sub\nend');
      await p.keyboard.press('Home'); await p.keyboard.press('Backspace'); await d.type(' ');
      assert.equal(await p.locator('.row.active textarea').inputValue(), 'sub end');
      await p.keyboard.press('Control+z'); await p.keyboard.press('Control+z');
      await until(async () => /sub\nend$/.test(hub.files['Ideas.md']), 'undo');
    },
    async 'pasting several lines'() {
      const hub = hubOf(), { p } = await device(hub, pcOpts);
      await p.goto(URL_ + '#/note/Multiplayer.md'); await p.locator('.row', { hasText: '2v2' }).click(); await p.keyboard.press('End');
      await p.evaluate(() => document.execCommand('insertText', false, ' yes\n- [ ] co-op\nfree for all'));
      await until(() => /co-op/.test(hub.files['Multiplayer.md']), 'paste');
      assert.equal(hub.files['Multiplayer.md'], 'Brainstorm\n- [ ] 1v2\n- [ ] 2v2 yes\n- [ ] co-op\n- [ ] free for all\n');
    },
    async 'offline phone and PC, then both online'() {
      const hub = hubOf(), a = await device(hub, phoneOpts), b = await device(hub, pcOpts);
      await a.p.evaluate(() => navigator.serviceWorker.ready); await until(() => a.p.evaluate(async () => (await caches.keys()).length > 0 && !!navigator.serviceWorker.controller), 'offline copy');
      await a.net(false); await b.net(false);
      await a.p.reload();                                   // the app itself must open without a connection
      await a.open('Game todos');
      await a.row('Polish the store page').locator('.mark').tap();
      await a.p.locator('[data-tool=todo]').tap(); await a.type('phone idea');
      await a.badge('1 note waiting');
      if (shots) await a.p.screenshot({ path: shots + '/phone-offline.png' });
      await b.open('Game todos');
      await b.row('Polish the store page').locator('.text').click(); await b.p.keyboard.press('End'); await b.type(' soon');
      await b.row('Allow random picks').locator('.mark').click();
      await b.badge('1 note waiting');
      await a.net(true); await b.net(true);
      await until(async () => { const f = hub.files['Game todos.md']; return /phone idea/.test(f) && /soon/.test(f); }, 'merge');
      const f = hub.files['Game todos.md'];
      assert.match(f, /- \[x\] Polish the store page soon/); assert.match(f, /\t- \[x\] Allow random picks/); assert.match(f, /\n- \[ \] phone idea/);
      await a.sync(); await b.sync();
      await a.row('Polish the store page soon').waitFor(); await b.row('phone idea').waitFor();
      if (shots) { await a.p.locator('#title').scrollIntoViewIfNeeded(); await a.p.locator('#raw').evaluate(() => document.activeElement.blur()); await a.p.screenshot({ path: shots + '/phone-note.png' }); await b.p.screenshot({ path: shots + '/pc.png' }); }
    },
    async 'an update arrives while typing: caret and words stay'() {
      const hub = hubOf(), { p, ...d } = await device(hub, pcOpts);
      await d.open('Multiplayer'); await d.row('2v2').locator('.text').click(); await p.keyboard.press('End'); await d.type(' abc');
      hub.push({ ...hub.files, 'Multiplayer.md': 'New top line\n' + hub.files['Multiplayer.md'] });
      await p.locator('.sync:visible').first().evaluate(b => b.click());
      await d.row('New top line').waitFor(); await d.type('def');
      assert.equal(await p.locator('.row.active textarea').inputValue(), '2v2 abcdef');
      await until(() => /New top line\nBrainstorm\n- \[ \] 1v2\n- \[ \] 2v2 abcdef/.test(hub.files['Multiplayer.md']), 'upload');
    },
    async 'same line on two devices: both kept, and said so'() {
      const hub = hubOf(), { p, ...d } = await device(hub, phoneOpts);
      await d.open('Multiplayer'); await d.net(false);
      await d.row('1v2').locator('.text').tap(); await p.keyboard.press('End'); await d.type(' from phone');
      hub.push({ ...hub.files, 'Multiplayer.md': hub.files['Multiplayer.md'].replace('1v2', '1v2 from pc') });
      await d.net(true);
      await p.locator('#clash').waitFor(); assert.match(hub.files['Multiplayer.md'], /from phone\n- \[ \] 1v2 from pc/);
      if (shots) await p.screenshot({ path: shots + '/phone-clash.png' });
      await p.getByText('Got it').tap(); await p.locator('#clash').waitFor({ state: 'hidden' });
    },
    async 'links, suggestions, backlinks, rename'() {
      const hub = hubOf(), { p, ...d } = await device(hub, phoneOpts);
      await d.open('Multiplayer'); await d.row('Brainstorm').locator('.text').tap(); await p.keyboard.press('End');
      await d.type(' see '); await p.locator('[data-tool=link]').tap(); await d.type('gam');
      await p.locator('#suggest button', { hasText: 'Game todos' }).tap(); await d.type('!');
      assert.equal(await p.locator('.row.active textarea').inputValue(), 'Brainstorm see [[Game todos]]!');
      await p.locator('#backlinks a', { hasText: 'Game todos' }).tap(); await p.locator('#title', { hasText: 'Game todos' }).waitFor();
      await p.locator('a.missing', { hasText: 'Scenarios' }).tap(); await p.locator('#title', { hasText: 'Scenarios' }).waitFor();
      await p.locator('#title').tap(); await p.fill('#ask-input', 'Levels'); await p.locator('#ask-yes').tap(); await p.locator('#title', { hasText: 'Levels' }).waitFor();
      await until(() => 'Levels.md' in hub.files && !('Scenarios.md' in hub.files) && /\[\[Levels\]\]/.test(hub.files['Game todos.md']), 'rename');
    },
    async 'inbox, search, remove finished and undo, plain text'() {
      const hub = hubOf(), { p, ...d } = await device(hub, phoneOpts);
      await p.goto(URL_ + '#/'); await p.fill('#quick-text', 'Bots with moods'); await p.keyboard.press('Enter');
      await until(() => /darker map border\n- \[ \] Bots with moods\n/.test(hub.files['Inbox.md']), 'inbox');
      if (shots) await p.screenshot({ path: shots + '/phone-list.png' });
      await p.fill('#search', '2V2'); assert.equal(await p.locator('.item').count(), 1); await p.fill('#search', '');
      await d.open('Game todos'); await p.locator('#more').tap(); await p.getByText('Remove finished items').tap();
      await d.row('Fix the freeze').waitFor({ state: 'detached' }); await p.locator('#toast button').tap(); await d.row('Fix the freeze').waitFor();
      await p.locator('#more').tap(); await p.getByText('Show as plain text').tap(); await p.locator('#raw').press('Control+End'); await d.type('raw end');
      await until(() => /raw end$/.test(hub.files['Game todos.md']), 'raw');
    },
    async 'jot straight into a note; move items out of the Inbox and undo'() {
      const hub = hubOf(); hub.push({ ...hub.files, 'Inbox.md': '- [ ] keep\n- [ ] parent\n\t- [x] child\n- [ ] last\n' });
      const { p, ...d } = await device(hub, phoneOpts);
      await p.goto(URL_ + '#/'); await p.locator('#dest').tap();
      if (shots) await p.screenshot({ path: shots + '/phone-pick.png' });
      await p.locator('#pick-list button', { hasText: 'Multiplayer' }).tap();
      await p.fill('#quick-text', 'hot seat'); await p.keyboard.press('Enter');
      await until(() => /2v2\n- \[ \] hot seat\n$/.test(hub.files['Multiplayer.md']), 'straight into a note');
      await d.open('Inbox');
      if (shots) await p.screenshot({ path: shots + '/phone-inbox.png' });
      await d.row('parent').locator('.move').tap(); await p.locator('#pick-list button', { hasText: 'Multiplayer' }).tap();
      await until(() => hub.files['Inbox.md'] === '- [ ] keep\n- [ ] last\n' && /hot seat\n- \[ \] parent\n\t- \[x\] child\n$/.test(hub.files['Multiplayer.md']), 'move');
      await p.locator('#toast button').tap();
      await until(() => /parent\n\t- \[x\] child\n- \[ \] last/.test(hub.files['Inbox.md']) && /hot seat\n$/.test(hub.files['Multiplayer.md']), 'undo move');
      await d.row('child').locator('.move').tap(); await p.locator('#pick-list .new').tap(); await p.fill('#ask-input', 'Fresh'); await p.locator('#ask-yes').tap();
      await until(() => hub.files['Fresh.md'] === '- [x] child\n' && !/child/.test(hub.files['Inbox.md']), 'move to a new note');
      await d.open('Multiplayer'); assert.equal(await p.locator('.move').count(), 0);
      await d.row('1v2').locator('.text').tap(); await d.type(' typed'); await p.locator('.row.active .move').tap(); await p.locator('#pick-list button', { hasText: 'Inbox' }).tap();
      await until(() => /1v2 typed\n$/.test(hub.files['Inbox.md']) && !/1v2/.test(hub.files['Multiplayer.md']), 'move while editing');
      await p.reload(); await p.goto(URL_ + '#/'); assert.match(await p.locator('#dest').textContent(), /Inbox/);
    },
    async 'under a header: jotting, filing from the Inbox, and within a note'() {
      const hub = hubOf(); hub.push({ ...hub.files, 'Plan.md': '1.0 Polish\n- [ ] a\n\nFEATURES\n- [ ] f\n\n## Later\n' });
      const { p, ...d } = await device(hub, phoneOpts), head = t => p.locator('#pick-list .head', { hasText: t });
      await p.goto(URL_ + '#/'); await p.locator('#dest').tap();
      if (shots) await p.screenshot({ path: shots + '/phone-heads.png' });
      await head('FEATURES').tap(); await p.locator('#dest', { hasText: 'Plan › FEATURES' }).waitFor({ timeout: 3000 });
      await p.fill('#quick-text', 'moods'); await p.keyboard.press('Enter');
      await until(() => /FEATURES\n- \[ \] f\n- \[ \] moods\n\n## Later/.test(hub.files['Plan.md']), 'jot under a header');
      await d.open('Inbox'); await d.row('darker map').locator('.move').tap(); await head('Later').tap();
      await until(() => /## Later\n- \[ \] Try a darker map border/.test(hub.files['Plan.md']) && !/darker/.test(hub.files['Inbox.md']), 'file under a header');
      await d.open('Plan'); await d.row('moods').locator('.text').tap(); await p.locator('.row.active .move').tap();
      if (shots) await p.screenshot({ path: shots + '/phone-within.png' });
      await head('1.0 Polish').tap();
      await until(() => /^1\.0 Polish\n- \[ \] a\n- \[ \] moods\n\nFEATURES\n- \[ \] f\n\n## Later/.test(hub.files['Plan.md']), 'move within');
      await p.locator('#toast button').tap(); await until(() => /- \[ \] f\n- \[ \] moods/.test(hub.files['Plan.md']), 'undo within');
    },
    async 'public repo refused; bad key explained; script in a note stays text'() {
      const hub = hubOf(); hub.private = false;
      const { p, ...d } = await device(hub, phoneOpts, false);
      await p.goto(URL_ + '#/setup');
      if (shots) await p.screenshot({ path: shots + '/phone-setup.png' });
      await p.fill('#repo', 'https://github.com/me/notes.git'); await p.fill('#key', 'test-key'); await p.locator('#connect-go').tap();
      await p.locator('#connect-error', { hasText: 'public' }).waitFor(); assert.equal(hub.log.length, 1);
      hub.private = true; hub.push({ ...hub.files, 'X.md': '<img src=x onerror=alert(1)> [a](javascript:alert(1))' });
      await p.locator('#connect-go').tap(); await d.badge('Synced'); await d.open('X');
      assert.equal(await p.locator('#rows img, #rows a').count(), 0);
      hub.token = 'changed'; await p.locator('.sync:visible').first().tap(); await d.badge('Sync stopped');
      await p.locator('.sync:visible').first().tap(); await p.locator('#connect-error', { hasText: 'no longer accepts' }).waitFor();
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    },
  };
  let failed = 0;
  await Promise.all(Object.entries(tests).map(async ([name, fn]) => {
    try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n' + e.stack.split('\n').slice(0, 14).join('\n')); }
  }));
  if (errors.length) { failed++; console.log('Errors in the page:\n' + [...new Set(errors)].join('\n')); }
  await browser.close(); server.kill(); process.exit(failed ? 1 : 0);
})();
