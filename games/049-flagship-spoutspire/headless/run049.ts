// 049新規: 一括実行。1ラン1行の JSON（戦略・シード・条件・score と樋の指標）を出す。並列は呼ぶ側でシードを分けて回す。
// 使い方: npx tsx headless/run049.ts --strategies rain,pusher --seeds 1..80 [--weather odds|rain|hidden|none] [--noTrough] [--betStyle ev|strong|even] [--tune k=v,...] [--preset 047] [--label X]
import { TUNE, PRESET_047, PRESET_049V1, PRESET_049V2 } from '../src/core/game';
import { runOne, setBot049 } from './simulate';
const args = process.argv.slice(2);
const val = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
if (val('preset') === '047') Object.assign(TUNE, PRESET_047);
if (val('preset') === '049v1') Object.assign(TUNE, PRESET_049V1);
if (val('preset') === '049v2') Object.assign(TUNE, PRESET_049V2);
const w = val('weather');
if (w) TUNE.weather = ({ none: 0, rain: 1, hidden: 2, odds: 3 } as Record<string, number>)[w];
for (const kv of (val('tune') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  if (!(k in TUNE)) throw new Error(`unknown tune key: ${k}`);
  (TUNE as unknown as Record<string, number>)[k] = Number(v);
}
setBot049({ noTrough: args.includes('--noTrough'), betStyle: (val('betStyle') as 'ev' | 'strong' | 'even' | undefined) ?? null, segValue: val('segValue') ? Number(val('segValue')) : undefined, rangeValue: val('rangeValue') ? Number(val('rangeValue')) : undefined });
const seeds = (val('seeds') ?? '1').split(',').flatMap((part) => {
  const m = part.match(/^(\d+)\.\.(\d+)$/);
  if (!m) return [Number(part)];
  const out: number[] = [];
  for (let i = Number(m[1]); i <= Number(m[2]); i++) out.push(i);
  return out;
});
const label = val('label') ?? '';
for (const st of (val('strategies') ?? 'rain').split(',')) {
  for (const sd of seeds) {
    const r = runOne(sd, st, Number(val('maxTicks') ?? 20000)) as unknown as Record<string, unknown>;
    const keep = ['score', 'moneyEarned', 'troughsPlaced', 'troughsHit', 'troughsWasted', 'troughSpent', 'troughSavedSegs', 'troughSavedValue', 'troughSaves', 'troughSplits', 'bothNights', 'coverMissNights', 'wallMissNights', 'rainLost', 'rescues', 'segmentsLost', 'towerCollapses'];
    const o: Record<string, unknown> = { label, st, seed: sd };
    for (const k of keep) if (r[k] !== undefined) o[k] = r[k];
    console.log(JSON.stringify(o));
  }
}
