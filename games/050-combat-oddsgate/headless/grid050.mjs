// 050 v2: 選別用。1案を 320シード×7型×3条件（確率つき・見えない・柵なし）で回し、合格線を1行で出す（1案約10秒、nproc=4）。
// 使い方: node headless/grid050.mjs 名前 'k=v,k=v' ['--botSet ev.retreatHp=2']。出力は $HOME/work/g_名前/
// 1案を 320シード×7型×3条件で回し、合格線5つを1行で出す
import { execSync, spawn } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
const [name, tune = '', extra = ''] = process.argv.slice(2);
const G = new URL('..', import.meta.url).pathname;
const d = `${process.env.HOME}/work/g_${name}`; mkdirSync(d, { recursive: true });
const S = 'ev,strong,split,thin,p01,p02,bare';
const T = tune ? `--tune ${tune}` : '';
const conds = [['odds', ''], ['hidden', '--forecast hidden'], ['nofence', '--noFence']];
const jobs = [];
for (const [L, f] of conds) for (const [a, b] of [[1, 160], [161, 320]]) jobs.push(`npx tsx headless/run050.ts --strategies ${S} --seeds ${a}..${b} ${T} ${extra} ${f} --label ${L} > ${d}/${L}_${a}.jsonl`);
await Promise.all(jobs.map((j) => new Promise((r) => spawn('bash', ['-c', j], { cwd: G, stdio: 'inherit' }).on('exit', r))));
const rows = conds.flatMap(([L]) => [1, 161].map((a) => readFileSync(`${d}/${L}_${a}.jsonl`, "utf-8"))).join("\n").split('\n').filter(Boolean).map((l) => JSON.parse(l));
const idx = new Map(); for (const r of rows) idx.set(`${r.label}|${r.st}|${r.seed}`, r);
const strats = S.split(',');
const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
const seeds = (g) => Array.from({ length: 80 }, (_, i) => g * 80 + i + 1);
const all = Array.from({ length: 320 }, (_, i) => i + 1);
const avg = (L, s, k, ss = all) => mean(ss.map((sd) => idx.get(`${L}|${s}|${sd}`)[k] ?? 0));
const diff = (s, L2) => { const x = all.map((sd) => idx.get(`odds|${s}|${sd}`).score - idx.get(`${L2}|${s}|${sd}`).score); const m = mean(x); const se = Math.sqrt(mean(x.map((v) => (v - m) ** 2)) * x.length / (x.length - 1) / x.length); return [m, se]; };
const order = strats.map((s) => [s, avg('odds', s, 'score')]).sort((a, b) => b[1] - a[1]);
const aws = [];
for (let g = 0; g < 4; g++) { const ss = seeds(g); for (const a of strats) { if (strats.filter((b) => b !== a).every((b) => ss.filter((sd) => idx.get(`odds|${a}|${sd}`).score > idx.get(`odds|${b}|${sd}`).score).length > 40)) aws.push(`${g + 1}:${a}`); } }
const bareBeats = strats.filter((a) => a !== 'bare' && all.filter((sd) => idx.get(`odds|bare|${sd}`).score > idx.get(`odds|${a}|${sd}`).score).length > 160);
const f = ([m, se]) => `${m >= 0 ? '+' : ''}${m.toFixed(0)}±${se.toFixed(0)}${Math.abs(m) > 2 * se ? '*' : ''}`;
console.log(`=== ${name} [${tune} ${extra}]`);
console.log('  順位: ' + order.map(([s, v]) => `${s} ${v.toFixed(0)}(2本目${avg('odds', s, 'fencesSplit').toFixed(1)})`).join(' | '));
console.log(`  全勝 ${aws.length}/4: ${aws.join(' ') || 'なし'} | thin ${order.findIndex(([s]) => s === 'thin') + 1}位 | bare勝ち越し ${bareBeats.join(',') || 0}`);
console.log('  予報: ' + strats.filter((s) => s !== 'thin' && s !== 'bare').map((s) => `${s} ${f(diff(s, 'hidden'))}`).join(' '));
console.log('  柵:   ' + strats.filter((s) => s !== 'bare').map((s) => `${s} ${f(diff(s, 'nofence'))}`).join(' '));
