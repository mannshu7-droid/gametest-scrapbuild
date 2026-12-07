// 050新規: 一括実行。1ラン1行の JSON（戦略・シード・条件・score と柵の指標）を出す。並列は呼ぶ側でシードを分けて回す（049 の run049.ts の形）。
// 使い方: npx tsx headless/run050.ts --strategies ev,strong --seeds 1..80 [--forecast odds|hidden|sure] [--noFence] [--tune k=v,...] [--fenceVal 4] [--label X]
import { runOne, applyCli } from './simulate';
const args = process.argv.slice(2);
applyCli(args);
const val = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const seeds = (val('seeds') ?? '1').split(',').flatMap((part) => {
  const m = part.match(/^(\d+)\.\.(\d+)$/);
  if (!m) return [Number(part)];
  const out: number[] = [];
  for (let i = Number(m[1]); i <= Number(m[2]); i++) out.push(i);
  return out;
});
const label = val('label') ?? '';
for (const st of (val('strategies') ?? 'ev').split(',')) {
  for (const sd of seeds) {
    const r = runOne(sd, st);
    console.log(JSON.stringify({ label, st, seed: sd, ...r, strategy: undefined }));
  }
}
