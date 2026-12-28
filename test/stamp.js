// Stamps sw.js with a hash of the app's files, so devices pick up a new version.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const sw = readFileSync('sw.js', 'utf8');
const files = [...sw.slice(sw.indexOf('SHELL'), sw.indexOf('];')).matchAll(/'([^']+)'/g)].map(m => (m[1] === './' ? 'index.html' : m[1]));
const h = createHash('sha1').update(sw.replace(/VERSION = '[^']*'/, ''));
for (const f of files) h.update(readFileSync(f));
const next = sw.replace(/VERSION = '[^']*'/, `VERSION = '${h.digest('hex').slice(0, 10)}'`);
if (process.argv[2] === '--check') { if (next !== sw) { console.error('Run "npm run version" before pushing'); process.exit(1); } }
else writeFileSync('sw.js', next);
