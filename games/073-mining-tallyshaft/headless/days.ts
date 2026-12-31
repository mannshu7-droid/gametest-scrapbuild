/** 坑×★ の 1 日の稼ぎを数える（DAY_TABLE の元）: tsx headless/days.ts shallow 1 30 [tune] */
import { runOne } from '../headless/simulate';
import { TUNE } from '../src/core/game';
const [bot, a, b, tune] = process.argv.slice(2);
for (const kv of (tune ?? '').split(',').filter(Boolean)) { const [k, v] = kv.split('='); (TUNE as any)[k] = Number(v); }
for (let sd = +a; sd <= +b; sd++) { const st = runOne(sd, bot); for (const d of st.metrics.days) console.log([bot, sd, ...d].join(' ')); }
