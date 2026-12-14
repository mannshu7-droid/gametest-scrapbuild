/**
 * 055-combat-callfall のヘッドレス検証。ボットの型（持ち込みと読み方）ごとに N シード回し、指標を JSON で出す。
 *
 *   npm run simulate                                         # 既定: 全型×10シード
 *   npm run simulate -- --seeds 1-80 --strategies hint,naive --tune delayMul=0
 *   npm run simulate -- --seeds 1-80 --runs                  # 1ランずつの結果
 *
 * ブラウザでも同じボットを動かせるように、CLI 部分は typeof process で守る（docs/ai-interface.md）。
 */
import { Game, TUNE, VERSION, STRATS, ENEMIES, applyPreset } from '../src/core/game';
import { mulberry32 } from '../src/core/rng';
import { STRAT_IDS, type Action, type Enemy, type GameState, type StratId } from '../src/core/types';

export interface BotCfg {
  name: string;
  plan: string;
  /** 持ち込み（'hint' はおすすめ、'random' はでたらめ） */
  loadout: StratId[] | 'hint' | 'random';
  /** 'lead' 着弾の時に群れが居る所を読んで投げる / 'naive' 今いる所へ投げる / 'none' 呼ばない */
  aim: 'lead' | 'naive' | 'none';
  /** 呼ぶ支援をこれだけに絞る（〇〇だけ説） */
  only?: StratId;
}

export const PERSONAS: BotCfg[] = [
  { name: 'p01', plan: '範囲で溶かす（砲撃・空爆・焼夷・地雷原）、群れを読んで投げる', loadout: ['orbital', 'eagle', 'napalm', 'mines'], aim: 'lead' },
  { name: 'p02', plan: '機銃座と補給で持ちこたえる兵（機銃座・補給・砲撃・地雷原）、読んで投げる', loadout: ['sentry', 'resupply', 'orbital', 'mines'], aim: 'lead' },
  { name: 'hint', plan: 'おすすめの4つ（砲撃・空爆・機銃座・補給）、読んで投げる', loadout: 'hint', aim: 'lead' },
  { name: 'naive', plan: 'おすすめの4つ、今いる所へ投げる（読みの対照）', loadout: 'hint', aim: 'naive' },
  { name: 'only-orbital', plan: '砲撃だけで脱出する説（ほかは呼ばない）', loadout: 'hint', aim: 'lead', only: 'orbital' },
  { name: 'only-eagle', plan: '空爆だけで脱出する説（v2 で追加）', loadout: 'hint', aim: 'lead', only: 'eagle' },
  { name: 'only-napalm', plan: '焼夷だけで脱出する説', loadout: ['napalm', 'orbital', 'eagle', 'sentry'], aim: 'lead', only: 'napalm' },
  { name: 'defense', plan: '置く物だけ（機銃座・地雷原・焼夷・補給）、砲撃と空爆なし', loadout: ['sentry', 'mines', 'napalm', 'resupply'], aim: 'lead' },
  { name: 'random', plan: 'でたらめな4つ、読んで投げる', loadout: 'random', aim: 'lead' },
  { name: 'gun', plan: '支援を呼ばない（銃だけ、支援の値打ちの対照）', loadout: 'hint', aim: 'none' },
];

const NEST_KILLERS: StratId[] = ['orbital', 'eagle', 'napalm'];

/** ボットの設定（--bot k=v）。path=1 で歩きに経路探索（流れ場）を使う（v0.3.0）、0 で v0.2.0 までの貪欲な歩き */
export const BOTOPT = { path: 1, swarmLine: 1 };
const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);

export class Bot {
  private rng: () => number;
  cfg: BotCfg;
  /** 目標のマスからの歩数（岩をよける）。目標のマスが変わった時だけ作り直す */
  private pf: { key: number; f: Float32Array } | null = null;
  constructor(cfg: BotCfg | string, seed = 1) {
    this.cfg = typeof cfg === 'string' ? (PERSONAS.find((p) => p.name === cfg) ?? PERSONAS[2]) : cfg;
    this.rng = mulberry32(seed * 7919 + 3);
  }

  decide(s: GameState): Action {
    if (s.phase === 'loadout') return { type: 'loadout', ids: this.pickLoadout(s) };
    const p = s.player;
    if (p.down > 0 || p.stun > 0 || s.over) return { type: 'wait' };
    const c = this.tryCall(s);
    if (c) return c;
    return this.move(s);
  }

  private pickLoadout(s: GameState): StratId[] {
    const l = this.cfg.loadout;
    if (l === 'hint') return [...s.recommend];
    if (l === 'random') {
      const pool = [...STRAT_IDS];
      const out: StratId[] = [];
      while (out.length < 4) out.push(pool.splice(Math.floor(this.rng() * pool.length), 1)[0]);
      return out;
    }
    return [...l];
  }

  // ───── 呼ぶ ─────

  /** 着弾の時（delay tick 後）に敵が居そうな所 */
  private predict(s: GameState, e: Enemy, delay: number): { x: number; y: number } {
    if (this.cfg.aim !== 'lead' || delay <= 0) return { x: e.x, y: e.y };
    const p = s.player;
    // 追ってくる敵は自分の方へ動く。自分を越えては来ない
    const d = dist(e.x, e.y, p.x, p.y);
    const sp = Math.hypot(e.vx, e.vy);
    const travel = Math.min(sp * delay, Math.max(0, d - 0.6));
    if (sp < 1e-6) return { x: e.x, y: e.y };
    return { x: e.x + (e.vx / sp) * travel, y: e.y + (e.vy / sp) * travel };
  }

  /** 半径 r に入る数が一番多い中心（読みの位置で数える）。HP の重みつき */
  private bestCluster(s: GameState, r: number, delay: number): { x: number; y: number; n: number; charger: boolean } | null {
    const p = s.player;
    const near = s.enemies.filter((e) => dist(e.x, e.y, p.x, p.y) < 11);
    if (!near.length) return null;
    const pts = near.map((e) => ({ ...this.predict(s, e, delay), w: e.kind === 'charger' ? 3 : 1, c: e.kind === 'charger' }));
    let best: { x: number; y: number; n: number; charger: boolean } | null = null;
    for (const a of pts) {
      if (dist(a.x, a.y, p.x, p.y) > 7) continue;
      let n = 0;
      let sx = 0;
      let sy = 0;
      let ch = false;
      let cnt = 0;
      for (const b of pts) {
        if (dist(a.x, a.y, b.x, b.y) <= r) {
          n += b.w;
          sx += b.x;
          sy += b.y;
          cnt++;
          if (b.c) ch = true;
        }
      }
      if (!best || n > best.n) best = { x: sx / cnt, y: sy / cnt, n, charger: ch };
    }
    return best;
  }

  private tryCall(s: GameState): Action | null {
    if (this.cfg.aim === 'none') return null;
    const p = s.player;
    const aliveNests = s.nests.filter((n) => n.alive);
    // 殻を閉じた巣（悲鳴の群れが生きている）には投げない＝先に群れを溶かす
    const nestNear = aliveNests.find((n) => !n.shell && dist(n.x, n.y, p.x, p.y) <= 6.8);
    const hunters = s.enemies.filter((e) => e.mode === 'hunt' && dist(e.x, e.y, p.x, p.y) < 7);
    const hasKiller = s.slots.some((sl) => NEST_KILLERS.includes(sl.id));
    // 悲鳴の穴（予告中か吐き出し中）。群れはここから自分へまっすぐ来る＝通り道が読める（v0.3.0）
    const sb = BOTOPT.swarmLine && this.cfg.aim === 'lead' ? s.breaches.find((b) => b.swarm && dist(b.x, b.y, p.x, p.y) < TUNE.throwRange + 2.5) : undefined;
    for (let i = 0; i < s.slots.length; i++) {
      const sl = s.slots[i];
      if (sl.cd > 0 || sl.pending || sl.charges <= 0) continue;
      if (this.cfg.only && sl.id !== this.cfg.only) continue;
      if (sb && !s.calls.some((c) => c.strat === sl.id)) {
        const d = dist(sb.x, sb.y, p.x, p.y) || 1;
        const along = (k: number) => ({ x: sb.x + ((p.x - sb.x) / d) * k, y: sb.y + ((p.y - sb.y) / d) * k });
        if (sl.id === 'napalm' && !s.fires.some((f) => dist(f.x, f.y, sb.x, sb.y) < 2.5)) {
          // 穴の出口に炎の帯（足が遅くなって焼かれ続ける）
          const t = along(Math.min(1.5, d * 0.3));
          return { type: 'call', slot: i, x: t.x, y: t.y };
        }
        if (sl.id === 'mines' && !s.mines.some((m) => dist(m.x, m.y, sb.x, sb.y) < d)) {
          const t = along(Math.min(3, d * 0.4));
          return { type: 'call', slot: i, x: t.x, y: t.y };
        }
        if (sl.id === 'orbital' && sb.warn > 0) {
          // 砲撃は3秒かかる: 穴が開いて群れが1〜2マス出てきた所に落ちる
          const t = along(Math.min(1.2, d * 0.2));
          return { type: 'call', slot: i, x: t.x, y: t.y };
        }
      }
      const info = STRATS[sl.id];
      const delay = Math.round(info.delaySec * 10 * s.delayMul);
      // 巣に落ちる途中の支援があれば重ねない
      const nestPending = (n: { x: number; y: number }) => s.calls.some((c) => NEST_KILLERS.includes(c.strat) && dist(c.x, c.y, n.x, n.y) < 1.5);
      switch (sl.id) {
        case 'orbital': {
          if (nestNear && !nestPending(nestNear)) return { type: 'call', slot: i, x: nestNear.x, y: nestNear.y };
          // 巣の近くでは砲撃を巣に取っておく
          const saving = aliveNests.some((n) => dist(n.x, n.y, p.x, p.y) < 13);
          const cl = this.bestCluster(s, TUNE.orbitalR * 0.9, delay);
          if (cl && (cl.n >= (saving ? 16 : 9) || (cl.charger && cl.n >= 6))) return { type: 'call', slot: i, x: cl.x, y: cl.y };
          break;
        }
        case 'eagle': {
          if (nestNear && !nestPending(nestNear)) return { type: 'call', slot: i, x: nestNear.x, y: nestNear.y };
          const cl = this.bestCluster(s, 2, delay);
          if (cl && cl.n >= 7) return { type: 'call', slot: i, x: cl.x, y: cl.y };
          break;
        }
        case 'napalm': {
          if (nestNear && (!nestPending(nestNear) || this.cfg.only === 'napalm') && !s.fires.some((f) => dist(f.x, f.y, nestNear.x, nestNear.y) < 1.5))
            return { type: 'call', slot: i, x: nestNear.x, y: nestNear.y };
          const cl = this.bestCluster(s, 2, delay);
          if (cl && cl.n >= 7) return { type: 'call', slot: i, x: cl.x, y: cl.y };
          break;
        }
        case 'mines': {
          if (hunters.length >= 6) {
            const cx = hunters.reduce((a, e) => a + e.x, 0) / hunters.length;
            const cy = hunters.reduce((a, e) => a + e.y, 0) / hunters.length;
            if (this.cfg.aim === 'lead') {
              // 追っ手と自分の間（通り道）に撒く
              const d = dist(cx, cy, p.x, p.y) || 1;
              return { type: 'call', slot: i, x: p.x + ((cx - p.x) / d) * Math.min(2, d * 0.5), y: p.y + ((cy - p.y) / d) * Math.min(2, d * 0.5) };
            }
            return { type: 'call', slot: i, x: cx, y: cy };
          }
          break;
        }
        case 'sentry': {
          if (hunters.length >= 6 || (nestNear && hunters.length >= 3)) {
            const cx = hunters.reduce((a, e) => a + e.x, 0) / Math.max(1, hunters.length);
            const cy = hunters.reduce((a, e) => a + e.y, 0) / Math.max(1, hunters.length);
            const d = dist(cx, cy, p.x, p.y) || 1;
            return { type: 'call', slot: i, x: p.x - ((cx - p.x) / d) * 1.2, y: p.y - ((cy - p.y) / d) * 1.2 };
          }
          break;
        }
        case 'resupply': {
          if (p.hp < 55) return { type: 'call', slot: i, x: p.x - p.fx, y: p.y - p.fy };
          break;
        }
      }
    }
    void hasKiller;
    return null;
  }

  // ───── 歩く ─────

  private goal(s: GameState): { x: number; y: number; stand: number } {
    const p = s.player;
    const crate = s.crates.find((c) => dist(c.x, c.y, p.x, p.y) < 9);
    if (crate && p.hp < p.maxHp - 25) return { x: crate.x, y: crate.y, stand: 0 };
    const alive = s.nests.filter((n) => n.alive);
    if (alive.length) {
      alive.sort((a, b) => dist(a.x, a.y, p.x, p.y) - dist(b.x, b.y, p.x, p.y));
      const n = alive[0];
      // 巣を壊せる支援が使える時は投げられる距離まで寄り、無い時は離れて待つ
      const ready = s.slots.some((sl) => NEST_KILLERS.includes(sl.id) && (!this.cfg.only || sl.id === this.cfg.only) && sl.cd < 30);
      return { x: n.x, y: n.y, stand: ready ? 5 : 8 };
    }
    return { x: s.extract.x, y: s.extract.y, stand: 0 };
  }

  /** 目標のマス (gx,gy) からの歩数（8方向、斜めは両側が通れる時だけ・√2） */
  private pathField(s: GameState, gx: number, gy: number): Float32Array {
    const W = s.W;
    const H = s.H;
    const key = Math.floor(gy) * W + Math.floor(gx);
    if (this.pf && this.pf.key === key) return this.pf.f;
    const f = new Float32Array(W * H).fill(Infinity);
    const open = (i: number) => s.map[i] === 0;
    if (open(key)) {
      f[key] = 0;
      // 小さい盤面なので素朴なダイクストラ（未確定の最小を線形に探す代わりにバケツ代わりの配列）
      const q: number[] = [key];
      const inq = new Uint8Array(W * H);
      inq[key] = 1;
      while (q.length) {
        const c = q.shift()!;
        inq[c] = 0;
        const cx = c % W;
        const cy = (c / W) | 0;
        for (const [dx, dy] of [
          [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
        ]) {
          const nx = cx + dx;
          const ny = cy + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const n = ny * W + nx;
          if (!open(n)) continue;
          if (dx && dy && (!open(cy * W + nx) || !open(ny * W + cx))) continue;
          const v = f[c] + (dx && dy ? 1.414 : 1);
          if (v < f[n] - 1e-6) {
            f[n] = v;
            if (!inq[n]) ((inq[n] = 1), q.push(n));
          }
        }
      }
    }
    this.pf = { key, f };
    return f;
  }

  /** (ax,ay)→(bx,by) の直線が岩にかからないか（体の幅 0.3 を見る） */
  private clearLine(s: GameState, ax: number, ay: number, bx: number, by: number): boolean {
    const d = dist(ax, ay, bx, by);
    const n = Math.ceil(d / 0.2);
    for (let i = 1; i <= n; i++) {
      const x = ax + ((bx - ax) * i) / n;
      const y = ay + ((by - ay) * i) / n;
      for (const [ox, oy] of [[0.3, 0.3], [-0.3, 0.3], [0.3, -0.3], [-0.3, -0.3]]) {
        const tx = Math.floor(x + ox);
        const ty = Math.floor(y + oy);
        if (tx < 0 || ty < 0 || tx >= s.W || ty >= s.H || s.map[ty * s.W + tx] !== 0) return false;
      }
    }
    return true;
  }

  /** 経路探索: 目標が岩の向こうなら、流れ場を下って見通せる一番先のマスを仮の目標にする */
  private routed(s: GameState, g: { x: number; y: number; stand: number }): { x: number; y: number; stand: number } {
    if (!BOTOPT.path) return g;
    const p = s.player;
    const f = this.pathField(s, g.x, g.y);
    const W = s.W;
    let c = Math.floor(p.y) * W + Math.floor(p.x);
    const pd = f[c];
    if (!Number.isFinite(pd)) return g;
    // 目標の近く（立つ距離の内）で見通せるなら、そのまま
    if (pd <= g.stand + 1.5 && this.clearLine(s, p.x, p.y, g.x, g.y)) return g;
    if (g.stand === 0 && this.clearLine(s, p.x, p.y, g.x, g.y)) return g;
    let wx = p.x;
    let wy = p.y;
    for (let step = 0; step < 8; step++) {
      const cx = c % W;
      const cy = (c / W) | 0;
      let bn = -1;
      let bv = f[c];
      for (const [dx, dy] of [
        [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
      ]) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= s.H) continue;
        const v = f[ny * W + nx];
        if (v < bv - 1e-6) ((bv = v), (bn = ny * W + nx));
      }
      if (bn < 0) break;
      c = bn;
      const tx = (c % W) + 0.5;
      const ty = ((c / W) | 0) + 0.5;
      if (step > 0 && !this.clearLine(s, p.x, p.y, tx, ty)) break;
      wx = tx;
      wy = ty;
      if (f[c] <= g.stand) break;
    }
    if (wx === p.x && wy === p.y) return g;
    return { x: wx, y: wy, stand: 0 };
  }

  private move(s: GameState): Action {
    const p = s.player;
    const g = this.routed(s, this.goal(s));
    const W = s.W;
    const pass = (x: number, y: number) => {
      const tx = Math.floor(x);
      const ty = Math.floor(y);
      return tx >= 0 && ty >= 0 && tx < W && ty < s.H && s.map[ty * W + tx] === 0;
    };
    const near = s.enemies.filter((e) => dist(e.x, e.y, p.x, p.y) < 4.5);
    // 落ちてくる支援の輪（巻き込まれると転ぶ）
    const zones: { x: number; y: number; r: number }[] = [];
    for (const c of s.calls) {
      if (c.strat === 'mines' || c.strat === 'napalm') continue;
      const r = c.strat === 'orbital' ? TUNE.orbitalR : c.strat === 'eagle' ? STRATS.eagle.r : 0.9;
      if (c.strat === 'eagle') for (let k = -2; k <= 2; k++) zones.push({ x: c.x + c.dx * k, y: c.y + c.dy * k, r: r + 0.7 });
      else zones.push({ x: c.x, y: c.y, r: r + 0.7 });
    }
    for (const f of s.fires) zones.push({ x: f.x, y: f.y, r: f.r + 0.3 });
    let best: Action = { type: 'wait' };
    let bv = -Infinity;
    const gd0 = dist(p.x, p.y, g.x, g.y);
    for (const [dx, dy] of [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]) {
      const l = Math.hypot(dx, dy) || 1;
      const nx = p.x + (dx / l) * 0.3;
      const ny = p.y + (dy / l) * 0.3;
      if ((dx || dy) && (!pass(nx + Math.sign(dx) * 0.3, p.y) || !pass(p.x, ny + Math.sign(dy) * 0.3))) continue;
      // 先を見る（3歩先が岩なら少し減点）
      const fx = p.x + (dx / l) * 1.2;
      const fy = p.y + (dy / l) * 1.2;
      let v = 0;
      if ((dx || dy) && !pass(fx, fy)) v -= 0.6;
      for (const e of near) {
        const d = Math.max(0.3, dist(nx, ny, e.x, e.y));
        const w = e.kind === 'charger' ? 2.5 : e.kind === 'leaper' ? 1.3 : 1;
        v -= (w * 1.2) / (d * d);
      }
      for (const z of zones) {
        const d = dist(nx, ny, z.x, z.y);
        if (d < z.r) v -= 6 + (z.r - d) * 4;
      }
      const gd = dist(nx, ny, g.x, g.y);
      // 目標の距離 stand を保つ
      v -= Math.abs(gd - g.stand) * 0.9;
      if (g.stand === 0 && gd0 < 1.2) v -= gd * 2;
      if (v > bv) {
        bv = v;
        best = dx || dy ? { type: 'move', dx: dx as -1 | 0 | 1, dy: dy as -1 | 0 | 1 } : { type: 'wait' };
      }
    }
    return best;
  }
}

// ───────────── 集計 ─────────────

export interface RunResult {
  seed: number;
  won: boolean;
  reason: string;
  endSec: number;
  kills: number;
  killsBy: Record<string, number>;
  maxCall: number;
  maxCallStrat: string;
  firstBigSec: number;
  bigCalls: number;
  calls: number;
  callsBy: Record<string, number>;
  misses: number;
  stuns: number;
  deaths: number;
  nests: number;
  firstNestSec: number;
  extractSec: number;
  screams: number;
  swarmsMelted: number;
}

export function runOne(cfg: BotCfg, seed: number, maxTicks = 7000): RunResult {
  const g = new Game(seed);
  const bot = new Bot(cfg, seed);
  let n = 0;
  while (!g.over && n < maxTicks) {
    g.step(bot.decide(g.peek()));
    n++;
  }
  const s = g.peek();
  const m = s.metrics;
  return {
    seed,
    won: s.won,
    reason: m.reason || 'cap',
    endSec: s.tick / 10,
    kills: m.kills,
    killsBy: m.killsBy,
    maxCall: m.maxCall,
    maxCallStrat: m.maxCallStrat,
    firstBigSec: m.firstBig < 0 ? -1 : m.firstBig / 10,
    bigCalls: m.bigCalls,
    calls: m.calls,
    callsBy: m.callsBy,
    misses: m.misses,
    stuns: m.stuns,
    deaths: m.deaths,
    nests: m.nestTicks.length,
    firstNestSec: m.nestTicks.length ? m.nestTicks[0] / 10 : -1,
    extractSec: m.extractCalled < 0 ? -1 : m.extractCalled / 10,
    screams: m.screams,
    swarmsMelted: m.swarmsMelted,
  };
}

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const se = (a: number[]) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1) / a.length);
};
const r2 = (v: number) => Math.round(v * 100) / 100;

export function summarize(name: string, rs: RunResult[]) {
  const wins = rs.map((r) => (r.won ? 1 : 0));
  const by: Record<string, number> = {};
  for (const r of rs) for (const [k, v] of Object.entries(r.killsBy)) by[k] = (by[k] ?? 0) + v / rs.length;
  const reasons: Record<string, number> = {};
  for (const r of rs) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
  const fb = rs.filter((r) => r.firstBigSec >= 0).map((r) => r.firstBigSec);
  return {
    name,
    runs: rs.length,
    win: r2(mean(wins)),
    winSe: r2(se(wins)),
    reasons,
    nests: r2(mean(rs.map((r) => r.nests))),
    endSec: Math.round(mean(rs.map((r) => r.endSec))),
    kills: Math.round(mean(rs.map((r) => r.kills))),
    killsSe: Math.round(se(rs.map((r) => r.kills))),
    supportShare: r2(mean(rs.map((r) => (r.kills ? 1 - (r.killsBy.gun ?? 0) / r.kills : 0)))),
    maxCall: r2(mean(rs.map((r) => r.maxCall))),
    bigCalls: r2(mean(rs.map((r) => r.bigCalls))),
    firstBigSec: Math.round(mean(fb)),
    firstBigBy300: r2(rs.filter((r) => r.firstBigSec >= 0 && r.firstBigSec <= 300).length / rs.length),
    calls: Math.round(mean(rs.map((r) => r.calls))),
    missRate: r2(mean(rs.map((r) => (r.calls ? r.misses / r.calls : 0)))),
    deaths: r2(mean(rs.map((r) => r.deaths))),
    firstNestSec: Math.round(mean(rs.filter((r) => r.firstNestSec >= 0).map((r) => r.firstNestSec))),
    extractSec: Math.round(mean(rs.filter((r) => r.extractSec >= 0).map((r) => r.extractSec))),
    killsBy: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, Math.round(v)])),
    stuns: r2(mean(rs.map((r) => r.stuns))),
    /** 範囲の支援（砲撃・空爆・焼夷）1回あたりの撃破（読みの値打ちを測る） */
    kpc: Object.fromEntries(
      (['orbital', 'eagle', 'napalm', 'mines', 'sentry'] as const).map((k) => {
        const c = rs.reduce((a, r) => a + (r.callsBy[k] ?? 0), 0);
        const n = rs.reduce((a, r) => a + (r.killsBy[k] ?? 0), 0);
        return [k, c ? r2(n / c) : null];
      }),
    ),
  };
}

function parseSeeds(v: string): number[] {
  const out: number[] = [];
  for (const part of v.split(',')) {
    const [a, b] = part.split('-').map(Number);
    if (b === undefined) out.push(a);
    else for (let i = a; i <= b; i++) out.push(i);
  }
  return out;
}

if (typeof process !== 'undefined' && process.argv && /simulate/.test(process.argv[1] ?? '')) {
  const args = process.argv.slice(2);
  const get = (k: string) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  applyPreset(get('--preset'));
  for (const kv of (get('--bot') ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (!(k in BOTOPT)) throw new Error('unknown bot opt ' + k);
    (BOTOPT as Record<string, number>)[k] = Number(v);
  }
  for (const kv of (get('--tune') ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (!(k in TUNE)) throw new Error('unknown tune ' + k);
    (TUNE as Record<string, number>)[k] = Number(v);
  }
  const seeds = parseSeeds(get('--seeds') ?? '1-10');
  const names = (get('--strategies') ?? PERSONAS.map((p) => p.name).join(',')).split(',');
  const out: unknown[] = [];
  const allRuns: Record<string, RunResult[]> = {};
  for (const name of names) {
    const cfg = PERSONAS.find((p) => p.name === name);
    if (!cfg) throw new Error('unknown strategy ' + name);
    const rs = seeds.map((sd) => runOne(cfg, sd));
    allRuns[name] = rs;
    out.push(summarize(name, rs));
  }
  const res: Record<string, unknown> = { version: VERSION, tune: { ...TUNE }, seeds: `${seeds[0]}-${seeds[seeds.length - 1]}`, enemies: Object.keys(ENEMIES), summary: out };
  if (args.includes('--runs')) res.runs = allRuns;
  console.log(JSON.stringify(res, null, 1));
}
