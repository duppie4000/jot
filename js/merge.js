// Three-way, line-based merge that never drops something a person wrote.
//
// Lines are matched on their words only. Ticks and indentation are merged as
// separate fields, so ticking an item on one device and rewording it on the
// other gives the reworded item, ticked. If both devices reworded the same
// line, both versions stay in the note and the clash is reported.
import { parse, format } from './lines.js';

const keyOf = line => {
  const p = parse(line);
  return p.kind === 'heading' ? line : p.text.trim();
};

// Longest common subsequence: for each index in a, its partner in b or -1.
function align(a, b) {
  const map = new Array(a.length).fill(-1);
  let lo = 0, ea = a.length, eb = b.length;
  while (lo < ea && lo < eb && a[lo] === b[lo]) { map[lo] = lo; lo++; }
  while (ea > lo && eb > lo && a[ea - 1] === b[eb - 1]) { ea--; eb--; map[ea] = eb; }
  const n = ea - lo, m = eb - lo;
  if (!n || !m || n * m > 3e7) return map;
  const w = m + 1, d = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      d[i * w + j] = a[lo + i] === b[lo + j]
        ? d[(i + 1) * w + j + 1] + 1
        : Math.max(d[(i + 1) * w + j], d[i * w + j + 1]);
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[lo + i] === b[lo + j]) map[lo + i++] = lo + j++;
    else if (d[(i + 1) * w + j] >= d[i * w + j + 1]) i++;
    else j++;
  }
  return map;
}

function hunksOf(map, lines) {
  const out = [];
  let i = 0, j = 0;
  while (i < map.length || j < lines.length) {
    if (i < map.length && map[i] === j) { i++; j++; continue; }
    const s = i, from = j;
    while (i < map.length && map[i] === -1) i++;
    j = i < map.length ? map[i] : lines.length;
    out.push({ s, e: i, lines: lines.slice(from, j) });
  }
  return out;
}

const pick = (b, o, t) => (o === b ? t : o);

// Same words on all sides: combine marker, indentation and tick.
function mergeFields(b, o, t, text) {
  if (text === undefined) {
    if (o === b) return t;
    if (t === b || o === t) return o;
  }
  const [pb, po, pt] = [b, o, t].map(parse);
  const shape = p => p.kind + p.marker;
  const lead = shape(po) === shape(pb) ? pt : po;
  return format({
    kind: lead.kind, marker: lead.marker,
    indent: pick(pb.indent, po.indent, pt.indent),
    check: lead.check === null ? null : pick(pb.check, po.check, pt.check) ?? lead.check,
    text: text ?? po.text,
  });
}

function alike(a, b) {
  if (a === b) return 1;
  const max = Math.max(a.length, b.length), min = Math.min(a.length, b.length);
  let p = 0, s = 0;
  while (p < min && a[p] === b[p]) p++;
  while (s < min - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return (p + s) / max;
}

// One side rewrote base line b, the other only ticked or indented it (to t).
// Put that tick on the rewritten line. Edits `into` in place.
function carry(b, t, into) {
  if (b === t) return true;
  const key = keyOf(b);
  if (!key) return false;
  let best = -1, score = 0.5;
  into.forEach((line, i) => {
    const s = alike(key, keyOf(line));
    if (s >= score && s > (best < 0 ? 0 : score)) { best = i; score = s; }
  });
  if (best < 0) return false;
  into[best] = mergeFields(b, into[best], t, parse(into[best]).text);
  return true;
}

// Two lists of lines with no shared history: keep all of both, shared lines once.
function union(o, t) {
  const map = align(o.map(keyOf), t.map(keyOf)), out = [];
  let j = 0;
  o.forEach((line, i) => {
    if (map[i] >= 0) {
      while (j < map[i]) out.push(t[j++]);
      const a = parse(line), b = parse(t[j++]);
      out.push(a.check === ' ' && b.check === 'x' ? format({ ...a, check: 'x' }) : line);
    } else out.push(line);
  });
  while (j < t.length) out.push(t[j++]);
  return out;
}

export function merge3(baseText, oursText, theirsText) {
  if (oursText === theirsText || theirsText === baseText) return { text: oursText, clashes: [] };
  if (oursText === baseText) return { text: theirsText, clashes: [] };

  const base = baseText.split('\n'), ours = oursText.split('\n'), theirs = theirsText.split('\n');
  const bk = base.map(keyOf);
  const mo = align(bk, ours.map(keyOf)), mt = align(bk, theirs.map(keyOf));
  const ho = hunksOf(mo, ours), ht = hunksOf(mt, theirs);
  const out = [], clashes = [], late = [];
  let i = 0, a = 0, b = 0;

  // A side's lines for base range [s, e), given its hunks inside that range.
  const slice = (hunks, map, lines, s, e) => {
    const r = [];
    let pos = s;
    for (const h of hunks) {
      for (; pos < h.s; pos++) r.push(lines[map[pos]]);
      r.push(...h.lines);
      pos = h.e;
    }
    for (; pos < e; pos++) r.push(lines[map[pos]]);
    return r;
  };
  // Ticks from the side that kept lines s..e onto the side that rewrote them.
  const carryAll = (s, e, rewrote, keptMap, kept, into, side) => {
    for (let k = s; k < e; k++)
      if (rewrote[k] < 0 && keptMap[k] >= 0 && !carry(base[k], kept[keptMap[k]], into))
        late.push([base[k], kept[keptMap[k]], side]);
  };

  for (;;) {
    const A = ho[a], B = ht[b];
    const s = Math.min(A ? A.s : Infinity, B ? B.s : Infinity);
    for (; i < Math.min(s, base.length); i++) out.push(mergeFields(base[i], ours[mo[i]], theirs[mt[i]]));
    if (s === Infinity) break;

    const insA = A && A.s === s && A.e === s, insB = B && B.s === s && B.e === s;
    if (insA && insB) { out.push(...union(A.lines, B.lines)); a++; b++; continue; }
    if (insA) { out.push(...A.lines); a++; continue; }
    if (insB) { out.push(...B.lines); b++; continue; }

    const ca = [], cb = [];
    let e = s;
    for (let grew = true; grew;) {
      grew = false;
      if (ho[a] && (ho[a].s < e || ho[a].s === s)) { e = Math.max(e, ho[a].e); ca.push(ho[a++]); grew = true; }
      if (ht[b] && (ht[b].s < e || ht[b].s === s)) { e = Math.max(e, ht[b].e); cb.push(ht[b++]); grew = true; }
    }
    const O = slice(ca, mo, ours, s, e), T = slice(cb, mt, theirs, s, e), was = base.slice(s, e);
    i = e;

    if (!cb.length) { carryAll(s, e, mo, mt, theirs, O, 'ours'); out.push(...O); continue; }
    if (!ca.length) { carryAll(s, e, mt, mo, ours, T, 'theirs'); out.push(...T); continue; }
    if (O.join('\n') === T.join('\n')) { out.push(...O); continue; }

    if (O.length === was.length && T.length === was.length) {
      was.forEach((w, k) => {
        const [kw, kob, kt] = [w, O[k], T[k]].map(keyOf);
        if (kob === kw || kt === kw || kob === kt)
          out.push(mergeFields(w, O[k], T[k], parse(kob === kw ? T[k] : O[k]).text));
        else { out.push(O[k], T[k]); clashes.push({ ours: O[k], theirs: T[k] }); }
      });
      continue;
    }
    // Different shapes: drop only lines the other side deliberately removed.
    carryAll(s, e, mo, mt, theirs, O, 'ours');
    carryAll(s, e, mt, mo, ours, T, 'theirs');
    const wk = new Set(was.map(keyOf)), ok = new Set(O.map(keyOf)), tk = new Set(T.map(keyOf));
    const keepO = O.filter(l => !wk.has(keyOf(l)) || tk.has(keyOf(l)));
    const keepT = T.filter(l => !wk.has(keyOf(l)) && !ok.has(keyOf(l)));
    out.push(...keepO, ...keepT);
    if (keepO.some(l => !wk.has(keyOf(l))) && keepT.length)
      clashes.push({ ours: keepO.join('\n'), theirs: keepT.join('\n') });
  }
  // A line one side moved elsewhere while the other ticked it.
  for (const [was, now] of late) {
    const at = out.findIndex(l => l === was);
    if (at >= 0) out[at] = now;
  }
  return { text: out.join('\n'), clashes };
}

// Where line `at` of `from` ended up in `to`, or -1 when it is gone.
export function followLine(from, to, at) {
  return align(from.map(keyOf), to.map(keyOf))[at] ?? -1;
}
