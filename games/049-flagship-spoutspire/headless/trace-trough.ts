// デバッグ用（047）: 1ランで、昼の樋を据えられる時間に今夜の雨の帯にいた tick の「据えられない理由」と、日ごとの樋・濡れた鉱脈を数える。npx tsx headless/trace-trough.ts <戦略> <seed>
import { Game } from '../src/core/game';
import { Bot } from './simulate';
const [name, seed] = process.argv.slice(2);
const g = new Game(Number(seed), 'tremor');
g.tickLimit = 20000;
const bot = new Bot(name);
const why: Record<string, number> = {};
let day = -1;
const days: string[] = [];
while (!g.over && g.tick < 20000) {
  const s = g.getState();
  if (s.metrics.nightsSurvived !== day && s.phase === 'day') {
    day = s.metrics.nightsSurvived;
    days.push(`d${day} rain=${JSON.stringify(s.nextRain)} wets=${s.wets.length} placed=${s.metrics.troughsPlaced} wetMined=${s.metrics.wetMined}`);
  }
  if (s.troughOpen && s.nextRain.includes(s.player.y <= 1 ? 0 : s.player.y === 2 ? 1 : 2)) {
    const k = s.troughWhyNot ?? 'OK';
    why[k] = (why[k] ?? 0) + 1;
  }
  g.step(bot.decide(s));
}
console.log(days.join('\n'));
console.log(why);
