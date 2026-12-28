// A small in-memory GitHub: real blob hashes, atomic non-forced branch updates.
import { createHash } from 'node:crypto';

const sha1 = s => createHash('sha1').update(s).digest('hex');
export const blob = text => { const b = Buffer.from(text); return sha1(Buffer.concat([Buffer.from(`blob ${b.length}\0`), b])); };

export class FakeGitHub {
  constructor(files) {
    this.private = true; this.head = null; this.objects = new Map(); this.n = 0; this.log = [];
    this.token = 'test-key';
    if (files) this.push(files);
  }
  tree(files) {
    const entries = Object.entries(files).sort().map(([p, t]) => { const s = blob(t); this.objects.set(s, t); return [p, s]; });
    const s = sha1('tree' + JSON.stringify(entries)); this.objects.set(s, Object.fromEntries(entries)); return s;
  }
  push(files) { const c = this.commit(this.tree(files), this.head ? [this.head] : [], 'push'); this.head = c; return c; }
  commit(tree, parents, message) { const s = sha1(`commit${this.n++}${tree}${parents}`); this.objects.set(s, { tree, parents, message }); return s; }
  get files() {
    if (!this.head) return {};
    return Object.fromEntries(Object.entries(this.objects.get(this.objects.get(this.head).tree)).map(([p, s]) => [p, this.objects.get(s)]));
  }
  isAncestor(a, b) { for (const q = [b]; q.length;) { const c = q.pop(); if (c === a) return true; q.push(...this.objects.get(c).parents); } return false; }

  handle(method, url, headers, body) {
    const path = decodeURIComponent(new URL(url).pathname).replace(/^\/repos\/[^/]+\/[^/]+/, '');
    this.log.push(method + ' ' + path);
    const r = (status, data) => ({ status, data });
    if ((headers.Authorization || headers.authorization) !== `Bearer ${this.token}`) return r(401, { message: 'Bad credentials' });
    let m;
    if (path === '') return r(200, { private: this.private, default_branch: 'main' });
    if (path === '/git/ref/heads/main') return this.head ? r(200, { object: { sha: this.staleHead || this.head } }) : r(409, { message: 'Git Repository is empty.' });
    if ((m = /^\/git\/commits\/(\w+)$/.exec(path))) return r(200, { tree: { sha: this.objects.get(m[1]).tree } });
    if ((m = /^\/git\/trees\/(\w+)$/.exec(path)))
      return r(200, { truncated: false, tree: Object.entries(this.objects.get(m[1])).map(([p, sha]) => ({ path: p, sha, type: 'blob' })) });
    if ((m = /^\/git\/blobs\/(\w+)$/.exec(path)))
      return r(200, { content: Buffer.from(this.objects.get(m[1])).toString('base64').replace(/(.{60})/g, '$1\n') });
    if ((m = /^\/compare\/(\w+)\.\.\.(\w+)$/.exec(path)))
      return r(200, { status: m[1] === m[2] ? 'identical' : this.isAncestor(m[1], m[2]) ? 'ahead' : 'diverged' });
    if (method === 'PUT' && (m = /^\/contents\/(.+)$/.exec(path))) {
      if (this.head) return r(422, { message: "sha wasn't supplied" });
      this.push({ [m[1]]: Buffer.from(body.content, 'base64').toString() }); return r(201, {});
    }
    if (path === '/git/trees') {
      const files = { ...this.objects.get(body.base_tree) };
      for (const e of body.tree) {
        if (e.sha === null) { if (!(e.path in files)) return r(422, { message: 'GitRPC::BadObjectState' }); delete files[e.path]; }
        else { const s = blob(e.content); this.objects.set(s, e.content); files[e.path] = s; }
      }
      const s = sha1('tree' + JSON.stringify(Object.entries(files).sort())); this.objects.set(s, files); return r(201, { sha: s });
    }
    if (path === '/git/commits') return r(201, { sha: this.commit(body.tree, body.parents, body.message) });
    if (method === 'PATCH') {
      if (!this.isAncestor(this.head, body.sha)) return r(422, { message: 'Update is not a fast forward' });
      this.head = body.sha; return r(200, {});
    }
    return r(404, { message: 'Not Found' });
  }
}
