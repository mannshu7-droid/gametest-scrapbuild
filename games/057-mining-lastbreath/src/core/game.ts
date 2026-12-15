/**
 * 057-mining-lastbreath のロジック（純TS、描画なし、決定論）。
 * 船から真下の岩場へ潜り、岩を掘って鉱石を重さの限られた袋に入れ、酸素が切れる前に水面へ戻って売る。
 * 掘った穴は次の潜りでも残る（自分の掘った縦坑が帰り道になる）。6回潜って、売れた額の合計を競う。
 */
import { mulberry32, randInt, type Rng } from './rng';
import {
  T,
  ORE,
  DX,
  DY,
  type Action,
  type Dir,
  type GameState,
  type BagItem,
  type DiveResult,
  type OreId,
  type UpgradeId,
  type Ev,
} from './types';

export const VERSION = '0.1.0';

/** 調整値（simulate の --tune と URL の ?tune= で上書きできる） */
export const TUNE = {
  W: 22,
  H: 58,
  dives: 6,
  /** 層の境目（行）: 砂→岩→硬い岩→玄武岩 */
  l1: 14,
  l2: 26,
  l3: 40,
  /** 硬さ（叩く回数×つるはしの力） */
  hSand: 1,
  hStone: 2,
  hHard: 4,
  hBasalt: 8,
  /** 鉱石の値段と重さ */
  vCopper: 3,
  wCopper: 2,
  vSilver: 8,
  wSilver: 2,
  vGold: 18,
  wGold: 3,
  vGem: 45,
  wGem: 3,
  /** 鉱石の多さ（層ごと、%） */
  oreSand: 7,
  oreStone: 8,
  oreHard: 7,
  oreBasalt: 7,
  /** 天然の洞（水の通り道）の数と長さ */
  caves: 3,
  caveLen: 45,
  /** 酸素 */
  o2: 600,
  o2Tank: 200,
  /** 1tick の減り = drain × (1 + 深さ×depthK) × (1 + 重さ×weightK) */
  drain: 1,
  depthK: 0.012,
  weightK: 0.06,
  /** 1回叩くごとに余分に減る */
  digO2: 2,
  /** 1回叩いた後に動けない tick */
  digCd: 3,
  /** 泳ぎ: 1マスごとの tick = swimCd + floor(重さ / (finsStep + 2×ひれの段)) */
  swimCd: 2,
  finsStep: 3,
  /** 袋の重さの上限と強化 */
  bag: 8,
  bagUp: 3,
  /** 強化の値段（段ごと） */
  price1: 30,
  price2: 70,
  price3: 130,
  /** 対照: 気絶しても袋を失わない（帰る判断の対照） */
  blackoutKeep: 0,
  /** 対照: 袋に上限が無い（捨てる判断の対照） */
  bagInf: 0,
  /** 対照: 重さで遅くならず酸素も食わない */
  noWeight: 0,
};

export const UPGRADES: Record<UpgradeId, { name: string; desc: string; max: number }> = {
  tank: { name: '大きいボンベ', desc: '酸素 +200（約20秒）', max: 3 },
  pick: { name: '重いつるはし', desc: '叩く力 +1（硬い岩が早く崩れる）', max: 3 },
  bag: { name: '大きい袋', desc: '袋の上限 +3', max: 3 },
  fins: { name: '長いひれ', desc: '重い袋でも遅くなりにくい', max: 3 },
};

const TUNE_V1 = { ...TUNE };
export function applyPreset(name: string | null): void {
  Object.assign(TUNE, TUNE_V1);
  void name;
}

export const priceOf = (lv: number): number => [TUNE.price1, TUNE.price2, TUNE.price3][Math.min(2, lv)];

export const oreInfo = (o: number): { v: number; w: number } =>
  o === ORE.COPPER
    ? { v: TUNE.vCopper, w: TUNE.wCopper }
    : o === ORE.SILVER
      ? { v: TUNE.vSilver, w: TUNE.wSilver }
      : o === ORE.GOLD
        ? { v: TUNE.vGold, w: TUNE.wGold }
        : { v: TUNE.vGem, w: TUNE.wGem };

export const hardOf = (tile: number): number =>
  tile === T.SAND ? TUNE.hSand : tile === T.STONE ? TUNE.hStone : tile === T.HARD ? TUNE.hHard : tile === T.BASALT ? TUNE.hBasalt : 1e9;

/** つるはしの力 p で、硬さ h の岩を崩すのに要る回数 */
export const hitsFor = (tile: number, p: number): number => Math.ceil(hardOf(tile) / p);

export const drainAt = (y: number, w: number): number =>
  TUNE.drain * (1 + Math.max(0, y) * TUNE.depthK) * (1 + (TUNE.noWeight ? 0 : w) * TUNE.weightK);

export const swimCdOf = (w: number, fins: number): number =>
  TUNE.swimCd + (TUNE.noWeight ? 0 : Math.floor(w / (TUNE.finsStep + 2 * fins)));

/** 帰りの見積もり: 水面までのマス数 × 1マスの tick × 途中の平均の減り */
export const returnEstOf = (dist: number, y: number, w: number, fins: number): number =>
  dist < 0 ? 1e9 : dist * swimCdOf(w, fins) * drainAt(y / 2, w);

export class Game {
  readonly seed: number;
  private s: GameState;
  private rng: Rng;
  private dirty = true;
  private res!: DiveResult;
  private lastDid: 'dig' | 'down' | 'up' | 'side' | 'idle' = 'idle';

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 7919 + 13);
    const W = TUNE.W;
    const H = TUNE.H;
    this.s = {
      seed,
      tick: 0,
      W,
      H,
      surfaceY: 0,
      tiles: new Array(W * H).fill(T.WATER),
      ore: new Array(W * H).fill(0),
      dmg: new Array(W * H).fill(0),
      loose: new Array(W * H).fill(0),
      surfDist: new Array(W * H).fill(-1),
      phase: 'dive',
      dive: 0,
      dives: TUNE.dives,
      dt: 0,
      player: {
        x: Math.floor(W / 2),
        y: 0,
        face: 2,
        o2: TUNE.o2,
        o2Max: TUNE.o2,
        cd: 0,
        bag: [],
        bagW: 0,
        bagCap: TUNE.bag,
        pick: 1,
        returnEst: 0,
        drain: 0,
        left: false,
        maxDepth: 0,
      },
      deepest: 0,
      money: 0,
      upgrades: { tank: 0, pick: 0, bag: 0, fins: 0 },
      offers: [],
      results: [],
      events: [],
      over: false,
      metrics: { earned: 0, blackouts: 0, deepest: 0, perDive: [] },
    };
    this.genMap();
    this.startDive();
  }

  get over(): boolean {
    return this.s.over;
  }

  /** 描画・ボット用（複製しない。書き換えないこと） */
  peek(): GameState {
    if (this.dirty) this.recalcDist();
    return this.s;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.peek()));
  }

  // ─────────────── 地図 ───────────────

  private genMap(): void {
    const s = this.s;
    const { W, H } = s;
    const r = this.rng;
    const at = (x: number, y: number) => y * W + x;
    // 岩の上面は 4〜6 行目で少しでこぼこ
    const top: number[] = [];
    let h = 5;
    for (let x = 0; x < W; x++) {
      if (r() < 0.35) h += r() < 0.5 ? -1 : 1;
      h = Math.max(4, Math.min(6, h));
      top.push(h);
    }
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let t: number = T.WATER;
        if (x === 0 || x === W - 1 || y === H - 1) t = T.BEDROCK;
        else if (y >= top[x]) {
          // 層の境目を少し揺らす
          const j = Math.floor(r() * 3) - 1;
          const yy = y + j;
          t = yy < TUNE.l1 ? T.SAND : yy < TUNE.l2 ? T.STONE : yy < TUNE.l3 ? T.HARD : T.BASALT;
        }
        s.tiles[at(x, y)] = t;
      }
    // 天然の洞（ランダムウォーク）。深い所へ向かう細い水の通り道
    for (let c = 0; c < TUNE.caves; c++) {
      let x = 2 + randInt(r, W - 4);
      let y = 8 + randInt(r, 24);
      const len = TUNE.caveLen + randInt(r, 20);
      for (let k = 0; k < len; k++) {
        if (s.tiles[at(x, y)] !== T.BEDROCK) s.tiles[at(x, y)] = T.WATER;
        const d = r();
        if (d < 0.3) x += 1;
        else if (d < 0.6) x -= 1;
        else if (d < 0.85) y += 1;
        else y -= 1;
        x = Math.max(1, Math.min(W - 2, x));
        y = Math.max(7, Math.min(H - 3, y));
      }
    }
    // 鉱石: 層ごとに種を撒いて 1〜3 マスの脈に
    const pick = (t: number): number => {
      const q = r();
      if (t === T.SAND) return ORE.COPPER;
      if (t === T.STONE) return q < 0.4 ? ORE.COPPER : ORE.SILVER;
      if (t === T.HARD) return q < 0.4 ? ORE.SILVER : ORE.GOLD;
      return q < 0.4 ? ORE.GOLD : ORE.GEM;
    };
    const dens = (t: number) =>
      t === T.SAND ? TUNE.oreSand : t === T.STONE ? TUNE.oreStone : t === T.HARD ? TUNE.oreHard : t === T.BASALT ? TUNE.oreBasalt : 0;
    for (let y = 4; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const i = at(x, y);
        const t = s.tiles[i];
        if (t === T.WATER || t === T.BEDROCK || s.ore[i]) continue;
        if (r() * 100 >= dens(t) / 2) continue;
        const o = pick(t);
        s.ore[i] = o;
        const n = randInt(r, 3);
        let cx = x;
        let cy = y;
        for (let k = 0; k < n; k++) {
          const d = randInt(r, 4);
          cx += DX[d];
          cy += DY[d];
          const j = at(cx, cy);
          if (cx < 1 || cx >= W - 1 || cy >= H - 1 || cy < 4) break;
          if (s.tiles[j] === T.WATER || s.tiles[j] === T.BEDROCK) continue;
          s.ore[j] = o;
        }
      }
    this.dirty = true;
  }

  /** 水面からの泳ぎのマス数（水のマスだけ） */
  private recalcDist(): void {
    const s = this.s;
    const { W, H } = s;
    const d = s.surfDist;
    d.fill(-1);
    const q: number[] = [];
    for (let x = 0; x < W; x++)
      if (s.tiles[x] === T.WATER) {
        d[x] = 0;
        q.push(x);
      }
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      const x = i % W;
      const y = (i / W) | 0;
      for (let k = 0; k < 4; k++) {
        const nx = x + DX[k];
        const ny = y + DY[k];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (d[j] >= 0 || s.tiles[j] !== T.WATER) continue;
        d[j] = d[i] + 1;
        q.push(j);
      }
    }
    this.dirty = false;
    this.updEst();
  }

  private updEst(): void {
    const p = this.s.player;
    const dist = this.s.surfDist[p.y * this.s.W + p.x];
    p.returnEst = Math.round(returnEstOf(dist, p.y, p.bagW, this.s.upgrades.fins) * 10) / 10;
  }

  // ─────────────── 潜りの始まりと終わり ───────────────

  private startDive(): void {
    const s = this.s;
    const p = s.player;
    const u = s.upgrades;
    p.x = Math.floor(s.W / 2);
    p.y = 0;
    p.face = 2;
    p.o2Max = TUNE.o2 + TUNE.o2Tank * u.tank;
    p.o2 = p.o2Max;
    p.cd = 0;
    p.bag = [];
    p.bagW = 0;
    p.bagCap = TUNE.bagInf ? 9999 : TUNE.bag + TUNE.bagUp * u.bag;
    p.pick = 1 + u.pick;
    p.left = false;
    p.maxDepth = 0;
    s.phase = 'dive';
    s.dt = 0;
    this.res = {
      dive: s.dive,
      earned: 0,
      blackout: false,
      lost: 0,
      maxDepth: 0,
      o2Left: 0,
      bag: [0, 0, 0, 0],
      bagW: 0,
      bagCap: p.bagCap,
      drops: 0,
      dropValue: 0,
      leftFull: 0,
      pickups: 0,
      hits: 0,
      broke: 0,
      ticks: 0,
      t: { dig: 0, down: 0, up: 0, side: 0, idle: 0 },
      warned: false,
    };
    this.ev({ kind: 'diveStart', x: p.x, y: p.y, v: s.dive + 1 });
    this.updEst();
  }

  private endDive(blackout: boolean): void {
    const s = this.s;
    const p = s.player;
    const val = p.bag.reduce((a, b) => a + b.v, 0);
    const r = this.res;
    for (const b of p.bag) r.bag[b.ore - 1]++;
    r.bagW = p.bagW;
    r.maxDepth = p.maxDepth;
    r.ticks = s.dt;
    r.o2Left = Math.max(0, p.o2) / p.o2Max;
    if (blackout && !TUNE.blackoutKeep) {
      r.blackout = true;
      r.lost = val;
      s.metrics.blackouts++;
      this.ev({ kind: 'blackout', x: p.x, y: p.y, v: val });
    } else {
      if (blackout) {
        r.blackout = true;
        s.metrics.blackouts++;
        this.ev({ kind: 'blackout', x: p.x, y: p.y, v: 0 });
      }
      r.earned = val;
      s.money += val;
      s.metrics.earned += val;
      this.ev({ kind: 'sell', x: Math.floor(s.W / 2), y: 0, v: val });
    }
    s.metrics.perDive.push(r.earned);
    s.results.push(r);
    p.bag = [];
    p.bagW = 0;
    p.x = Math.floor(s.W / 2);
    p.y = 0;
    s.dive++;
    if (s.dive >= s.dives) {
      s.over = true;
      s.phase = 'boat';
      s.offers = [];
      this.ev({ kind: 'over', x: p.x, y: 0, v: s.metrics.earned });
      return;
    }
    s.phase = 'boat';
    // 3つの強化を見せる（上限に届いた物は出さない）
    const all = (Object.keys(UPGRADES) as UpgradeId[]).filter((k) => s.upgrades[k] < UPGRADES[k].max);
    const offers: UpgradeId[] = [];
    while (offers.length < 3 && all.length) offers.push(all.splice(randInt(this.rng, all.length), 1)[0]);
    s.offers = offers;
  }

  private ev(e: Ev): void {
    this.s.events.push(e);
  }

  // ─────────────── 1 tick ───────────────

  step(a: Action): void {
    const s = this.s;
    if (s.over) return;
    if (this.dirty) this.recalcDist();
    s.events = [];
    s.tick++;
    if (s.phase === 'boat') {
      if (a.type === 'buy' && s.offers.includes(a.id)) {
        const lv = s.upgrades[a.id];
        const pr = priceOf(lv);
        if (s.money >= pr && lv < UPGRADES[a.id].max) {
          s.money -= pr;
          s.upgrades[a.id]++;
          this.ev({ kind: 'buy', x: s.player.x, y: 0, v: pr, text: a.id });
          this.startDive();
        }
      } else if (a.type === 'skip') this.startDive();
      return;
    }
    this.diveTick(a);
  }

  private diveTick(a: Action): void {
    const s = this.s;
    const p = s.player;
    const W = s.W;
    s.dt++;
    const tt = this.res.t;
    let did: 'dig' | 'down' | 'up' | 'side' | 'idle' = 'idle';
    if (p.cd > 0) {
      p.cd--;
      // 動けない間も「今していること」に数える
      did = this.lastDid;
    } else if (a.type === 'move') {
      const nx = p.x + DX[a.dir];
      const ny = p.y + DY[a.dir];
      p.face = a.dir;
      if (nx >= 0 && nx < W && ny >= 0 && ny < s.H && s.tiles[ny * W + nx] === T.WATER) {
        p.x = nx;
        p.y = ny;
        p.cd = swimCdOf(p.bagW, s.upgrades.fins) - 1;
        did = a.dir === 2 ? 'down' : a.dir === 0 ? 'up' : 'side';
        if (ny > 0) p.left = true;
        if (ny > p.maxDepth) p.maxDepth = ny;
        if (ny > s.deepest) {
          // 10行ごとに「初めて届いた」
          if (Math.floor(ny / 10) > Math.floor(s.deepest / 10)) this.ev({ kind: 'deepest', x: nx, y: ny, v: ny });
          s.deepest = ny;
          s.metrics.deepest = ny;
        }
        // 落ちている鉱石を拾う
        const i = ny * W + nx;
        if (s.loose[i]) {
          const o = s.loose[i] as OreId;
          const inf = oreInfo(o);
          if (p.bagW + inf.w <= p.bagCap) {
            p.bag.push({ ore: o, w: inf.w, v: inf.v, y: ny });
            p.bagW += inf.w;
            s.loose[i] = 0;
            this.res.pickups++;
            this.ev({ kind: 'pickup', x: nx, y: ny, ore: o, v: inf.v });
          }
        }
      }
    } else if (a.type === 'dig') {
      const nx = p.x + DX[a.dir];
      const ny = p.y + DY[a.dir];
      p.face = a.dir;
      const i = ny * W + nx;
      const t = nx >= 0 && nx < W && ny >= 0 && ny < s.H ? s.tiles[i] : T.BEDROCK;
      if (t !== T.WATER && t !== T.BEDROCK) {
        s.dmg[i]++;
        p.cd = TUNE.digCd - 1;
        p.o2 -= TUNE.digO2;
        this.res.hits++;
        did = 'dig';
        if (s.dmg[i] * p.pick >= hardOf(t)) {
          s.tiles[i] = T.WATER;
          s.dmg[i] = 0;
          this.res.broke++;
          this.dirty = true;
          this.ev({ kind: 'break', x: nx, y: ny, v: t });
          const o = s.ore[i];
          if (o) {
            s.ore[i] = 0;
            const inf = oreInfo(o);
            if (p.bagW + inf.w <= p.bagCap) {
              p.bag.push({ ore: o as OreId, w: inf.w, v: inf.v, y: ny });
              p.bagW += inf.w;
              this.ev({ kind: 'ore', x: nx, y: ny, ore: o, v: inf.v });
            } else {
              s.loose[i] = o;
              this.res.leftFull++;
              this.ev({ kind: 'oreFull', x: nx, y: ny, ore: o, v: inf.v });
            }
          }
        } else this.ev({ kind: 'hit', x: nx, y: ny, v: t });
      }
    } else if (a.type === 'drop') {
      const it = p.bag[a.slot];
      if (it) {
        p.bag.splice(a.slot, 1);
        p.bagW -= it.w;
        this.res.drops++;
        this.res.dropValue += it.v;
        this.ev({ kind: 'drop', x: p.x, y: p.y, ore: it.ore, v: it.v });
      }
    }
    this.lastDid = did;
    tt[did]++;
    if (this.dirty) this.recalcDist();
    else this.updEst();
    // 酸素
    p.drain = p.y > 0 ? drainAt(p.y, p.bagW) : 0;
    p.o2 -= p.drain;
    if (p.left && !this.res.warned && p.y > 0 && p.o2 < p.returnEst) {
      this.res.warned = true;
      this.ev({ kind: 'warn', x: p.x, y: p.y });
    }
    if (p.o2 <= 0) {
      p.o2 = 0;
      this.endDive(true);
      return;
    }
    if (p.left && p.y === 0) {
      this.ev({ kind: 'surface', x: p.x, y: 0 });
      this.endDive(false);
    }
  }
}

/** 袋の物の値段の合計 */
export const bagValue = (bag: BagItem[]): number => bag.reduce((a, b) => a + b.v, 0);
export { type Dir };
