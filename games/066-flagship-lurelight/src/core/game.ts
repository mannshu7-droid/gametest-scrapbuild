/**
 * 066-flagship-lurelight のゲームロジック（純 TS、描画から分離、シード付き乱数で決定論）。
 * 「呼べば来る、凌げば出る」: 見下ろしの暗い森の空き地で、
 *  (1) 気配が 100 で群れが勝手に来る／角笛で自分から呼ぶと早く来て数が少なく琥珀が 1.5 倍（063・064・065）
 *  (2) 灯と焚き火の光の輪の中だけ安全（怪物は遅く・焼け・噛むのが遅い、自分の叩く力 2 倍）。暗い所は掘るのが遅く、居続けると闇の手が袋から奪う（065）
 *  (3) 硬い結晶は手では掘れない＝照らされた採り機だけが掘って焚き火へ送る（064 の網×早瀬・065 の掘り機）
 *  (4) 群れを凌いだ直後の静けさ 25 秒だけ、巣穴のまわりに琥珀が出る（063 物置・064 静けさ・065 琥珀）
 *  (5) ラン前の危険度は 4 段（倍率 ×1.25〜×2.0）
 */
import { T, type Action, type GameState, type GameEvent, type Mon, type Swarm, type Metrics } from './types';
import { mulberry32, randInt, type Rng } from './rng';

export const TUNE = {
  W: 30,
  H: 20,
  /** 夜明け（8:00） */
  endTick: 4800,
  /** 既定の危険度（1〜4） */
  hazard: 2,
  playerHp: 10,
  moveCd: 2,
  digCd: 3,
  /** 暗い所で掘る・叩く時に足す tick */
  darkDig: 2,
  atkCd: 3,
  atk: 1,
  /** 光の中で叩く力 */
  atkLit: 2,
  bagCap: 10,
  hpOre: 3,
  /** 鉱石の塊の数（1 塊 3〜5 マス） */
  oreClusters: 40,
  hpAmber: 3,
  valOre: 3,
  valCrys: 6,
  valAmber: 6,
  /** 角笛で呼んだ群れの琥珀の倍率 */
  amberCalledK: 1.5,
  /** 琥珀の数＝凌いだ群れの数 × amberPerMon（切り上げ、上限 amberMax） */
  amberPerMon: 0.5,
  amberMax: 8,
  amberR: 2.6,
  lampCost: 4,
  lampR: 3.2,
  lampHp: 8,
  harvCost: 12,
  harvHp: 8,
  harvEvery: 60,
  crysUnits: 4,
  fireR: 4.5,
  regenEvery: 15,
  darkMax: 100,
  darkDown: 4,
  /** 気配: 静かな時に毎 tick */
  noiseBase: 0.12,
  /** 鉱石を 1 回叩くごと */
  noiseDig: 0.25,
  /** 採り機が結晶を 1 つ掘るごと */
  noiseHarv: 2,
  warnTicks: 200,
  /** 角笛: 呼べる気配の下限と、来るまで */
  hornMin: 30,
  hornWarn: 120,
  /** 呼んだ群れの数＝満ちた群れ ×（hornK0 + (1−hornK0)×気配/100） */
  hornK0: 0.35,
  swBase: 4,
  swGrow: 2,
  swCap: 18,
  spawnEvery: 5,
  fightMax: 700,
  hushTicks: 250,
  chaseR: 9,
  miteHp: 3,
  bruteHp: 8,
  bruteEvery: 6,
  miteMove: 3,
  miteMoveLit: 7,
  bruteMove: 5,
  bruteMoveLit: 10,
  miteBite: 1,
  bruteBite: 2,
  biteCd: 8,
  biteCdLit: 14,
  /** 灯・採り機をかじる間隔 */
  chewCd: 10,
  /** 焼ける: 溜まりがこれで HP −1。灯は 1/tick、焚き火は burnFireK/tick */
  burnAt: 20,
  burnFireK: 2,
  lurkHp: 2,
  lurkMove: 2,
  lurkFlee: 40,
  // ── v0.2.0: 待つ理由と呼ぶ時の山 ──
  /** 琥珀の値段の倍率＝amberLo +（amberHi − amberLo）× 呼んだ時の気配/100（勝手に来た群れは amberAuto）。0 なら v0.1.0 の式 */
  amberByNoise: 1,
  amberLo: 0.4,
  amberHi: 1.6,
  amberAuto: 1.2,
  /** 前触れ: 気配がこれ以上の間、巣穴からはぐれ虫が出てくる（999 で出ない） */
  strayAt: 50,
  /** はぐれ虫の間隔（気配 strayAt で strayEvery、100 で strayEvery × strayFast） */
  strayEvery: 50,
  strayFast: 0.3,
  /** 同時に居られるはぐれ虫の上限 */
  strayCap: 6,
  /** 1: はぐれ虫は自分でなく灯・採り機をかじりに行く（試したが倒れる率が上がるだけだったので 0） */
  strayChew: 0,
  // ── v0.3.0 ──
  /** はぐれ虫の光の扱い: 0 どこでも噛む（v0.2.0）・1 焚き火の輪に入らず、輪の中の自分は噛まない・2 灯の輪でも同じ */
  strayRing: 0,
  /** 1: 群れの予告が出たら、はぐれ虫は巣穴へ帰る（前触れ→予告で入れ替わる） */
  strayRecall: 1,
  /** 危険度 4（とても危ない）の係数: 倍率・群れの大きさ・噛む強さ・HP・気配 */
  hz4Mult: 2.25,
  hz4Size: 1.45,
  hz4Bite: 1.4,
  hz4Hp: 1.35,
  hz4Noise: 1.4,
};
export type Tune = typeof TUNE;
const DEFAULT_TUNE: Tune = { ...TUNE };

/** 版の再現: 'v01' で v0.1.0 の規則（琥珀は呼べば ×1.5・前触れなし） */
export const PRESETS: Record<string, Partial<Tune>> = {
  v01: { amberByNoise: 0, strayAt: 999, strayChew: 0, strayRecall: 0, hz4Mult: 2.0, hz4Size: 1.6, hz4Bite: 1.6, hz4Hp: 1.4 },
  v02: { strayRecall: 0, hz4Mult: 2.0, hz4Size: 1.6, hz4Bite: 1.6, hz4Hp: 1.4 },
};
export function applyPreset(name: string | null | undefined): void {
  Object.assign(TUNE, DEFAULT_TUNE);
  if (name && PRESETS[name]) Object.assign(TUNE, PRESETS[name]);
}

/** 危険度（1〜4）ごとの係数 */
export const HAZ = {
  mult: [1.25, 1.5, 1.75, 2.25],
  size: [0.7, 1.0, 1.3, 1.45],
  bite: [0.7, 1.0, 1.3, 1.4],
  hp: [0.8, 1.0, 1.2, 1.35],
  noise: [0.75, 1.0, 1.2, 1.4],
  left: [0.6, 0.45, 0.3, 0.15],
};
/** TUNE の危険度 4 の係数を HAZ に写す（Game を作るたびに呼ぶ） */
export function syncHaz(): void {
  HAZ.mult[3] = TUNE.hz4Mult;
  HAZ.size[3] = TUNE.hz4Size;
  HAZ.bite[3] = TUNE.hz4Bite;
  HAZ.hp[3] = TUNE.hz4Hp;
  HAZ.noise[3] = TUNE.hz4Noise;
}
export const HAZ_NAME = ['', '低い', 'ほどほど', '危ない', 'とても危ない'];
const hzi = (h: number) => Math.max(0, Math.min(3, h - 1));
export const multOf = (h: number) => HAZ.mult[hzi(h)];
export const leftOf = (h: number) => HAZ.left[hzi(h)];

export const DIRS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export const bagValue = (s: GameState) => s.player.bag.reduce((a, b) => a + b, 0);

/** 満ちた（勝手に来る）群れの数 */
export function fullSize(s: GameState): number {
  return Math.min(TUNE.swCap, Math.round((TUNE.swBase + TUNE.swGrow * s.swarm.idx) * HAZ.size[hzi(s.hazard)]));
}
/** 今呼んだら何体か */
export function calledSize(s: GameState): number {
  const k = TUNE.hornK0 + (1 - TUNE.hornK0) * Math.min(1, s.swarm.noise / 100);
  return Math.max(2, Math.round(fullSize(s) * k));
}
/** n 体の群れを凌いだ時の琥珀の数 */
export function amberCount(n: number): number {
  return Math.min(TUNE.amberMax, Math.ceil(n * TUNE.amberPerMon));
}
/** 琥珀 1 個の値段（呼んだ時の気配 heat、勝手に来た群れは called=false） */
export function amberValue(called: boolean, heat: number): number {
  if (!TUNE.amberByNoise) return Math.round(TUNE.valAmber * (called ? TUNE.amberCalledK : 1));
  const k = called ? TUNE.amberLo + (TUNE.amberHi - TUNE.amberLo) * Math.min(1, heat / 100) : TUNE.amberAuto;
  return Math.max(1, Math.round(TUNE.valAmber * k));
}
/** はぐれ虫の間隔（tick）。出ない時は 0 */
/** 自分から r マス（歩きの距離でなく直線）以内のはぐれ虫の数（カードとボットが読む） */
export function strayNear(s: GameState, r = 6): number {
  const p = s.player;
  return s.mons.filter((m) => m.stray && m.hp > 0 && m.flee <= 0 && Math.hypot(m.x - p.x, m.y - p.y) <= r).length;
}

export function strayInterval(noise: number): number {
  if (noise < TUNE.strayAt) return 0;
  const k = Math.min(1, (noise - TUNE.strayAt) / Math.max(1, 100 - TUNE.strayAt));
  return Math.max(10, Math.round(TUNE.strayEvery * (1 - (1 - TUNE.strayFast) * k)));
}
/** 自分に一番近い巣穴 */
export function nearestDen(s: GameState): number {
  let best = 0;
  let bd = Infinity;
  s.dens.forEach((d, i) => {
    const v = Math.hypot(d.x - s.player.x, d.y - s.player.y);
    if (v < bd) ((bd = v), (best = i));
  });
  return best;
}
/** 角笛の見積もり（HUD の一文「今呼ぶと n 体が m 秒で・琥珀 ¥k」） */
export function hornForecast(s: GameState): { ok: boolean; n: number; secs: number; den: number; yen: number; val: number; autoN: number; autoYen: number; autoVal: number } {
  const ok = s.swarm.phase === 'calm' && s.swarm.noise >= TUNE.hornMin && !s.over;
  const n = calledSize(s);
  const val = amberValue(true, s.swarm.noise);
  const autoN = fullSize(s);
  const autoVal = amberValue(false, 100);
  return { ok, n, secs: TUNE.hornWarn / 10, den: nearestDen(s), yen: amberCount(n) * val, val, autoN, autoYen: amberCount(autoN) * autoVal, autoVal };
}

/** 怪物が通れるマス（草地と巣穴、灯・採り機は通れない） */
function monPass(s: GameState, i: number, blocked: Uint8Array): boolean {
  const t = s.grid[i];
  return (t === T.GRASS || t === T.DEN) && !blocked[i];
}

/** 多始点の BFS（始点は通れなくてもよい） */
export function bfs(W: number, H: number, sources: number[], pass: (i: number) => boolean): Int16Array {
  const d = new Int16Array(W * H).fill(-1);
  const q = new Int32Array(W * H);
  let qh = 0;
  let qt = 0;
  for (const s of sources) {
    if (d[s] !== -1) continue;
    d[s] = 0;
    q[qt++] = s;
  }
  while (qh < qt) {
    const c = q[qh++];
    const cx = c % W;
    const cy = (c / W) | 0;
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = ny * W + nx;
      if (d[ni] !== -1 || !pass(ni)) continue;
      d[ni] = d[c] + 1;
      q[qt++] = ni;
    }
  }
  return d;
}

function newMetrics(h: number): Metrics {
  return {
    score: 0,
    mult: multOf(h),
    banked: 0,
    oreYen: 0,
    crysYen: 0,
    amberYen: 0,
    stolen: 0,
    swarms: 0,
    called: 0,
    kills: 0,
    burned: 0,
    died: 0,
    dawn: 0,
    lamps: 0,
    harvs: 0,
    lampsLost: 0,
    harvsLost: 0,
    hpLost: 0,
    firstSwarm: -1,
    amberLeft: 0,
    byMin: [],
    calledN: 0,
    autoN: 0,
    strays: 0,
    callHeat: 0,
  };
}

export class Game {
  s: GameState;
  ev: GameEvent[] = [];
  private rng: Rng;
  over = false;

  constructor(
    public seed: number,
    hazard: number = TUNE.hazard,
  ) {
    syncHaz();
    this.rng = mulberry32(seed * 7919 + 13);
    const h = Math.max(1, Math.min(4, Math.round(hazard)));
    this.s = this.generate(seed, h);
    this.updateLight();
  }

  peek(): GameState {
    return this.s;
  }
  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }

  // ─────────────── 盤面を作る ───────────────

  private generate(seed: number, hazard: number): GameState {
    const { W, H } = TUNE;
    const r = this.rng;
    const grid = new Array(W * H).fill(T.GRASS);
    const fire = { x: 15, y: 10 };
    const dist = (x: number, y: number) => Math.hypot(x - fire.x, y - fire.y);
    const set = (x: number, y: number, t: number) => {
      if (x >= 0 && y >= 0 && x < W && y < H) grid[y * W + x] = t;
    };
    // 木の茂み
    for (let k = 0; k < 34; k++) {
      const cx = randInt(r, W);
      const cy = randInt(r, H);
      const rad = 1 + randInt(r, 2);
      for (let y = cy - rad; y <= cy + rad; y++) for (let x = cx - rad; x <= cx + rad; x++) if (Math.hypot(x - cx, y - cy) <= rad + 0.2 && r() < 0.62) set(x, y, T.TREE);
    }
    for (let k = 0; k < 12; k++) set(randInt(r, W), randInt(r, H), T.ROCK);
    // 銀の鉱石（遠いほど多い）
    let placed = 0;
    for (let k = 0; k < 600 && placed < TUNE.oreClusters; k++) {
      const cx = randInt(r, W);
      const cy = randInt(r, H);
      const d = dist(cx, cy);
      if (d < 4.5 || r() > (d - 3) / 12) continue;
      const n = 3 + randInt(r, 3);
      let x = cx;
      let y = cy;
      for (let j = 0; j < n; j++) {
        set(x, y, T.ORE);
        const [dx, dy] = DIRS[randInt(r, 4)];
        x = Math.max(1, Math.min(W - 2, x + dx));
        y = Math.max(1, Math.min(H - 2, y + dy));
      }
      placed++;
    }
    // 硬い結晶（遠い所に小さな塊）
    placed = 0;
    for (let k = 0; k < 400 && placed < 5; k++) {
      const cx = 1 + randInt(r, W - 2);
      const cy = 1 + randInt(r, H - 2);
      if (dist(cx, cy) < 7) continue;
      const n = 2 + randInt(r, 2);
      let x = cx;
      let y = cy;
      for (let j = 0; j < n; j++) {
        set(x, y, T.CRYS);
        const [dx, dy] = DIRS[randInt(r, 4)];
        x = Math.max(1, Math.min(W - 2, x + dx));
        y = Math.max(1, Math.min(H - 2, y + dy));
      }
      placed++;
    }
    // 巣穴（四方の縁）と、巣穴から焚き火への道
    const dens = [
      { x: 14, y: 0 },
      { x: W - 1, y: 9 },
      { x: 15, y: H - 1 },
      { x: 0, y: 10 },
    ];
    for (const d of dens) {
      let x = d.x;
      let y = d.y;
      const first = r() < 0.5;
      const walk = (axis: 'x' | 'y') => {
        while (axis === 'x' ? x !== fire.x : y !== fire.y) {
          const t = grid[y * W + x];
          if (t === T.TREE || t === T.ROCK) grid[y * W + x] = T.GRASS;
          if (axis === 'x') x += Math.sign(fire.x - x);
          else y += Math.sign(fire.y - y);
        }
      };
      walk(first ? 'x' : 'y');
      walk(first ? 'y' : 'x');
    }
    // 焚き火のまわりは空ける
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (dist(x, y) <= 2.6) grid[y * W + x] = T.GRASS;
    for (const d of dens) {
      grid[d.y * W + d.x] = T.DEN;
      for (const [dx, dy] of DIRS) {
        const nx = d.x + dx;
        const ny = d.y + dy;
        if (nx >= 0 && ny >= 0 && nx < W && ny < H && grid[ny * W + nx] !== T.DEN) grid[ny * W + nx] = T.GRASS;
      }
    }
    grid[fire.y * W + fire.x] = T.FIRE;
    // 届かない草地は木にする（見た目だけ）
    const reach = bfs(W, H, [fire.y * W + fire.x], (i) => grid[i] === T.GRASS || grid[i] === T.DEN);
    for (let i = 0; i < W * H; i++) if (grid[i] === T.GRASS && reach[i] < 0) grid[i] = T.TREE;
    const crysLeft = grid.map((t) => (t === T.CRYS ? TUNE.crysUnits : 0));
    return {
      W,
      H,
      tick: 0,
      seed,
      hazard,
      grid,
      dmg: new Array(W * H).fill(0),
      lit: new Array(W * H).fill(0),
      crysLeft,
      fire,
      player: { x: fire.x, y: fire.y + 1, face: 1, fdx: 0, fdy: 1, hp: TUNE.playerHp, maxHp: TUNE.playerHp, cd: 0, bag: [], dark: 0 },
      lamps: [],
      harvs: [],
      mons: [],
      dens,
      swarm: { phase: 'calm', timer: 0, n: 0, den: 0, called: false, idx: 0, left: 0, noise: 0, amberVal: TUNE.valAmber, heat: 0, strayT: 0 },
      stash: 0,
      over: false,
      nextId: 1,
      metrics: newMetrics(hazard),
      events: [],
    };
  }

  // ─────────────── 1 tick ───────────────

  private emit(kind: string, x: number, y: number, v?: number, str?: string): void {
    this.ev.push({ kind, x, y, v, s: str });
  }

  private updateLight(): void {
    const s = this.s;
    const { W, H } = s;
    s.lit.fill(0);
    const paint = (cx: number, cy: number, r: number, v: number) => {
      const r2 = r * r;
      for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(H - 1, Math.ceil(cy + r)); y++)
        for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(W - 1, Math.ceil(cx + r)); x++) {
          if ((x - cx) ** 2 + (y - cy) ** 2 <= r2 && s.lit[y * W + x] < v) s.lit[y * W + x] = v;
        }
    };
    paint(s.fire.x, s.fire.y, TUNE.fireR, 2);
    for (const l of s.lamps) paint(l.x, l.y, TUNE.lampR, 1);
  }

  step(a: Action = { type: 'wait' }): void {
    const s = this.s;
    if (s.over) return;
    this.ev = [];
    s.events = this.ev;
    s.tick++;
    this.updateLight();
    this.playerAct(a);
    this.harvTick();
    this.swarmTick();
    this.monsTick();
    this.darkTick();
    this.regen();
    if (s.tick % 600 === 0) s.metrics.byMin.push(Math.round(s.stash));
    if (!s.over && s.tick >= TUNE.endTick) this.finish(false);
  }

  private occupiedByMon(x: number, y: number): Mon | undefined {
    return this.s.mons.find((m) => m.x === x && m.y === y && m.hp > 0);
  }
  private structAt(x: number, y: number): boolean {
    return this.s.lamps.some((l) => l.x === x && l.y === y) || this.s.harvs.some((h) => h.x === x && h.y === y);
  }

  private playerAct(a: Action): void {
    const s = this.s;
    const p = s.player;
    if (p.cd > 0) p.cd--;
    if (a.type === 'horn') return this.horn();
    if (a.type === 'lamp') {
      if (s.stash >= TUNE.lampCost && !this.structAt(p.x, p.y) && s.grid[p.y * s.W + p.x] === T.GRASS) {
        s.stash -= TUNE.lampCost;
        s.lamps.push({ id: s.nextId++, x: p.x, y: p.y, hp: TUNE.lampHp });
        s.metrics.lamps++;
        this.emit('lamp', p.x, p.y);
        this.updateLight();
      } else this.emit('cant', p.x, p.y, 0, s.stash < TUNE.lampCost ? 'money' : 'here');
      return;
    }
    if (a.type === 'harv') {
      const t = this.adjCrys(p.x, p.y);
      if (s.stash >= TUNE.harvCost && t >= 0 && !this.structAt(p.x, p.y) && s.grid[p.y * s.W + p.x] === T.GRASS) {
        s.stash -= TUNE.harvCost;
        s.harvs.push({ id: s.nextId++, x: p.x, y: p.y, hp: TUNE.harvHp, tx: t % s.W, ty: (t / s.W) | 0, on: false, prog: 0 });
        s.metrics.harvs++;
        this.emit('harv', p.x, p.y);
      } else this.emit('cant', p.x, p.y, 0, t < 0 ? 'nocrys' : s.stash < TUNE.harvCost ? 'money' : 'here');
      return;
    }
    if (a.type !== 'move' || p.cd > 0) return;
    const dx = Math.sign(a.dx);
    const dy = dx ? 0 : Math.sign(a.dy);
    if (!dx && !dy) return;
    p.fdx = dx;
    p.fdy = dy;
    if (dx) p.face = dx;
    const nx = p.x + dx;
    const ny = p.y + dy;
    if (nx < 0 || ny < 0 || nx >= s.W || ny >= s.H) return;
    const ni = ny * s.W + nx;
    const lit = s.lit[p.y * s.W + p.x] > 0;
    const m = this.occupiedByMon(nx, ny);
    if (m) {
      const dmg = lit || s.lit[ni] > 0 ? TUNE.atkLit : TUNE.atk;
      m.hp -= dmg;
      p.cd = TUNE.atkCd + (lit ? 0 : TUNE.darkDig);
      this.emit('monHit', nx, ny, dmg);
      if (m.hp <= 0) this.killMon(m, false);
      return;
    }
    const t = s.grid[ni];
    if (t === T.ORE || t === T.AMBER) {
      s.dmg[ni]++;
      p.cd = TUNE.digCd + (lit ? 0 : TUNE.darkDig);
      if (t === T.ORE) s.swarm.noise += s.swarm.phase === 'calm' ? TUNE.noiseDig * HAZ.noise[hzi(s.hazard)] : 0;
      const hp = t === T.ORE ? TUNE.hpOre : TUNE.hpAmber;
      this.emit('dig', nx, ny, t);
      if (s.dmg[ni] >= hp) {
        if (p.bag.length >= TUNE.bagCap) {
          s.dmg[ni] = hp - 1;
          this.emit('bagFull', p.x, p.y);
          return;
        }
        const v = t === T.ORE ? TUNE.valOre : s.swarm.amberVal;
        p.bag.push(v);
        p.bag.sort((a2, b2) => b2 - a2);
        s.grid[ni] = T.GRASS;
        s.dmg[ni] = 0;
        this.emit('ore', nx, ny, v, t === T.ORE ? 'ore' : 'amber');
      }
      return;
    }
    if (t === T.CRYS) {
      p.cd = TUNE.digCd;
      this.emit('hard', nx, ny);
      return;
    }
    if (t === T.GRASS || t === T.DEN) {
      p.x = nx;
      p.y = ny;
      p.cd = TUNE.moveCd;
      this.deposit();
    }
  }

  private deposit(): void {
    const s = this.s;
    const p = s.player;
    if (Math.max(Math.abs(p.x - s.fire.x), Math.abs(p.y - s.fire.y)) > 1 || !p.bag.length) return;
    let ore = 0;
    let amb = 0;
    for (const v of p.bag) {
      if (v === TUNE.valOre) ore += v;
      else amb += v;
    }
    const v = ore + amb;
    s.stash += v;
    s.metrics.banked += v;
    s.metrics.oreYen += ore;
    s.metrics.amberYen += amb;
    p.bag = [];
    this.emit('bank', s.fire.x, s.fire.y, v);
  }

  private adjCrys(x: number, y: number): number {
    const s = this.s;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= s.W || ny >= s.H) continue;
      if (s.grid[ny * s.W + nx] === T.CRYS) return ny * s.W + nx;
    }
    return -1;
  }

  private harvTick(): void {
    const s = this.s;
    for (const h of s.harvs) {
      if (h.tx < 0 || s.grid[h.ty * s.W + h.tx] !== T.CRYS) {
        const t = this.adjCrys(h.x, h.y);
        h.tx = t < 0 ? -1 : t % s.W;
        h.ty = t < 0 ? -1 : (t / s.W) | 0;
      }
      h.on = h.tx >= 0 && s.lit[h.y * s.W + h.x] > 0;
      if (!h.on) continue;
      if (++h.prog < TUNE.harvEvery) continue;
      h.prog = 0;
      const ti = h.ty * s.W + h.tx;
      s.crysLeft[ti]--;
      s.stash += TUNE.valCrys;
      s.metrics.banked += TUNE.valCrys;
      s.metrics.crysYen += TUNE.valCrys;
      if (s.swarm.phase === 'calm') s.swarm.noise += TUNE.noiseHarv * HAZ.noise[hzi(s.hazard)];
      this.emit('crys', h.tx, h.ty, TUNE.valCrys);
      if (s.crysLeft[ti] <= 0) {
        s.grid[ti] = T.GRASS;
        this.emit('crysGone', h.tx, h.ty);
      }
    }
  }

  // ─────────────── 群れ ───────────────

  private horn(): void {
    const s = this.s;
    const f = hornForecast(s);
    if (!f.ok) {
      this.emit('cant', s.player.x, s.player.y, 0, 'horn');
      return;
    }
    const w = s.swarm;
    w.phase = 'warn';
    w.timer = TUNE.hornWarn;
    w.n = f.n;
    w.den = f.den;
    w.called = true;
    w.heat = w.noise;
    w.noise = 0;
    s.metrics.called++;
    s.metrics.callHeat += w.heat;
    this.emit('horn', s.player.x, s.player.y, f.n);
    this.emit('warn', s.dens[w.den].x, s.dens[w.den].y, f.n, 'called');
    this.recallStrays();
  }

  /** 予告が出た: はぐれ虫は巣穴へ帰る */
  private recallStrays(): void {
    if (!TUNE.strayRecall) return;
    let n = 0;
    for (const m of this.s.mons) if (m.stray && m.hp > 0 && m.flee <= 0) ((m.flee = TUNE.lurkFlee * 2), n++);
    if (n) this.emit('strayBack', this.s.player.x, this.s.player.y, n);
  }

  private swarmTick(): void {
    const s = this.s;
    const w = s.swarm;
    const hz = hzi(s.hazard);
    if (w.phase === 'calm') {
      w.noise += TUNE.noiseBase * HAZ.noise[hz];
      this.strayTick();
      if (w.noise >= 100) {
        w.phase = 'warn';
        w.timer = TUNE.warnTicks;
        w.n = fullSize(s);
        w.den = randInt(this.rng, s.dens.length);
        w.called = false;
        w.heat = 100;
        w.noise = 0;
        this.emit('warn', s.dens[w.den].x, s.dens[w.den].y, w.n, 'auto');
        this.recallStrays();
      }
      return;
    }
    if (w.phase === 'warn') {
      if (--w.timer > 0) return;
      w.phase = 'fight';
      w.left = w.n;
      w.timer = TUNE.fightMax;
      s.metrics.swarms++;
      if (w.called) s.metrics.calledN += w.n;
      else s.metrics.autoN += w.n;
      if (s.metrics.firstSwarm < 0) s.metrics.firstSwarm = s.tick;
      this.emit('swarm', s.dens[w.den].x, s.dens[w.den].y, w.n);
      return;
    }
    if (w.phase === 'fight') {
      const d = s.dens[w.den];
      if (w.left > 0 && s.tick % TUNE.spawnEvery === 0 && !this.occupiedByMon(d.x, d.y)) {
        const k = w.n - w.left;
        const brute = k % TUNE.bruteEvery === TUNE.bruteEvery - 1;
        const hp = Math.round((brute ? TUNE.bruteHp : TUNE.miteHp) * HAZ.hp[hz]);
        s.mons.push({ id: s.nextId++, kind: brute ? 'brute' : 'mite', x: d.x, y: d.y, hp, maxHp: hp, cd: 2, acd: 0, burn: 0, swarm: true, face: 1, flee: 0 });
        w.left--;
      }
      w.timer--;
      const alive = s.mons.some((m) => m.swarm && m.flee <= 0);
      if (w.left <= 0 && !alive) {
        // 凌いだ: 静けさ＋巣穴のまわりに琥珀
        w.phase = 'hush';
        w.timer = TUNE.hushTicks;
        w.amberVal = amberValue(w.called, w.heat);
        const cand: number[] = [];
        for (let y = 0; y < s.H; y++)
          for (let x = 0; x < s.W; x++) {
            if (Math.hypot(x - d.x, y - d.y) > TUNE.amberR) continue;
            const i = y * s.W + x;
            if (s.grid[i] === T.GRASS && !this.structAt(x, y) && !(s.player.x === x && s.player.y === y) && !this.occupiedByMon(x, y)) cand.push(i);
          }
        const n = Math.min(amberCount(w.n), cand.length);
        for (let k = 0; k < n; k++) {
          const j = randInt(this.rng, cand.length);
          const i = cand.splice(j, 1)[0];
          s.grid[i] = T.AMBER;
          s.dmg[i] = 0;
          this.emit('amber', i % s.W, (i / s.W) | 0, w.amberVal);
        }
        w.idx++;
        this.emit('swarmEnd', d.x, d.y, n);
      } else if (w.timer <= 0) {
        // 凌げなかった: 群れは引き上げる（琥珀は出ない）
        for (const m of s.mons) if (m.swarm) m.flee = 60;
        w.left = 0;
        w.idx++;
        w.phase = 'calm';
        this.emit('retreat', d.x, d.y);
      }
      return;
    }
    if (w.phase === 'hush') {
      if (--w.timer > 0) return;
      let n = 0;
      for (let i = 0; i < s.grid.length; i++)
        if (s.grid[i] === T.AMBER) {
          s.grid[i] = T.GRASS;
          s.dmg[i] = 0;
          n++;
        }
      s.metrics.amberLeft += n * w.amberVal;
      w.phase = 'calm';
      this.emit('hushEnd', s.dens[w.den].x, s.dens[w.den].y, n);
    }
  }

  /** 前触れ: 気配が高い間、巣穴からはぐれ虫が 1 匹ずつ出てくる（群れではない＝凌いでも琥珀は出ない） */
  private strayTick(): void {
    const s = this.s;
    const w = s.swarm;
    const iv = strayInterval(w.noise);
    if (!iv) return;
    w.strayT = (w.strayT ?? 0) + 1;
    if (w.strayT < iv) return;
    w.strayT = 0;
    const alive = s.mons.filter((m) => m.stray && m.hp > 0).length;
    if (alive >= TUNE.strayCap) return;
    const d = s.dens[randInt(this.rng, s.dens.length)];
    if (this.occupiedByMon(d.x, d.y)) return;
    const hp = Math.round(TUNE.miteHp * HAZ.hp[hzi(s.hazard)]);
    s.mons.push({ id: s.nextId++, kind: 'mite', x: d.x, y: d.y, hp, maxHp: hp, cd: 2, acd: 0, burn: 0, swarm: false, stray: true, face: 1, flee: 0 });
    s.metrics.strays++;
    this.emit('stray', d.x, d.y, alive === 0 ? 1 : 0);
  }

  private killMon(m: Mon, burned: boolean): void {
    const s = this.s;
    m.hp = 0;
    if (burned) s.metrics.burned++;
    else s.metrics.kills++;
    this.emit(burned ? 'burn' : 'monDie', m.x, m.y, m.kind === 'brute' ? 2 : 1, m.kind);
  }

  private monsTick(): void {
    const s = this.s;
    const { W, H } = s;
    const hz = hzi(s.hazard);
    const p = s.player;
    const blocked = new Uint8Array(W * H);
    for (const l of s.lamps) blocked[l.y * W + l.x] = 1;
    for (const h of s.harvs) blocked[h.y * W + h.x] = 1;
    const pass = (i: number) => monPass(s, i, blocked);
    const pi = p.y * W + p.x;
    const distP = bfs(W, H, [pi], pass);
    const structs = [...s.lamps.map((l) => l.y * W + l.x), ...s.harvs.map((h) => h.y * W + h.x)];
    const distS = structs.length ? bfs(W, H, structs, pass) : null;
    const occ = new Uint8Array(W * H);
    for (const m of s.mons) if (m.hp > 0) occ[m.y * W + m.x] = 1;
    for (const m of s.mons) {
      if (m.hp <= 0) continue;
      const mi = m.y * W + m.x;
      // 光で焼ける
      const L = s.lit[mi];
      if (L > 0) {
        m.burn += (L === 2 ? TUNE.burnFireK : 1) * (m.kind === 'lurk' ? 3 : 1);
        if (m.burn >= TUNE.burnAt) {
          m.burn -= TUNE.burnAt;
          m.hp--;
          this.emit('scorch', m.x, m.y);
          if (m.hp <= 0) {
            this.killMon(m, true);
            occ[mi] = 0;
            continue;
          }
        }
      }
      if (m.cd > 0) m.cd--;
      if (m.acd > 0) m.acd--;
      if (m.flee > 0) {
        m.flee--;
        if (m.flee <= 0 || (m.kind !== 'lurk' && s.grid[mi] === T.DEN)) {
          m.hp = 0;
          occ[mi] = 0;
          continue;
        }
        if (m.cd <= 0) this.stepMon(m, distP, occ, +1);
        continue;
      }
      // 狙う相手
      const adjP = Math.abs(m.x - p.x) + Math.abs(m.y - p.y) === 1;
      const dP = distP[mi];
      // はぐれ虫は灯・採り機をかじりに行く（隣に自分がいる時だけ噛む）
      let useP = m.kind === 'lurk' || !distS || (m.stray && TUNE.strayChew ? adjP : dP >= 0 && dP <= TUNE.chaseR);
      if (!useP && distS && distS[mi] < 0) useP = true;
      if (m.stray && TUNE.strayRing && s.lit[pi] >= (TUNE.strayRing === 1 ? 2 : 1)) {
        // 自分が輪の中: はぐれ虫は輪の外で待つ（近ければ一歩下がる）
        if (m.cd <= 0 && s.lit[mi] >= (TUNE.strayRing === 1 ? 2 : 1)) this.stepMon(m, distP, occ, +1);
        continue;
      }
      if (useP) {
        if (adjP) {
          if (m.acd <= 0) this.bite(m);
          continue;
        }
        if (m.cd <= 0) this.stepMon(m, distP, occ, -1);
      } else {
        const st = this.adjStruct(m.x, m.y);
        if (st) {
          if (m.acd <= 0) {
            m.acd = TUNE.chewCd;
            const v = (m.kind === 'brute' ? TUNE.bruteBite : TUNE.miteBite) * HAZ.bite[hz];
            st.hp -= v;
            this.emit('chew', st.x, st.y, v);
            if (st.hp <= 0) this.breakStruct(st);
          }
          continue;
        }
        if (m.cd <= 0) this.stepMon(m, distS!, occ, -1);
      }
    }
    s.mons = s.mons.filter((m) => m.hp > 0);
  }

  private adjStruct(x: number, y: number): { x: number; y: number; hp: number; id: number } | null {
    const s = this.s;
    for (const l of s.lamps) if (Math.abs(l.x - x) + Math.abs(l.y - y) === 1) return l;
    for (const h of s.harvs) if (Math.abs(h.x - x) + Math.abs(h.y - y) === 1) return h;
    return null;
  }

  private breakStruct(st: { id: number; x: number; y: number }): void {
    const s = this.s;
    const li = s.lamps.findIndex((l) => l.id === st.id);
    if (li >= 0) {
      s.lamps.splice(li, 1);
      s.metrics.lampsLost++;
      this.emit('lampOut', st.x, st.y);
      this.updateLight();
      return;
    }
    const hi = s.harvs.findIndex((h) => h.id === st.id);
    if (hi >= 0) {
      s.harvs.splice(hi, 1);
      s.metrics.harvsLost++;
      this.emit('harvOut', st.x, st.y);
    }
  }

  /** dir −1 で距離を縮める、+1 で離れる */
  private stepMon(m: Mon, dist: Int16Array, occ: Uint8Array, dir: number): void {
    const s = this.s;
    const { W, H } = s;
    const mi = m.y * W + m.x;
    const cur = dist[mi] < 0 ? 9999 : dist[mi];
    let best = -1;
    let bv = cur;
    for (const [dx, dy] of DIRS) {
      const nx = m.x + dx;
      const ny = m.y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = ny * W + nx;
      if (dist[ni] < 0 || occ[ni] || (nx === s.player.x && ny === s.player.y)) continue;
      if (m.stray && TUNE.strayRing && dir < 0 && s.lit[ni] >= (TUNE.strayRing === 1 ? 2 : 1) && s.lit[ni] > s.lit[mi]) continue;
      const v = dist[ni];
      if (dir < 0 ? v < bv : v > bv) ((bv = v), (best = ni));
    }
    if (best < 0) return;
    occ[mi] = 0;
    occ[best] = 1;
    const nx = best % W;
    if (nx !== m.x) m.face = nx > m.x ? 1 : -1;
    m.x = nx;
    m.y = (best / W) | 0;
    const lit = s.lit[best] > 0;
    m.cd = m.kind === 'lurk' ? TUNE.lurkMove : m.kind === 'brute' ? (lit ? TUNE.bruteMoveLit : TUNE.bruteMove) : lit ? TUNE.miteMoveLit : TUNE.miteMove;
  }

  private bite(m: Mon): void {
    const s = this.s;
    const p = s.player;
    const lit = s.lit[p.y * s.W + p.x] > 0;
    if (m.kind === 'lurk') {
      m.flee = TUNE.lurkFlee;
      if (p.bag.length) {
        const v = p.bag.shift()!;
        s.metrics.stolen += v;
        this.emit('steal', p.x, p.y, v);
      } else this.hurt(1, m);
      return;
    }
    m.acd = lit ? TUNE.biteCdLit : TUNE.biteCd;
    this.hurt((m.kind === 'brute' ? TUNE.bruteBite : TUNE.miteBite) * HAZ.bite[hzi(s.hazard)], m);
  }

  private hurt(v: number, m: Mon): void {
    const s = this.s;
    const p = s.player;
    p.hp -= v;
    s.metrics.hpLost += v;
    if (m.x !== p.x) m.face = p.x > m.x ? 1 : -1;
    this.emit('bite', p.x, p.y, v);
    if (p.hp <= 0) this.finish(true);
  }

  private darkTick(): void {
    const s = this.s;
    const p = s.player;
    if (s.lit[p.y * s.W + p.x] > 0) {
      p.dark = Math.max(0, p.dark - TUNE.darkDown);
      return;
    }
    p.dark++;
    if (p.dark < TUNE.darkMax || s.mons.some((m) => m.kind === 'lurk')) return;
    p.dark = 0;
    const cand: [number, number][] = [];
    for (let y = p.y - 2; y <= p.y + 2; y++)
      for (let x = p.x - 2; x <= p.x + 2; x++) {
        if (x < 0 || y < 0 || x >= s.W || y >= s.H || (x === p.x && y === p.y)) continue;
        const i = y * s.W + x;
        if (s.grid[i] === T.GRASS && !s.lit[i] && !this.structAt(x, y) && !this.occupiedByMon(x, y)) cand.push([x, y]);
      }
    if (!cand.length) return;
    const [x, y] = cand[randInt(this.rng, cand.length)];
    s.mons.push({ id: s.nextId++, kind: 'lurk', x, y, hp: TUNE.lurkHp, maxHp: TUNE.lurkHp, cd: 4, acd: 0, burn: 0, swarm: false, face: x < p.x ? 1 : -1, flee: 0 });
    this.emit('lurk', x, y);
  }

  private regen(): void {
    const s = this.s;
    const p = s.player;
    if (s.lit[p.y * s.W + p.x] === 2 && p.hp < p.maxHp && s.tick % TUNE.regenEvery === 0) p.hp = Math.min(p.maxHp, p.hp + 1);
  }

  private finish(died: boolean): void {
    const s = this.s;
    s.over = true;
    this.over = true;
    const m = s.metrics;
    if (died) {
      m.died = 1;
      m.score = s.stash * leftOf(s.hazard);
      this.emit('down', s.player.x, s.player.y, m.score);
    } else {
      m.dawn = 1;
      m.score = (s.stash + bagValue(s)) * multOf(s.hazard);
      this.emit('dawn', s.player.x, s.player.y, m.score);
    }
  }
}

export type { Swarm };
