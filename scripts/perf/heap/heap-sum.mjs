// summarise a .heapsnapshot by constructor (count, self size); with two files, the diff (b - a)
import fs from 'node:fs';
function load(f) {
  const s = JSON.parse(fs.readFileSync(f, 'utf8'));
  const m = s.snapshot.meta; const F = m.node_fields.length; const types = m.node_types[0];
  const iT = m.node_fields.indexOf('type'), iN = m.node_fields.indexOf('name'), iS = m.node_fields.indexOf('self_size');
  const by = new Map(); let total = 0;
  for (let i = 0; i < s.nodes.length; i += F) {
    const t = types[s.nodes[i + iT]]; let n = s.strings[s.nodes[i + iN]];
    if (t === 'string' || t === 'concatenated string' || t === 'sliced string') n = '(string)';
    else if (t === 'code') n = '(code)'; else if (t === 'array') n = '(array) ' + n.slice(0, 30); else if (t === 'hidden') n = '(hidden) ' + n.slice(0, 30);
    else if (t === 'closure') n = '(closure)'; else if (t === 'number') n = '(number)'; else n = (t === 'object' ? '' : '(' + t + ') ') + n.slice(0, 60);
    const e = by.get(n) ?? [0, 0]; e[0]++; e[1] += s.nodes[i + iS]; by.set(n, e); total += s.nodes[i + iS];
  }
  return { by, total };
}
const [a, b] = process.argv.slice(2).map(load);
if (!b) {
  console.log('total MB', (a.total / 1048576).toFixed(2));
  for (const [k, [c, sz]] of [...a.by].sort((x, y) => y[1][1] - x[1][1]).slice(0, 30)) console.log((sz / 1024).toFixed(0).padStart(8), 'KB', String(c).padStart(7), k);
} else {
  console.log('total MB', (a.total / 1048576).toFixed(2), '->', (b.total / 1048576).toFixed(2));
  const keys = new Set([...a.by.keys(), ...b.by.keys()]);
  const d = [...keys].map((k) => { const x = a.by.get(k) ?? [0, 0], y = b.by.get(k) ?? [0, 0]; return [k, y[0] - x[0], y[1] - x[1], y[0]]; });
  for (const [k, dc, ds, n] of d.sort((p, q) => q[2] - p[2]).slice(0, 30)) console.log((ds / 1024).toFixed(1).padStart(8), 'KB', String(dc).padStart(6), 'objs (now', n + ')', k);
}
