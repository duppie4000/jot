// Runs a sync under a browser-wide lock, from the page or the service worker.
import { github, SyncError } from './github.js';
import { syncOnce } from './sync.js';

export async function runSync(db) {
  const account = await db.meta('account');
  if (!account) return { state: 'none' };
  return navigator.locks.request('jot-sync', async () => {
    let result;
    try {
      await syncOnce(db, github(account));
      await db.setMeta('lastSync', Date.now());
      result = { state: 'ok' };
    } catch (e) {
      if (!(e instanceof SyncError)) console.error(e);
      result = { state: e.kind || 'other', message: e.kind ? e.message : 'Sync hit a problem. Your notes are safe on this device.' };
    }
    const channel = new BroadcastChannel('jot');
    channel.postMessage('changed'); channel.close();
    return result;
  });
}
