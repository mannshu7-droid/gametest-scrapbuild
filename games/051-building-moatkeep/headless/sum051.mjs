// run051.mjs の出力を組ごと・型ごとにまとめる。 node headless/sum051.mjs a.json [b.json（対照）]
import { readFileSync } from 'node:fs';
const A = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const B = process.argv[3] ? JSON.parse(readFileSync(process.argv[3], 'utf8')) : null;
const r2 = (v) => Math.round(v * 100) / 100;
const strategies = [...new Set(Object.values(A).flat().map((r) => r.strategy))];
const groups = Object.keys(A);
const avg = (rs, f) => rs.reduce((a, r) => a + f(r), 0) / rs.length;
console.log('型 | ' + groups.map((g) => g + ' 勝率/拠点').join(' | ') + ' | 全320: 勝率 拠点 撃破(弩/トゲ/樽/埋/油) 油壺/燃えた 登った 抜かれた 壊された壁 落ちた 回り込み 道の変化 山場5分内 最初の山場秒');
for (const st of strategies) {
  const cells = groups.map((g) => {
    const rs = A[g].filter((r) => r.strategy === st);
    return `${r2(avg(rs, (r) => +r.won))}/${r2(avg(rs, (r) => r.baseHp))}`;
  });
  const all = groups.flatMap((g) => A[g].filter((r) => r.strategy === st));
  const big = all.filter((r) => r.firstBigKillSec >= 0);
  console.log(
    `${st} | ${cells.join(' | ')} | ${r2(avg(all, (r) => +r.won))} ${r2(avg(all, (r) => r.baseHp))} ${r2(avg(all, (r) => r.kills))}(${r2(avg(all, (r) => r.killsBy.base))}/${r2(avg(all, (r) => r.killsBy.spike))}/${r2(avg(all, (r) => r.killsBy.barrel))}/${r2(avg(all, (r) => r.killsBy.bury))}/${r2(avg(all, (r) => r.killsBy.oil ?? 0))}) ${r2(avg(all, (r) => r.oils ?? 0))}/${r2(avg(all, (r) => r.oilBurns ?? 0))} ${r2(avg(all, (r) => r.climbs ?? 0))} ${r2(avg(all, (r) => r.breaches))} ${r2(avg(all, (r) => r.wallsBroken))} ${r2(avg(all, (r) => r.falls))} ${r2(avg(all, (r) => r.detour))} ${r2(avg(all, (r) => r.pathChanged))} ${r2(avg(all, (r) => +(r.firstBigKillSec >= 0 && r.firstBigKillSec <= 300)))} ${big.length ? r2(avg(big, (r) => r.firstBigKillSec)) : '-'}`,
  );
}
// 全勝（1シードごとに点が最大の型）
console.log('\n組ごとの1位の数（シードごとに点が最大、同点は分ける）');
for (const g of groups) {
  const bySeed = {};
  for (const r of A[g]) (bySeed[r.seed] ??= []).push(r);
  const wins = {};
  for (const rs of Object.values(bySeed)) {
    const mx = Math.max(...rs.map((r) => r.score));
    const top = rs.filter((r) => r.score === mx);
    for (const t of top) wins[t.strategy] = (wins[t.strategy] ?? 0) + 1 / top.length;
  }
  console.log(g, Object.entries(wins).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${r2(v)}`).join('・'));
}
if (B) {
  console.log('\n対照との差（A − B、1シードごとの差の平均 ± 標準誤差、拠点の耐久）');
  for (const st of strategies) {
    const d = [];
    for (const g of groups) {
      const a = A[g].filter((r) => r.strategy === st);
      const b = (B[g] ?? []).filter((r) => r.strategy === st);
      for (const r of a) {
        const q = b.find((x) => x.seed === r.seed);
        if (q) d.push(r.baseHp - q.baseHp);
      }
    }
    if (!d.length) continue;
    const m = d.reduce((x, y) => x + y, 0) / d.length;
    const sd = Math.sqrt(d.reduce((x, y) => x + (y - m) ** 2, 0) / (d.length - 1));
    console.log(`${st}: ${r2(m)} ± ${r2(sd / Math.sqrt(d.length))}（n=${d.length}）`);
  }
}
