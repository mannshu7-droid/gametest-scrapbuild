// 049新規: run049.ts の JSON 行を集計する。node headless/pair049.mjs <jsonl>... [--base 条件] [--vs 条件,条件]
// 出すもの: 条件ごとの戦略の平均 score（順位）・樋の指標、--base に対する各条件の「1シードごとの差の平均 ± 標準誤差」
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
    return { s, n: rs.length, score: f('score'), placed: f('troughsPlaced'), hit: f('troughsHit'), spent: f('troughSpent'), saved: f('troughSavedSegs'), savedV: f('troughSavedValue'), both: f('bothNights'), coverMiss: f('coverMissNights'), rainLost: f('rainLost') };
  }).sort((a, b) => b.score - a.score);
  console.log(`\n## ${L}`);
  console.log('| 順位 | 戦略 | n | score | 樋 据えた/当たり | 払った | 守った段(値段) | 柵も支えも | 雨で崩れた段 |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  list.forEach((x, i) => console.log(`| ${i + 1} | ${x.s} | ${x.n} | ${x.score.toFixed(0)} | ${x.placed.toFixed(1)}/${x.hit.toFixed(1)} | ${x.spent.toFixed(0)} | ${x.saved.toFixed(1)}(${x.savedV.toFixed(0)}) | ${x.both.toFixed(1)} | ${x.rainLost.toFixed(1)} |`));
  // 全勝: 1対1でほかの全員に過半数のシードで勝つ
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
