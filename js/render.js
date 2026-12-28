// Turns the text of one line into DOM nodes. Note text is never treated as HTML.
const INLINE = /(`[^`]+`)|\[\[([^\[\]]+)\]\]|\[([^\[\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>]*[^\s<>.,;:!?)'"])|\*\*(?=\S)(.+?)\*\*|~~(?=\S)(.+?)~~|(?<![\w*])\*(?=[^\s*])([^*]+?)\*(?!\w)/g;

export function inline(text, exists) {
  const out = document.createDocumentFragment();
  let at = 0;
  const el = (tag, content) => { const n = document.createElement(tag); n.append(content); return n; };
  for (const m of text.matchAll(INLINE)) {
    out.append(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1]) out.append(el('code', m[1].slice(1, -1)));
    else if (m[2]) {
      const [target, alias] = m[2].split('|'), name = target.split('#')[0].trim();
      const a = el('a', alias || target);
      a.className = exists(name) ? 'link' : 'link missing';
      a.dataset.note = name; a.href = '#';
      out.append(a);
    } else if (m[4] || m[5]) {
      const a = el('a', m[3] || m[5]);
      a.className = 'link out'; a.href = m[4] || m[5]; a.target = '_blank'; a.rel = 'noopener noreferrer';
      out.append(a);
    } else if (m[6]) out.append(el('strong', inline(m[6], exists)));
    else if (m[7]) out.append(el('s', inline(m[7], exists)));
    else if (m[8]) out.append(el('em', inline(m[8], exists)));
  }
  out.append(text.slice(at));
  return out;
}
