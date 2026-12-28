// This repo is public. Stop notes and keys from ending up in it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter(f => f && existsSync(f));
test('no notes in the public repo', () => {
  assert.deepEqual(files.filter(f => /\.md$/i.test(f) && !['README.md', 'claude/SKILL.md'].includes(f)), []);
});
test('no GitHub keys in the public repo', () => {
  for (const f of files) assert.doesNotMatch(readFileSync(f, 'latin1'), /github_pat_[A-Za-z0-9_]{20}|gh[pousr]_[A-Za-z0-9]{30}/, f);
});
test('the app may only talk to GitHub', () => {
  assert.match(readFileSync('index.html', 'utf8'), /connect-src 'self' https:\/\/api\.github\.com;/);
});
