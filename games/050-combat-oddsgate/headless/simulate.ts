/**
 * 050-combat-oddsgate のヘッドレス・ボット。state だけを見て Action を返す（ブラウザでも __AIP__ 越しに同じボットが動く）。
 * 使い方: npm run simulate [-- --seeds 1..20 --strategies ev,strong --forecast odds|hidden|sure --noFence --tune k=v]
 *
 * 張り方（柵）:
 *  - ev     期待値で数える: 「次の1枚」（state.fenceNext）の 見込み×耐久×fenceVal − 値段 が一番大きい門へ、正の間だけ足す
 *  - strong 強い道だけ: 見込みの一番高い道に、お金の続く限り重ねる
 *  - split  均等: 見込みの上位2本に交互に同じ数
 *  - thin   読まない: 予報を見ずに全部の道に1枚ずつ（全部の道に薄く）
 *  - p01    野望型: ev で値打ちを低めに見積もり（柵は少なめ・¥20 は残す）、HP2まで退かずに斬り合う
 *  - p02    あき型: ev で値打ちを高めに見積もり（柵は多め）、見込みの高い門の内側で待ち、HP4で退く（v1 は拠点で待つ・HP6）
 *  v2: ev 系は「見込み」でなく「重さ」（本隊の見込み×(1−分隊)＋分隊の見込み×分隊、×大きさ）で数える
 *  - bare   柵を張らず、予報を見ず、拠点で待つ（対照）
 */
import { Game, TUNE, CX, CY, GATE_D, LANE_VEC, applyPreset } from '../src/core/game';
import type { Action, Dir, EnemyState, GameState, LaneId } from '../src/core/types';
// v2: --preset 050v1 では p02 を v1 の型に戻す（v0.1.0 と同じランの確かめ用）
export const V1_BOTS: Record<string, Partial<BotCfg>> = { p02: { stand: 'center', fenceVal: 6, retreatHp: 6 } };

export interface BotCfg {
  fence: 'ev' | 'strong' | 'split' | 'thin' | 'none';
  /** 予報を読むか（読まない型は見込みを 1/3 ずつとみなす） */
  read: boolean;
  /** 夜の立ち位置: fav＝見込みの一番高い門の内側・center＝拠点・hunt＝見込みの一番高い道の湧く所の手前 */
  stand: 'fav' | 'center' | 'hunt' | 'inner';
  /** 柵の耐久1の値打ち（¥）。ev の見積もり */
  fenceVal: number;
  /** 柵に使わず残すお金 */
  reserve: number;
  /** この HP 以下で退く */
  retreatHp: number;
}

export const STRATEGIES: Record<string, BotCfg> = {
  ev: { fence: 'ev', read: true, stand: 'fav', fenceVal: 2.5, reserve: 0, retreatHp: 3 },
  strong: { fence: 'strong', read: true, stand: 'fav', fenceVal: 4, reserve: 0, retreatHp: 3 },
  split: { fence: 'split', read: true, stand: 'fav', fenceVal: 4, reserve: 0, retreatHp: 3 },
  thin: { fence: 'thin', read: false, stand: 'center', fenceVal: 4, reserve: 0, retreatHp: 3 },
  p01: { fence: 'ev', read: true, stand: 'fav', fenceVal: 3, reserve: 20, retreatHp: 2 },
  // v2: 拠点で待つ→見込みの高い門の内側、値打ち 6→4.5、HP6→4 で退く（v1 は 5位。慎重さが中位に来るか）
  p02: { fence: 'ev', read: true, stand: 'fav', fenceVal: 4.5, reserve: 0, retreatHp: 4 },
  bare: { fence: 'none', read: false, stand: 'center', fenceVal: 0, reserve: 0, retreatHp: 3 },
};

/** 実験用の上書き（run050.ts から） */
export const BOT_OPTS: { fenceVal?: number; noFence: boolean; standCenter: boolean; p02Stand?: string; set: Record<string, Record<string, string>> } = { noFence: false, standCenter: false, set: {} };

const sign = (v: number) => (v > 0 ? 1 : v < 0 ? -1 : 0);

export class Bot {
  cfg: BotCfg;
  constructor(public name: string) {
    const c = STRATEGIES[name];
    if (!c) throw new Error(`unknown strategy: ${name}`);
    this.cfg = { ...c };
    if (BOT_OPTS.fenceVal !== undefined && c.fence === 'ev' && name === 'ev') this.cfg.fenceVal = BOT_OPTS.fenceVal;
    if (BOT_OPTS.p02Stand && name === 'p02') this.cfg.stand = BOT_OPTS.p02Stand as BotCfg['stand'];
    for (const [k, v] of Object.entries(BOT_OPTS.set[name] ?? {})) (this.cfg as unknown as Record<string, unknown>)[k] = isNaN(Number(v)) ? v : Number(v);
    // 対照: 読む型も夜は拠点で待つ（立ち位置の得と柵の得を分ける）
    if (BOT_OPTS.standCenter) this.cfg.stand = 'center';
  }

  /** v2: 道ごとの「今夜この道に来る群れの重さ」（本隊の見込み×(1−分隊) ＋ 分隊がこの道に来る見込み×分隊）×大きさ。0〜1 程度 */
  threat(s: GameState): number[] {
    const p = this.probs(s).map((x) => x / 100);
    const df = s.detachFrac;
    const size = this.cfg.read && s.raidSize !== null ? s.raidSize : 1;
    return [0, 1, 2].map((l) => {
      let d = 0;
      for (let m = 0; m < 3; m++) {
        if (m === l) continue;
        // 確かな予報ではほかの2本が 0% と出るが、分隊の道は本当の見込みの比で選ばれる＝読めない（半々とみなす）
        const rest = 1 - p[m];
        d += p[m] * (rest > 1e-9 && s.forecastMode !== 'sure' ? p[l] / rest : 0.5);
      }
      return ((1 - df) * p[l] + df * d) * size;
    });
  }

  probs(s: GameState): number[] {
    if (!this.cfg.read || !s.forecast) return [100 / 3, 100 / 3, 100 / 3];
    return s.forecast;
  }

  favLane(s: GameState): LaneId | null {
    const p = this.probs(s);
    if (!this.cfg.read || !s.forecast) return null;
    let b = 0;
    for (let l = 1; l < 3; l++) if (p[l] > p[b]) b = l;
    return b as LaneId;
  }

  /** 次に柵を足す門（無ければ null） */
  nextFence(s: GameState): LaneId | null {
    if (!s.fenceOn || BOT_OPTS.noFence || s.phase !== 'day') return null;
    const c = this.cfg;
    const p = this.probs(s);
    const can = (l: number) => !s.fenceNext[l].why && s.money - s.fenceNext[l].cost >= c.reserve;
    if (c.fence === 'none') return null;
    if (c.fence === 'thin') {
      for (let l = 0; l < 3; l++) if (s.fences[l].layers === 0 && can(l)) return l as LaneId;
      return null;
    }
    if (c.fence === 'strong') {
      const f = this.favLane(s) ?? 0;
      return can(f) ? (f as LaneId) : null;
    }
    if (c.fence === 'split') {
      const order = [0, 1, 2].sort((a, b) => p[b] - p[a] || a - b).slice(0, 2);
      const [a, b] = order;
      const want = s.fences[a].layers <= s.fences[b].layers ? a : b;
      return can(want) ? (want as LaneId) : null;
    }
    // ev: 次の1枚の 重さ（見込み×大きさ、分隊込み）×耐久×値打ち − 値段
    const th = this.threat(s);
    let best: LaneId | null = null;
    let bv = 0;
    for (let l = 0; l < 3; l++) {
      if (!can(l)) continue;
      const n = s.fenceNext[l];
      const v = th[l] * n.hp * c.fenceVal - n.cost;
      if (v > bv) {
        bv = v;
        best = l as LaneId;
      }
    }
    return best;
  }

  decide(s: GameState): Action {
    const p = s.player;
    if (s.over || p.down > 0) return { type: 'wait' };
    if (s.phase === 'day') {
      const l = this.nextFence(s);
      if (l !== null) {
        const g = s.gates[l];
        if (Math.abs(g.x - p.x) <= 1 && Math.abs(g.y - p.y) <= 1) return { type: 'build' };
        // 門の内側（拠点側）のマスへ歩く
        return this.walkTo(s, CX + LANE_VEC[l].x * (GATE_D - 1), CY + LANE_VEC[l].y * (GATE_D - 1));
      }
      const st = this.standPos(s);
      return this.walkTo(s, st.x, st.y);
    }
    return this.fight(s);
  }

  standPos(s: GameState): { x: number; y: number } {
    const f = this.favLane(s);
    if (this.cfg.stand === 'center' || f === null) return { x: CX, y: CY + 1 };
    const v = LANE_VEC[f];
    const d = this.cfg.stand === 'hunt' ? 6 : this.cfg.stand === 'inner' ? 2 : GATE_D - 1;
    return { x: CX + v.x * d, y: CY + v.y * d };
  }

  fight(s: GameState): Action {
    const p = s.player;
    const es = s.enemies;
    const near = (e: EnemyState) => Math.hypot(e.x - p.x, e.y - p.y);
    if (p.hp <= this.cfg.retreatHp && es.some((e) => !e.blocked && near(e) < 2.5)) {
      // 一番近い歩いている敵から離れる
      const e = es.filter((x) => !x.blocked).sort((a, b) => near(a) - near(b))[0];
      const dx = sign(p.x - e.x);
      const dy = sign(p.y - e.y);
      const dir: Dir = Math.abs(p.x - e.x) < Math.abs(p.y - e.y) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'down' : 'up';
      return { type: 'move', dir };
    }
    // 手の届く敵がいて振れるなら斬る
    const inRange = es.filter((e) => near(e) <= TUNE.playerRange);
    if (inRange.length && p.atkCd === 0) return { type: 'attack' };
    // 狙い: 歩いている敵のうち拠点に一番近い敵。いなければ柵の前の敵（弱っている順）
    const walking = es.filter((e) => !e.blocked);
    let t: EnemyState | undefined;
    if (walking.length) t = walking.sort((a, b) => a.d - b.d)[0];
    else if (es.length) t = es.slice().sort((a, b) => a.hp - b.hp || a.id - b.id)[0];
    if (!t) {
      const st = this.standPos(s);
      return this.walkTo(s, st.x, st.y);
    }
    if (inRange.includes(t)) return { type: 'wait' };
    // 先回り: 狙いの少し先（拠点寄り）
    const v = LANE_VEC[t.lane];
    const ahead = t.blocked ? t.d - 1 : Math.max(1.5, t.d - 1.5);
    const tx = Math.round(CX + v.x * ahead);
    const ty = Math.round(CY + v.y * ahead);
    if (tx === p.x && ty === p.y) return { type: 'wait' };
    return this.walkTo(s, tx, ty);
  }

  walkTo(s: GameState, x: number, y: number): Action {
    const p = s.player;
    const dx = x - p.x;
    const dy = y - p.y;
    if (dx === 0 && dy === 0) return { type: 'wait' };
    if (Math.abs(dx) >= Math.abs(dy)) return { type: 'move', dir: dx > 0 ? 'right' : 'left' };
    return { type: 'move', dir: dy > 0 ? 'down' : 'up' };
  }
}

export function runOne(seed: number, strategy: string, maxTicks = 10000): Record<string, number | string> {
  const g = new Game(seed);
  const bot = new Bot(strategy);
  let s = g.getState();
  while (!s.over && s.tick < maxTicks) {
    g.step(bot.decide(s));
    s = g.getState();
  }
  return { strategy, seed, ...s.metrics, baseHp: s.baseHp, ticks: s.tick };
}

function parseSeeds(v: string): number[] {
  return v.split(',').flatMap((part) => {
    const m = part.match(/^(\d+)\.\.(\d+)$/);
    if (!m) return [Number(part)];
    const out: number[] = [];
    for (let i = Number(m[1]); i <= Number(m[2]); i++) out.push(i);
    return out;
  });
}

export function applyCli(args: string[]): void {
  const val = (n: string) => {
    const i = args.indexOf(`--${n}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  applyPreset(val('preset'));
  if (val('preset') === '050v1') for (const [n, c] of Object.entries(V1_BOTS)) for (const [k, v] of Object.entries(c)) (BOT_OPTS.set[n] ??= {})[k] = String(v);
  const f = val('forecast');
  if (f) TUNE.forecastMode = ({ sure: 1, hidden: 2, odds: 3 } as Record<string, number>)[f];
  if (args.includes('--noFence')) TUNE.fenceOn = 0;
  for (const kv of (val('tune') ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (!(k in TUNE)) throw new Error(`unknown tune key: ${k}`);
    (TUNE as unknown as Record<string, number>)[k] = Number(v);
  }
  if (val('fenceVal')) BOT_OPTS.fenceVal = Number(val('fenceVal'));
  if (args.includes('--standCenter')) BOT_OPTS.standCenter = true;
  if (val('p02Stand')) BOT_OPTS.p02Stand = val('p02Stand');
  // 実験用: --botSet ev.retreatHp=2,p02.stand=fav
  for (const kv of (val('botSet') ?? '').split(',').filter(Boolean)) {
    const [nk, v] = kv.split('=');
    const [n, k] = nk.split('.');
    (BOT_OPTS.set[n] ??= {})[k] = v;
  }
}

if (typeof process !== 'undefined' && process.argv[1] && /simulate\.ts$/.test(process.argv[1])) {
  const args = process.argv.slice(2);
  applyCli(args);
  const val = (n: string) => {
    const i = args.indexOf(`--${n}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const seeds = parseSeeds(val('seeds') ?? '1..20');
  const strategies = (val('strategies') ?? Object.keys(STRATEGIES).join(',')).split(',');
  const out: Record<string, Record<string, number>> = {};
  for (const st of strategies) {
    const rows = seeds.map((sd) => runOne(sd, st));
    const avg: Record<string, number> = {};
    for (const k of Object.keys(rows[0])) {
      if (typeof rows[0][k] !== 'number' || k === 'seed') continue;
      avg[k] = Math.round((rows.reduce((a, r) => a + (r[k] as number), 0) / rows.length) * 100) / 100;
    }
    out[st] = avg;
  }
  console.log(JSON.stringify({ game: '050-combat-oddsgate', seeds: `${seeds[0]}..${seeds[seeds.length - 1]}`, forecast: TUNE.forecastMode, fenceOn: TUNE.fenceOn, results: out }, null, 1));
}
