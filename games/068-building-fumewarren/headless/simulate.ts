/**
 * ヘッドレスのボットと集計。
 * `npm run simulate -- --seeds 81-240 --strategies hint,p01 [--tune k=v,...] [--bot k=v,...] [--vs k=v,...]`（結果は標準出力の JSON）
 * --vs: 同じシード・同じボットで、tune を変えた環境と対にした差を出す。
 * ブラウザでも同じ Bot を使う（esbuild で __BOTLIB__ にまとめる）。CLI 部分は process がある時だけ動く。
 */
import { COST, Game, TUNE, applyPreset, type Tune } from '../src/core/game';
import { BUILD_KINDS, DAY, H, TIERS, W, idx, standRow, type Action, type Building, type GameState, type Kind } from '../src/core/types';

export const STRATEGIES = [
  'hint', // おすすめ: 住民 10 人まで、熱を出す物は上の段・菜園と吸い取り機は下の段、優先度を電池と食料で動かす
  'p01', // 野望型: 来た人は全部受け入れる、置き場所は管が短い所（湧き水の近く）、冷やすのは菜園が暑くなってから
  'p02', // 慎重型: 住民 6 人まで・暑がりと大食いは断る、余裕があるときだけ受け入れる、早めに冷やす
  'noprio', // hint から優先度を一度も変えない（全部 5）
  'nocool', // hint から冷却器を置かない
  'flat', // hint から段を見ずに置く（管の短い所＝湧き水の近く）
  'closed', // 誰も受け入れない（3 人のまま）
  'random',
] as const;
export type Strat = (typeof STRATEGIES)[number];

export interface BotOpts {
  /** 住民をこの人数まで受け入れる */
  want: number;
  /** 受け入れる時に酸素・食料の余裕を見る（0 で見ない） */
  margin: number;
  /** 菜園のある段の最高温度がこれを越えたら冷却器 */
  coolAt: number;
  /** 置き場所: 1 = 段を見る（熱は上、菜園は下）、0 = 管の短い所 */
  tierPlace: number;
  /** 優先度を動かす */
  prio: number;
  /** 冷却器を置く */
  cool: number;
  /** 暑がり・大食いを断る */
  pick: number;
  /** 酸素の見込みの余裕（倍） */
  o2Spare: number;
  /** 何 tick ごとに考えるか */
  react: number;
  /** 同時に建てる現場の上限 */
  sites: number;
  /** 優先度の上げ方: 1 = 足りない物の仕事を 1 つだけ 7（v0.2.0 の hint）、0 = その種類を全部 7（v0.1.0 の hint・p01） */
  prioStyle: number;
  /** 換気口を置く（CO2 がこれを越えた段に）。0 で置かない */
  ventAt: number;
  /** 受け入れた後に残したい資材 */
  reserve: number;
  /** 1 = 建てた冷却器が水・汚水の槽で止まっている間は冷却器を建て増さない（v0.3.0、冷却器の札を見て判断する人） */
  coolStall: number;
}

export function botOpts(st: Strat, over: Partial<BotOpts> = {}): BotOpts {
  const base: BotOpts = { want: 10, margin: 0, coolAt: 27, tierPlace: 1, prio: 1, cool: 1, pick: 0, o2Spare: 1.3, react: 10, sites: 2, prioStyle: 1, ventAt: 0.5, reserve: 0, coolStall: 0 };
  const by: Partial<Record<Strat, Partial<BotOpts>>> = {
    p01: { want: 99, margin: 0, tierPlace: 0, coolAt: 31, o2Spare: 1.2, prioStyle: 0, ventAt: 0.8, reserve: 0 },
    p02: { want: 6, margin: 1, coolAt: 25, pick: 1, o2Spare: 1.5, reserve: 10 },
    noprio: { prio: 0 },
    nocool: { cool: 0 },
    flat: { tierPlace: 0 },
    closed: { want: 0 },
  };
  return { ...base, ...(by[st] ?? {}), ...over };
}

type BK = Exclude<Kind, 'spring'>;
const HEAT: Record<BK, boolean> = { o2: true, gen: true, puri: true, scrub: false, farm: false, cool: false, vent: false };
const WATER: Record<BK, boolean> = { o2: true, gen: false, puri: true, scrub: true, farm: true, cool: true, vent: false };
/** 段の好み（0 が上） */
const PREF: Record<BK, number[]> = {
  o2: [2, 3, 2, 0],
  gen: [3, 2, 1, 0],
  puri: [3, 2, 1, 0],
  scrub: [0, 1, 2, 3],
  farm: [0, 1, 2, 3],
  cool: [0, 0, 0, 0],
  vent: [0, 0, 0, 0],
};

export class Bot {
  o: BotOpts;
  private q: Action[] = [];
  private rnd: number;
  constructor(
    public st: Strat,
    over: Partial<BotOpts> = {},
    seed = 1,
  ) {
    this.o = botOpts(st, over);
    this.rnd = (seed * 7919 + 13) >>> 0;
  }
  private rand(): number {
    this.rnd = (Math.imul(this.rnd ^ (this.rnd >>> 15), 2246822507) + 0x9e3779b9) >>> 0;
    return this.rnd / 4294967296;
  }

  decide(s: GameState): Action {
    if (s.over) return { type: 'wait' };
    if (this.st === 'random') return this.randomAct(s);
    if (s.offer) {
      const a = this.offer(s);
      if (a) return a;
    }
    if (this.q.length) return this.q.shift()!;
    if (s.tick % this.o.react !== 0) return { type: 'wait' };
    const p = this.o.prio ? this.prioAct(s) : null;
    if (p) return p;
    this.plan(s);
    return this.q.shift() ?? { type: 'wait' };
  }

  private alive(s: GameState): number {
    return s.residents.filter((r) => r.alive).length;
  }

  private offer(s: GameState): Action | null {
    const o = this.o;
    const n = this.alive(s);
    if (n >= o.want) return { type: 'decline' };
    // 入居の資材が払えない時は待つ（期限ぎりぎりで断る）
    if (s.mats < s.est.admitCost + o.reserve) return s.offer && s.offer.until - s.tick <= 2 ? { type: 'decline' } : null;
    if (o.pick && s.offer && (s.offer.trait === '暑がり' || s.offer.trait === '大食い')) return { type: 'decline' };
    if (!o.margin) return { type: 'accept' };
    const e = s.est;
    // 余裕: 酸素の見込み・食料・最も暑い段
    const o2ok = e.o2Make + 0.02 >= e.o2Breath || n < 4;
    const foodOk = s.food >= e.foodNeed * 0.5 || e.foodMake >= e.foodNeed;
    const hot = Math.max(...e.tiers.map((t) => t.t));
    const powOk = e.powerMake >= e.powerUse * 0.9 || s.power.bat > s.power.cap * 0.5;
    if (o2ok && foodOk && powOk && hot < 34) return { type: 'accept' };
    // 期限ぎりぎりまで待つ
    if (s.offer && s.offer.until - s.tick <= 2) return { type: 'decline' };
    return null;
  }

  private prioAct(s: GameState): Action | null {
    if (this.o.prioStyle === 2) return this.prioFlow(s);
    if (this.o.prioStyle) return this.prioOne(s);
    const e = s.est;
    const lowBat = s.power.bat < s.power.cap * 0.35;
    const lowFood = s.food < e.foodNeed * 1.2;
    const farmHot = s.buildings.some((b) => b.kind === 'farm' && b.status === 'hot');
    for (const b of s.buildings) {
      if (b.kind === 'spring') continue;
      let p = 5;
      if (!b.built) p = 6;
      else if (b.kind === 'gen') p = lowBat ? 7 : 4;
      else if (b.kind === 'farm') p = lowFood ? 7 : 5;
      else if (b.kind === 'o2') p = 6;
      else if (b.kind === 'cool') p = farmHot ? 7 : 5;
      if (p !== b.prio) return { type: 'prio', x: b.x, y: b.y, p };
    }
    return null;
  }

  /** 水と電気を先に回す順番: 足りない物を作る設備を上げ、余っている物のために水を使う設備を下げる */
  private prioFlow(s: GameState): Action | null {
    const e = s.est;
    const lowFood = s.food < e.foodNeed * 1.5 || e.foodMake < e.foodNeed;
    const lowO2 = e.tiers.some((t) => t.o2 < 0.55) || e.o2Make < e.o2Breath;
    const dry = s.net.fresh < s.net.cap * 0.3;
    const lowBat = s.power.bat < s.power.cap * 0.35;
    const farmHot = s.buildings.some((b) => b.kind === 'farm' && b.status === 'hot');
    const highCo2 = e.tiers.some((t) => t.co2 > 0.8);
    for (const b of s.buildings) {
      if (b.kind === 'spring') continue;
      let p = 5;
      if (!b.built) p = 6;
      else if (b.kind === 'farm') p = lowFood ? 7 : 5;
      else if (b.kind === 'o2') p = lowO2 ? 7 : dry && lowFood ? 4 : 5;
      else if (b.kind === 'cool') p = farmHot ? 6 : dry ? 3 : 5;
      else if (b.kind === 'scrub') p = highCo2 ? 5 : dry || lowBat ? 3 : 5;
      else if (b.kind === 'puri') p = 6;
      else if (b.kind === 'gen') p = lowBat ? 6 : 5;
      if (p !== b.prio) return { type: 'prio', x: b.x, y: b.y, p };
    }
    return null;
  }

  /** 足りない物の仕事を 1 つだけ 7 に上げる（他は 5、建てかけは 6） */
  private prioOne(s: GameState): Action | null {
    const e = s.est;
    const built = (k: Kind) => s.buildings.filter((b) => b.kind === k && b.built);
    let target = -1;
    if (this.o.prioStyle === 3) return this.setAll(s, -1);
    const lowFood = s.food < e.foodNeed * 1.2;
    const lowBat = s.power.bat < s.power.cap * 0.35;
    const hotFarm = s.buildings.find((b) => b.kind === 'farm' && b.status === 'hot');
    if (lowFood) {
      // 世話の切れかけた菜園（暑くて止まっている物は除く）
      const fs = built('farm').filter((b) => b.status !== 'hot' && b.status !== 'noPipe').sort((a, b) => a.tend - b.tend || a.id - b.id);
      if (fs.length && fs[0].tend < 0.6) target = fs[0].id;
    }
    if (target < 0 && lowBat) {
      const gs = built('gen').sort((a, b) => (e.workers[a.id] ?? 0) - (e.workers[b.id] ?? 0) || a.id - b.id);
      if (gs.length) target = gs[0].id;
    }
    if (target < 0 && hotFarm) {
      const cs = built('cool').sort((a, b) => Math.abs(a.x - hotFarm.x) + 4 * Math.abs(a.tier - hotFarm.tier) - (Math.abs(b.x - hotFarm.x) + 4 * Math.abs(b.tier - hotFarm.tier)));
      if (cs.length) target = cs[0].id;
    }
    return this.setAll(s, target);
  }

  private setAll(s: GameState, target: number): Action | null {
    for (const b of s.buildings) {
      if (b.kind === 'spring') continue;
      const p = b.id === target ? 7 : !b.built ? 6 : 5;
      if (p !== b.prio) return { type: 'prio', x: b.x, y: b.y, p };
    }
    return null;
  }

  private count(s: GameState, k: Kind): number {
    return s.buildings.filter((b) => b.kind === k).length;
  }

  private plan(s: GameState): void {
    const o = this.o;
    const e = s.est;
    const T = TUNE;
    const n = this.alive(s);
    const sites = s.buildings.filter((b) => !b.built).length;
    // 井戸を掘り下げる
    if (s.net.fresh < s.net.cap * 0.3 && e.waterOut > e.waterIn && s.net.deepenWork <= 0 && s.mats >= e.deepenCost + 4 && s.net.level < 4) {
      this.q.push({ type: 'deepen' });
      return;
    }
    if (sites >= o.sites) return;
    const nO2 = this.count(s, 'o2');
    const nGen = this.count(s, 'gen');
    const nFarm = this.count(s, 'farm');
    const nScrub = this.count(s, 'scrub');
    const nPuri = this.count(s, 'puri');
    const needO2 = Math.ceil((n * T.breathUse * o.o2Spare) / T.o2Out);
    const demand = nO2 * T.o2Power + nPuri * T.puriPower * 0.6 + nScrub * T.scrubPower * 0.7;
    const needGen = Math.max(1, Math.ceil((demand * 1.45) / T.genPower));
    const needFarm = Math.ceil((e.foodNeed * 1.2) / ((DAY / T.farmGrow) * 0.8)) + (s.food < e.foodNeed ? 1 : 0);
    const maxCo2 = Math.max(...e.tiers.map((t) => t.co2));
    const wants: BK[] = [];
    const lowO2 = e.tiers.some((t) => t.o2 < 0.55);
    if (lowO2 && nO2 < needO2 + 1) wants.push('o2');
    if (nGen < needGen) wants.push('gen');
    if (nO2 < needO2) wants.push('o2');
    if (nFarm < needFarm) wants.push('farm');
    if (maxCo2 > 0.35 && nScrub < Math.max(1, Math.ceil(n / 3))) wants.push('scrub');
    if (o.ventAt > 0) {
      // CO2 の一番濃い段に換気口（段に 2 つまで）
      let vt = -1;
      let vc = o.ventAt;
      for (let t = 0; t < TIERS; t++) {
        const c = e.tiers[t]?.co2 ?? 0;
        const nv = s.buildings.filter((b) => b.kind === 'vent' && b.tier === t).length;
        if (c > vc && nv < 2) {
          vc = c;
          vt = t;
        }
      }
      if (vt >= 0 && this.tryPlace(s, 'vent', vt)) return;
    }
    if (o.cool) {
      const hotTier = this.hotTier(s);
      const stalled = o.coolStall && s.buildings.some((b) => b.kind === 'cool' && b.built && (b.status === 'noWater' || b.status === 'dirtyFull'));
      if (hotTier >= 0 && !stalled) {
        if (this.tryPlace(s, 'cool', hotTier)) return;
      }
    }
    if ((s.net.dirty > s.net.cap * 0.45 || (s.net.fresh < s.net.cap * 0.25 && s.net.dirty > 8)) && nPuri < 3) wants.push('puri');
    for (const k of wants) if (this.tryPlace(s, k, -1)) return;
  }

  /** 冷やしたい段（菜園のある段が coolAt を越える・住民の暑さ） */
  private hotTier(s: GameState): number {
    const o = this.o;
    let best = -1;
    let bt = 0;
    for (let t = 0; t < TIERS; t++) {
      const st = s.est.tiers[t];
      const farms = s.buildings.some((b) => b.kind === 'farm' && b.tier === t);
      const coolers = s.buildings.filter((b) => b.kind === 'cool' && b.tier === t).length;
      if (coolers >= 3) continue;
      const lim = farms ? o.coolAt : o.coolAt + 6;
      const over = st.maxT - lim;
      if (over > bt) {
        bt = over;
        best = t;
      }
    }
    return best;
  }

  /** 置き場所を選んで、建てる＋管を並べる */
  private tryPlace(s: GameState, k: BK, tier: number): boolean {
    if (s.mats < COST[k]) return false;
    const dist = this.pipeField(s);
    let best: { x: number; y: number; v: number; end: number } | null = null;
    for (let t = 0; t < TIERS; t++) {
      if (tier >= 0 && t !== tier) continue;
      const y = standRow(t);
      for (let x = 1; x < W - 1; x++) {
        if (!this.free(s, x, y)) continue;
        let v = 0;
        let end = -1;
        if (WATER[k]) {
          let dmin = Infinity;
          for (const [dx, dy] of [
            [0, 0],
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 1 || nx > W - 2 || ny < 1 || ny > H - 2) continue;
            const d = dist.d[idx(nx, ny)];
            if (d < dmin) {
              dmin = d;
              end = idx(nx, ny);
            }
          }
          if (!Number.isFinite(dmin)) continue;
          if (dmin + COST[k] > s.mats) continue;
          v -= dmin * 0.6;
        }
        if (this.o.tierPlace) {
          v += PREF[k][t] * 10;
          if (HEAT[k]) {
            for (const b of s.buildings) if (b.tier === t && HEAT[b.kind as BK] && Math.abs(b.x - x) <= 2) v -= 4;
            // 菜園の近くに熱を置かない
            for (const b of s.buildings) if (b.tier === t && b.kind === 'farm' && Math.abs(b.x - x) <= 3) v -= 6;
          }
          if (k === 'vent') {
            let hx = x;
            let hc = -Infinity;
            for (let xx = 1; xx < W - 1; xx++) {
              const c = s.co2[idx(xx, y)];
              if (c > hc) {
                hc = c;
                hx = xx;
              }
            }
            v -= Math.abs(hx - x) * 1.0;
            for (const b of s.buildings) if (b.tier === t && b.kind === 'farm' && Math.abs(b.x - x) <= 1) v -= 3;
          }
          if (k === 'cool') {
            // 一番熱い所の近く
            let hx = x;
            let ht = -Infinity;
            for (let xx = 1; xx < W - 1; xx++) {
              const tt = s.temp[idx(xx, y)];
              if (tt > ht) {
                ht = tt;
                hx = xx;
              }
            }
            v -= Math.abs(hx - x) * 1.2;
          }
        } else if (!WATER[k]) {
          // 管の要らない物も湧き水の近くに寄せる（片付けない置き方）
          const sp = s.buildings.find((b) => b.kind === 'spring')!;
          v -= (Math.abs(sp.x - x) + Math.abs(sp.tier - t) * 4) * 0.6;
        } else if (k === 'cool') {
          let hx = x;
          let ht = -Infinity;
          for (let xx = 1; xx < W - 1; xx++) {
            const tt = s.temp[idx(xx, y)];
            if (tt > ht) {
              ht = tt;
              hx = xx;
            }
          }
          v -= Math.abs(hx - x) * 1.2;
        }
        // 縦穴のそば（住民の通り道）は少し避ける
        if (s.shafts.some((c) => Math.abs(c - x) === 1)) v -= 1;
        v -= x * 0.001;
        if (!best || v > best.v) best = { x, y, v, end };
      }
    }
    if (!best) return false;
    this.q.push({ type: 'build', kind: k, x: best.x, y: best.y });
    if (WATER[k] && best.end >= 0) {
      const path: number[] = [];
      let c = best.end;
      while (c >= 0 && dist.d[c] > 0) {
        path.push(c);
        c = dist.par[c];
      }
      for (const i of path.reverse()) this.q.push({ type: 'pipe', x: i % W, y: Math.floor(i / W) });
    }
    return true;
  }

  private free(s: GameState, x: number, y: number): boolean {
    if (s.solid[idx(x, y)]) return false;
    if (s.shafts.includes(x)) return false;
    if (s.buildings.some((b) => b.x === x && b.y === y)) return false;
    return true;
  }

  /** つながった管からの距離（新しく並べる管の数）と親 */
  private pipeField(s: GameState): { d: Float64Array; par: Int32Array } {
    const d = new Float64Array(W * H).fill(Infinity);
    const par = new Int32Array(W * H).fill(-1);
    const sp = s.buildings.find((b) => b.kind === 'spring')!;
    const q: number[] = [];
    const net = new Uint8Array(W * H);
    const st = [idx(sp.x, sp.y)];
    net[st[0]] = 1;
    while (st.length) {
      const i = st.pop()!;
      d[i] = 0;
      q.push(i);
      for (const j of [i + 1, i - 1, i + W, i - W]) if (j >= 0 && j < W * H && !net[j] && s.pipe[j]) {
        net[j] = 1;
        st.push(j);
      }
    }
    let h = 0;
    while (h < q.length) {
      const i = q[h++];
      const x = i % W;
      const y = (i - x) / W;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 1 || nx > W - 2 || ny < 1 || ny > H - 2) continue;
        const j = idx(nx, ny);
        if (d[j] <= d[i] + 1) continue;
        d[j] = d[i] + 1;
        par[j] = i;
        q.push(j);
      }
    }
    return { d, par };
  }

  private randomAct(s: GameState): Action {
    if (s.offer && this.rand() < 0.05) return { type: this.rand() < 0.5 ? 'accept' : 'decline' };
    if (s.tick % 15 !== 0) return { type: 'wait' };
    const r = this.rand();
    if (r < 0.4) {
      const k = BUILD_KINDS[Math.floor(this.rand() * BUILD_KINDS.length)];
      return { type: 'build', kind: k, x: 1 + Math.floor(this.rand() * (W - 2)), y: standRow(Math.floor(this.rand() * TIERS)) };
    }
    if (r < 0.75) return { type: 'pipe', x: 1 + Math.floor(this.rand() * (W - 2)), y: 1 + Math.floor(this.rand() * (H - 2)) };
    if (r < 0.85 && s.buildings.length > 1) {
      const b = s.buildings[Math.floor(this.rand() * s.buildings.length)];
      return { type: 'prio', x: b.x, y: b.y, p: Math.floor(this.rand() * 10) };
    }
    return { type: 'wait' };
  }
}

// ───────────── 1 ランと集計 ─────────────

export interface RunResult {
  seed: number;
  st: Strat;
  score: number;
  won: boolean;
  alive: number;
  deaths: number;
  peakPop: number;
  accepted: number;
  days: number;
  extra: Record<string, number>;
}

export function runOne(seed: number, st: Strat, tune: Partial<Tune> = {}, bot: Partial<BotOpts> = {}, preset?: string): RunResult {
  applyPreset(preset);
  Object.assign(TUNE, tune);
  const g = new Game(seed);
  const b = new Bot(st, bot, seed);
  let guard = 0;
  while (!g.over && guard++ < 20000) g.step(b.decide(g.peek()));
  const s = g.peek();
  const m = s.metrics;
  const st2 = m.stallTicks;
  const res: RunResult = {
    seed,
    st,
    score: m.score,
    won: s.won,
    alive: m.alive,
    deaths: m.deaths,
    peakPop: m.peakPop,
    accepted: m.accepted,
    days: Math.min(12, s.tick / DAY),
    extra: {
      dBreath: m.deathsBy.breath,
      dHeat: m.deathsBy.heat,
      dHunger: m.deathsBy.hunger,
      residentDays: m.residentDays,
      pipes: m.pipes,
      foodMade: m.foodMade,
      o2Made: m.o2Made,
      maxT: m.maxT,
      firstGasp: m.firstGasp,
      firstFarmHot: m.firstFarmHot,
      missed: m.missedMeals,
      deepen: m.deepen,
      prioChanges: m.prioChanges,
      spill: m.spillTicks,
      sNoWater: st2.noWater ?? 0,
      sNoPower: st2.noPower ?? 0,
      sHot: st2.hot ?? 0,
      sPressure: st2.pressure ?? 0,
      sDirty: st2.dirtyFull ?? 0,
      sNoWorker: st2.noWorker ?? 0,
      sNoPipe: st2.noPipe ?? 0,
      nO2: m.built.o2 ?? 0,
      nGen: (m.built.gen ?? 0) + 1,
      nFarm: (m.built.farm ?? 0) + 1,
      nCool: m.built.cool ?? 0,
      nPuri: m.built.puri ?? 0,
      nScrub: m.built.scrub ?? 0,
      wGen: m.workTicks.gen ?? 0,
      admitPaid: m.admitPaid,
      vented: m.vented,
      nVent: m.built.vent ?? 0,
      wTend: m.workTicks.tend ?? 0,
      wBuild: m.workTicks.build ?? 0,
      endTop: s.est.tiers[0]?.t ?? 0,
      endBottom: s.est.tiers[TIERS - 1]?.t ?? 0,
      endCo2: s.est.tiers[TIERS - 1]?.co2 ?? 0,
    },
  };
  applyPreset(preset);
  return res;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const se = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = avg(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function summarize(rs: RunResult[]) {
  const f = (k: keyof RunResult) => avg(rs.map((r) => Number(r[k])));
  const keys = Object.keys(rs[0]?.extra ?? {});
  const ex: Record<string, number> = {};
  for (const k of keys) {
    if (k === 'firstGasp' || k === 'firstFarmHot') {
      const v = rs.map((r) => r.extra[k]).filter((q) => q >= 0);
      ex[k] = r2(avg(v) / 10);
      ex[k + 'Share'] = r3(v.length / rs.length);
    } else ex[k] = r2(avg(rs.map((r) => r.extra[k])));
  }
  return {
    n: rs.length,
    score: r2(f('score')),
    scoreSe: r2(se(rs.map((r) => r.score))),
    won: r3(avg(rs.map((r) => (r.won ? 1 : 0)))),
    alive: r2(f('alive')),
    deaths: r2(f('deaths')),
    peakPop: r2(f('peakPop')),
    accepted: r2(f('accepted')),
    days: r2(f('days')),
    zeroDeath: r3(avg(rs.map((r) => (r.deaths === 0 && r.days >= 12 ? 1 : 0)))),
    ...ex,
  };
}

export function pairDiff(a: RunResult[], b: RunResult[]) {
  const ds = a.map((r, i) => r.score - b[i].score);
  return { diff: r2(avg(ds)), se: r2(se(ds)), win: ds.filter((d) => d > 0.001).length, lose: ds.filter((d) => d < -0.001).length };
}

function parseKV(s: string | undefined): Record<string, number> {
  const o: Record<string, number> = {};
  for (const kv of (s ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    o[k] = Number(v);
  }
  return o;
}

function main(argv: string[]) {
  const arg = (k: string, d?: string) => {
    const i = argv.indexOf('--' + k);
    return i >= 0 ? argv[i + 1] : d;
  };
  const preset = arg('preset');
  const [a, b] = (arg('seeds', '1-20') as string).split('-').map(Number);
  const seeds: number[] = [];
  for (let i = a; i <= (b ?? a); i++) seeds.push(i);
  const strats = (arg('strategies', STRATEGIES.join(',')) as string).split(',') as Strat[];
  const tune = parseKV(arg('tune')) as Partial<Tune>;
  const bot = parseKV(arg('bot')) as Partial<BotOpts>;
  const vs = arg('vs');
  const out: Record<string, unknown> = { seeds: `${a}-${b ?? a}`, tune, bot };
  const res: Record<string, RunResult[]> = {};
  for (const st of strats) res[st] = seeds.map((sd) => runOne(sd, st, tune, bot, preset));
  out.results = Object.fromEntries(strats.map((st) => [st, summarize(res[st])]));
  const base = strats[0];
  out.pairs = Object.fromEntries(strats.slice(1).map((st) => [`${base}-${st}`, pairDiff(res[base], res[st])]));
  if (vs) {
    const t2 = { ...tune, ...parseKV(vs) } as Partial<Tune>;
    const r2s: Record<string, unknown> = {};
    for (const st of strats) {
      const alt = seeds.map((sd) => runOne(sd, st, t2, bot, preset));
      r2s[st] = { alt: summarize(alt), diff: pairDiff(res[st], alt) };
    }
    out.vs = { tune: t2, byStrat: r2s };
  }
  console.log(JSON.stringify(out, null, 1));
}

declare const process: { argv: string[] } | undefined;
if (typeof process !== 'undefined' && process?.argv && /simulate/.test(process.argv[1] ?? '')) main(process.argv.slice(2));

export type { Building };
