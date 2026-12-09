/**
 * 052-combat-meltfield のヘッドレス検証。ボットの型（企画）ごとに N シード回し、指標を JSON で出す。
 *
 *   npm run simulate                                   # 既定: 全型×10シード
 *   npm run simulate -- --seeds 1-80 --strategies p01,only-aura --tune evo=0
 *   npm run simulate -- --seeds 1-80 --runs            # 1ランずつの結果
 *
 * ブラウザでも同じボットを動かせるように、CLI 部分は typeof process で守る（docs/ai-interface.md）。
 */
import { Game, TUNE, VERSION, WEAPONS, ENEMIES, applyPreset, pairOf } from '../src/core/game';
import { mulberry32 } from '../src/core/rng';
import { WEAPON_IDS, type Action, type Choice, type GameState, type PassiveId, type WeaponId } from '../src/core/types';

export interface BotCfg {
  name: string;
  plan: string;
  start: WeaponId | 'random';
  pick: 'only' | 'p01' | 'hint' | 'random';
  still?: boolean;
}

export const PERSONAS: BotCfg[] = [
  { name: 'p01', plan: '組み合わせを先に揃える（進化の組・範囲・力を優先、香炉から）', start: 'aura', pick: 'p01' },
  { name: 'p02', plan: '「次の1つ」に従い、見た目が楽しい回る札から', start: 'orbit', pick: 'hint' },
  { name: 'hint', plan: '「次の1つ」だけに従う（鞭から）', start: 'whip', pick: 'hint' },
  ...WEAPON_IDS.map((w): BotCfg => ({ name: 'only-' + w, plan: `${WEAPONS[w].name}だけで10分生き残る説（ほかの武器は取らない）`, start: w, pick: 'only' })),
  { name: 'random', plan: 'でたらめに選ぶ（対照）', start: 'random', pick: 'random' },
  { name: 'still', plan: '動かない（P01 の選び方、歩きの値打ちの対照）', start: 'aura', pick: 'p01', still: true },
];

/** 敵の危なさを数える距離（マス） */
export const BOT = { dangerR: 1 };
/** 武器ごとの好む間合い（マス）。持っている中で一番近い物に合わせる */
const REACH: Record<WeaponId, number> = { whip: 1.3, aura: 0.7, orbit: 2.0, wand: 2.2, knife: 2.2, pot: 2.0 };
let DANGER_R = 2.2;
const P_ORDER: PassiveId[] = ['might', 'area', 'haste', 'amount', 'heart', 'magnet'];
const W_PREF: WeaponId[] = ['aura', 'pot', 'orbit', 'knife', 'wand', 'whip'];

export class Bot {
  private rng: () => number;
  constructor(public cfg: BotCfg, seed = 1) {
    this.rng = mulberry32(seed * 7919 + 3);
  }

  decide(s: GameState): Action {
    if (s.choices) return { type: 'pick', index: this.choose(s, s.choices) };
    if (this.cfg.still) return { type: 'wait' };
    return this.move(s);
  }

  // ───── 選び方 ─────

  private choose(s: GameState, cs: Choice[]): number {
    const c = this.cfg;
    if (s.weapons.length === 0) {
      const w = c.start === 'random' ? WEAPON_IDS[Math.floor(this.rng() * 6)] : c.start;
      return cs.findIndex((x) => x.id === w);
    }
    if (c.pick === 'random') return Math.floor(this.rng() * cs.length);
    if (c.pick === 'hint') return s.recommend;
    const owned = (id: string) => s.weapons.find((w) => w.id === id);
    const pLv = (id: string) => s.passives.find((p) => p.id === id)?.lv ?? 0;
    let best = -1;
    let bestV = 0;
    cs.forEach((ch, i) => {
      let v = 0;
      if (ch.kind === 'heal') v = 0.5;
      else if (ch.kind === 'weapon' && ch.toLv > 5) v = c.pick === 'only' ? 2.6 : 1.5; // 極は組・受け身の後
      else if (ch.kind === 'weapon') {
        if (c.pick === 'only') v = owned(ch.id) ? 10 : -1;
        else if (owned(ch.id)) v = pLv(WEAPONS[ch.id as WeaponId].pair) > 0 ? 6 + ch.toLv * 0.1 : 4 + ch.toLv * 0.1;
        else v = 3 + (6 - W_PREF.indexOf(ch.id as WeaponId)) * 0.1;
      } else {
        const pid = ch.id as PassiveId;
        const forMine = owned(pairOf(pid));
        if (forMine && pLv(pid) === 0) v = 7;
        else v = 2 + (6 - P_ORDER.indexOf(pid)) * 0.1 + (forMine ? 0.5 : 0);
        if (pid === 'heart' && s.player.hp < s.player.maxHp * 0.4) v += 2;
      }
      if (v > bestV) {
        bestV = v;
        best = i;
      }
    });
    return best; // -1 なら見送り
  }

  // ───── 歩き方（危なさの場で9通りを比べる） ─────

  private move(s: GameState): Action {
    DANGER_R = BOT.dangerR * Math.min(2.2, ...s.weapons.map((w) => REACH[w.id]));
    const p = s.player;
    const near = s.enemies.filter((e) => Math.abs(e.x - p.x) < 7 && Math.abs(e.y - p.y) < 7);
    let gem: { x: number; y: number } | null = null;
    let gd = 144;
    for (const g of s.gems) {
      const d = (g.x - p.x) ** 2 + (g.y - p.y) ** 2;
      if (d < gd) {
        gd = d;
        gem = g;
      }
    }
    const chest = s.chests[0] ?? null;
    let bestA: Action = { type: 'wait' };
    let bestV = -Infinity;
    const sp = TUNE.playerSpeed;
    for (let dx = -1 as -1 | 0 | 1; dx <= 1; dx++)
      for (let dy = -1 as -1 | 0 | 1; dy <= 1; dy++) {
        const k = dx && dy ? Math.SQRT1_2 : 1;
        // 2歩先まで見る
        const x = p.x + dx * sp * k * 2;
        const y = p.y + dy * sp * k * 2;
        let danger = 0;
        for (const e of near) {
          const def = ENEMIES[e.kind];
          let ex = e.x;
          let ey = e.y;
          if (e.life >= 0) {
            ex += e.vx * 4;
            ey += e.vy * 4;
          }
          const d = Math.hypot(ex - x, ey - y) - def.r - 0.3;
          const w = def.dmg;
          // 大物と横切る群れは早めに避ける
          const R = e.kind === 'elite' ? Math.max(DANGER_R, 2) : e.kind === 'brute' || e.life >= 0 ? Math.max(DANGER_R, 1.4) : DANGER_R;
          if (d < R) danger += w * (R - d) ** 2;
          if (d < 0.15) danger += w * 10;
        }
        let v = -danger;
        if (gem) v += 25 / (1 + Math.hypot(gem.x - x, gem.y - y));
        if (chest) v += 40 / (1 + Math.hypot(chest.x - x, chest.y - y));
        if (dx === 0 && dy === 0) v += 0.05;
        if (v > bestV) {
          bestV = v;
          bestA = { type: 'move', dx: dx as -1 | 0 | 1, dy: dy as -1 | 0 | 1 };
        }
      }
    return bestA;
  }
}

export interface RunResult {
  strategy: string;
  seed: number;
  won: boolean;
  survivedSec: number;
  kills: number;
  level: number;
  killsBy: Record<WeaponId, number>;
  dmgBy: Record<WeaponId, number>;
  evolutions: { w: WeaponId; sec: number }[];
  firstMeltSec: number;
  maxMelt3s: number;
  maxCombo: number;
  killsPerMin: number[];
  dmgPerMin: number[];
  minHp: number;
  powerLv: number;
  hurtTaken: number;
  picks: string[];
  weapons: string[];
}

export function runOne(seed: number, cfg: BotCfg): RunResult {
  const g = new Game(seed);
  const bot = new Bot(cfg, seed);
  let s = g.getState();
  let guard = 0;
  while (!s.over && guard++ < 200000) {
    g.step(bot.decide(s));
    s = g.peek() as GameState;
  }
  const m = s.metrics;
  return {
    strategy: cfg.name,
    seed,
    won: s.won,
    survivedSec: m.survivedSec,
    kills: m.kills,
    level: s.level,
    killsBy: m.killsBy,
    dmgBy: m.dmgBy,
    evolutions: m.evolutions,
    firstMeltSec: m.firstMeltSec,
    maxMelt3s: m.maxMelt3s,
    maxCombo: m.maxCombo,
    killsPerMin: m.killsPerMin,
    dmgPerMin: m.dmgPerMin.map((x) => Math.round(x)),
    minHp: Math.round(m.minHp),
    powerLv: m.powerLv,
    hurtTaken: Math.round(m.hurtTaken),
    picks: m.picks,
    weapons: s.weapons.map((w) => w.id + w.lv + (w.evo ? '*' : '')),
  };
}

function parseSeeds(t: string): number[] {
  const out: number[] = [];
  for (const part of t.split(',')) {
    const [a, b] = part.split('-').map(Number);
    for (let i = a; i <= (b ?? a); i++) out.push(i);
  }
  return out;
}

export function summarize(rs: RunResult[]) {
  const n = rs.length;
  const avg = (f: (r: RunResult) => number) => +(rs.reduce((a, r) => a + f(r), 0) / Math.max(1, n)).toFixed(2);
  const evoRuns = rs.filter((r) => r.evolutions.length);
  return {
    n,
    winRate: avg((r) => (r.won ? 1 : 0)),
    survivedSec: avg((r) => r.survivedSec),
    kills: avg((r) => r.kills),
    level: avg((r) => r.level),
    evolutions: avg((r) => r.evolutions.length),
    firstEvoSec: evoRuns.length ? +(evoRuns.reduce((a, r) => a + r.evolutions[0].sec, 0) / evoRuns.length).toFixed(0) : -1,
    firstMeltSec: avg((r) => (r.firstMeltSec < 0 ? 600 : r.firstMeltSec)),
    meltIn5min: avg((r) => (r.firstMeltSec >= 0 && r.firstMeltSec <= 300 ? 1 : 0)),
    maxMelt3s: avg((r) => r.maxMelt3s),
    maxCombo: avg((r) => r.maxCombo),
    minHp: avg((r) => r.minHp),
    powerLv: avg((r) => r.powerLv),
    killsPerMin: Array.from({ length: 10 }, (_, i) => avg((r) => r.killsPerMin[i] ?? 0)),
    dmgPerMin: Array.from({ length: 10 }, (_, i) => avg((r) => r.dmgPerMin[i] ?? 0)),
    killsBy: Object.fromEntries(WEAPON_IDS.map((w) => [w, avg((r) => r.killsBy[w])])),
  };
}

function main(argv: string[]) {
  const arg = (k: string) => {
    const i = argv.indexOf('--' + k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  applyPreset(arg('preset'));
  for (const kv of (arg('tune') ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (k in TUNE) (TUNE as Record<string, number>)[k] = Number(v);
    else if (k.startsWith('bot.')) (BOT as Record<string, number>)[k.slice(4)] = Number(v);
    else throw new Error('unknown tune ' + k);
  }
  const seeds = parseSeeds(arg('seeds') ?? '1-10');
  const names = (arg('strategies') ?? PERSONAS.map((p) => p.name).join(',')).split(',');
  const out: Record<string, unknown> = {};
  const all: RunResult[] = [];
  for (const nm of names) {
    const cfg = PERSONAS.find((p) => p.name === nm);
    if (!cfg) throw new Error('unknown strategy ' + nm);
    const rs = seeds.map((sd) => runOne(sd, cfg));
    all.push(...rs);
    out[nm] = summarize(rs);
  }
  if (argv.includes('--runs')) console.log(JSON.stringify(all));
  else console.log(JSON.stringify({ version: VERSION, seeds: `${seeds[0]}-${seeds[seeds.length - 1]}`, tune: TUNE, summary: out }, null, 1));
}

if (typeof process !== 'undefined' && process.argv?.[1]?.includes('simulate')) main(process.argv.slice(2));
