// print retainer chains (up to depth 12) for a few nodes whose name starts with argv[3]
import fs from 'node:fs';
const s = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const want = process.argv[3]; const howMany = Number(process.argv[4] ?? 3);
const m = s.snapshot.meta; const NF = m.node_fields.length; const EF = m.edge_fields.length;
const nT = m.node_types[0]; const eT = m.edge_types[0];
const iType = m.node_fields.indexOf('type'), iName = m.node_fields.indexOf('name'), iEC = m.node_fields.indexOf('edge_count'), iId = m.node_fields.indexOf('id');
const eType = m.edge_fields.indexOf('type'), eName = m.edge_fields.indexOf('name_or_index'), eTo = m.edge_fields.indexOf('to_node');
const N = s.nodes.length / NF;
const firstEdge = new Uint32Array(N + 1);
for (let i = 0, e = 0; i < N; i++) { firstEdge[i] = e; e += s.nodes[i * NF + iEC] * EF; firstEdge[i + 1] = e; }
const ret = Array.from({ length: N }, () => []);
for (let i = 0; i < N; i++) for (let e = firstEdge[i]; e < firstEdge[i + 1]; e += EF) {
  const t = eT[s.edges[e + eType]]; if (t === 'weak') continue;
  ret[s.edges[e + eTo] / NF].push([i, t, t === 'element' || t === 'hidden' ? s.edges[e + eName] : s.strings[s.edges[e + eName]]]);
}
const name = (i) => `${nT[s.nodes[i * NF + iType]]}:${s.strings[s.nodes[i * NF + iName]].slice(0, 50)}@${s.nodes[i * NF + iId]}`;
const targets = []; for (let i = 0; i < N && targets.length < 400; i++) if (s.strings[s.nodes[i * NF + iName]].startsWith(want)) targets.push(i);
for (const t of targets.slice(-howMany)) {
  // BFS towards a root (node 0 / synthetic), shortest path
  const prev = new Map([[t, null]]); const q = [t]; let hit = null;
  while (q.length && hit === null) { const x = q.shift(); for (const [r, et, en] of ret[x]) { if (prev.has(r)) continue; prev.set(r, [x, et, en]); if (nT[s.nodes[r * NF + iType]] === 'synthetic' || r === 0) { hit = r; break; } q.push(r); } }
  const chain = []; let x = hit; while (x !== null && x !== undefined && x !== t) { const p = prev.get(x); if (!p) break; chain.push(`${name(x)} -[${p[1]}:${p[2]}]->`); x = p[0]; }
  console.log('\n' + name(t)); for (const c of chain.slice(0, 14)) console.log('   ', c);
}
