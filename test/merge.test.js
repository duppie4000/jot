import test from 'node:test';
import assert from 'node:assert/strict';
import { merge3, followLine } from '../js/merge.js';
import { parse, format, renameLinks, linksIn, addToEnd, headersOf, addUnder, moveWithin } from '../js/lines.js';

const m = (b, o, t) => merge3(b, o, t);
const J = (...l) => l.join('\n');

test('lines survive a parse and format round trip', () => {
  for (const l of ['', '- [ ] a', '\t- [x] b', '- c', '1. d', '## e', 'plain', '    indented text', '- [ ]  [[X]]', '- [x](https://a.b)', '**bold**', '---'])
    assert.equal(format(parse(l)), l);
});
test('ticking neighbouring items on two devices', () => {
  const r = m('- [ ] a\n- [ ] b\n- [ ] c', '- [x] a\n- [ ] b\n- [ ] c', '- [ ] a\n- [x] b\n- [ ] c');
  assert.deepEqual(r, { text: '- [x] a\n- [x] b\n- [ ] c', clashes: [] });
});
test('tick here, reword there', () => {
  const b = '- [ ] fix the map\n- [ ] other';
  const want = '- [x] fix the big map\n- [ ] other';
  assert.equal(m(b, '- [x] fix the map\n- [ ] other', '- [ ] fix the big map\n- [ ] other').text, want);
  assert.equal(m(b, '- [ ] fix the big map\n- [ ] other', '- [x] fix the map\n- [ ] other').text, want);
});
test('tick here, reword and add a line there', () => {
  assert.equal(m('- [ ] fix the map', '- [x] fix the map', '- [ ] fix the big map\n- [ ] new').text, '- [x] fix the big map\n- [ ] new');
});
test('both add to the end', () => {
  assert.deepEqual(m('a\n', 'a\nphone\n', 'a\npc\n'), { text: 'a\nphone\npc\n', clashes: [] });
});
test('same line reworded twice keeps both and reports it', () => {
  const r = m('a\nb\nc', 'a\nb phone\nc', 'a\nb pc\nc');
  assert.equal(r.text, 'a\nb phone\nb pc\nc');
  assert.deepEqual(r.clashes, [{ ours: 'b phone', theirs: 'b pc' }]);
});
test('an edit beats a removal; an untouched line stays removed', () => {
  assert.equal(m('a\nb\nc', 'a\nc', 'a\nb edited\nc').text, 'a\nb edited\nc');
  assert.equal(m('a\nb\nc', 'a\nc', 'a\nb\nc\nd').text, 'a\nc\nd');
});
test('moved here, ticked there', () => {
  assert.equal(m('- [ ] a\n- [ ] b\n- [ ] c', '- [ ] b\n- [ ] c\n- [ ] a', '- [x] a\n- [ ] b\n- [ ] c').text, '- [ ] b\n- [ ] c\n- [x] a');
});
test('same new note made on both devices', () => {
  assert.equal(m('', '- [ ] x\n- [ ] y\n', '- [ ] x\n- [ ] z\n').text, '- [ ] x\n- [ ] y\n- [ ] z\n');
});
test('indent here, tick there', () => {
  assert.equal(m('- [ ] a\n- [ ] b', '- [ ] a\n\t- [ ] b', '- [ ] a\n- [x] b').text, '- [ ] a\n\t- [x] b');
});
test('followLine tracks the line being edited', () => {
  assert.equal(followLine(['a', 'b'], ['new', 'a', 'b'], 1), 2);
  assert.equal(followLine(['a', 'b'], ['a'], 1), -1);
});
test('adding to the end keeps what is there and skips trailing blank lines', () => {
  assert.equal(addToEnd('', 'x'), 'x\n'); assert.equal(addToEnd('\n', 'x'), 'x\n'); assert.equal(addToEnd('a', 'x'), 'a\nx\n');
  assert.equal(addToEnd('a\n\nb\n\t\n \n\n', 'x'), 'a\n\nb\nx\n'); assert.equal(addToEnd('a\n- [ ] ', 'x'), 'a\n- [ ] \nx\n');
});
const PLAN = 'intro\n\n1.0 Polish\n- [x] a\n- [ ] b\n\t- [ ] b1\n\nCustom mode \n- [ ] \n\nCHORES\n\nFEATURES\n- [ ] f\n\n## Loose ideas:\nsome prose.\n\nFree play:\n\t- maps\n';
test('headers are found the way people write them', () => {
  assert.deepEqual(headersOf(PLAN.split('\n')).map(h => h.name), ['1.0 Polish', 'Custom mode', 'CHORES', 'FEATURES', 'Loose ideas', 'Free play']);
  assert.deepEqual(headersOf(['```', '# no', '```', 'Same', '- a', 'Same', '- b']).map(h => h.n), [0, 1]);
  assert.deepEqual(headersOf(['Just a sentence.', 'Another', '', '- list']), []);
});
test('adding under a header', () => {
  const add = (name, n = 0) => addUnder(PLAN, { name, n }, '- [ ] new\n\t- [ ] kid');
  assert.match(add('1.0 Polish'), /\t- \[ \] b1\n- \[ \] new\n\t- \[ \] kid\n\nCustom mode/);
  assert.match(add('Custom mode'), /Custom mode \n- \[ \] new\n\t- \[ \] kid\n\nCHORES/);
  assert.match(add('CHORES'), /CHORES\n- \[ \] new\n\t- \[ \] kid\n\nFEATURES/);
  assert.match(add('Loose ideas'), /some prose\.\n- \[ \] new/);
  assert.match(add('Free play'), /\t- maps\n\t- \[ \] new\n\t\t- \[ \] kid\n$/);
  assert.equal(add('Gone'), addToEnd(PLAN, '- [ ] new\n\t- [ ] kid'));
});
test('moving within a note keeps every line exactly once', () => {
  const lines = PLAN.split('\n'), heads = headersOf(lines), sorted = t => t.split('\n').map(l => l.trim()).filter(l => l && l !== '- [ ]').sort();
  for (const [from, to] of [[3, 4], [4, 6], [5, 6], [13, 14], [19, 20]])
    for (const h of [...heads, null]) assert.deepEqual(sorted(moveWithin(PLAN, from, to, h)), sorted(PLAN), `${from}-${to} ${h?.name}`);
  assert.equal(moveWithin(PLAN, 4, 6, heads[0]), PLAN);
  assert.match(moveWithin(PLAN, 3, 4, heads[0]), /1\.0 Polish\n- \[ \] b\n\t- \[ \] b1\n- \[x\] a\n/);
  assert.match(moveWithin(PLAN, 13, 14, heads[0]), /b1\n- \[ \] f\n\nCustom/);
});
test('links', () => {
  assert.deepEqual(linksIn('[[A]] and [[B & C|see]] [[D#part]]'), ['A', 'B & C', 'D']);
  assert.equal(renameLinks('[[a]] [[A|x]] [[AB]]', 'A', 'Z$&'), '[[Z$&]] [[Z$&|x]] [[AB]]');
});

test('random edits: nothing anyone wrote is ever lost', () => {
  let seed = 7;
  const rnd = n => { // mulberry32
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
  const cases = new Set();
  let id = 0;
  const edit = (text, who) => {
    const lines = text.split('\n'), wrote = [], ticked = [];
    for (let k = 1 + rnd(5); k--;) {
      const at = rnd(lines.length);
      const op = rnd(5), p = parse(lines[at]);
      if (op === 0) { const l = `- [ ] ${who} new ${id++}`; lines.splice(at, 0, l); }
      else if (op === 1) lines[at] = format({ ...p, text: `${who} reworded ${id++}` });
      else if (op === 2 && p.check === ' ') lines[at] = format({ ...p, check: 'x' });
      else if (op === 3 && lines.length > 1) lines.splice(at, 1);
      else lines[at] = format({ ...p, indent: p.kind === 'text' ? '' : '\t' });
    }
    for (const l of lines) if (parse(l).text.startsWith(who)) wrote.push(parse(l).text);
    lines.forEach(l => parse(l).check === 'x' && ticked.push(parse(l).text));
    return { text: lines.join('\n'), wrote, ticked };
  };
  for (let n = 0; n < 30000; n++) {
    const base = Array.from({ length: 1 + rnd(8) }, (_, i) => rnd(6) ? `- [ ] item ${i} ${id++}` : '').join('\n');
    const o = edit(base, 'phone'), t = edit(base, 'pc');
    const r = m(base, o.text, t.text);
    cases.add((base + '|' + o.text + '|' + t.text).replace(/\d+/g, ''));
    const have = r.text.split('\n').map(l => parse(l).text);
    for (const w of [...o.wrote, ...t.wrote]) assert.ok(have.includes(w), `lost "${w}"\n${J('BASE', base, 'OURS', o.text, 'THEIRS', t.text, 'GOT', r.text)}`);
    for (const x of [...o.ticked, ...t.ticked]) {
      const line = r.text.split('\n').find(l => parse(l).text === x);
      if (line) assert.equal(parse(line).check, 'x', `lost tick on "${x}"\n${J('BASE', base, 'OURS', o.text, 'THEIRS', t.text, 'GOT', r.text)}`);
    }
    const baseKeys = base.split('\n').map(l => parse(l).text).filter(Boolean);
    for (const k of baseKeys) if (o.text.includes(k) && t.text.includes(k)) assert.ok(r.text.includes(k), 'lost an untouched line');
    assert.equal(m(base, o.text, base).text, o.text);
    assert.equal(m(base, base, t.text).text, t.text);
  }
  assert.ok(cases.size > 20000, `only ${cases.size} distinct cases`);
});
