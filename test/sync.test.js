import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { openDb, isDirty } from '../js/db.js';
import { github, blobSha } from '../js/github.js';
import { syncOnce } from '../js/sync.js';
import { FakeGitHub, blob } from './fake-github.js';

const GAMES = +process.env.GAMES || 60;
let n = 0;
async function device(hub) {
  const d = { db: await openDb('dev' + n++), offline: false, failAt: null, loseReplyAt: null, calls: 0, before: null };
  const fetcher = async (url, o) => {
    d.calls++;
    if (d.before) await d.before(o.method, url);
    if (d.offline || d.failAt?.(o.method, url)) throw new TypeError('network');
    const { status, data } = hub.handle(o.method, url, o.headers, o.body && JSON.parse(o.body));
    if (d.loseReplyAt?.(o.method, url)) throw new TypeError('network');
    return { ok: status < 300, status, json: async () => data };
  };
  // Like the lock in the app: one sync at a time per device.
  let last = Promise.resolve();
  d.sync = () => (last = last.catch(() => {}).then(() => syncOnce(d.db, github({ repo: 'me/notes', token: 'test-key' }, fetcher))));
  d.text = async p => (await d.db.get(p + '.md'))?.text ?? null;
  d.write = async (p, t) => d.db.edit(p + '.md', (await d.text(p)) ?? '', t);
  d.files = async () => Object.fromEntries((await d.db.all()).filter(x => x.text !== null).map(x => [x.path, x.text]));
  return d;
}
const PATCH = m => m === 'PATCH';

test('our blob hash equals git’s', async () => {
  for (const t of ['', 'a\n', 'héé — ✓ 🎲']) assert.equal(await blobSha(t), blob(t));
});
test('a brand-new empty repo gets started', async () => {
  const hub = new FakeGitHub(), a = await device(hub);
  await a.write('Plan', '- [ ] x'); await a.sync();
  assert.equal(hub.files['Plan.md'], '- [ ] x'); assert.ok('Inbox.md' in hub.files);
});
test('offline edits on both devices meet in the middle', async () => {
  const hub = new FakeGitHub({ 'T.md': '- [ ] a\n- [ ] b\n' }), a = await device(hub), b = await device(hub);
  await a.sync(); await b.sync();
  a.offline = b.offline = true;
  await a.write('T', '- [x] a\n- [ ] b\n- [ ] phone\n'); await b.write('T', '- [ ] a\n- [x] b\n- [ ] pc\n');
  await assert.rejects(a.sync(), { kind: 'offline' });
  a.offline = b.offline = false;
  await a.sync(); await b.sync(); await a.sync();
  const want = '- [x] a\n- [x] b\n- [ ] pc\n- [ ] phone\n';
  assert.equal(await a.text('T'), want); assert.equal(await b.text('T'), want); assert.equal(hub.files['T.md'], want);
});
test('two devices uploading at the same moment', async () => {
  const hub = new FakeGitHub({ 'T.md': 'x\n' }), a = await device(hub), b = await device(hub);
  await a.sync(); await b.sync();
  await a.write('T', 'x\na\n'); await b.write('T', 'x\nb\n');
  let once = true;
  a.before = async m => { if (m === 'PATCH' && once) { once = false; await b.sync(); } };
  await a.sync(); await b.sync();
  assert.equal(hub.files['T.md'], await a.text('T')); assert.equal(await a.text('T'), await b.text('T'));
  assert.match(hub.files['T.md'], /a\n/); assert.match(hub.files['T.md'], /b\n/);
});
test('app closed mid-upload: upload landed, reply lost, typing went on', async () => {
  const hub = new FakeGitHub({ 'T.md': 'x' }), a = await device(hub), b = await device(hub);
  await a.sync();
  await a.write('T', 'x hello wor'); a.loseReplyAt = PATCH;
  await assert.rejects(a.sync()); a.loseReplyAt = null;
  assert.equal(hub.files['T.md'], 'x hello wor');
  await b.sync(); await b.write('Other', 'from b'); await b.sync();
  await a.write('T', 'x hello world'); await a.sync();
  assert.equal(hub.files['T.md'], 'x hello world'); assert.equal((await a.db.get('T.md')).clashes.length, 0);
});
test('app closed mid-upload: upload never landed', async () => {
  const hub = new FakeGitHub({ 'T.md': 'x' }), a = await device(hub);
  await a.sync(); await a.write('T', 'y'); a.failAt = PATCH; await assert.rejects(a.sync());
  assert.equal(hub.files['T.md'], 'x'); a.failAt = null; await a.sync(); assert.equal(hub.files['T.md'], 'y');
});
test('typing while a sync is running is kept', async () => {
  const hub = new FakeGitHub({ 'T.md': 'one\ntwo' }), a = await device(hub);
  await a.sync(); hub.push({ 'T.md': 'ONE\ntwo' });
  let once = true;
  a.before = async (m, u) => { if (once && /blobs/.test(u)) { once = false; await a.db.edit('T.md', 'one\ntwo', 'one\ntwo!'); } };
  await a.sync();
  assert.equal(await a.text('T'), 'ONE\ntwo!'); assert.equal(hub.files['T.md'], 'ONE\ntwo!');
});
test('GitHub briefly answering with an old state changes nothing', async () => {
  const hub = new FakeGitHub({ 'T.md': 'old' }), a = await device(hub);
  await a.sync(); const old = hub.head;
  await a.write('T', 'new'); await a.write('Fresh', 'hi'); await a.sync();
  hub.staleHead = old; await a.sync();
  assert.equal(await a.text('T'), 'new'); assert.equal(await a.text('Fresh'), 'hi');
});
test('delete, rename, and edits that beat a delete', async () => {
  const hub = new FakeGitHub({ 'A.md': 'a', 'B.md': 'b' }), a = await device(hub), b = await device(hub);
  await a.sync(); await b.sync();
  await a.db.remove('A.md'); await b.write('A', 'a edited');
  await a.db.rename('B.md', 'C.md');
  await a.sync(); await b.sync(); await a.sync();
  assert.deepEqual(hub.files, { 'A.md': 'a edited', 'C.md': 'b' });
  assert.deepEqual(await a.files(), hub.files); assert.deepEqual(await b.files(), hub.files);
});
test('nothing is sent to a public repo', async () => {
  const hub = new FakeGitHub({ 'A.md': 'a' }), a = await device(hub);
  hub.private = false; await a.write('Secret', 's');
  await assert.rejects(a.sync(), { kind: 'public' });
  assert.deepEqual(hub.log, ['GET ']);
});
test('a rejected key keeps the notes', async () => {
  const hub = new FakeGitHub({ 'A.md': 'a' }), a = await device(hub);
  await a.sync(); hub.token = 'other'; await a.write('A', 'a2');
  await assert.rejects(a.sync(), { kind: 'key' }); assert.equal(await a.text('A'), 'a2');
});
test('other files in the repo are left alone', async () => {
  const hub = new FakeGitHub({ 'A.md': 'a', 'pic.png': 'zz', '.obsidian/x.md': 'q' }), a = await device(hub);
  await a.sync(); await a.write('A', 'b'); await a.sync();
  assert.deepEqual(hub.files, { 'A.md': 'b', 'pic.png': 'zz', '.obsidian/x.md': 'q' });
});
test('chaos: three devices, dropped connections, lost replies; everything typed arrives everywhere', async () => {
  let seed = 11;
  const rnd = k => { let t = (seed += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) % k; };
  for (let game = 0; game < GAMES; game++) {
    const hub = new FakeGitHub(game % 5 ? { 'N0.md': '- [ ] start\n' } : undefined);
    const devs = [await device(hub), await device(hub), await device(hub)], wrote = [];
    for (const d of devs) { d.failAt = () => rnd(12) === 0; d.loseReplyAt = () => rnd(12) === 0; }
    for (let step = 0; step < 40; step++) {
      const d = devs[rnd(3)], note = 'N' + rnd(2);
      if (rnd(2)) {
        const prev = (await d.text(note)) ?? '', lines = prev.split('\n'), word = `w${game}_${step}_`;
        lines.splice(rnd(lines.length + 1), 0, '- [ ] ' + word); wrote.push(word);
        await d.db.edit(note + '.md', prev, lines.join('\n'));
      } else await (rnd(3) ? d.sync() : Promise.all([d.sync(), devs[(devs.indexOf(d) + 1) % 3].sync().catch(() => {})])).catch(e => { if (!e.kind) throw e; });
    }
    for (const d of devs) d.failAt = d.loseReplyAt = null;
    for (let k = 0; k < 2; k++) for (const d of devs) await d.sync();
    const all = Object.values(hub.files).join('\n');
    for (const w of wrote) assert.equal(all.split(w).length - 1, 1, `${w} should appear exactly once`);
    for (const d of devs) { assert.deepEqual(await d.files(), hub.files); assert.ok(!(await d.db.all()).some(isDirty)); }
  }
});
