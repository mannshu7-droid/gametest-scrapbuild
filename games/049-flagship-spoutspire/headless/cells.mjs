// 041新規（043 で shift・帯の列を追加）: `npm run simulate -- ... --cell <名前>` のログ（{"cell":...} の行）を集めて、セルごとの要約と合格線の数を出す。
// 使い方: node headless/cells.mjs <ログ>... （ラベルは「条件:シードの組」。同じ条件の組は80合計の順位にもまとめる）
// 出すもの: セルごとの 1位・2位・1〜2位の差・全勝・大差の全勝・bare が勝ち越す相手・p02 の順位、
//          全勝のいるセル／大差の全勝／差3%以内の数、条件ごとの合計（平均）の順位、`_r3` と `_d0` の対で迷いの罰（bare を除く各戦略の比の平均）
import { readFileSync } from 'node:fs';

const cells = [];
for (const f of process.argv.slice(2)) {
  for (const line of readFileSync(f, 'utf-8').split('\n')) {
    if (!line.startsWith('{"cell"')) continue;
    cells.push(JSON.parse(line).cell);
  }
}
if (!cells.length) {
  console.error('cell の行がありません');
  process.exit(1);
}
const pct = (x) => `${(x * 100).toFixed(1)}%`;
console.log('| セル | 1位 | 2位 | 1〜2位の差 | 全勝 | bareが勝ち越す | p02 の順位 | shift の順位（外した/塞いだ割合/崩された段） | pusher の順位 |');
console.log('|---|---|---|---|---|---|---|---|---|');
for (const c of cells) {
  const p02 = c.rows.findIndex((r) => r.name === 'p02') + 1;
  const shIdx = c.rows.findIndex((r) => r.name === 'shift');
  const sh = c.rows[shIdx];
  const pu = c.rows.findIndex((r) => r.name === 'pusher') + 1;
  console.log(
    `| ${c.label} | ${c.top} ${c.rows[0].score} | ${c.second} ${c.rows[1].score} | ${pct(c.gap)} | ${c.sweep ?? 'なし'}${c.bigSweep ? '（大差）' : c.sweep && c.gap < 0.01 ? '（僅差）' : ''} | ${c.bareBeats.length ? c.bareBeats.join(',') : '0'} | ${p02 || '-'} | ${sh ? `${shIdx + 1}位 ${sh.score}（${sh.unbeams ?? '-'}/${sh.faced ?? '-'}/${sh.razed ?? '-'}）` : '-'} | ${pu || '-'} |`,
  );
}
const sweeps = cells.filter((c) => c.sweep);
const bigs = cells.filter((c) => c.bigSweep);
const close = cells.filter((c) => c.close);
// 041 3回目: 僅差の全勝（全勝かつ1〜2位の差1%未満）を別に数える
const NARROW = 0.01;
const narrows = sweeps.filter((c) => c.gap < NARROW);
console.log(`\n全勝のいるセル ${sweeps.length}/${cells.length}（${sweeps.map((c) => `${c.label}:${c.sweep}`).join(' ')}）`);
console.log(`僅差の全勝（差1%未満） ${narrows.length}/${cells.length}、全勝から僅差を除く ${sweeps.length - narrows.length}/${cells.length}`);
console.log(`大差の全勝 ${bigs.length}/${cells.length}、差3%以内 ${close.length}/${cells.length}、bare が勝ち越す相手のいるセル ${cells.filter((c) => c.bareBeats.length).length}`);

// 条件ごとの合計（組の平均）
const byCond = new Map();
for (const c of cells) {
  const cond = c.label.split(':')[0];
  if (!byCond.has(cond)) byCond.set(cond, []);
  byCond.get(cond).push(c);
}
const totals = new Map();
console.log('\n| 条件（組の平均） | 順位（score） |');
console.log('|---|---|');
for (const [cond, cs] of byCond) {
  const names = cs[0].rows.map((r) => r.name);
  const avg = names
    .map((n) => {
      const xs = cs.map((c) => c.rows.find((r) => r.name === n));
      const m = (k) => xs.reduce((a, r) => a + r[k] * 1, 0) / xs.length;
      return { name: n, score: m('score'), plunder: m('plunder'), holds: m('holds'), collapses: m('collapses'), hEnd: m('hEnd'), unbeams: m('unbeams'), faced: m('faced'), razed: m('razed'), rescues: m('rescues'), band: m('band'), bareNights: m('bareNights') };
    })
    .sort((a, b) => b.score - a.score);
  totals.set(cond, avg);
  console.log(`| ${cond}（${cs.length}組） | ${avg.map((r, i) => `${i + 1}.${r.name} ${r.score.toFixed(0)}`).join(' / ')} |`);
}
console.log('\n| 条件 | 戦略 | 荒らされ | 柵で止めた | 崩落 | 塔の高さ（終わり） | 外した組 | 帯を塞いだ割合 | 崩された段 | 救助 | 帯で入った割合 | 外して柵なしの夜 |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const [cond, avg] of totals) {
  for (const r of avg) if (['weave', 'shift', 'p02', 'pusher', 'p01', 'spireAll'].includes(r.name)) console.log(`| ${cond} | ${r.name} | ${r.plunder.toFixed(0)} | ${r.holds.toFixed(1)} | ${r.collapses.toFixed(2)} | ${r.hEnd.toFixed(2)} | ${(r.unbeams ?? 0).toFixed(1)} | ${(r.faced ?? 0).toFixed(2)} | ${(r.razed ?? 0).toFixed(1)} | ${(r.rescues ?? 0).toFixed(2)} | ${(r.band ?? 0).toFixed(2)} | ${Number.isFinite(r.bareNights) ? r.bareNights.toFixed(2) : '-'} |`);
}
// 迷いの罰（X_r3 / X_d0）
for (const [cond, avg] of totals) {
  if (!cond.endsWith('_r3')) continue;
  const base = totals.get(cond.replace(/_r3$/, '_d0'));
  if (!base) continue;
  const ratios = avg
    .filter((r) => r.name !== 'bare')
    .map((r) => ({ name: r.name, ratio: r.score / base.find((b) => b.name === r.name).score - 1 }));
  const meanRatio = ratios.reduce((a, r) => a + r.ratio, 0) / ratios.length;
  console.log(`\n迷いの罰 ${cond}: 平均 ${pct(meanRatio)}（${ratios.map((r) => `${r.name} ${pct(r.ratio)}`).join('・')}）`);
}
