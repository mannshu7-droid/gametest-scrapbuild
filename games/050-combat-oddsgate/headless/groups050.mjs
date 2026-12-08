// 050 v2: 本番の集計。run050.ts の JSON 行（ラベル odds・hidden・sure・nofence・standC、ファイル名 <ラベル>_<最初のシード>.jsonl）から、80シードの組ごとの順位・全勝・p01 対 ev と各条件との差を出す。
// 使い方: node headless/groups050.mjs <ディレクトリ> [最初のシードのずらし]
import { readFileSync, readdirSync } from 'node:fs';
const D = process.argv[2];
const B = Number(process.argv[3] ?? 0); // 4回目: 最初のシードのずらし（例 320 で 321〜640）
const rows = readdirSync(D).filter((f) => /_\d+\.jsonl$/.test(f)).flatMap((f) => readFileSync(`${D}/${f}`, 'utf-8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)));
const idx = new Map(); for (const r of rows) idx.set(`${r.label}|${r.st}|${r.seed}`, r);
const S = ['ev', 'strong', 'split', 'thin', 'p01', 'p02', 'bare'];
const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
const pm = (x) => { const m = mean(x); const se = Math.sqrt(mean(x.map((v) => (v - m) ** 2)) * x.length / (x.length - 1) / x.length); return `${m >= 0 ? '+' : ''}${m.toFixed(0)}±${se.toFixed(0)}${Math.abs(m) > 2 * se ? '*' : ''}`; };
for (let g = 0; g < 4; g++) {
  const ss = Array.from({ length: 80 }, (_, i) => B + g * 80 + i + 1);
  const sc = (L, s, sd) => idx.get(`${L}|${s}|${sd}`).score;
  const order = S.map((s) => [s, mean(ss.map((sd) => sc('odds', s, sd)))]).sort((a, b) => b[1] - a[1]);
  const aw = S.filter((a) => S.filter((b) => b !== a).every((b) => ss.filter((sd) => sc('odds', a, sd) > sc('odds', b, sd)).length > 40));
  const h2h = (a, b) => ss.filter((sd) => sc('odds', a, sd) > sc('odds', b, sd)).length;
  console.log(`${B + g * 80 + 1}〜${B + g * 80 + 80}: ${order.map(([s, v]) => `${s} ${v.toFixed(0)}`).join(' / ')} | 全勝 ${aw.join(',') || 'なし'} | p01対ev ${h2h('p01', 'ev')}/80 p01対strong ${h2h('p01', 'strong')} ev対strong ${h2h('ev', 'strong')}`);
  for (const L of ['hidden', 'nofence', 'sure', 'standC']) console.log(`  odds−${L}: ` + S.filter((s) => s !== 'bare').map((s) => `${s} ${pm(ss.map((sd) => sc('odds', s, sd) - sc(L, s, sd)))}`).join(' '));
}
const all = Array.from({ length: 320 }, (_, i) => B + i + 1);
console.log('320: 当たる割合 ' + S.filter((s) => s !== 'bare').map((s) => { const r = all.map((sd) => idx.get(`odds|${s}|${sd}`)); const h = mean(r.map((x) => x.fencesHit)), b = mean(r.map((x) => x.fencesBuilt)); const rh = all.map((sd) => idx.get(`hidden|${s}|${sd}`)); return `${s} ${(h / b).toFixed(2)}(見えない ${(mean(rh.map((x) => x.fencesHit)) / mean(rh.map((x) => x.fencesBuilt))).toFixed(2)}, 2本目 見えない${mean(rh.map((x) => x.fencesSplit)).toFixed(1)})`; }).join(' '));
