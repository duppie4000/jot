import { openDb, isDirty } from './db.js';
import { runSync } from './engine.js';
import { github } from './github.js';
import { merge3, followLine } from './merge.js';
import { parse, format, level, linksIn, renameLinks, headersOf, addUnder, moveWithin } from './lines.js';
import { inline } from './render.js';

const $ = id => document.getElementById(id);
const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids); return n; };
const icon = name => {
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), u = document.createElementNS(ns, 'use');
  u.setAttribute('href', '#i-' + name); s.append(u); return s;
};
const INBOX = 'Inbox.md';
const nameOf = path => path.replace(/\.md$/i, '');
const shortName = path => nameOf(path).split('/').pop();
const same = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

const db = await openDb();
let notes = [];               // every note that isn't deleted here
let waiting = 0;              // notes with changes not on GitHub yet
let account = await db.meta('account');

// ---------- the open note ----------
const ed = { path: null, text: '', active: -1, raw: false, saving: 0, undo: [], undoLine: -1, undoAt: 0 };
const lines = () => ed.text.split('\n');

async function load() {
  const all = await db.all();
  waiting = all.filter(isDirty).length;
  notes = all.filter(n => n.text !== null);
  if (!notes.some(n => n.path === INBOX)) notes.push({ path: INBOX, text: '', clashes: [], base: null });
  notes.sort((a, b) => (b.path === INBOX) - (a.path === INBOX) || a.path.localeCompare(b.path, undefined, { numeric: true }));
}
const find = name => notes.find(n => same(nameOf(n.path), name)) || notes.find(n => same(shortName(n.path), name));

async function refresh() {
  await load();
  drawList(); drawBadge(); drawDest();
  if (!ed.path || ed.saving) return;
  const rec = notes.find(n => n.path === ed.path);
  if (!rec) { toast(`“${nameOf(ed.path)}” was removed on another device`); return go('#/'); }
  drawClash(rec); drawBacklinks();
  if (rec.text !== ed.text) adopt(rec.text);
}

// Text arrived from elsewhere. Swap it in without disturbing the line being typed.
function adopt(text) {
  const before = ed.text;
  ed.undo = ed.undo.map(u => merge3(before, u, text).text);
  if (ed.active >= 0) {
    const from = before.split('\n'), to = text.split('\n');
    let at = followLine(from, to, ed.active);
    if (at < 0) at = Math.min(ed.active, to.length - 1);
    ed.active = at;
  }
  ed.text = text;
  if (ed.raw) {
    const raw = $('raw'), old = raw.value;
    let s = 0;
    while (s < old.length && old[s] === text[s]) s++;
    const move = p => (p <= s ? p : Math.max(s, p + text.length - old.length));
    const [a, b] = [move(raw.selectionStart), move(raw.selectionEnd)];
    raw.value = text; raw.setSelectionRange(a, b);
  } else drawRows();
}

// Every change goes through here: on screen, then on the device, then to GitHub.
function commit(text, { typing = false } = {}) {
  if (text === ed.text) return;
  const now = Date.now();
  if (!(typing && ed.undoLine === ed.active && now - ed.undoAt < 3000 && ed.undo.length)) ed.undo.push(ed.text);
  ed.undo.splice(0, ed.undo.length - 200);
  ed.undoLine = typing ? ed.active : -1; ed.undoAt = now;
  save(text);
}
function save(text) {
  const path = ed.path, prev = ed.text;
  ed.text = text; ed.saving++;
  db.edit(path, prev, text)
    .catch(() => toast('Could not save on this device. Is its storage full?'))
    .finally(() => { ed.saving--; if (!ed.saving) { refresh(); channel.postMessage('changed'); } });
  syncSoon();
}
const setLines = (l, o) => commit(l.join('\n'), o);

function drawRows() {
  const box = $('rows'), all = lines();
  // The empty string after a final line break isn't a line people see.
  if (all.length > 1 && all.at(-1) === '' && ed.active !== all.length - 1) all.pop();
  if (all.length === 1 && all[0] === '' && ed.active < 0) all.pop();
  const keep = ed.active >= 0 ? box.querySelector('.row.active') : null;
  const before = [], after = [];
  let code = false;
  all.forEach((line, i) => {
    const fence = /^\s*```/.test(line);
    if (keep && i === ed.active) paint(keep, line, i, code || fence);
    else (keep && i > ed.active ? after : before).push(paint(el('div'), line, i, code || fence));
    if (fence) code = !code;
  });
  if (keep) {
    while (keep.previousSibling) keep.previousSibling.remove();
    while (keep.nextSibling) keep.nextSibling.remove();
    keep.before(...before); keep.after(...after);
  } else box.replaceChildren(...before, ...after);
  drawTools();
}

function paint(row, line, i, code) {
  const p = code ? { kind: 'text', indent: '', check: null, text: line } : parse(line);
  const active = i === ed.active;
  row.className = p.kind === 'text' ? 'row' : `row ${p.kind}`;
  if (p.kind === 'heading') row.classList.add('h' + p.marker.length);
  if (p.check === 'x') row.classList.add('done');
  if (code) row.classList.add('code');
  if (!active && /^\s*(-{3,}|\*{3,})\s*$/.test(line)) row.classList.add('rule');
  row.classList.toggle('active', active);
  row.dataset.i = i;
  row.style.setProperty('--level', level(p.indent));
  row.querySelector('.mark')?.remove(); row.querySelector('.move')?.remove();
  if (p.kind === 'todo') {
    const b = el('button', 'mark', el('span', 'box', icon('todo')));
    b.type = 'button'; b.setAttribute('role', 'checkbox'); b.setAttribute('aria-checked', p.check === 'x');
    b.setAttribute('aria-label', p.text.trim() || 'Empty item');
    b.querySelector('svg').replaceWith(tick());
    row.prepend(b);
  } else if (p.kind === 'bullet' || p.kind === 'number') row.prepend(el('span', 'mark', p.kind === 'number' ? p.marker : '•'));
  let ta = row.querySelector('textarea');
  if (active) {
    if (!ta) {
      row.querySelector('.text')?.remove();
      ta = el('textarea'); ta.rows = 1; ta.setAttribute('aria-label', 'Edit line'); ta.enterKeyHint = 'enter';
      ta.value = p.text; row.append(ta);
    }
    if (ta.value !== p.text) {
      const at = Math.max(0, ta.selectionStart - Math.max(0, ta.value.length - p.text.length));
      ta.value = p.text; ta.setSelectionRange(at, at);
    }
    grow(ta);
  } else {
    ta?.remove();
    row.querySelector('.text')?.remove();
    row.append(el('div', 'text', code ? line : inline(p.text.trim() ? p.text : '\u200b', n => !!find(n))));
  }
  // Every Inbox line can be filed with one tap; elsewhere only the line being edited.
  if (!code && line.trim() && p.text.trim() && (active || ed.path === INBOX)) {
    const b = el('button', 'move', icon('move'));
    b.type = 'button'; b.setAttribute('aria-label', `Move to another note: ${p.text.trim()}`);
    row.append(b);
  }
  return row;
}
function tick() {
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), d = document.createElementNS(ns, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); d.setAttribute('d', 'm5 12.5 4.5 4.5L19 7'); s.append(d); return s;
}
const field = () => $('rows').querySelector('.row.active textarea');
function grow(ta) { requestAnimationFrame(() => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }); }

function activate(i, caret = Infinity) {
  if (i !== ed.active) {
    const old = $('rows').querySelector('.row.active');
    ed.active = -1;
    if (old) paint(old, lines()[+old.dataset.i] ?? '', +old.dataset.i, old.classList.contains('code'));
    ed.active = i;
    drawRows();
  }
  const ta = field();
  if (!ta) return;
  ta.focus({ preventScroll: true });
  const at = Math.min(caret, ta.value.length);
  ta.setSelectionRange(at, at);
  requestAnimationFrame(() => ta.scrollIntoView({ block: 'nearest' }));
}
function deactivate() {
  const row = $('rows').querySelector('.row.active'), i = ed.active;
  ed.active = -1; $('suggest').hidden = true;
  if (row) paint(row, lines()[i] ?? '', i, row.classList.contains('code')); // only this row, so a tap elsewhere still lands
  drawTools();
}

// ---------- typing ----------
const isCode = () => $('rows').querySelector('.row.active')?.classList.contains('code');
const cur = () => { const l = lines()[ed.active]; return isCode() ? { kind: 'text', indent: '', marker: '', check: null, text: l } : parse(l); };

$('rows').addEventListener('input', () => {
  const ta = field(), all = lines(), i = ed.active, p = cur(), v = ta.value;
  if (!v.includes('\n')) {
    let raw = format({ ...p, text: v });
    if (p.kind === 'text' && !isCode()) raw = raw.replace(/^\[ ?\] /, '- [ ] ');
    all[i] = raw; setLines(all, { typing: true });
    paint(ta.closest('.row'), raw, i, isCode());
    drawTools(); suggest();
    return;
  }
  const parts = v.split('\n');
  const isList = p.check !== null || p.kind === 'bullet' || p.kind === 'number';
  if (parts.length === 2 && isList && !parts[0] && !parts[1]) {           // Enter on an empty item ends the list
    all[i] = p.indent ? format({ ...p, indent: p.indent.replace(/\t$| {1,2}$/, '') }) : '';
    setLines(all); drawRows(); return activate(i, 0);
  }
  const next = t => {
    if (!isList || parse(t).kind !== 'text') return t;
    return format({ ...p, marker: p.kind === 'number' ? p.marker.replace(/\d+/, n => +n + 1) : p.marker, check: p.check === null ? null : ' ', text: t });
  };
  const fresh = parts.slice(1).map(next);
  let first = format({ ...p, text: parts[0] });
  if (!parts[0] && isList && parts.length === 2) { first = format({ ...p, check: p.check && ' ', text: '' }); fresh[0] = format({ ...p, text: parts[1] }); }
  const tail = v.length - ta.selectionStart;
  all.splice(i, 1, first, ...fresh);
  setLines(all);
  const at = i + fresh.length;
  const len = (isCode() ? all[at] : parse(all[at]).text).length;
  activate(at, Math.max(0, len - tail));
});

$('rows').addEventListener('keydown', e => {
  const ta = field();
  if (e.target !== ta || e.isComposing) return;
  const all = lines(), i = ed.active, a = ta.selectionStart, none = a === ta.selectionEnd;
  const cmd = e.ctrlKey || e.metaKey;
  if (cmd && e.key.toLowerCase() === 'z') { e.preventDefault(); return tool('undo'); }
  if (cmd && e.key === 'Enter') { e.preventDefault(); return toggle(i); }
  if (e.key === 'Escape') return ta.blur();
  if (e.key === 'Tab') { e.preventDefault(); return tool(e.shiftKey ? 'out' : 'in'); }
  if (e.key === 'Backspace' && none && a === 0) {
    const p = cur();
    if (p.kind !== 'text') { e.preventDefault(); all[i] = p.text; setLines(all); drawRows(); return activate(i, 0); }
    if (i > 0) {
      e.preventDefault();
      const prev = parse(all[i - 1]), at = prev.text.length;
      all.splice(i - 1, 2, format({ ...prev, text: prev.text + p.text }));
      setLines(all); return activate(i - 1, at);
    }
  }
  const single = ta.scrollHeight < 48, end = ta.value.length;
  if (!e.shiftKey && !cmd && !e.altKey) {
    if (e.key === 'ArrowUp' && i > 0 && (single || a === 0)) { e.preventDefault(); activate(i - 1, a); }
    if (e.key === 'ArrowDown' && i < all.length - 1 && (single || a === end)) { e.preventDefault(); activate(i + 1, a); }
    if (e.key === 'ArrowLeft' && none && a === 0 && i > 0) { e.preventDefault(); activate(i - 1); }
    if (e.key === 'ArrowRight' && none && a === end && i < all.length - 1) { e.preventDefault(); activate(i + 1, 0); }
  }
});
$('rows').addEventListener('focusout', e => { if (e.target === field() && document.hasFocus()) deactivate(); });
document.addEventListener('selectionchange', () => { if (field() && document.activeElement === field()) suggest(); });

function toggle(i) {
  const all = lines(), p = parse(all[i]);
  if (p.kind !== 'todo') return;
  all[i] = format({ ...p, check: p.check === 'x' ? ' ' : 'x' });
  setLines(all); drawRows();
}
$('rows').addEventListener('click', e => {
  const a = e.target.closest('a.link');
  if (a) { if (a.dataset.note) { e.preventDefault(); follow(a.dataset.note); } return; }
  const row = e.target.closest('.row');
  if (!row) return;
  const i = +row.dataset.i;
  if (e.target.closest('button.mark')) return toggle(i);
  if (e.target.closest('button.move')) return moveLine(i);
  if (i === ed.active || !getSelection().isCollapsed) return;
  let caret = Infinity;
  const box = row.querySelector('.text'), text = parse(lines()[i]).text;
  const hit = document.caretPositionFromPoint?.(e.clientX, e.clientY);
  if (hit && hit.offsetNode.parentNode === box && box.textContent === text) caret = hit.offset;
  activate(i, caret);
});
$('rows').addEventListener('mousedown', e => { if (e.target.closest('.move')) e.preventDefault(); });
$('tail').addEventListener('click', () => {
  const all = lines();
  if (all.at(-1) !== '') { all.push(''); setLines(all); }
  activate(all.length - 1);
});

// ---------- buttons above the keyboard ----------
function span(all, i) { // a line and everything nested under it
  const lv = level(parse(all[i]).indent);
  let e = i + 1;
  while (e < all.length && all[e].trim() && parse(all[e]).kind !== 'text' && parse(all[e]).kind !== 'heading' && level(parse(all[e]).indent) > lv) e++;
  return e;
}
async function moveLine(i) {
  const from = ed.path, seen = lines();
  const to = await pickNote('Move to', from);
  if (!to || ed.path !== from) return;
  const where = placeName(to);
  // The note may have changed behind the dialog, so find the line again.
  const now = lines(), at = followLine(seen, now, i);
  if (at < 0) return toast('That line just changed. Try again.');
  if (ed.active >= 0) deactivate();
  const end = span(now, at), pad = parse(now[at]).indent;
  const block = now.slice(at, end).map(l => (l.startsWith(pad) ? l.slice(pad.length) : l)).join('\n');
  const text = now.join('\n');
  let edits;
  if (to.path === from) edits = [{ path: from, prev: text, next: moveWithin(text, at, end, to.head) }];
  else {
    const old = (await db.get(to.path))?.text ?? '';
    edits = [{ path: from, prev: text, next: [...now.slice(0, at), ...now.slice(end)].join('\n') },
      { path: to.path, prev: old, next: addUnder(old, to.head, block) }];
  }
  if (edits[0].prev === edits[0].next) return toast('It’s already there');
  try { await db.editAll(edits); }
  catch { return toast('Could not save on this device. Is its storage full?'); }
  await changed();
  toast(`Moved to ${where}`, 'Undo', async () => {
    await db.editAll(edits.map(e => ({ path: e.path, prev: e.next, next: e.prev })));
    changed();
  });
}
const changed = async () => { await refresh(); channel.postMessage('changed'); syncSoon(); };

function tool(name) {
  if (name === 'undo') {
    if (!ed.undo.length) return toast('Nothing to undo');
    const text = ed.undo.pop(), n = text.split('\n').length;
    if (ed.active >= n) ed.active = n - 1;
    ed.undoLine = -1; save(text);
    if (ed.raw) $('raw').value = text; else drawRows();
    return;
  }
  if (ed.active < 0) {
    if (!['todo', 'bullet', 'heading', 'link'].includes(name)) return toast('Tap a line first');
    const all = lines();
    if (all.at(-1) !== '') all.push('');
    setLines(all); activate(all.length - 1);
  }
  const all = lines(), i = ed.active, p = cur(), ta = field(), caret = ta.selectionStart;
  if (isCode() && name !== 'bin') return toast('Not available inside a code block');
  if (name === 'todo' || name === 'bullet') {
    all[i] = p.kind === name ? p.text : format({ kind: name, indent: p.indent, marker: p.kind === 'todo' || p.kind === 'bullet' ? p.marker : '-', check: name === 'todo' ? ' ' : null, text: p.text });
  } else if (name === 'heading') {
    all[i] = p.kind !== 'heading' ? '## ' + p.text : p.marker.length === 2 ? '# ' + p.text : p.text;
  } else if (name === 'in' || name === 'out') {
    if (p.kind === 'text' || p.kind === 'heading') return toast('Only list items can move sideways');
    if (name === 'out' && !p.indent) return;
    for (let k = i, e = span(all, i); k < e; k++) all[k] = name === 'in' ? '\t' + all[k] : all[k].replace(/^(\t| {1,4})/, '');
  } else if (name === 'bin') {
    all.splice(i, 1);
    if (!all.length) all.push('');
    ed.active = -1; $('rows').querySelector('.row.active')?.remove();
    setLines(all); drawRows();
    return activate(Math.min(i, all.length - 1));
  } else if (name === 'link') {
    const [a, b] = [ta.selectionStart, ta.selectionEnd], pick = ta.value.slice(a, b);
    ta.setRangeText(pick ? `[[${pick}]]` : '[[', a, b, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  setLines(all); drawRows(); activate(i, caret);
}
for (const id of ['tools', 'suggest']) $(id).addEventListener('pointerdown', e => { if (id === 'tools') e.preventDefault(); });
for (const id of ['tools', 'suggest']) $(id).addEventListener('mousedown', e => e.preventDefault()); // keep the keyboard open
$('tools').addEventListener('click', e => { const b = e.target.closest('button'); if (b) tool(b.dataset.tool); });
function drawTools() {
  const kind = ed.active >= 0 && ed.active < lines().length ? parse(lines()[ed.active]).kind : '';
  for (const t of ['todo', 'bullet', 'heading']) $('tools').querySelector(`[data-tool=${t}]`).setAttribute('aria-pressed', kind === t);
}

function suggest() {
  const ta = field(), box = $('suggest');
  const m = ta && /\[\[([^\[\]|#]*)$/.exec(ta.value.slice(0, ta.selectionStart));
  if (!m) { box.hidden = true; return; }
  const q = m[1].trim().toLowerCase();
  const names = notes.map(n => nameOf(n.path)).filter(n => n.toLowerCase().includes(q) && n !== nameOf(ed.path)).slice(0, 8);
  const btns = names.map(n => { const b = el('button', '', n); b.type = 'button'; b.dataset.name = n; return b; });
  if (q && !find(m[1].trim())) { const b = el('button', '', `New: ${m[1].trim()}`); b.type = 'button'; b.dataset.name = m[1].trim(); btns.push(b); }
  box.replaceChildren(...btns); box.hidden = !btns.length;
}
$('suggest').addEventListener('click', e => {
  const b = e.target.closest('button'), ta = field();
  if (!b || !ta) return;
  const at = ta.selectionStart, from = ta.value.lastIndexOf('[[', at - 1);
  const end = ta.value.startsWith(']]', at) ? at + 2 : at;
  ta.setRangeText(`[[${b.dataset.name}]]`, from, end, 'end');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
});

// ---------- plain text ----------
function setRaw(on) {
  ed.raw = on; ed.active = -1;
  $('raw').hidden = !on; $('rows').hidden = $('tail').hidden = $('tools').hidden = on; $('suggest').hidden = true;
  $('menu').querySelector('[data-do=raw]').textContent = on ? 'Show formatted' : 'Show as plain text';
  if (on) $('raw').value = ed.text; else { $('rows').replaceChildren(); drawRows(); }
}
$('raw').addEventListener('input', () => { ed.active = 0; commit($('raw').value, { typing: true }); ed.active = -1; });

// ---------- list, links, dialogs ----------
function drawList() {
  const q = $('search').value.trim().toLowerCase(), hits = [];
  for (const n of notes) {
    const name = nameOf(n.path), inName = name.toLowerCase().includes(q);
    const line = q && n.text.split('\n').find(l => l.toLowerCase().includes(q));
    if (q && !inName && !line) continue;
    const open = n.text.split('\n').filter(l => { const p = parse(l); return p.check === ' ' && p.text.trim(); }).length;
    const b = el('b', '', name);
    if (line) b.append(el('p', '', parse(line).text));
    const a = el('a', 'item', b, n.clashes.length ? el('small', 'clash', 'check edits') : el('small', '', open ? `${open} to do` : ''));
    a.href = '#/note/' + encodeURIComponent(n.path);
    if (n.path === ed.path) a.setAttribute('aria-current', 'page');
    hits.push(a);
  }
  $('notes').replaceChildren(...(hits.length ? hits : [el('p', 'none', 'No notes match your search.')]));
}
$('search').addEventListener('input', drawList);

function drawClash(rec) {
  const box = $('clash');
  box.hidden = !rec.clashes.length;
  if (box.hidden) return;
  const ok = el('button', '', 'Got it'); ok.type = 'button';
  ok.onclick = async () => { await db.dismiss(rec.path); refresh(); };
  box.replaceChildren(el('p', '', 'You changed the same text on two devices. Both versions are in this note, so remove the one you don’t want:'),
    el('ul', '', ...rec.clashes.flatMap(c => [c.ours, c.theirs]).map(t => el('li', '', parse(t).text))), ok);
}
function drawBacklinks() {
  const me = [nameOf(ed.path), shortName(ed.path)];
  const from = notes.filter(n => n.path !== ed.path && linksIn(n.text).some(l => me.some(x => same(x, l))));
  $('backlinks').hidden = !from.length;
  $('backlinks').lastElementChild.replaceChildren(...from.map(n => { const a = el('a', 'link', nameOf(n.path)); a.href = '#/note/' + encodeURIComponent(n.path); return a; }));
}

const badName = n => !n ? 'Give the note a name.'
  : /[\\/:*?"<>|#^[\]]/.test(n) || n.startsWith('.') ? 'Names can’t contain \\ / : * ? " < > | # ^ [ ] or start with a dot.'
  : n.length > 100 ? 'That name is too long.' : '';

// Resolves to the text typed (or true), or null when cancelled.
function ask({ title, text = '', yes, value, check }) {
  $('ask-title').textContent = title; $('ask-text').textContent = text; $('ask-text').hidden = !text;
  $('ask-yes').textContent = yes; $('ask-error').textContent = '';
  const input = $('ask-input'), box = $('ask');
  input.hidden = value === undefined; input.value = value ?? '';
  box.returnValue = ''; box.showModal();
  if (!input.hidden) input.select();
  return new Promise(done => {
    $('ask-no').onclick = () => box.close();
    $('ask-yes').onclick = e => {
      const err = input.hidden ? '' : check(input.value.trim());
      if (err) { e.preventDefault(); $('ask-error').textContent = err; }
    };
    box.onclose = () => done(box.returnValue !== 'yes' ? null : input.hidden ? true : input.value.trim().normalize('NFC'));
  });
}
const freeName = (n, not) => badName(n) || (notes.some(x => x.path !== not && same(nameOf(x.path), n)) ? 'A note with that name already exists.' : '');

const placeName = to => nameOf(to.path) + (to.head ? ` › ${to.head.name}` : '');

// Resolves to { path, head } for the chosen note (or header in it), or null.
async function pickNote(title, here) {
  const box = $('pick');
  $('pick-title').textContent = title;
  let picked = null, fresh = false;
  const choice = (label, value, cls) => { const b = el('button', cls, label); b.type = 'button'; b.onclick = () => { if (value) picked = value; else fresh = true; box.close(); }; return b; };
  const group = n => {
    const heads = headersOf(n.text.split('\n')).map(h => choice(h.name, { path: n.path, head: { name: h.name, n: h.n } }, 'head'));
    if (n.path !== here) return [choice(nameOf(n.path), { path: n.path, head: null }, 'note'), ...heads];
    return heads.length ? [el('p', '', 'In this note'), ...heads] : [];
  };
  const order = [...notes.filter(n => n.path === here), ...notes.filter(n => n.path !== here)];
  $('pick-list').replaceChildren(...order.flatMap(group), choice('New note', null, 'new'));
  $('pick-no').onclick = () => box.close();
  box.showModal(); $('pick-list').scrollTop = 0;
  await new Promise(done => { box.onclose = done; });
  if (!fresh) return picked;
  const name = await ask({ title: 'New note', yes: 'Create', value: '', check: freeName });
  if (!name) return null;
  await db.edit(name + '.md', '', ''); await load();
  return { path: name + '.md', head: null };
}

// Where a quick thought goes. Stays put while the app is open, then back to the Inbox.
let dest = { path: INBOX, head: null };
function drawDest() {
  const n = notes.find(x => x.path === dest.path);
  if (!n) dest = { path: INBOX, head: null };
  else if (dest.head && !headersOf(n.text.split('\n')).some(h => h.name === dest.head.name && h.n === dest.head.n)) dest = { path: n.path, head: null };
  $('dest').lastElementChild.textContent = placeName(dest);
}
$('dest').onclick = async () => { dest = await pickNote('Where should it go?') || dest; drawDest(); $('quick-text').focus(); };

async function create(name) {
  await db.edit(name + '.md', '', '');
  await load(); syncSoon();
  go('#/note/' + encodeURIComponent(name + '.md'));
}
async function follow(name) {
  const n = find(name);
  if (n) return go('#/note/' + encodeURIComponent(n.path));
  const bad = badName(name);
  if (bad) return toast(bad);
  await create(name); toast(`Created “${name}”`);
}
$('new').onclick = async () => { const n = await ask({ title: 'New note', yes: 'Create', value: '', check: freeName }); if (n) create(n); };

$('quick').addEventListener('submit', async e => {
  e.preventDefault();
  const t = $('quick-text').value.trim();
  if (!t) return $('quick-text').focus();
  $('quick-text').value = '';
  const to = dest, old = (await db.get(to.path))?.text ?? '';
  try { await db.edit(to.path, old, addUnder(old, to.head, '- [ ] ' + t)); toast(`Added to ${placeName(to)}`); }
  catch { $('quick-text').value = t; toast('Could not save on this device. Is its storage full?'); }
  changed();
});

const menu = on => { $('menu').hidden = !on; $('more').setAttribute('aria-expanded', on); };
$('more').onclick = e => { e.stopPropagation(); menu($('menu').hidden); };
document.addEventListener('click', () => menu(false));
$('menu').addEventListener('click', e => actions[e.target.dataset.do]?.());
const actions = {
  raw: () => setRaw(!ed.raw),
  clear() {
    const all = lines(), left = all.filter(l => parse(l).check !== 'x'), n = all.length - left.length;
    if (!n) return toast('No finished items here');
    ed.active = -1; setLines(left.length ? left : ['']);
    if (ed.raw) $('raw').value = ed.text; else drawRows();
    toast(`Removed ${n} finished ${n === 1 ? 'item' : 'items'}`, 'Undo', () => tool('undo'));
  },
  async rename() {
    const from = ed.path;
    if (from === INBOX) return toast('The Inbox keeps its name');
    const name = await ask({ title: 'Rename note', yes: 'Rename', value: shortName(from), check: n => freeName(dir(from) + n, from) });
    if (!name || name === shortName(from)) return;
    const to = dir(from) + name + '.md';
    try { await db.rename(from, to); } catch (e) { return toast(e.message); }
    for (const n of await db.all()) {
      if (n.text === null) continue;
      const t = renameLinks(n.text, shortName(from), name);
      if (t !== n.text) await db.edit(n.path, n.text, t);
    }
    ed.path = null; await load(); syncSoon();
    history.replaceState(null, '', '#/note/' + encodeURIComponent(to)); route();
  },
  async delete() {
    const path = ed.path;
    if (path === INBOX) return toast('The Inbox can’t be deleted');
    if (!await ask({ title: `Delete “${nameOf(path)}”?`, text: 'It disappears from all your devices.', yes: 'Delete' })) return;
    ed.path = null; await db.remove(path); await load(); syncSoon(); go('#/');
  },
};
const dir = path => path.slice(0, path.lastIndexOf('/') + 1);
$('title').onclick = () => actions.rename();

let toastTimer;
function toast(text, action, fn) {
  const t = $('toast'); t.replaceChildren(text);
  if (action) { const b = el('button', '', action); b.style.cssText = 'font-weight:650;text-decoration:underline;margin-left:10px'; b.onclick = () => { t.hidden = true; fn(); }; t.append(b); }
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, action ? 7000 : 3500);
}

// ---------- sync ----------
const channel = new BroadcastChannel('jot');
let status = { state: account ? 'ok' : 'none' }, running = false, again = false, timer, retry = 0;
channel.onmessage = async () => { account = await db.meta('account'); refresh(); };

function drawBadge() {
  let state = 'ok', label = 'Synced';
  const count = `${waiting} ${waiting === 1 ? 'note' : 'notes'} waiting`;
  if (!account) { state = 'none'; label = 'Not syncing'; }
  else if (['key', 'public', 'other'].includes(status.state)) { state = 'bad'; label = 'Sync stopped'; }
  else if (running && (waiting || status.manual)) { state = 'busy'; label = 'Syncing'; }
  else if (waiting) { state = 'wait'; label = count; }
  else if (!navigator.onLine || status.state === 'offline') { state = 'wait'; label = 'Offline'; }
  else if (status.state === 'busy') { state = 'wait'; label = 'Retrying'; }
  for (const b of document.querySelectorAll('.sync')) { if (b.textContent !== label) b.textContent = label; b.dataset.state = state; }
}
async function sync(manual = false) {
  clearTimeout(timer); timer = null;
  if (!account) return;
  if (running) { again = true; return; }
  running = true; status.manual = manual; drawBadge();
  const r = await runSync(db);
  running = false; status = r;
  await refresh(); drawSetup();
  if (manual && r.message) toast(r.message);
  if (r.state === 'ok') retry = 0;
  if (again) { again = false; syncSoon(500); }
  else if ((r.state === 'offline' || r.state === 'busy') && waiting) { background(); syncSoon(Math.min(60000, 3000 * 2 ** retry++)); }
}
// Wait for a pause in typing, then upload.
function syncSoon(ms = 2500) { clearTimeout(timer); timer = setTimeout(sync, ms); background.asked = false; drawBadge(); }
async function background() {
  if (background.asked || !account) return;
  background.asked = true;
  try { await (await navigator.serviceWorker.ready).sync.register('upload'); } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (waiting || ed.saving || timer) background(); if (timer) sync(); } else sync(); });
addEventListener('pageshow', e => { if (e.persisted) sync(); });
addEventListener('focus', () => sync());
addEventListener('online', () => { retry = 0; sync(); });
addEventListener('offline', drawBadge);
setInterval(() => { if (!document.hidden && navigator.onLine) sync(); }, 20000);
for (const b of document.querySelectorAll('.sync')) b.onclick = () => (!account || ['key', 'public'].includes(status.state) ? go('#/setup') : sync(true));

// ---------- settings ----------
async function drawSetup() {
  if (document.body.dataset.view !== 'setup') return;
  const last = await db.meta('lastSync'), bad = ['key', 'public'].includes(status.state);
  $('connected').hidden = !account; $('connect').hidden = !!account && !bad;
  if (!account) return;
  $('connected-to').textContent = `Syncing with ${account.repo}`;
  $('last-sync').textContent = last ? `Last synced ${new Date(last).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'Not synced yet';
  if (bad) { if (!$('repo').value) $('repo').value = account.repo; if (!$('connect-error').textContent) $('connect-error').textContent = status.message || ''; }
}
$('settings').onclick = () => go('#/setup');
$('setup-back').onclick = () => go('#/');
$('sync-now').onclick = () => sync(true);
$('connect').addEventListener('submit', async e => {
  e.preventDefault();
  const repo = $('repo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/(\.git)?\/*$/, ''), token = $('key').value.trim();
  const err = $('connect-error'), go1 = $('connect-go');
  err.textContent = '';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) { err.textContent = 'Write the repo as your-name/repo-name.'; return; }
  go1.disabled = true; go1.textContent = 'Connecting';
  try {
    const info = await github({ repo, token }).info();
    if (!info.isPrivate) throw new Error('That repo is public. Your notes would be visible to everyone, so pick or create a private one.');
    if (account && account.repo !== repo && (await db.meta('remote')))
      throw new Error(`This device holds notes from ${account.repo}. Remove them from this device first, then connect the new repo.`);
    account = { repo, token };
    await db.setMeta('account', account);
    navigator.storage?.persist?.();
    $('key').value = ''; status = { state: 'ok' };
    await sync(true);
    if (status.state === 'ok') { toast('Connected. Your notes now sync.'); go('#/'); } else { err.textContent = status.message || ''; drawSetup(); }
  } catch (x) { err.textContent = x.message; }
  go1.disabled = false; go1.textContent = 'Connect';
});
$('disconnect').onclick = async () => {
  await load();
  const text = waiting ? `Careful: ${waiting} ${waiting === 1 ? 'note has' : 'notes have'} changes that aren’t on GitHub yet. Those changes will be lost.` : 'Everything is on GitHub, so you can connect again later.';
  if (!await ask({ title: 'Remove notes and key from this device?', text, yes: 'Remove' })) return;
  await navigator.locks.request('jot-sync', () => db.wipe());
  account = null; ed.path = null; status = { state: 'none' };
  await refresh(); go('#/'); drawSetup();
};

// ---------- which screen ----------
const go = hash => { if (location.hash === hash) route(); else location.hash = hash; };
$('back').onclick = () => go('#/');
function route() {
  const m = /^#\/note\/(.+)$/.exec(location.hash);
  let path = null;
  try { path = m && decodeURIComponent(m[1]); } catch {}
  const rec = path && notes.find(n => n.path === path);
  const view = rec ? 'note' : location.hash === '#/setup' ? 'setup' : 'list';
  document.body.dataset.view = view;
  $('note').hidden = view !== 'note'; $('setup').hidden = view !== 'setup';
  if (view === 'note' && ed.path !== path) {
    Object.assign(ed, { path, text: rec.text, active: -1, undo: [], undoLine: -1 });
    $('title').textContent = nameOf(path); document.title = nameOf(path) + ' · Jot';
    $('scroll').scrollTop = 0;
    setRaw(false); drawClash(rec); drawBacklinks();
  }
  if (view !== 'note') { ed.path = null; ed.active = -1; $('rows').replaceChildren(); document.title = 'Jot'; }
  if (view === 'setup') drawSetup();
  drawList(); drawBadge(); drawDest();
}
addEventListener('hashchange', async () => { await load(); route(); });

await load(); route();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { type: 'module', updateViaCache: 'none' }).catch(console.error);
sync();
