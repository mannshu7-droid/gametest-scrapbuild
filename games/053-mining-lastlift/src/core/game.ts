/**
 * 053-mining-lastlift — 「鉱脈を全部運び上げるまで帰れない」横から見た地下の採掘。
 * 手で掘って背負って縦坑まで運ぶ（苦行）→ ドリルを置く（半自動: 溜まった物を拾いに行く）
 * → ベルトを敷いて縦坑へつなぐ（自動）→ 巻き上げ機・ベルト・ドリルのどこが詰まっているかを見て広げる。
 * 運び上げた1個が「ノルマの1つ」と「¥1」を同時に進める（お金とゴールの数字を1本にする）。
 * 純TS・決定論（乱数は rng.ts のみ）。
 */
import { mulberry32, randInt, type Rng } from './rng';
import { DX, DY, DIR_NAMES, T, type Action, type Dir, type Ev, type GameState, type Machine, type Pocket, type TileKind } from './types';

export const VERSION = '0.3.0';

/** 調整できる数値（?tune=k=v や --tune k=v で変える） */
export const TUNE = {
  W: 30,
  H: 24,
  shaftX: 2,
  /** 締め切り（tick、10tps）。8:00 */
  limit: 4800,
  /** 1マス歩くのにかかる tick */
  walkTicks: 2,
  /** 手で鉱石を1個掘る tick */
  oreTicks: 5,
  bagCap: 8,
  digDirt: 3,
  digStone: 7,
  digHard: 13,
  /** ドリルが1個掘る tick（毎分 600/drillTicks 個） */
  drillTicks: 12,
  drillBuf: 10,
  /** ドリルの届く範囲（チェビシェフ距離） */
  drillR: 2,
  drillBase: 50,
  /** 最初の1台だけの値段（v3。-1 で drillBase と同じ＝v2） */
  drillFirst: 35,
  drillStep: 30,
  /** 刃の強化（全部のドリル）: Lv2・Lv3 の1個の tick と値段（-1 で強化なし＝v1） */
  drill2: 9,
  drill3: 6,
  bladeCost2: 200,
  bladeCost3: 400,
  beltCost: 1,
  /** ベルトが1マス運ぶ tick（Lv1〜3）。1本の流れの上限は毎分 600/tick 個（v3: 120/200/300、v2 は Lv1 が 4tick＝150） */
  beltTicks: 5,
  belt2: 3,
  belt3: 2,
  /** ベルトの強化の値段（-1 で強化なし＝v1） */
  beltCost2: 200,
  beltCost3: 400,
  liftCap: 20,
  /** 巻き上げ機 Lv1〜4 が1個上げる tick（毎分 100/150/200/300 個） */
  lift1: 6,
  lift2: 4,
  lift3: 3,
  lift4: 2,
  /** v3: 90（v2 は 120） */
  liftCost2: 90,
  liftCost3: 250,
  liftCost4: 400,
  /** 段ごとの1マスの鉱石の数 */
  ore0: 6,
  ore1: 13,
  ore2: 20,
  /** 段ごとの1個の値打ち（＝ノルマ・¥）。v1 は 1/1/1 */
  val0: 1,
  val1: 2,
  val2: 3,
  /** 1 で v0.1.0 の規則（律速の判定・計画役の広げ方） */
  v1: 0,
  /** 段ごとの鉱脈の数 */
  pockets0: 3,
  pockets1: 4,
  pockets2: 3,
};

/** 前の版を再現する（--preset 053v1 / ?preset=053v1） */
export function applyPreset(name: string | null | undefined): void {
  if (name === '053v1') {
    Object.assign(TUNE, {
      beltTicks: 2, beltCost2: -1, beltCost3: -1, bladeCost2: -1, bladeCost3: -1, ore0: 4, ore1: 7, ore2: 11, val0: 1, val1: 1, val2: 1,
      drillBase: 20, drillStep: 10, liftCost2: 40, liftCost3: 80, liftCost4: 140, v1: 1, drillFirst: -1,
    });
  }
  if (name === '053v2') Object.assign(TUNE, { drillFirst: -1, beltTicks: 4, liftCost2: 120 });
}

export const tierVal = (t: number) => [TUNE.val0, TUNE.val1, TUNE.val2][t] ?? 1;
export const beltTicksOf = (lv: number) => [TUNE.beltTicks, TUNE.belt2, TUNE.belt3][Math.max(0, Math.min(2, lv - 1))];
export const drillTicksOf = (lv: number) => [TUNE.drillTicks, TUNE.drill2, TUNE.drill3][Math.max(0, Math.min(2, lv - 1))];
const bladeCostOf = (lv: number) => (lv >= 3 || TUNE.bladeCost2 < 0 ? -1 : [TUNE.bladeCost2, TUNE.bladeCost3][lv - 1]);
const beltCostOf = (lv: number) => (lv >= 3 || TUNE.beltCost2 < 0 ? -1 : [TUNE.beltCost2, TUNE.beltCost3][lv - 1]);

const liftTicks = (lv: number) => [TUNE.lift1, TUNE.lift2, TUNE.lift3, TUNE.lift4][Math.max(0, Math.min(3, lv - 1))];
const liftCostOf = (lv: number) => (lv >= 4 ? -1 : [TUNE.liftCost2, TUNE.liftCost3, TUNE.liftCost4][lv - 1]);

export const isSolid = (t: number) => t === T.DIRT || t === T.STONE || t === T.HARD;
export const isWalk = (t: number) => t === T.AIR || t === T.TUN || t === T.SHAFT;

export class Game {
  readonly seed: number;
  private s: GameState;
  private rng: Rng;
  private mAt = new Map<number, Machine>();
  private nextId = 1;
  /** 直近の1分に縦坑へ入った数（流入の速さ） */
  private inflowLog: number[] = [];
  private firstPocketDone = false;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 2654435761 + 17);
    this.s = this.generate();
  }

  get over(): boolean {
    return this.s.over;
  }

  /** 内部の state をそのまま返す（描画・ボット用、書き換えないこと） */
  peek(): GameState {
    return this.s;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }

  idx(x: number, y: number): number {
    return y * this.s.W + x;
  }

  machineAt(x: number, y: number): Machine | undefined {
    return this.mAt.get(this.idx(x, y));
  }

  // ─────────────── 生成 ───────────────

  private generate(): GameState {
    const W = TUNE.W;
    const H = TUNE.H;
    const sx = TUNE.shaftX;
    const r = this.rng;
    const tiles: number[] = new Array(W * H).fill(T.DIRT);
    const hp: number[] = new Array(W * H).fill(0);
    const ore: number[] = new Array(W * H).fill(0);
    const tier: number[] = new Array(W * H).fill(0);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        let k: TileKind;
        if (y === 0) k = T.AIR;
        else if (y <= 6) k = r() < 0.14 ? T.STONE : T.DIRT;
        else if (y <= 14) k = r() < 0.12 ? T.HARD : r() < 0.08 ? T.DIRT : T.STONE;
        else k = r() < 0.1 ? T.STONE : T.HARD;
        if (x === sx) k = T.SHAFT;
        tiles[i] = k;
      }
    // 小さな洞窟（横長の空き）
    for (let c = 0; c < 4; c++) {
      const y = 3 + randInt(r, H - 5);
      const x0 = sx + 3 + randInt(r, W - sx - 8);
      const len = 2 + randInt(r, 3);
      for (let x = x0; x < Math.min(W, x0 + len); x++) tiles[y * W + x] = T.TUN;
    }
    // 鉱脈（2行×最大4列の塊、段ごとの深さ）
    const pockets: Pocket[] = [];
    const bands: [number, number, number, number][] = [
      [0, 3, 6, TUNE.pockets0],
      [1, 8, 13, TUNE.pockets1],
      [2, 15, H - 3, TUNE.pockets2],
    ];
    const centers: [number, number][] = [];
    for (const [tr, y0, y1, n] of bands) {
      let made = 0;
      for (let tries = 0; made < n && tries < 400; tries++) {
        const x = sx + 4 + randInt(r, W - sx - 8);
        const y = y0 + randInt(r, y1 - y0 + 1);
        if (centers.some(([cx, cy]) => Math.abs(cx - x) < 6 && Math.abs(cy - y) < 4)) continue;
        centers.push([x, y]);
        const cand: number[] = [];
        for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 4; dx++) cand.push((y + dy) * W + (x + dx));
        // 5〜7マス（左上の2マスは必ず）
        const want = 5 + randInt(r, 3);
        const cells = [cand[0], cand[1]];
        const rest = cand.slice(2);
        while (cells.length < want && rest.length) cells.push(rest.splice(randInt(r, rest.length), 1)[0]);
        const per = [TUNE.ore0, TUNE.ore1, TUNE.ore2][tr];
        for (const c of cells) {
          tiles[c] = T.ORE;
          ore[c] = per;
          tier[c] = tr;
        }
        cells.sort((a, b) => a - b);
        pockets.push({ id: pockets.length, tier: tr as 0 | 1 | 2, cells, total: per * cells.length * tierVal(tr) });
        made++;
      }
    }
    for (let i = 0; i < W * H; i++) hp[i] = tiles[i] === T.DIRT ? TUNE.digDirt : tiles[i] === T.STONE ? TUNE.digStone : tiles[i] === T.HARD ? TUNE.digHard : 0;
    const quota = pockets.reduce((a, p) => a + p.total, 0);
    return {
      version: VERSION,
      seed: this.seed,
      tick: 0,
      W,
      H,
      shaftX: sx,
      tiles,
      hp,
      ore,
      tier,
      pockets,
      machines: [],
      player: { x: sx + 2, y: 0, face: 1, cd: 0, bag: 0, bagT: [], bagCap: TUNE.bagCap, lay: false, digCell: -1, digProg: 0, swung: false },
      lift: { lv: 1, queue: 0, qT: [], cap: TUNE.liftCap, cd: liftTicks(1), delivered: 0, items: 0, full: false },
      money: 0,
      quota,
      limit: TUNE.limit,
      over: false,
      won: false,
      drillCost: TUNE.drillFirst >= 0 ? TUNE.drillFirst : TUNE.drillBase,
      liftCost: liftCostOf(1),
      beltLv: 1,
      beltCost: beltCostOf(1),
      bladeLv: 1,
      bladeCost: bladeCostOf(1),
      rates: { drill: 0, lift: Math.round(600 / liftTicks(1)), inflow: 0, lane: Math.round(600 / beltTicksOf(1)), entries: 0 },
      bottleneck: 'hand',
      events: [],
      metrics: {
        clearTick: -1,
        upPerMin: [],
        firstDrillTick: -1,
        firstFlowTick: -1,
        handMined: 0,
        drillMined: 0,
        handIn: 0,
        liftFullTicks: 0,
        beltJamTicks: 0,
        spent: { drill: 0, belt: 0, lift: 0, beltUp: 0, blade: 0 },
        drillsPlaced: 0,
        beltsPlaced: 0,
        maxDrills: 0,
        bottleneck: [],
        halfTick: -1,
        q3Tick: -1,
        walked: 0,
        maxEntries: 0,
        beltUpTick: [],
      },
    };
  }

  // ─────────────── 1 tick ───────────────

  step(a: Action = { type: 'wait' }): void {
    const s = this.s;
    if (s.over) return;
    s.events = [];
    s.player.swung = false;
    this.act(a);
    this.tickDrills();
    this.pickup();
    this.tickBelts();
    this.tickLift();
    this.dumpBag();
    s.tick++;
    this.bookkeep();
  }

  private ev(e: Ev): void {
    this.s.events.push(e);
  }

  private act(a: Action): void {
    const s = this.s;
    const p = s.player;
    if (p.cd > 0) p.cd--;
    if (a.type !== 'move') {
      p.digCell = -1;
      p.digProg = 0;
    }
    switch (a.type) {
      case 'move': {
        const d = DIR_NAMES.indexOf(a.dir) as Dir;
        if (d < 0) return;
        p.face = d;
        const nx = p.x + DX[d];
        const ny = p.y + DY[d];
        if (nx < 0 || ny < 0 || nx >= s.W || ny >= s.H) return;
        const ni = this.idx(nx, ny);
        const t = s.tiles[ni];
        if (isWalk(t)) {
          p.digCell = -1;
          p.digProg = 0;
          if (p.cd > 0) return;
          const from = this.idx(p.x, p.y);
          if (p.lay) this.layBelt(from, d);
          p.x = nx;
          p.y = ny;
          p.cd = TUNE.walkTicks - 1;
          s.metrics.walked++;
          this.pickup();
          return;
        }
        if (p.digCell !== ni) {
          p.digCell = ni;
          p.digProg = 0;
        }
        p.digProg++;
        p.swung = true;
        if (t === T.ORE) {
          if (p.bag >= p.bagCap) {
            p.digProg = 0;
            if (s.tick % 10 === 0) this.ev({ k: 'deny', x: nx, y: ny, why: '背負い袋が満杯—縦坑へ' });
            return;
          }
          if (p.digProg >= TUNE.oreTicks) {
            p.digProg = 0;
            p.bag++;
            p.bagT.push(s.tier[ni]);
            s.metrics.handMined++;
            this.takeOre(ni, 'hand');
          } else this.ev({ k: 'chip', x: nx, y: ny, tile: t as TileKind });
        } else if (isSolid(t)) {
          if (p.digProg >= s.hp[ni]) {
            s.tiles[ni] = T.TUN;
            s.hp[ni] = 0;
            p.digCell = -1;
            p.digProg = 0;
            this.ev({ k: 'dig', x: nx, y: ny, tile: t as TileKind });
          } else this.ev({ k: 'chip', x: nx, y: ny, tile: t as TileKind });
        }
        return;
      }
      case 'place': {
        const why = this.canPlaceDrill(p.x, p.y);
        if (why) {
          this.ev({ k: 'deny', x: p.x, y: p.y, why });
          return;
        }
        const cost = s.drillCost;
        s.money -= cost;
        s.metrics.spent.drill += cost;
        s.metrics.drillsPlaced++;
        const m: Machine = { id: this.nextId++, kind: 'drill', x: p.x, y: p.y, dir: 0, cd: TUNE.drillTicks, buf: 0, bufT: [], mined: 0, item: null, jam: 0, paid: cost };
        this.addMachine(m);
        this.ev({ k: 'place', kind: 'drill', x: p.x, y: p.y, cost });
        if (s.metrics.firstDrillTick < 0) {
          s.metrics.firstDrillTick = s.tick;
          this.ev({ k: 'banner', text: '最初のドリル! もう手で掘らなくていい', color: '#ffd84a' });
        }
        return;
      }
      case 'remove': {
        const m = this.mAt.get(this.idx(p.x, p.y));
        if (m) this.removeMachine(m, true);
        return;
      }
      case 'lay':
        p.lay = a.on;
        return;
      case 'upgrade': {
        if (a.what === 'drill') {
          const c = s.bladeCost;
          if (c < 0 || s.money < c) {
            this.ev({ k: 'deny', x: p.x, y: p.y, why: c < 0 ? '刃は最大' : `¥${c} 要る` });
            return;
          }
          s.money -= c;
          s.metrics.spent.blade += c;
          s.bladeLv++;
          s.bladeCost = bladeCostOf(s.bladeLv);
          this.ev({ k: 'upgrade', lv: s.bladeLv, cost: c, what: 'drill' });
          this.ev({ k: 'banner', text: `ドリルの刃 Lv${s.bladeLv}（1台 毎分 ${Math.round(600 / drillTicksOf(s.bladeLv))} 個）`, color: '#ffd84a' });
          return;
        }
        if (a.what === 'belt') {
          const c = s.beltCost;
          if (c < 0 || s.money < c) {
            this.ev({ k: 'deny', x: p.x, y: p.y, why: c < 0 ? 'ベルトは最大' : `¥${c} 要る` });
            return;
          }
          s.money -= c;
          s.metrics.spent.beltUp += c;
          s.beltLv++;
          s.beltCost = beltCostOf(s.beltLv);
          s.metrics.beltUpTick.push(s.tick);
          this.ev({ k: 'upgrade', lv: s.beltLv, cost: c, what: 'belt' });
          this.ev({ k: 'banner', text: `ベルト Lv${s.beltLv}（1本 毎分 ${Math.round(600 / beltTicksOf(s.beltLv))} 個）`, color: '#ffcf6a' });
          return;
        }
        const c = s.liftCost;
        if (c < 0 || s.money < c) {
          this.ev({ k: 'deny', x: s.shaftX, y: 0, why: c < 0 ? '巻き上げ機は最大' : `¥${c} 要る` });
          return;
        }
        s.money -= c;
        s.metrics.spent.lift += c;
        s.lift.lv++;
        s.liftCost = liftCostOf(s.lift.lv);
        s.lift.cd = Math.min(s.lift.cd, liftTicks(s.lift.lv));
        this.ev({ k: 'upgrade', lv: s.lift.lv, cost: c, what: 'lift' });
        this.ev({ k: 'banner', text: `巻き上げ機 Lv${s.lift.lv}（毎分 ${Math.round(600 / liftTicks(s.lift.lv))} 個）`, color: '#7fd6ff' });
        return;
      }
      default:
        p.digCell = -1;
        p.digProg = 0;
    }
  }

  /** ドリルを置けない理由（置けるなら空文字） */
  canPlaceDrill(x: number, y: number): string {
    const s = this.s;
    const i = this.idx(x, y);
    if (s.tiles[i] !== T.TUN) return '坑道の中に置く';
    const m = this.mAt.get(i);
    if (m && m.kind === 'drill') return 'もう置いてある';
    if (m) return 'ベルトの上には置けない（片付けてから）';
    if (!this.oreInRange(x, y)) return '周り5×5に鉱石が無い';
    if (s.money < s.drillCost) return `¥${s.drillCost} 要る`;
    return '';
  }

  oreInRange(x: number, y: number): boolean {
    return this.nearestOre(x, y) >= 0;
  }

  /** ドリルの届く範囲で一番近い鉱石のマス（無ければ -1） */
  nearestOre(x: number, y: number): number {
    const s = this.s;
    const R = TUNE.drillR;
    let best = -1;
    let bd = 1e9;
    for (let dy = -R; dy <= R; dy++)
      for (let dx = -R; dx <= R; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= s.W || yy >= s.H) continue;
        const i = yy * s.W + xx;
        if (s.tiles[i] !== T.ORE) continue;
        const d = dx * dx + dy * dy;
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
    return best;
  }

  private addMachine(m: Machine): void {
    this.s.machines.push(m);
    this.mAt.set(this.idx(m.x, m.y), m);
    this.s.metrics.maxDrills = Math.max(this.s.metrics.maxDrills, this.drillCount());
    this.s.drillCost = this.nextDrillCost();
  }

  /** 次のドリルの値段（最初の1台だけ drillFirst） */
  private nextDrillCost(): number {
    if (TUNE.drillFirst >= 0 && this.s.metrics.drillsPlaced === 0) return TUNE.drillFirst;
    return TUNE.drillBase + TUNE.drillStep * this.drillCount();
  }

  private removeMachine(m: Machine, refund: boolean): void {
    const s = this.s;
    s.machines = s.machines.filter((x) => x !== m);
    this.mAt.delete(this.idx(m.x, m.y));
    let back = 0;
    if (refund) {
      back = m.paid;
      s.money += back;
      if (m.kind === 'drill') {
        const take = Math.min(m.buf, s.player.bagCap - s.player.bag);
        s.player.bag += take;
        s.player.bagT.push(...m.bufT.splice(0, take));
      }
      this.ev({ k: 'remove', kind: m.kind, x: m.x, y: m.y, refund: back });
    }
    s.drillCost = this.nextDrillCost();
  }

  drillCount(): number {
    let n = 0;
    for (const m of this.s.machines) if (m.kind === 'drill') n++;
    return n;
  }

  private layBelt(from: number, d: Dir): void {
    const s = this.s;
    if (s.tiles[from] !== T.TUN) return;
    const m = this.mAt.get(from);
    if (m) {
      if (m.kind === 'belt') m.dir = d;
      return;
    }
    if (s.money < TUNE.beltCost) {
      this.ev({ k: 'deny', x: from % s.W, y: Math.floor(from / s.W), why: 'ベルトの ¥1 が無い' });
      return;
    }
    s.money -= TUNE.beltCost;
    s.metrics.spent.belt += TUNE.beltCost;
    s.metrics.beltsPlaced++;
    const x = from % s.W;
    const y = Math.floor(from / s.W);
    this.addMachine({ id: this.nextId++, kind: 'belt', x, y, dir: d, cd: 0, buf: 0, bufT: [], mined: 0, item: null, jam: 0, paid: TUNE.beltCost });
    this.ev({ k: 'place', kind: 'belt', x, y, cost: TUNE.beltCost });
  }

  private pickup(): void {
    const s = this.s;
    const p = s.player;
    const m = this.mAt.get(this.idx(p.x, p.y));
    if (m && m.kind === 'drill' && m.buf > 0 && p.bag < p.bagCap) {
      const n = Math.min(m.buf, p.bagCap - p.bag);
      m.buf -= n;
      p.bag += n;
      p.bagT.push(...m.bufT.splice(0, n));
      this.ev({ k: 'pickup', x: p.x, y: p.y, n });
    }
  }

  /** 縦坑の中にいたら背負い袋を巻き上げ機へ */
  private dumpBag(): void {
    const s = this.s;
    const p = s.player;
    if (p.bag <= 0 || s.tiles[this.idx(p.x, p.y)] !== T.SHAFT) return;
    const n = Math.min(p.bag, s.lift.cap - s.lift.queue);
    if (n <= 0) return;
    p.bag -= n;
    s.lift.queue += n;
    s.lift.qT.push(...p.bagT.splice(0, n));
    s.metrics.handIn += n;
    this.inflowLog.push(s.tick, n);
    this.ev({ k: 'deliver', n, by: 'hand' });
  }

  private takeOre(i: number, by: 'hand' | 'drill', m?: Machine): void {
    const s = this.s;
    s.ore[i]--;
    const x = i % s.W;
    const y = Math.floor(i / s.W);
    this.ev({ k: 'ore', x, y, by, mx: m?.x, my: m?.y });
    if (s.ore[i] <= 0) {
      s.tiles[i] = T.TUN;
      s.ore[i] = 0;
      const pk = s.pockets.find((p) => p.cells.includes(i));
      const done = !!pk && pk.cells.every((c) => s.ore[c] <= 0);
      this.ev({ k: 'deplete', x, y, pocket: pk ? pk.id : -1, pocketDone: done });
      if (done) {
        const left = s.pockets.filter((p) => p.cells.some((c) => s.ore[c] > 0)).length;
        this.ev({ k: 'banner', text: left ? `鉱脈を1つ掘り切った（残り ${left}）` : '鉱脈は全部掘った—最後の1個まで運べ!', color: '#ffd84a' });
        this.firstPocketDone = true;
      }
    }
  }

  // ─────────────── 機械 ───────────────

  private tickDrills(): void {
    const s = this.s;
    for (const m of s.machines) {
      if (m.kind !== 'drill') continue;
      // 出す: 縦坑 → 向きが自分を向いていない空いたベルト
      if (m.buf > 0) this.drillOut(m);
      if (m.buf >= TUNE.drillBuf) continue;
      if (m.cd > 0) m.cd--;
      if (m.cd > 0) continue;
      const t = this.nearestOre(m.x, m.y);
      if (t < 0) continue;
      m.cd = drillTicksOf(s.bladeLv);
      m.buf++;
      m.bufT.push(s.tier[t]);
      m.mined++;
      s.metrics.drillMined++;
      this.takeOre(t, 'drill', m);
    }
  }

  private drillOut(m: Machine): void {
    const s = this.s;
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      const x = m.x + DX[d];
      const y = m.y + DY[d];
      if (x < 0 || y < 0 || x >= s.W || y >= s.H) continue;
      const i = this.idx(x, y);
      if (s.tiles[i] === T.SHAFT) {
        if (s.lift.queue < s.lift.cap) {
          m.buf--;
          s.lift.queue++;
          s.lift.qT.push(m.bufT.shift() ?? 0);
          this.inflowLog.push(s.tick, 1);
          this.flowed();
          return;
        }
        continue;
      }
      const b = this.mAt.get(i);
      if (b && b.kind === 'belt' && !b.item && (b.dir + 2) % 4 !== d) {
        m.buf--;
        b.item = { id: this.nextId++, t: 0, tier: m.bufT.shift() ?? 0 };
        return;
      }
    }
  }

  private flowed(): void {
    const s = this.s;
    if (s.metrics.firstFlowTick < 0) {
      s.metrics.firstFlowTick = s.tick;
      this.ev({ k: 'banner', text: '流れ始めた! 縦坑へ自動で入っていく', color: '#8cff9a' });
    }
  }

  private tickBelts(): void {
    const s = this.s;
    const belts = s.machines.filter((m) => m.kind === 'belt');
    const moved = new Set<number>();
    const bt = beltTicksOf(s.beltLv);
    for (const b of belts) if (b.item) b.item.t++;
    for (let pass = 0; pass < 64; pass++) {
      let any = false;
      for (const b of belts) {
        if (!b.item || moved.has(b.id) || b.item.t < bt) continue;
        const x = b.x + DX[b.dir];
        const y = b.y + DY[b.dir];
        if (x < 0 || y < 0 || x >= s.W || y >= s.H) continue;
        const i = this.idx(x, y);
        if (s.tiles[i] === T.SHAFT) {
          if (s.lift.queue < s.lift.cap) {
            s.lift.queue++;
            s.lift.qT.push(b.item.tier);
            b.item = null;
            moved.add(b.id);
            this.inflowLog.push(s.tick, 1);
            this.flowed();
            any = true;
          }
          continue;
        }
        const n = this.mAt.get(i);
        if (n && n.kind === 'belt' && !n.item && !moved.has(n.id)) {
          n.item = { id: b.item.id, t: 0, tier: b.item.tier };
          b.item = null;
          moved.add(b.id);
          moved.add(n.id);
          any = true;
        }
      }
      if (!any) break;
    }
    let jams = 0;
    for (const b of belts) {
      if (b.item && b.item.t >= bt + 1) {
        b.jam++;
        jams++;
      } else b.jam = 0;
    }
    s.metrics.beltJamTicks += jams;
  }

  private tickLift(): void {
    const s = this.s;
    const L = s.lift;
    L.full = L.queue >= L.cap;
    if (L.full) s.metrics.liftFullTicks++;
    if (L.queue <= 0) {
      L.cd = Math.max(L.cd, 1);
      return;
    }
    L.cd--;
    if (L.cd > 0) return;
    L.cd = liftTicks(L.lv);
    L.queue--;
    const tr = L.qT.shift() ?? 0;
    const v = tierVal(tr);
    L.delivered += v;
    L.items++;
    s.money += v;
    this.ev({ k: 'up', n: v, tier: tr });
  }

  private bookkeep(): void {
    const s = this.s;
    const m = s.metrics;
    const d = s.lift.delivered;
    const min = Math.floor((s.tick - 1) / 600);
    for (const e of s.events) if (e.k === 'up') m.upPerMin[min] = (m.upPerMin[min] ?? 0) + e.n;
    m.upPerMin[min] = m.upPerMin[min] ?? 0;
    // 直近1分の流入
    while (this.inflowLog.length && this.inflowLog[0] < s.tick - 600) this.inflowLog.splice(0, 2);
    let inflow = 0;
    for (let i = 1; i < this.inflowLog.length; i += 2) inflow += this.inflowLog[i];
    const span = Math.min(600, Math.max(1, s.tick));
    let drillRate = 0;
    for (const mm of s.machines) if (mm.kind === 'drill' && this.oreInRange(mm.x, mm.y)) drillRate += 600 / drillTicksOf(s.bladeLv);
    const entries = this.entries();
    m.maxEntries = Math.max(m.maxEntries, entries);
    s.rates = { drill: Math.round(drillRate), lift: Math.round(600 / liftTicks(s.lift.lv)), inflow: Math.round((inflow * 600) / span), lane: Math.round(600 / beltTicksOf(s.beltLv)), entries };
    s.bottleneck = this.findBottleneck();
    if (s.tick % 600 === 0) m.bottleneck.push(s.bottleneck);
    if (m.halfTick < 0 && d * 2 >= s.quota) {
      m.halfTick = s.tick;
      this.ev({ k: 'banner', text: `半分運び上げた（${d}/${s.quota}）`, color: '#ffd84a' });
    }
    if (m.q3Tick < 0 && d * 4 >= s.quota * 3) m.q3Tick = s.tick;
    if (d >= s.quota) {
      s.over = true;
      s.won = true;
      m.clearTick = s.tick;
      const sec = Math.round(s.tick / 10);
      const medal = s.tick <= 2400 ? '金' : s.tick <= 3600 ? '銀' : '銅';
      this.ev({ k: 'banner', text: `全部運び上げた—帰れる! ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}（${medal}）持ち帰り ¥${s.money}`, color: '#ffd84a' });
      return;
    }
    const left = s.limit - s.tick;
    if (left === 1800) this.ev({ k: 'banner', text: '最終便まで あと3分', color: '#ff9a5a' });
    if (left === 600) this.ev({ k: 'banner', text: '最終便まで あと1分!', color: '#ff6a5a' });
    if (left <= 0) {
      s.over = true;
      s.won = false;
      this.ev({ k: 'banner', text: `最終便が出た—残り ${s.quota - d} 個を置いて帰れない`, color: '#ff6a5a' });
    }
  }

  /** 今の律速: 巻き上げ機が満杯／ベルトが詰まる／ドリルが足りない／手だけ */
  private findBottleneck(): string {
    const s = this.s;
    if (s.lift.queue >= s.lift.cap * 0.75) return 'lift';
    let drills = 0;
    let jam = 0;
    for (const m of s.machines) {
      if (m.kind === 'drill') drills++;
      else if (m.jam >= 6) jam++;
    }
    if (jam >= 2) return 'belt';
    if (drills === 0) return 'hand';
    // v2: ベルトに出したいのに出せずに溜まっているドリルがある＝ベルト（1本の流れの上限）
    if (!TUNE.v1 && this.beltStarved() > 0) return 'belt';
    return 'drill';
  }

  /** 縦坑への入口（ベルトが縦坑へ入るマス）の数 */
  entries(): number {
    const s = this.s;
    const set = new Set<number>();
    for (const b of s.machines) {
      if (b.kind !== 'belt') continue;
      const x = b.x + DX[b.dir];
      const y = b.y + DY[b.dir];
      if (x === s.shaftX && y >= 0 && y < s.H) set.add(y);
    }
    return set.size;
  }

  /** ベルトに出す口があるのに溜まって（4個以上）掘る手が止まりかけのドリルの数 */
  beltStarved(): number {
    const s = this.s;
    let n = 0;
    for (const m of s.machines) {
      if (m.kind !== 'drill' || m.buf < 4) continue;
      let belt = false;
      let shaft = false;
      for (let d = 0; d < 4; d++) {
        const x = m.x + DX[d];
        const y = m.y + DY[d];
        if (x < 0 || y < 0 || x >= s.W || y >= s.H) continue;
        const i = this.idx(x, y);
        if (s.tiles[i] === T.SHAFT) shaft = true;
        const b = this.mAt.get(i);
        if (b && b.kind === 'belt' && (b.dir + 2) % 4 !== d) belt = true;
      }
      if (belt && !shaft) n++;
    }
    return n;
  }

  /** 1個も運べない時間を数えるための補助: 鉱脈ごとの残り */
  pocketLeft(p: Pocket): number {
    let n = 0;
    for (const c of p.cells) n += this.s.ore[c];
    return n;
  }

  get pocketDoneOnce(): boolean {
    return this.firstPocketDone;
  }
}
