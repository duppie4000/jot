// One sync: bring in what's new on GitHub, merge, then upload what's new here.
// Safe to stop at any point; the next run picks up where this one left off.
import { merge3 } from './merge.js';
import { blobSha, SyncError } from './github.js';
import { isDirty } from './db.js';

const STALE_MS = 5 * 60e3;

function takeRemote(rec, path, text, sha) {
  rec ??= { path, text: null, base: null, baseSha: null, clashes: [] };
  const local = rec.text, base = rec.base;
  const next = { ...rec, base: text, baseSha: sha };
  if (local === base || local === text) return text === null ? null : { ...next, text };
  if (local === null) return { ...next, text };          // removed here, edited there: keep the edit
  if (text === null) return { ...next, text: local };    // removed there, edited here: keep the edit
  const m = merge3(base ?? '', local, text);
  return { ...next, text: m.text, clashes: [...rec.clashes, ...m.clashes] };
}

// If an upload went through but the app closed before hearing back, recognise
// it as our own. Otherwise our earlier text would look like someone else's edit.
async function settle(db, gh, head) {
  const sent = (await db.meta('sent')) || [];
  if (!sent.length) return;
  for (const s of [...sent].reverse()) {
    if (s.commit !== head && !(await gh.contains(head, s.commit))) continue;
    for (const f of s.files)
      await db.change([f.path], r => [r && (f.text === null && r.text === null ? null : { ...r, base: f.text, baseSha: f.sha })]);
    await db.setMeta('sent', []);
    return;
  }
  await db.setMeta('sent', sent.filter(s => s.parent === head));
}

export async function syncOnce(db, gh, now = Date.now) {
  const info = await gh.info();
  // Notes are private. Stop before sending or fetching anything if the repo isn't.
  if (!info.isPrivate) throw new SyncError('public', 'The notes repo is public, so syncing is off. Make it private on GitHub first.');

  for (let round = 0; round < 6; round++) {
    let head = await gh.head(info.branch);
    if (!head) {
      const inbox = await db.get('Inbox.md');
      await gh.start('Inbox.md', inbox?.text || '\n');
      continue;
    }
    const known = (await db.meta('remote')) || { head: null, old: [] };
    // GitHub can briefly answer with a commit we already moved past. Ignore that.
    if (known.old.some(o => o.head === head && now() - o.at < STALE_MS)) head = known.head;
    else await settle(db, gh, head);

    const { tree, files } = await gh.files(head);
    const mine = await db.all();
    const byPath = new Map(mine.map(n => [n.path, n]));
    const changed = [...new Set([...Object.keys(files), ...byPath.keys()])]
      .filter(p => (files[p] ?? null) !== (byPath.get(p)?.baseSha ?? null));
    const skip = new Set();
    for (let k = 0; k < changed.length; k += 6)
      await Promise.all(changed.slice(k, k + 6).map(async path => {
        const sha = files[path] ?? null;
        const text = sha && await gh.read(sha);
        if (sha && text === null) { skip.add(path); return; }
        await db.change([path], r => [takeRemote(r, path, text, sha)]);
      }));
    const remember = async to => {
      const k = (await db.meta('remote')) || { head: null, old: [] };
      if (k.head === to) return;
      const old = k.old.filter(o => o.head !== to);
      if (k.head) old.push({ head: k.head, at: now() });
      await db.setMeta('remote', { head: to, old: old.slice(-30) });
    };
    await remember(head);

    const out = (await db.all()).filter(n => isDirty(n) && !skip.has(n.path));
    if (!out.length) return;
    const sent = await Promise.all(out.map(async n => ({ path: n.path, text: n.text, sha: n.text === null ? null : await blobSha(n.text) })));
    const names = sent.map(f => f.path.replace(/\.md$/i, ''));
    const commit = await gh.commit(head, tree, sent, `Notes: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`);
    await db.setMeta('sent', [...((await db.meta('sent')) || []), { commit, parent: head, files: sent }].slice(-5));
    if (!(await gh.publish(info.branch, commit))) continue; // someone was faster: merge theirs and retry
    await settle(db, gh, commit);
    await remember(commit);
    if (!(await db.all()).some(n => isDirty(n) && !skip.has(n.path))) return;
  }
  throw new SyncError('busy', 'The notes kept changing during sync. Trying again shortly.');
}
