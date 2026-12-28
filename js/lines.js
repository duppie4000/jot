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

const LINK = /\[\[([^\[\]|#]+)(?:#[^\[\]|]*)?(?:\|[^\[\]]*)?\]\]/g;
export const linksIn = text => [...text.matchAll(LINK)].map(m => m[1].trim());

export const renameLinks = (text, from, to) =>
  text.replace(LINK, (whole, name) =>
    name.trim().toLowerCase() === from.toLowerCase() ? whole.replace(name, () => to) : whole);
