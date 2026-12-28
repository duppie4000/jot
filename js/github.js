// The few GitHub calls sync needs. Requests never use the browser cache:
// GitHub marks replies as cacheable for 60 s, which would show stale notes.
export class SyncError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

const encoder = new TextEncoder();
export async function blobSha(text) {
  const body = encoder.encode(text), head = encoder.encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length);
  all.set(head); all.set(body, head.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map(b => b.toString(16).padStart(2, '0')).join('');
}
const decode = b64 => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  .decode(Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0)));
const encode = text => btoa(Array.from(encoder.encode(text), b => String.fromCharCode(b)).join(''));

export function github({ repo, token }, fetcher = (...a) => fetch(...a)) {
  const call = async (method, path, body, okStatus = []) => {
    let res, data;
    try {
      res = await fetcher(`https://api.github.com/repos/${repo}${path}`, {
        method, cache: 'no-store', signal: AbortSignal.timeout(20000),
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
        body: body && JSON.stringify(body),
      });
      data = await res.json().catch(() => ({}));
    } catch { throw new SyncError('offline', 'No connection to GitHub'); }
    if (res.ok || okStatus.includes(res.status)) return { status: res.status, data };
    if (res.status === 401) throw new SyncError('key', 'GitHub no longer accepts this key. Add a new one.');
    if (res.status === 429 || (res.status === 403 && /rate limit|abuse/i.test(data.message || '')))
      throw new SyncError('busy', 'GitHub is asking us to slow down. Trying again later.');
    if (res.status === 403) throw new SyncError('key', 'This key may not write to the notes repo. It needs Contents: read and write.');
    if (res.status === 404) throw new SyncError('key', `Can't find ${repo} with this key. Check the name, and that the key covers this repo.`);
    if (res.status >= 500) throw new SyncError('offline', 'GitHub is having trouble. Trying again later.');
    throw new SyncError('other', `GitHub refused the sync (${res.status}: ${data.message || 'no reason given'})`);
  };

  return {
    async info() {
      const { data } = await call('GET', '');
      return { isPrivate: data.private === true, branch: data.default_branch || 'main' };
    },
    // Newest commit on the branch, or null in a brand-new repo.
    async head(branch) {
      const { status, data } = await call('GET', `/git/ref/heads/${encodeURIComponent(branch)}`, null, [404, 409]);
      if (status === 409 || status === 404) return null;
      return data.object.sha;
    },
    async files(commit) {
      const { data: c } = await call('GET', `/git/commits/${commit}`);
      const { data: t } = await call('GET', `/git/trees/${c.tree.sha}?recursive=1`);
      if (t.truncated) throw new SyncError('other', 'The notes repo is too large to sync');
      const files = {};
      for (const e of t.tree)
        if (e.type === 'blob' && /\.md$/i.test(e.path) && !/(^|\/)\./.test(e.path)) files[e.path] = e.sha;
      return { tree: c.tree.sha, files };
    },
    // null when the file isn't text we can read; it is then left alone.
    async read(sha) {
      const { data } = await call('GET', `/git/blobs/${sha}`);
      try { return decode(data.content); } catch { return null; }
    },
    async start(path, text) {
      await call('PUT', `/contents/${path.split('/').map(encodeURIComponent).join('/')}`,
        { message: 'Start notes', content: encode(text) }, [409, 422]);
    },
    async commit(parent, tree, changes, message) {
      const { data: t } = await call('POST', '/git/trees', {
        base_tree: tree,
        tree: changes.map(c => ({ path: c.path, mode: '100644', type: 'blob', ...(c.text === null ? { sha: null } : { content: c.text }) })),
      });
      const { data: c } = await call('POST', '/git/commits', { message, tree: t.sha, parents: [parent] });
      return c.sha;
    },
    // Moves the branch only if nobody else got there first.
    async publish(branch, commit) {
      const { status, data } = await call('PATCH', `/git/refs/heads/${encodeURIComponent(branch)}`, { sha: commit, force: false }, [409, 422]);
      if (status < 300) return true;
      if (status === 409 || /fast.?forward/i.test(data.message || '')) return false;
      throw new SyncError('other', `GitHub refused the sync (${data.message})`);
    },
    async contains(newer, older) {
      const { status, data } = await call('GET', `/compare/${older}...${newer}`, null, [404]);
      return status === 200 && (data.status === 'ahead' || data.status === 'identical');
    },
  };
}
