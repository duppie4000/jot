// One line of Markdown, split into the parts the editor and the merger care about.
const LIST = /^([ \t]*)([-*+]|\d{1,9}[.)]) (?:\[([ xX])\](?: |$))?(.*)$/;
const HEAD = /^(#{1,6}) (.*)$/;

export function parse(line) {
  let m = LIST.exec(line);
  if (m) {
    const check = m[3] === undefined ? null : m[3] === ' ' ? ' ' : 'x';
    const kind = check !== null ? 'todo' : /\d/.test(m[2]) ? 'number' : 'bullet';
    return { kind, indent: m[1], marker: m[2], check, text: m[4] };
  }
  m = HEAD.exec(line);
  if (m) return { kind: 'heading', indent: '', marker: m[1], check: null, text: m[2] };
  return { kind: 'text', indent: '', marker: '', check: null, text: line };
}

export function format(p) {
  if (p.kind === 'text') return p.text;
  return p.indent + p.marker + ' ' + (p.check !== null ? `[${p.check}] ` : '') + p.text;
}

export function level(indent) {
  const tabs = (indent.match(/\t/g) || []).length;
  return tabs + Math.floor((indent.length - tabs) / 2);
}

// Adds a block after the last line that has something on it.
export const addToEnd = (text, block) => {
  const body = text.replace(/(^|\n)[ \t]*(\n[ \t]*)*$/, '');
  return (body ? body + '\n' : '') + block + '\n';
};

// Headers in a note: Markdown headings, and plain lines people use as one,
// such as "FEATURES" or a short line with a list right under it.
// `n` tells apart headers with the same name.
export function headersOf(lines) {
  const out = [], count = {};
  let code = false;
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) { code = !code; return; }
    if (code || !line.trim() || /^\s/.test(line)) return;
    const p = parse(line);
    if (p.kind !== 'heading') {
      if (p.kind !== 'text' || line.length > 60) return;
      const listBelow = i + 1 < lines.length && !['text', 'heading'].includes(parse(lines[i + 1]).kind);
      const caps = /\p{Lu}{3}/u.test(line) && !/\p{Ll}/u.test(line) && !/[.!?,]$/.test(line.trim());
      if (!listBelow && !caps) return;
    }
    const name = p.text.replace(/[*_`]|\[\[|\]\]/g, '').trim().replace(/:$/, '');
    if (!name) return;
    count[name] = (count[name] ?? -1) + 1;
    out.push({ at: i, name, n: count[name] });
  });
  return out;
}

// Where a block goes under a header: after the last list item there, else
// after its text. `pad` is that list's indentation; `fill` means the last item
// is an empty placeholder to replace. Null when the header is gone.
export function placeUnder(lines, head) {
  const all = headersOf(lines), k = all.findIndex(h => h.name === head.name && h.n === head.n);
  if (k < 0) return null;
  const from = all[k].at + 1, to = all[k + 1]?.at ?? lines.length;
  let list = -1, text = -1, pad = null;
  for (let i = from; i < to; i++) {
    if (!lines[i].trim()) continue;
    text = i;
    const p = parse(lines[i]);
    if (p.kind === 'text') continue;
    list = i; pad ??= p.indent;
  }
  const last = list >= 0 ? list : text >= 0 ? text : from - 1;
  const fill = list >= 0 && !parse(lines[list]).text.trim() && parse(lines[list]).indent === pad;
  return { at: fill ? last : last + 1, fill, pad: pad ?? '' };
}

export function addUnder(text, head, block) {
  const lines = text.split('\n'), spot = head && placeUnder(lines, head);
  if (!spot) return addToEnd(text, block);
  lines.splice(spot.at, spot.fill ? 1 : 0, ...block.split('\n').map(l => spot.pad + l));
  return lines.join('\n');
}

// Moves lines [from, to) under a header (or to the end) of the same text.
export function moveWithin(text, from, to, head) {
  const lines = text.split('\n'), pad = parse(lines[from]).indent;
  const block = lines.slice(from, to).map(l => (l.startsWith(pad) ? l.slice(pad.length) : l));
  const spot = head && placeUnder(lines, head);
  if (!spot) return addToEnd([...lines.slice(0, from), ...lines.slice(to)].join('\n'), block.join('\n'));
  if (spot.at > from && spot.at <= to) return text; // already the last thing there
  const put = block.map(l => spot.pad + l), out = [];
  lines.forEach((l, i) => {
    if (i === spot.at) out.push(...put);
    if ((i < from || i >= to) && !(spot.fill && i === spot.at)) out.push(l);
  });
  if (spot.at >= lines.length) out.push(...put);
  return out.join('\n');
}

const LINK = /\[\[([^\[\]|#]+)(?:#[^\[\]|]*)?(?:\|[^\[\]]*)?\]\]/g;
export const linksIn = text => [...text.matchAll(LINK)].map(m => m[1].trim());

export const renameLinks = (text, from, to) =>
  text.replace(LINK, (whole, name) =>
    name.trim().toLowerCase() === from.toLowerCase() ? whole.replace(name, () => to) : whole);
