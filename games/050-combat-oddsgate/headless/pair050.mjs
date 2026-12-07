// 050新規: run050.ts の JSON 行を集計する（049 の pair049.mjs の形）。node headless/pair050.mjs <jsonl>... [--base 条件] [--vs 条件,条件]
// 出すもの: 条件ごとの戦略の平均 score（順位）・柵の指標・全勝・bare が勝ち越す相手、--base に対する各条件の「1シードごとの差の平均 ± 標準誤差」
import { readFileSync } from 'node:fs';
const args = process.argv.slice(2);
const files = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const rows = files.flatMap((f) => readFileSync(f, 'utf-8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)));
const by = new Map();
for (const r of rows) { const k = `${r.label}|${r.st}`; if (!by.has(k)) by.set(k, new Map()); by.get(k).set(r.seed, r); }
const labels = [...new Set(rows.map((r) => r.label))];
const strats = [...new Set(rows.map((r) => r.st))];
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
for (const L of labels) {
  const list = strats.filter((s) => by.has(`${L}|${s}`)).map((s) => {
    const rs = [...by.get(`${L}|${s}`).values()];
    const f = (k) => mean(rs.map((r) => r[k] ?? 0));
    return { s, n: rs.length, score: f('score'), money: f('money'), base: f('baseHp'), kills: f('kills'), leaks: f('leaks'), built: f('fencesBuilt'), hit: f('fencesHit'), split: f('fencesSplit'), spent: f('fenceSpent'), raidF: f('raidFencedNights'), fenced: f('fencedNights'), open: f('openLeakNights'), pos: f('posHitNights'), downs: f('downs') };
  }).sort((a, b) => b.score - a.score);
  console.log(`\n## ${L}`);
  console.log('| 順位 | 戦略 | n | score | お金 | 拠点 | 撃破 | 抜かれた | 柵 張った/当たり/2本目 | 払った | 本隊の道に柵の夜 | 柵なしで抜かれた夜 | 本隊の門に立った夜 | 倒れた |');
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  list.forEach((x, i) => console.log(`| ${i + 1} | ${x.s} | ${x.n} | ${x.score.toFixed(0)} | ${x.money.toFixed(0)} | ${x.base.toFixed(0)} | ${x.kills.toFixed(0)} | ${x.leaks.toFixed(1)} | ${x.built.toFixed(1)}/${x.hit.toFixed(1)}/${x.split.toFixed(1)} | ${x.spent.toFixed(0)} | ${x.raidF.toFixed(1)} | ${x.open.toFixed(1)} | ${x.pos.toFixed(1)} | ${x.downs.toFixed(1)} |`));
  for (const a of list) {
    const ma = by.get(`${L}|${a.s}`);
    const beats = list.filter((b) => b.s !== a.s).every((b) => { const mb = by.get(`${L}|${b.s}`); let w = 0, n = 0; for (const [sd, r] of ma) { const o = mb.get(sd); if (!o) continue; n++; if (r.score > o.score) w++; } return w > n / 2; });
    if (beats) console.log(`全勝: ${a.s}`);
  }
  if (by.has(`${L}|bare`)) {
    const mb = by.get(`${L}|bare`);
    const lose = list.filter((a) => a.s !== 'bare').filter((a) => { const ma = by.get(`${L}|${a.s}`); let w = 0, n = 0; for (const [sd, r] of mb) { const o = ma.get(sd); if (!o) continue; n++; if (r.score > o.score) w++; } return w > n / 2; });
    console.log(`bare が勝ち越す相手: ${lose.length ? lose.map((x) => x.s).join(',') : '0'}`);
  }
}
const base = opt('base');
if (base) {
  for (const L of (opt('vs') ?? labels.filter((x) => x !== base).join(',')).split(',')) {
    console.log(`\n### ${base} − ${L}（1シードごとの差の平均 ± 標準誤差）`);
    for (const s of strats) {
      const a = by.get(`${base}|${s}`); const b = by.get(`${L}|${s}`);
      if (!a || !b) continue;
      const d = [...a].filter(([sd]) => b.has(sd)).map(([sd, r]) => r.score - b.get(sd).score);
      const m = mean(d); const sd = Math.sqrt(mean(d.map((x) => (x - m) ** 2)) * d.length / Math.max(1, d.length - 1));
      const se = sd / Math.sqrt(d.length);
      console.log(`- ${s}: ${m >= 0 ? '+' : ''}${m.toFixed(0)}±${se.toFixed(0)}（n=${d.length}${Math.abs(m) > 2 * se ? '、誤差の外' : ''}）`);
    }
  }
}
