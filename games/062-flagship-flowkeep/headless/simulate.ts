/**
 * ヘッドレスのボット（062-flagship-flowkeep）。061 のボットに、砲台を置く・波の前に弾の分を残す・熱を読んで余分を絞る・壊れた線を直す を足した。
 * 062 で足した型: noammo（弾の分を残さない）・blindext（熱を読まずに余分を送る）・notur（砲台を置かない）・coretur（コアの隣だけ）・nofix（壊れた線を直さない）
 * 以下は 061 の説明。`npm run simulate -- --seeds 1-40 --strategies hint,late --json out.json`
 * 型: hint（先に見る・線を分ける・使う分を残して早めに積む・残りの見積もりを見て余分を送る）／late（今の鉱脈が尽きるまで次へ行かない）／
 * noahead（尽きる 60 秒前の先引きだけを禁じる、電力が上限なら尽きて外すまで置かない）／nodelay（延期を使わない）／noextra（余分を送らない＝v0.1.0 の hint）／blindext（見積もりを見ずに余分を送る）／
 * lateload（打ち上げの 20 秒前まで積まない）／sendall（掘った物を全部すぐ積む）／rand（乱数の置き方、線の上限なし）／
 * oneline（全部を1本の線に合流させる）／manual（手で掘るだけ）／p01・p02（ペルソナ）／random
 */
import { Game, TUNE, applyPreset, ORDER_EDIT } from '../src/core/game';
import { H, ORES, W, type Action, type GameState, type Ore } from '../src/core/types';

export interface Persona {
  name: string;
  /** ドリルを置くか */
  build: boolean;
  /** 1本の線に載せるドリルの数の上限（99 で上限なし） */
  lineCap: number;
  /** 置き方: smart（値打ち／費用）・rand（乱数）・oneline（いつも既存の線へ合流） */
  place: 'smart' | 'rand' | 'oneline';
  /** 次の鉱脈へ: 'ahead'（いつでも一番良い所）・'late'（今の鉱脈のドリルが尽きるまで新しい鉱脈へ行かない） */
  expand: 'ahead' | 'late';
  /** 積み方: early（使う分を残して早めに）・late（打ち上げの lateSec 秒前から）・all（全部すぐ） */
  load: 'early' | 'late' | 'all';
  lateSec: number;
  /** 注文を満たした後、コアが満杯に近い時に余分を送るか（'safe' は掘れる残りが残りの注文より多い分だけ送る） */
  extras: boolean | 'safe';
  /** 先に見る: 掘っている鉱脈が 60 秒以内に尽きる時、同じ鉱石の新しい鉱脈の値打ちに掛ける倍率 */
  ahead: number;
  /** 先引きを禁じる: 掘っている鉱脈のどれかが 60 秒以内に尽きる間は、新しい鉱脈へ線を引かない（尽きてからは良い） */
  noAhead: boolean;
  /** 建てる分として残す銅 */
  reserve: number;
  upgrade: boolean;
  boxes: boolean;
  hand: boolean;
  /** 遠い・多い鉱脈を好む度合い（量の重み） */
  greed: number;
  /** v0.3.0: 電力が上限の時、尽きる swapSec 秒前のドリルを外して次の鉱脈へ先に移す（0 で尽きるまで待つ） */
  swapSec: number;
  /** v0.3.0: 締め切りに足りない見込みの時に延期を使うか */
  delay: boolean;
  /** v0.3.0: 銅が足りない時に倉庫を畳む（全額返る） */
  fold: boolean;
  /** 062: 砲台の数の倍率（0 で置かない） */
  tur: number;
  /** 062: 砲台の置き場所: core（コアと倉庫の隣だけ）・zone（ドリルの隣の通り道も） */
  turPlace: 'core' | 'zone';
  /** 062: 波の前に弾の分をコアに残す */
  ammoKeep: boolean;
  /** 062: 余分を送る時に熱で強くなる次の波を見積もる */
  heatRead: boolean;
  /** 062: 壊れたベルトを直す */
  fix: boolean;
  /** 062 v0.2.0: 最後の波の後に砲台を畳む */
  foldTur: boolean;
  /** v0.3.0: 弾の分の見積もりの倍率（敵の体力 × ammoK − 砲台の弾）・余分を絞る余裕（敵の体力 × margK） */
  ammoK: number;
  margK: number;
  random?: boolean;
}

const base: Persona = {
  name: 'hint',
  build: true,
  lineCap: 4,
  place: 'smart',
  expand: 'ahead',
  load: 'early',
  lateSec: 20,
  extras: 'safe',
  ahead: 1.6,
  noAhead: false,
  reserve: 8,
  upgrade: true,
  boxes: true,
  hand: true,
  greed: 1,
  swapSec: 25,
  delay: true,
  fold: true,
  tur: 1,
  turPlace: 'zone',
  ammoKeep: true,
  heatRead: true,
  fix: true,
  foldTur: true,
  ammoK: 1.2,
  margK: 1.4,
};

export const PERSONAS: Persona[] = [
  base,
  { ...base, name: 'late', expand: 'late', swapSec: 0 },
  { ...base, name: 'lateload', load: 'late' },
  // 余分を送らない・熱を読まずに（最後の便の見積もりだけで）余分を送る・見積もりも見ずに送る
  { ...base, name: 'noextra', extras: false },
  { ...base, name: 'blindext', heatRead: false },
  { ...base, name: 'greedext', extras: true, heatRead: false },
  // 062: 弾の分を残さない・砲台なし・コアの隣だけ・壊れた線を直さない
  { ...base, name: 'noammo', ammoKeep: false },
  { ...base, name: 'notur', tur: 0 },
  { ...base, name: 'coretur', turPlace: 'core' },
  { ...base, name: 'nofix', fix: false },
  // 先引きだけを禁じる（尽きる 60 秒前に次の鉱脈へ線を引かない。それ以外は hint と同じ）
  { ...base, name: 'noahead', noAhead: true, ahead: 1, swapSec: 0 },
  // 延期を使わない
  { ...base, name: 'nodelay', delay: false },
  { ...base, name: 'sendall', load: 'all', reserve: 6 },
  { ...base, name: 'rand', place: 'rand', lineCap: 99 },
  { ...base, name: 'oneline', place: 'oneline', lineCap: 99 },
  { ...base, name: 'manual', build: false, upgrade: false, boxes: false, extras: false, tur: 0 },
  // P01 野望型: 多い鉱脈へ真っ先に・線に詰め込む・余分を送って点を伸ばす・積むのは遅め（建てるのに使いたい）
  { ...base, name: 'p01', greed: 2.2, lineCap: 6, load: 'late', lateSec: 30, reserve: 14, extras: true, heatRead: false, tur: 0.7 },
  // P02 あき型: 慎重。線は少なめ・早めに積む・砲台は多め・余分は送らない
  { ...base, name: 'p02', lineCap: 3, reserve: 6, extras: false, greed: 0.7, tur: 1.4 },
  { ...base, name: 'random', random: true, extras: false },
];

const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

type Plan = { a: Action; tries: number };

/** 盤の上の線（ベルトの鎖）の終わりと、その線に出すドリルの数 */
function lineInfo(s: GameState, bAt: (x: number, y: number) => GameState['buildings'][number] | null) {
  const term = new Map<number, number>(); // ベルト id → 終わりのベルト id（-1 は行き止まり）
  const isSink = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return false;
    if (s.tiles[y * W + x].t === 'core') return true;
    const b = bAt(x, y);
    return !!b && b.kind === 'box' && b.linked;
  };
  const termOf = (id0: number): number => {
    if (term.has(id0)) return term.get(id0)!;
    let b = s.buildings.find((q) => q.id === id0) ?? null;
    const seen: number[] = [];
    let res = -1;
    while (b && b.kind === 'belt') {
      if (term.has(b.id)) {
        res = term.get(b.id)!;
        break;
      }
      if (seen.includes(b.id)) break;
      seen.push(b.id);
      const x = b.x + DX[b.dir];
      const y = b.y + DY[b.dir];
      if (isSink(x, y)) {
        res = b.id;
        break;
      }
      b = bAt(x, y);
    }
    for (const i of seen) term.set(i, res);
    return res;
  };
  const load = new Map<number, number>();
  for (const d of s.buildings) {
    if (d.kind !== 'drill' || d.st === 'empty') continue;
    const terms = new Set<number>();
    let direct = false;
    for (let k = 0; k < 4; k++) {
      const x = d.x + DX[k];
      const y = d.y + DY[k];
      if (isSink(x, y)) direct = true;
      const o = bAt(x, y);
      if (o && o.kind === 'belt' && o.dir !== (k + 2) % 4) terms.add(termOf(o.id));
    }
    if (direct) continue;
    for (const t of terms) load.set(t, (load.get(t) ?? 0) + 1 / terms.size);
  }
  return { termOf, load, isSink };
}

export class Bot {
  private plan: Plan[] = [];
  private rngState: number;
  private lastHand = -999;
  private lastThink = -999;
  /** late 用: 今まで掘った鉱脈 */
  private usedVeins = new Set<number>();
  private lateTokens = 0;
  constructor(
    public p: Persona,
    seed: number,
    private g: Game,
  ) {
    this.rngState = (seed * 2654435761) >>> 0 || 1;
  }
  private rnd(): number {
    // xorshift（ボット専用、core の乱数とは別）
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 4294967296;
  }

  private bAt = (x: number, y: number) => this.g.bAtXY(x, y);

  decide(s: GameState): Action {
    if (this.p.random) return this.randomAct(s);
    const dl = this.delayAct(s);
    if (dl) return dl;
    const fold = this.foldAct(s);
    if (fold) return fold;
    // v0.2.0: 最後の波を凌いだら砲台を畳む（撤去は全額返る＝最後の便の銅に、線の横の砲台が流れを食わない）
    if (this.p.tur > 0 && this.p.foldTur && TUNE.waveOn && !s.wave && !s.enemies.length && !s.spawnQ.length && s.metrics.launches >= 1) {
      const t = s.buildings.find((q) => q.kind === 'tur');
      if (t) return { type: 'remove', x: t.x, y: t.y };
    }
    const ld = this.loadAct(s);
    if (ld) return ld;
    const up = this.upgradeAct(s);
    if (up) return up;
    if (this.p.fix && !this.plan.length) {
      const fx = this.fixAct(s);
      if (fx) return fx;
    }
    if (!this.plan.length && s.tick - this.lastTur >= 10) {
      this.lastTur = s.tick;
      const tu = this.turretAct(s);
      if (tu) return tu;
    }
    // 計画を進める
    while (this.plan.length) {
      const it = this.plan[0];
      const a = it.a;
      if (a.type === 'build') {
        const why = this.g.canBuild(a.kind, a.x, a.y);
        if (!why) {
          this.plan.shift();
          if (a.kind === 'belt') this.mem.set(a.y * W + a.x, a.dir ?? 0);
          return a;
        }
        if (why === '敵がいる') break;
        const t = s.tiles[a.y * W + a.x];
        if (t.t === 'rock' && s.player.digQ.some((q) => q.x === a.x && q.y === a.y)) {
          if (++it.tries > 900) this.plan = [];
          break; // 崩し待ち
        }
        if (t.t === 'rock') {
          this.plan = [];
          break;
        }
        if (why.startsWith('銅')) {
          if (++it.tries > 600) this.plan = [];
          break; // 銅待ち
        }
        if (why === '物がある') {
          const b = this.bAt(a.x, a.y);
          if (b && b.kind === 'belt' && a.kind === 'belt') {
            this.plan.shift();
            if (b.dir !== a.dir) return a; // 向きを変える
            continue;
          }
        }
        this.plan = []; // 置けなくなった → 計画を捨てる
        break;
      }
      this.plan.shift();
      return a;
    }
    // 尽きたドリルを外す（全額返る）
    for (const b of s.buildings)
      if (b.kind === 'drill' && b.st === 'empty' && b.buf.length === 0) {
        this.lateTokens++;
        return { type: 'remove', x: b.x, y: b.y };
      }
    // 考える
    if (!this.plan.length && s.tick - this.lastThink >= 5) {
      this.lastThink = s.tick;
      if (this.p.build) this.think(s);
      if (this.plan.length) {
        const a = this.plan[0].a;
        if (a.type === 'dig') {
          this.plan.shift();
          return a;
        }
      }
    }
    const h = this.handAct(s);
    if (h) return h;
    return { type: 'wait' };
  }

  // ─────────── 積む ───────────

  private needLeft(s: GameState, o: Ore): number {
    const r = s.rocket;
    return r ? Math.max(0, r.order.need[o] - r.loaded[o]) : 0;
  }

  private loadAct(s: GameState): Action | null {
    const r = s.rocket;
    if (!r) return null;
    const left = (r.order.at - s.tick) / 10;
    const st0 = s.core.stock;
    // boxMode 3: 倉庫に預けた分もそのまま積める
    const st = TUNE.boxMode === 3 ? { cu: st0.cu + this.g.boxHas('cu'), fe: st0.fe + this.g.boxHas('fe') } : st0;
    const cap = TUNE.capOn ? s.core.cap : 1e9;
    for (const o of ['fe', 'cu'] as Ore[]) {
      const need = this.needLeft(s, o);
      if (need > 0 && st[o] > 0) {
        if (this.p.load === 'all') {
          const n = Math.min(10, st[o] - (o === 'cu' ? this.p.reserve : 0));
          if (n > 0) return { type: 'load', ore: o, n };
          continue;
        }
        if (this.p.load === 'late') {
          if (left <= this.p.lateSec) return { type: 'load', ore: o, n: Math.min(10, need) };
          continue;
        }
        // early: 建てる分を残して積む。締め切りが近ければ全部
        const keep = (o === 'cu' && left > 25 ? this.p.reserve + (this.plan.length ? 6 : 0) + this.ammoNeed(s) : 0) + (o === 'fe' && left > 25 && this.wantUpgrade(s) ? TUNE.upCost : 0);
        const can = Math.min(need, st[o] - keep);
        if (can >= Math.min(10, need) || (left <= 25 && st[o] > 0)) return { type: 'load', ore: o, n: Math.max(1, Math.min(10, can > 0 ? can : st[o])) };
      }
    }
    // 詰まりをほどく: 要らない方の鉱石が満杯で、混ざった線が全部止まった時だけ（流れが 0）、その鉱石を余分として積む
    for (const o of ORES) {
      if (this.needLeft(s, o) > 0 || cap > 1e8 || st0[o] < cap - 2 || s.flow.cu + s.flow.fe > 0.3) continue;
      if (this.wantUpgrade(s) && o === 'fe' && st.fe >= TUNE.upCost) continue; // 強化で空ける
      const room = r.order.need[o] * 2 + 20 - r.loaded[o];
      if (room > 0) return { type: 'load', ore: o, n: Math.min(10, room) };
    }
    // 余分を送る: 注文を満たしていて、満杯が近い
    if (this.p.extras || this.p.load === 'all') {
      for (const o of ORES) {
        if (this.needLeft(s, o) > 0) continue;
        const room = r.order.need[o] * 2 + 20 - r.loaded[o];
        if (room <= 0) continue;
        let lim = Math.min(10, room, st0[o] - (o === 'cu' ? this.p.reserve : 0));
        // safe: 掘れる残りが残りの注文（と建てる分）を越える分だけ送る
        if (this.p.extras === 'safe' && this.p.load !== 'all') lim = Math.min(lim, s.budget[o].have - s.budget[o].need - (o === 'cu' ? 40 : 10));
        // 熱を読む: 余分の熱で強くなる次の波が、弾の見積もりを越えない分だけ
        if (this.p.heatRead && s.wave && TUNE.waveOn) {
          const hpPer = TUNE.bugHp * 1.15;
          const pow = s.ammoPow.tur + (s.ammoPow.core - (o === 'cu' ? lim : lim * TUNE.dmgFe));
          const margin = pow - s.wave.hp * this.p.margK;
          lim = Math.min(lim, Math.floor(margin / (TUNE.heatExtra * hpPer * this.p.margK + (o === 'cu' ? 1 : TUNE.dmgFe))));
          if (this.ammoNeed(s) > 0) lim = 0;
        }
        if (lim <= 0) continue;
        if (this.p.load === 'all' ? st0[o] > (o === 'cu' ? this.p.reserve : 0) : st0[o] >= cap - 6 && cap < 1e8) return { type: 'load', ore: o, n: lim };
      }
    }
    return null;
  }

  /** 倉庫を畳む: 締め切り 40 秒前で銅が足りない見込みなら、倉庫を外して銅（と中身）をコアへ返す */
  private foldAct(s: GameState): Action | null {
    if (!this.p.fold) return null;
    const r = s.rocket;
    if (!r) return null;
    const left = (r.order.at - s.tick) / 10;
    if (left > 40) return null;
    const short = r.order.need.cu - r.loaded.cu - s.core.stock.cu - s.flow.cu * left;
    if (short <= 0) return null;
    const b = s.buildings.find((q) => q.kind === 'box');
    return b ? { type: 'remove', x: b.x, y: b.y } : null;
  }

  /** 延期: 締め切り 10 秒前で、今の流れのままだと足りない見込みなら使う */
  private delayAct(s: GameState): Action | null {
    if (!this.p.delay || this.g.canDelay()) return null;
    const r = s.rocket!;
    const left = (r.order.at - s.tick) / 10;
    if (left > 10) return null;
    for (const o of ORES) {
      const short = r.order.need[o] - r.loaded[o] - s.core.stock[o];
      if (short > 0 && short > s.flow[o] * left) return { type: 'delay' };
    }
    return null;
  }

  private wantUpgrade(s: GameState): boolean {
    return this.p.upgrade && TUNE.capOn === 1 && s.core.lv < TUNE.upMax && (s.metrics.launches >= 1 || s.core.stock.fe >= s.core.cap - 5);
  }

  private upgradeAct(s: GameState): Action | null {
    if (!this.wantUpgrade(s)) return null;
    if (s.core.stock.fe < TUNE.upCost) return null;
    const r = s.rocket;
    const left = r ? (r.order.at - s.tick) / 10 : 99;
    const feNeed = this.needLeft(s, 'fe');
    if (left < 30 && s.core.stock.fe - TUNE.upCost < feNeed) return null;
    return { type: 'upgrade' };
  }

  // ─────────── 手で掘る ───────────

  private wantOre(s: GameState): Ore {
    const r = s.rocket;
    if (!r) return 'cu';
    const feShort = this.needLeft(s, 'fe') - s.core.stock.fe;
    const nextFe = s.next ? s.next.need.fe : 0;
    const cap = TUNE.capOn ? s.core.cap : 1e9;
    // 今の便の銅が足りない見込みなら銅（062: 谷では鉄が先に見つかることがある）
    const cuShort = this.needLeft(s, 'cu') - s.core.stock.cu - s.flow.cu * Math.max(0, (r.order.at - s.tick) / 10);
    if (cuShort > 0 && feShort <= 0) return 'cu';
    if ((feShort > 0 || (s.flow.fe < 0.2 && nextFe > 0)) && s.core.stock.fe < cap - 10) return 'fe';
    return 'cu';
  }

  private handAct(s: GameState): Action | null {
    if (!this.p.hand) return null;
    const p = s.player;
    if (p.digQ.length) return null;
    if (s.tick - this.lastHand < 40 && p.mx >= 0) return null;
    const want = this.wantOre(s);
    const cur = p.mx >= 0 ? s.tiles[p.my * W + p.mx] : null;
    if (cur && cur.ore === want && cur.amt > 0) return null;
    this.lastHand = s.tick;
    // 近い（コアから）掘れるマス
    let best = -1;
    let bd = 1e9;
    for (let i = 0; i < W * H; i++) {
      const t = s.tiles[i];
      if (t.t !== 'ore' || t.amt <= 0 || t.ore !== want) continue;
      const x = i % W;
      const y = (i / W) | 0;
      if (this.bAt(x, y)) continue;
      const v = s.veins.find((q) => q.id === t.vein);
      const d = (v ? v.dist : 20) * 2 + Math.abs(x - s.core.x) + Math.abs(y - s.core.y);
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (best < 0) {
      if (cur && cur.amt > 0) return null;
      return null;
    }
    return { type: 'mine', x: best % W, y: (best / W) | 0 };
  }

  // ─────────── 置く ───────────

  /** 1本の線（新しいベルト）を、start の集合から流し先（コアの面・倉庫の面・合流できるベルト）まで引く */
  private route(
    s: GameState,
    starts: number[],
    info: ReturnType<typeof lineInfo>,
    allowMerge: (beltId: number) => boolean,
  ): { path: number[]; into: 'sink' | number; digs: number } | null {
    const N = W * H;
    const cost = new Float64Array(N).fill(1e9);
    const prev = new Int32Array(N).fill(-1);
    const open: number[] = [];
    const passable = (i: number) => {
      const t = s.tiles[i];
      if (t.t === 'core' || t.t === 'pad') return false;
      if (t.t === 'ore' && t.amt > 0) return false;
      if (this.bAt(i % W, (i / W) | 0)) return false;
      return true;
    };
    for (const i of starts) {
      if (!passable(i)) continue;
      cost[i] = s.tiles[i].t === 'rock' ? 5 : 1;
      open.push(i);
    }
    const done = new Uint8Array(N);
    let goal = -1;
    let into: 'sink' | number = 'sink';
    while (open.length) {
      let bi = 0;
      for (let k = 1; k < open.length; k++) if (cost[open[k]] < cost[open[bi]]) bi = k;
      const i = open[bi];
      open.splice(bi, 1);
      if (done[i]) continue;
      done[i] = 1;
      const x = i % W;
      const y = (i / W) | 0;
      // ゴール: 隣が流し先（コア・倉庫）か、合流できるベルト
      let found = false;
      for (let d = 0; d < 4 && !found; d++) {
        const X = x + DX[d];
        const Y = y + DY[d];
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        if (info.isSink(X, Y)) {
          found = true;
          into = 'sink';
          prev[N - 1] = -1;
          goal = i;
          this.goalDir = d;
        } else {
          const o = this.bAt(X, Y);
          if (o && o.kind === 'belt' && o.dir !== (d + 2) % 4 && allowMerge(o.id)) {
            found = true;
            into = o.id;
            goal = i;
            this.goalDir = d;
          }
        }
      }
      if (found) break;
      for (let d = 0; d < 4; d++) {
        const X = x + DX[d];
        const Y = y + DY[d];
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const j = Y * W + X;
        if (done[j] || !passable(j)) continue;
        const c = cost[i] + (s.tiles[j].t === 'rock' ? 5 : 1);
        if (c < cost[j]) {
          cost[j] = c;
          prev[j] = i;
          open.push(j);
        }
      }
    }
    if (goal < 0) return null;
    const path: number[] = [];
    for (let k = goal; k >= 0; k = prev[k]) path.unshift(k);
    const digs = path.filter((i) => s.tiles[i].t === 'rock').length;
    return { path, into, digs };
  }
  private goalDir = 0;

  private think(s: GameState): void {
    const p = this.p;
    const st = s.core.stock;
    const info = lineInfo(s, this.bAt);
    // 倉庫: コアの空いた面が少ない、または満杯が続く
    if (p.boxes && st.cu >= TUNE.boxCost + 4) {
      const faces = this.freeFaces(s, info);
      const crowded = faces.length <= 2;
      const capFull = TUNE.capOn === 1 && (st.cu >= s.core.cap - 3 || st.fe >= s.core.cap - 3) && s.metrics.launches >= 1;
      const nBox = s.buildings.filter((b) => b.kind === 'box').length;
      if ((crowded || capFull) && nBox < 4) {
        const spot = faces.find((i) => !this.nearBeltEnd(s, i));
        if (spot !== undefined) {
          this.plan.push({ a: { type: 'build', kind: 'box', x: spot % W, y: (spot / W) | 0 }, tries: 0 });
          return;
        }
      }
    }
    if (st.cu < TUNE.drillCost) return;
    const remain = s.rocket ? Math.max(30, (TUNE.launch0 + TUNE.launchDt * (TUNE.nLaunch - 1) - s.tick) / 10) : 0;
    if (remain <= 30) return;
    // 電力が上限: 先に見る型は、尽きる swapSec 秒以内のドリルがある時だけ予備を先に組み立てる。待つ型は尽きて外すまで置かない
    if (TUNE.powOn) {
      const drs = s.buildings.filter((b) => b.kind === 'drill');
      const live = drs.filter((b) => b.st !== 'empty').length;
      if (drs.length >= s.core.pow + TUNE.powSpare) return;
      if (live >= s.core.pow) {
        if (!p.swapSec) return;
        const waiting = drs.filter((b) => b.st === 'build' || b.st === 'nopow').length;
        let dying = 0;
        for (const b of drs) {
          if (b.st !== 'run' && b.st !== 'full') continue;
          if (this.crossLeft(s, b.x, b.y) / (10 / TUNE.drillT) <= p.swapSec + 2 * Math.max(0, Math.abs(b.x - s.core.x - 0.5) + Math.abs(b.y - s.core.y - 0.5) - 3)) dying++;
        }
        if (dying <= waiting) return;
      }
    }
    const want = this.wantOre(s);
    const runningVeins = new Set<number>();
    for (const b of s.buildings) if (b.kind === 'drill' && b.st !== 'empty') runningVeins.add(s.tiles[b.y * W + b.x].vein);
    // 60 秒以内に尽きる、掘っている鉱脈の鉱石
    const soonOre = new Set<Ore>();
    for (const v of s.veins) if (runningVeins.has(v.id) && v.eta > 0 && v.eta <= 60) soonOre.add(v.ore);
    // 候補: 掘れる鉱石のマス（ドリル無し）
    type Cand = { i: number; score: number; acts: Plan[] };
    const cands: Cand[] = [];
    const pend: { i: number; x: number; y: number; base: number; est: number }[] = [];
    const drillRate = 10 / TUNE.drillT;
    for (let i = 0; i < W * H; i++) {
      const t = s.tiles[i];
      if (t.t !== 'ore' || t.amt <= 0) continue;
      const x = i % W;
      const y = (i / W) | 0;
      if (this.bAt(x, y)) continue;
      if (p.expand === 'late') {
        // 今掘っている鉱脈があるうちは、他の鉱脈へ行かない（最初の1本と、尽きた後は別）
        // 尽きたドリルを外した数だけ、新しい鉱脈へ行ける（先に線を延ばさない）
        if (runningVeins.size && !runningVeins.has(t.vein) && this.lateTokens <= 0) continue;
      }
      // 値打ち: 十字の同じ鉱石の量（隣のドリルの足元は除く）
      let val = 0;
      for (let d = -1; d < 4; d++) {
        const X = d < 0 ? x : x + DX[d];
        const Y = d < 0 ? y : y + DY[d];
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const q = s.tiles[Y * W + X];
        if (q.t !== 'ore' || q.ore !== t.ore || q.amt <= 0) continue;
        if (d >= 0 && this.bAt(X, Y)?.kind === 'drill') continue;
        // 隣のドリルと取り合うマスは半分
        let shared = 0;
        for (let e = 0; e < 4; e++) {
          const b = this.bAt(X + DX[e], Y + DY[e]);
          if (b && b.kind === 'drill' && !(X + DX[e] === x && Y + DY[e] === y)) shared++;
        }
        val += q.amt / (1 + shared);
      }
      const isNew = !runningVeins.has(t.vein);
      if (p.noAhead && soonOre.size && isNew && runningVeins.size) continue;
      const useful = Math.min(val, drillRate * remain);
      const oreW = (t.ore === want ? 1.6 : 1) * (isNew && t.ore && soonOre.has(t.ore) ? p.ahead : 1);
      // 出口: 隣が流し先、隣のベルト（線の上限の内）、新しい線
      let acts: Plan[] | null = null;
      let extraCost = 0;
      let direct = false;
      for (let d = 0; d < 4; d++) {
        const X = x + DX[d];
        const Y = y + DY[d];
        if (info.isSink(X, Y)) direct = true;
      }
      if (direct) acts = [];
      if (!acts) {
        for (let d = 0; d < 4 && !acts; d++) {
          const o = this.bAt(x + DX[d], y + DY[d]);
          if (!o || o.kind !== 'belt' || o.dir === (d + 2) % 4) continue;
          const term = info.termOf(o.id);
          if (term < 0) continue;
          if ((info.load.get(term) ?? 0) + 1 > p.lineCap + 0.01) continue;
          acts = [];
        }
      }
      if (!acts) {
        const v = s.veins.find((q) => q.id === t.vein);
        const est = TUNE.drillCost + (v ? v.dist : 10) * 1.3 + (p.place === 'oneline' && s.buildings.some((b) => b.kind === 'belt') ? 0 : 0);
        pend.push({ i, x, y, base: Math.pow(useful, p.greed) * oreW, est });
        continue;
      }
      acts.push({ a: { type: 'build', kind: 'drill', x, y }, tries: 0 });
      const score = (Math.pow(useful, p.greed) * oreW) / (TUNE.drillCost + extraCost);
      void extraCost;
      cands.push({ i, score, acts });
    }
    // 線を引く候補は、見積もりの良い順に数件だけ道を探す
    pend.sort((a, b) => b.base / b.est - a.base / a.est);
    const tryN = p.place === 'rand' ? 3 : 6;
    const pool = p.place === 'rand' ? pend.sort(() => this.rnd() - 0.5) : pend;
    for (const c of pool.slice(0, tryN)) {
      const acts = this.lineActs(s, c.x, c.y, info);
      if (!acts) continue;
      acts.acts.push({ a: { type: 'build', kind: 'drill', x: c.x, y: c.y }, tries: 0 });
      cands.push({ i: c.i, score: c.base / (TUNE.drillCost + acts.cost), acts: acts.acts });
    }
    if (!cands.length) return;
    let pick: Cand;
    if (p.place === 'rand') pick = cands[Math.floor(this.rnd() * cands.length)];
    else pick = cands.reduce((a, b) => (b.score > a.score ? b : a));
    const beltN = pick.acts.filter((q) => q.a.type === 'build' && q.a.kind === 'belt').length;
    if (st.cu < TUNE.drillCost + beltN * TUNE.beltCost && beltN > 0 && st.cu < TUNE.drillCost + Math.min(beltN, 8)) {
      // 足りない分は計画の途中で待つ（銅待ち）
    }
    if (p.expand === 'late' && !runningVeins.has(s.tiles[pick.i].vein) && runningVeins.size) this.lateTokens--;
    this.usedVeins.add(s.tiles[pick.i].vein);
    this.plan.push(...pick.acts);
  }

  /** ドリルの十字（と足元）に残っている同じ鉱石の量（隣のドリルの足元は除く） */
  private crossLeft(s: GameState, x: number, y: number): number {
    const ore = s.tiles[y * W + x].ore;
    let n = 0;
    for (let d = -1; d < 4; d++) {
      const X = d < 0 ? x : x + DX[d];
      const Y = d < 0 ? y : y + DY[d];
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const q = s.tiles[Y * W + X];
      if (q.t !== 'ore' || q.ore !== ore || q.amt <= 0) continue;
      if (d >= 0 && this.bAt(X, Y)?.kind === 'drill') continue;
      n += q.amt;
    }
    return n;
  }

  private lineActs(s: GameState, x: number, y: number, info: ReturnType<typeof lineInfo>): { acts: Plan[]; cost: number } | null {
    const p = this.p;
    const starts: number[] = [];
    for (let d = 0; d < 4; d++) {
      const X = x + DX[d];
      const Y = y + DY[d];
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      starts.push(Y * W + X);
    }
    const allow = (id: number) => {
      const term = info.termOf(id);
      if (term < 0) return false;
      if (p.place === 'oneline' || p.place === 'rand') return true;
      return (info.load.get(term) ?? 0) + 1 <= p.lineCap + 0.01;
    };
    const r = this.route(s, starts, info, allow);
    if (!r) return null;
    const acts: Plan[] = [];
    const n = r.path.length;
    for (let k = 0; k < n; k++) if (s.tiles[r.path[k]].t === 'rock') acts.push({ a: { type: 'dig', x: r.path[k] % W, y: (r.path[k] / W) | 0 }, tries: 0 });
    // 下流から置く（向き: 次のマスへ、最後は流し先へ）
    for (let k = n - 1; k >= 0; k--) {
      const i2 = r.path[k];
      let dir = this.goalDir;
      if (k < n - 1) {
        const j = r.path[k + 1];
        const dx = (j % W) - (i2 % W);
        const dy = ((j / W) | 0) - ((i2 / W) | 0);
        dir = dx === 1 ? 1 : dx === -1 ? 3 : dy === 1 ? 2 : 0;
      }
      acts.push({ a: { type: 'build', kind: 'belt', x: i2 % W, y: (i2 / W) | 0, dir }, tries: 0 });
    }
    let cost = n * TUNE.beltCost + r.digs * 4 + n * 0.3;
    if (p.place === 'oneline' && r.into === 'sink' && s.buildings.some((b) => b.kind === 'belt')) cost += 40; // 1本にまとめたい
    return { acts, cost };
  }

  /** コア（とつながった倉庫）の面で空いているマス */
  private freeFaces(s: GameState, info: ReturnType<typeof lineInfo>): number[] {
    const out: number[] = [];
    for (let i = 0; i < W * H; i++) {
      const t = s.tiles[i];
      if (t.t !== 'floor' && !(t.t === 'ore' && t.amt <= 0)) continue;
      const x = i % W;
      const y = (i / W) | 0;
      if (this.bAt(x, y)) continue;
      let face = false;
      for (let d = 0; d < 4; d++) if (info.isSink(x + DX[d], y + DY[d])) face = true;
      if (face) out.push(i);
    }
    return out;
  }
  private nearBeltEnd(s: GameState, i: number): boolean {
    const x = i % W;
    const y = (i / W) | 0;
    for (let d = 0; d < 4; d++) {
      const o = this.bAt(x + DX[d], y + DY[d]);
      if (o && o.kind === 'belt' && o.x + DX[o.dir] === x && o.y + DY[o.dir] === y) return true;
    }
    void s;
    return false;
  }

  // ─────────── 062: 守り ───────────

  private lastTur = -999;
  /** 置いたベルトの覚え（壊されたら同じ向きで置き直す） */
  private mem = new Map<number, number>();

  /** 次の波までに、コアに弾として残したい銅（波が 50 秒以内に来て、砲台の弾が足りない分） */
  private ammoNeed(s: GameState): number {
    if (!this.p.ammoKeep || !TUNE.waveOn || !s.wave) return 0;
    const sec = (s.wave.at - s.tick) / 10;
    if (sec > 50) return 0;
    if (!TUNE.coreGun && !s.buildings.some((b) => b.kind === 'tur' && this.g.coreFed(b))) return 0;
    return Math.max(0, Math.min(45, Math.ceil(s.wave.hp * this.p.ammoK - s.ammoPow.tur)));
  }

  private fixAct(s: GameState): Action | null {
    // v0.2.0: 踏み壊された跡を 1 手でまとめて直す（人の手と同じ）
    if (s.ghosts.length && s.core.stock.cu >= TUNE.beltCost && s.ghosts.some((q) => !s.enemies.some((e) => e.x === q.x && e.y === q.y))) return { type: 'fix' };
    if (!this.mem.size) return null;
    if (s.core.stock.cu < TUNE.beltCost) return null;
    for (const [i, dir] of this.mem) {
      const x = i % W;
      const y = (i / W) | 0;
      if (this.bAt(x, y)) continue;
      const t = s.tiles[i];
      if (t.t !== 'floor' && !(t.t === 'ore' && t.amt <= 0)) {
        this.mem.delete(i);
        continue;
      }
      if (!this.g.canBuild('belt', x, y)) return { type: 'build', kind: 'belt', x, y, dir };
    }
    return null;
  }

  /** 敵の通り道（両方の口からコアへ） */
  private pathCells(s: GameState): Set<number> {
    if (this.pathAt === s.tick) return this.pathC;
    this.pathAt = s.tick;
    this.pathC = new Set(this.g.enemyPaths());
    void s;
    return this.pathC;
  }
  private pathAt = -1;
  private pathC = new Set<number>();

  private turretAct(s: GameState): Action | null {
    const p = this.p;
    if (!TUNE.waveOn || p.tur <= 0 || !s.wave) return null;
    if (s.metrics.launches < 1 && s.tick < s.wave.at - 900) return null;
    const turs = s.buildings.filter((b) => b.kind === 'tur');
    const want = Math.min(10, Math.max(1, Math.ceil((p.tur * s.wave.hp) / 22)));
    if (turs.length >= want) return null;
    const sec = (s.wave.at - s.tick) / 10;
    const r = s.rocket;
    const left = r ? (r.order.at - s.tick) / 10 : 999;
    // 締め切りが近く銅が足りない時は置かない（波が近い時は別）
    const short = r ? Math.max(0, r.order.need.cu - r.loaded.cu - s.core.stock.cu) : 0;
    if (sec > 70 && short > 0 && left < 40) return null;
    if (s.core.stock.cu < TUNE.turCost + (sec < 40 ? 0 : 4)) return null;
    const path = this.pathCells(s);
    // v0.2.0: コアから弾を取れるのは feedMax 台まで。埋まったらコアの隣は「弾が来る所」でなくなる
    const coreSlots = turs.filter((b) => this.g.coreFed(b)).length < TUNE.feedMax;
    let best = -1;
    let bs = 0;
    for (let i = 0; i < W * H; i++) {
      const t = s.tiles[i];
      if (t.t !== 'floor' && !(t.t === 'ore' && t.amt <= 0)) continue;
      const x = i % W;
      const y = (i / W) | 0;
      if (this.bAt(x, y)) continue;
      if (path.has(i)) continue; // 通り道の上には置かない（叩かれる）
      let fed = 0;
      for (let d = 0; d < 4; d++) {
        const X = x + DX[d];
        const Y = y + DY[d];
        if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
        const tt = s.tiles[Y * W + X];
        const b = this.bAt(X, Y);
        if ((tt.t === 'core' || (b && b.kind === 'box' && b.linked)) && coreSlots) fed = Math.max(fed, 3);
        else if (p.turPlace === 'zone' && b && b.kind === 'drill' && b.st !== 'empty') fed = Math.max(fed, 2);
        else if (p.turPlace === 'zone' && TUNE.sidePull && b && b.kind === 'belt') fed = Math.max(fed, 2);
        if (tt.t === 'pad') fed = -9;
      }
      if (fed <= 0) continue;
      // 線の出口をふさがない（コアの面にベルトが向いていない所）
      if (this.nearBeltEnd(s, i)) continue;
      let cover = 0;
      for (const c of path) {
        const d2 = ((c % W) - x) ** 2 + (((c / W) | 0) - y) ** 2;
        if (d2 <= TUNE.turRange * TUNE.turRange) cover++;
      }
      // 近くの砲台と重ならない方が良い
      let crowd = 0;
      for (const b of turs) if (Math.abs(b.x - x) + Math.abs(b.y - y) <= 1) crowd++;
      const sc = cover * (fed === 3 ? 1 : 1.4) - crowd * 2;
      if (sc > bs) {
        bs = sc;
        best = i;
      }
    }
    if (best < 0) return null;
    return { type: 'build', kind: 'tur', x: best % W, y: (best / W) | 0 };
  }

  private randomAct(s: GameState): Action {
    const r = this.rnd();
    const x = Math.floor(this.rnd() * W);
    const y = Math.floor(this.rnd() * H);
    if (r < 0.04) return { type: 'build', kind: 'drill', x, y };
    if (r < 0.05) return { type: 'build', kind: 'tur', x, y };
    if (r < 0.1) return { type: 'build', kind: 'belt', x, y, dir: Math.floor(this.rnd() * 4) };
    if (r < 0.12) return { type: 'mine', x, y };
    if (r < 0.13) return { type: 'dig', x, y };
    if (r < 0.16) return { type: 'load', ore: this.rnd() < 0.5 ? 'cu' : 'fe' };
    void s;
    return { type: 'wait' };
  }
}

// ─────────── 実行 ───────────

export function runOne(p: Persona, seed: number, maxTicks = 20000): GameState {
  const g = new Game(seed);
  const bot = new Bot(p, seed, g);
  while (!g.over && g.peek().tick < maxTicks) g.step(bot.decide(g.peek()));
  return g.getState();
}

function parseRange(v: string): number[] {
  const out: number[] = [];
  for (const part of v.split(',')) {
    const [a, b] = part.split('-').map(Number);
    for (let i = a; i <= (b ?? a); i++) out.push(i);
  }
  return out;
}

function main(): void {
  const args = process.argv.slice(2);
  const get = (k: string, d: string) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : d;
  };
  const seeds = parseRange(get('--seeds', '1-40'));
  const names = get('--strategies', PERSONAS.map((p) => p.name).join(',')).split(',');
  applyPreset(get('--preset', '') || null);
  const ord = get('--orders', '');
  if (ord) ORDER_EDIT.table = ord.split('/').map((r, k) => { const [c, f] = r.split(':').map(Number); return [c, f, k + 2] as [number, number, number]; });
  for (const kv of get('--tune', '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (!(k in TUNE)) throw new Error(`unknown tune ${k}`);
    (TUNE as Record<string, number>)[k] = Number(v);
  }
  const botKv = get('--bot', '')
    .split(',')
    .filter(Boolean)
    .map((kv) => kv.split('='));
  const jsonOut = get('--json', '');
  const result: Record<string, unknown> = {};
  const raw: Record<string, unknown[]> = {};
  for (const name of names) {
    const p0 = PERSONAS.find((q) => q.name === name);
    if (!p0) throw new Error(`unknown strategy ${name}`);
    const p: Persona = { ...p0 };
    for (const [k, v] of botKv) (p as unknown as Record<string, unknown>)[k] = isNaN(Number(v)) ? (v === 'true' ? true : v === 'false' ? false : v) : Number(v);
    const rows = seeds.map((sd) => {
      const s = runOne(p, sd);
      const m = s.metrics;
      const dt = m.runTicks + m.fullTicks + m.beltJamTicks + m.emptyTicks;
      return {
        seed: sd,
        score: m.score,
        win: m.win ? 1 : 0,
        met: m.met,
        launches: m.launches,
        sec: s.tick / 10,
        extra: m.extra,
        hand: m.handMined,
        drill: m.drillMined,
        firstDrill: m.firstDrill / 10,
        autoOver: m.autoOver / 10,
        fullShare: dt ? m.fullTicks / dt : 0,
        jamShare: dt ? m.beltJamTicks / dt : 0,
        emptyShare: dt ? m.emptyTicks / dt : 0,
        capSec: m.capTicks / 10,
        dug: m.dug,
        built: m.built,
        upgrades: m.upgrades,
        boxes: m.boxes,
        maxDrills: m.maxDrills,
        depleted: m.depleted,
        firstDeplete: m.firstDeplete / 10,
        lateLoad: m.lateLoad,
        loaded: m.loaded,
        drills5: m.drills5,
        flow5: m.flow5,
        firstMiss: m.results.indexOf(0),
        kills: m.kills,
        coreDmg: m.coreDmg,
        smashed: m.smashed,
        shots: m.shots,
        heatMax: m.heatMax,
        heatAdded: m.heatAdded,
        heatExtra: m.heatExtra,
        fixed: m.fixed,
        cut2: m.cut2,
        maxTurrets: m.maxTurrets,
        coreLost: m.end === 'core' ? 1 : 0,
        strikeOut: m.end === 'strikes' ? 1 : 0,
        waveStr: m.waveStr.join('/'),
        waveLeak: m.waveLeak.join('/'),
        results: m.results.join(''),
      };
    });
    raw[name] = rows;
    const mean = (k: string) => rows.reduce((a, r) => a + Number((r as Record<string, unknown>)[k]), 0) / rows.length;
    const se = (k: string) => {
      const m = mean(k);
      return Math.sqrt(rows.reduce((a, r) => a + (Number((r as Record<string, unknown>)[k]) - m) ** 2, 0) / Math.max(1, rows.length - 1) / rows.length);
    };
    const agg: Record<string, number> = { n: rows.length, score: +mean('score').toFixed(2), scoreSe: +se('score').toFixed(2) };
    for (const k of ['win', 'met', 'launches', 'sec', 'extra', 'hand', 'drill', 'firstDrill', 'autoOver', 'fullShare', 'jamShare', 'emptyShare', 'capSec', 'dug', 'built', 'upgrades', 'boxes', 'maxDrills', 'depleted', 'lateLoad', 'loaded', 'drills5', 'flow5', 'kills', 'coreDmg', 'smashed', 'shots', 'heatMax', 'heatAdded', 'heatExtra', 'fixed', 'cut2', 'maxTurrets', 'coreLost', 'strikeOut'])
      agg[k] = +mean(k).toFixed(3);
    result[name] = agg;
    console.log(JSON.stringify({ strategy: name, ...agg }));
  }
  if (jsonOut) import('node:fs').then((fs) => fs.writeFileSync(jsonOut, JSON.stringify({ tune: TUNE, result, raw }, null, 1)));
}

if (typeof process !== 'undefined' && process.argv?.[1]?.includes('simulate')) main();
export { Game };
