/**
 * 058-flagship-stormdive のヘッドレス検証。ボットの型ごとに N シード×3日（3つの嵐）を回し、指標を JSON で出す。
 *
 *   npm run simulate                                          # 既定: 全型×10シード
 *   npm run simulate -- --seeds 1-80 --strategies hint,nodeadline --tune storm=0
 *   npm run simulate -- --seeds 1-80 --runs                   # 1ランずつの結果
 *   npm run simulate -- --strategies hint --bot thick=0.5      # 型の設定を上書き
 *
 * ブラウザでも同じボットを動かせるように、CLI 部分は typeof process で守る（docs/ai-interface.md）。
 */
import {
  Game,
  TUNE,
  VERSION,
  UPGRADES,
  applyPreset,
  oreInfo,
  hardOf,
  drainAt,
  swimCdOf,
  priceOf,
  effW,
  estScale,
  digO2At,
  buildCd,
  buildCost,
  faceHp,
  scoreOf,
  divesPerDay,
  locked,
  unlockAt,
} from '../src/core/game';
import { mulberry32, type Rng } from '../src/core/rng';
import { T, DX, DY, FACES, type Action, type Dir, type Face, type GameState, type UpgradeId, type DiveResult, type StormResult } from '../src/core/types';

export interface BotCfg {
  name: string;
  plan: string;
  /** 酸素の帰り分: 見積もり×margin＋buffer を残す。fixedFrac>0 なら酸素がその割合を切ったら帰る */
  margin: number;
  buffer: number;
  fixedFrac?: number;
  swap: boolean;
  emergencyDrop: boolean;
  near: number;
  maxY: number;
  random?: boolean;
  upgrades: UpgradeId[];
  /** 野営で強化を買った後に残す ¥（次の嵐の壁の分） */
  reserve: number;
  readFall?: boolean;
  dodge?: boolean;
  /** 嵐の締め切りを読んで帰る（帰りの時間＋足りない壁を重ねる時間＋dlSafety が嵐までに収まる所まで） */
  deadline: boolean;
  dlSafety: number;
  /** 予告前の嵐の時刻の見積もり: 0 窓の最初（悲観）〜1 窓の最後 */
  early: number;
  /** 壁の読み: 'dir' 予告の風上だけ / 'spread' 向きを見ず3面に配る（同じ枚数） / 'all' 3面とも風上と同じ枚数 / 'none' 建てない */
  read: 'dir' | 'spread' | 'all' | 'none';
  /** 必要な枚数の倍率 */
  thick: number;
  /** 嵐の中の手: 風上を直す・風見の前触れで回る先を重ねる */
  hand: boolean;
  /** 風見の前触れを読む（hand のうち、回る前に回る先へ重ねる） */
  veerRead: boolean;
  /** 嵐までにこれだけの tick が無ければ潜らない */
  minDive: number;
}

const base: Omit<BotCfg, 'name' | 'plan'> = {
  margin: 1.1,
  buffer: 10,
  swap: true,
  emergencyDrop: true,
  near: 20,
  maxY: 999,
  upgrades: ['tank', 'pick', 'bag', 'mortar'],
  reserve: 30,
  readFall: true,
  dodge: true,
  deadline: true,
  dlSafety: 30,
  early: 0,
  read: 'dir',
  thick: 1,
  hand: true,
  veerRead: true,
  minDive: 120,
};

export const PERSONAS: BotCfg[] = [
  { ...base, name: 'hint', plan: 'おすすめ: 酸素の帰り分×1.1＋10 と「嵐まで−帰りの時間−壁を重ねる時間」の両方で帰る時を決め、予告の風上だけ厚くし、嵐の中は直して風見の前触れで回る先を重ねる' },
  {
    ...base,
    name: 'p01',
    plan: 'P01 野望型: 余裕を削って深く（酸素×1.0・締め切りの余裕0・予告前は窓の真ん中を見込む）、壁は薄め、袋とつるはしを先に',
    margin: 1.0,
    buffer: 0,
    near: 5,
    dlSafety: 0,
    early: 0.5,
    thick: 0.7,
    reserve: 10,
    upgrades: ['bag', 'pick', 'tank', 'mortar'],
  },
  {
    ...base,
    name: 'p02',
    plan: 'P02 あき型: 慎重（酸素×1.4＋30・締め切りの余裕 10 秒）、近くから、壁は厚め、ボンベと漆喰を先に',
    margin: 1.4,
    buffer: 30,
    near: 60,
    dlSafety: 100,
    thick: 1.3,
    reserve: 50,
    upgrades: ['tank', 'mortar', 'bag', 'pick'],
  },
  { ...base, name: 'noread', plan: '対照: 予告の向きを読まず、同じ枚数を3面に配る。嵐の中は削られている面を直すが、風見の前触れは読まない', read: 'spread', veerRead: false },
  { ...base, name: 'hedge', plan: '対照: 向きを読まず3面とも風上と同じ枚数（全部固める）', read: 'all' },
  { ...base, name: 'still', plan: '対照: hint と同じだが嵐の中は何もしない（直さない・回る先に重ねない）', hand: false, veerRead: false },
  { ...base, name: 'nodeadline', plan: '対照: 嵐の締め切りを見ず、酸素だけで帰る（帰ってから壁を重ねる）', deadline: false },
  { ...base, name: 'nowall', plan: '対照: 壁を重ねず直さない（掘るだけ）', read: 'none', hand: false, veerRead: false },
  { ...base, name: 'noup', plan: '対照: hint と同じだが強化を買わない', upgrades: [] },
  {
    ...base,
    name: 'random',
    plan: '対照: でたらめな鉱石を狙い、でたらめな酸素の割合で帰り、締め切りを見ず、でたらめな面に重ねる',
    random: true,
    fixedFrac: 0.4,
    swap: false,
    emergencyDrop: false,
    deadline: false,
    read: 'spread',
    veerRead: false,
  },
];

// ─────────────── 小さなヒープ ───────────────

class Heap {
  k: number[] = [];
  v: number[] = [];
  push(key: number, val: number): void {
    const k = this.k;
    const v = this.v;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= k[i]) break;
      [k[p], k[i]] = [k[i], k[p]];
      [v[p], v[i]] = [v[i], v[p]];
      i = p;
    }
  }
  pop(): number {
    const k = this.k;
    const v = this.v;
    const top = v[0];
    const lk = k.pop() as number;
    const lv = v.pop() as number;
    if (k.length) {
      k[0] = lk;
      v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < k.length && k[l] < k[m]) m = l;
        if (r < k.length && k[r] < k[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]];
        [v[m], v[i]] = [v[i], v[m]];
        i = m;
      }
    }
    return top;
  }
  get size(): number {
    return this.k.length;
  }
}

// ─────────────── 壁の計画 ───────────────

/** 嵐の強さ rate を、手で直しながら（hand）受けるのに要る HP */
export function needHp(rate: number, ticks: number, hand: boolean, thick: number): number {
  const fix = hand ? TUNE.repairHp / TUNE.repairCd : 0;
  return Math.max(0, rate - fix * 0.85) * ticks * thick;
}

/** 面ごとの目標の枚数（予告が出てから） */
export function wallPlan(s: GameState, cfg: BotCfg): Record<Face, number> {
  const st = s.storm;
  const h = s.hut;
  const out: Record<Face, number> = { W: 0, E: 0, R: 0 };
  if (cfg.read === 'none' || st.phase === 'calm' || st.phase === 'done') return out;
  // 回るなら風上が受けるのは平均で嵐の一部（回る確率と回る時刻の真ん中から）
  const veerFrac = TUNE.pVeer * (1 - (TUNE.veerMin + TUNE.veerMax) / 2 / TUNE.dur);
  const hp = needHp(st.rate, TUNE.dur * (1 - veerFrac), cfg.hand, cfg.thick);
  // 嵐の中で重ねるのは遅いので、1枚は余分に（直す間に外の1枚が飛んでも中が残る）
  const n = Math.max(1, Math.ceil(hp / h.maxHp) + 1);
  const dir = (st.dir || '') as Face | '';
  if (cfg.read === 'dir' && dir) out[dir] = n;
  else if (cfg.read === 'all' || (cfg.read === 'dir' && !dir)) for (const f of FACES) out[f] = n;
  else if (cfg.read === 'spread') {
    // 同じ枚数（n＋他の2面に1枚ずつ）を3面に配る
    const tot = n + 2;
    for (let k = 0; k < tot; k++) out[FACES[k % 3]]++;
  }
  return out;
}

/** 足りない枚数と、重ねる時間・¥ */
export function wallNeed(s: GameState, cfg: BotCfg): { face: Face | null; ticks: number; cost: number } {
  const plan = wallPlan(s, cfg);
  let ticks = 0;
  let cost = 0;
  let face: Face | null = null;
  let money = s.money;
  for (const f of FACES) {
    const miss = plan[f] - s.hut[f].length;
    for (let k = 0; k < miss; k++) {
      if (money < buildCost(f)) break;
      money -= buildCost(f);
      ticks += buildCd(f);
      cost += buildCost(f);
      if (!face) face = f;
    }
  }
  return { face, ticks, cost };
}

// ─────────────── ボット ───────────────

export class Bot {
  private rng: Rng;
  private returning = false;
  private diveN = -1;
  private fixedFrac: number;
  private randTarget = -1;
  private dist: Float64Array = new Float64Array(0);
  private tdist: Float64Array = new Float64Array(0);
  private back: Float64Array = new Float64Array(0);
  private prev: Int32Array = new Int32Array(0);
  log = { emergencyDrops: 0, swaps: 0, reasons: [] as string[] };
  private reason = '';

  constructor(public cfg: BotCfg, seed = 1) {
    this.rng = mulberry32(seed * 31 + 7);
    this.fixedFrac = cfg.fixedFrac ?? 0;
  }

  decide(s: GameState): Action {
    if (s.phase === 'camp') return this.shop(s);
    if (s.phase === 'base') return this.home(s);
    return this.diveAct(s);
  }

  /** 嵐が来るまでの tick（予告前は窓から見込む） */
  private toStorm(s: GameState): number {
    const st = s.storm;
    if (st.phase === 'storm') return 0;
    if (st.phase === 'done') return 1e9;
    if (st.phase === 'calm') {
      if (!TUNE.storm) return 1e9;
      return st.arriveMin + this.cfg.early * (st.arriveMax - st.arriveMin) - s.dayT;
    }
    return st.arrive - s.dayT;
  }

  /** 帰ってから壁を重ねる時間（予告前は風上1面ぶんを見込む） */
  private buildTicks(s: GameState): number {
    if (this.cfg.read === 'none') return 0;
    if (s.storm.phase === 'calm') {
      if (!TUNE.storm) return 0;
      const fake = { ...s, storm: { ...s.storm, phase: 'forecast' as const, dir: '' as const, rate: [TUNE.rate1, TUNE.rate2, TUNE.rate3][Math.min(2, s.day)] } };
      // 向きが分からないので、一番薄い面に重ねる時間（側面と屋根の平均）
      const n = wallPlan(fake, { ...this.cfg, read: 'all' });
      const miss = Math.max(0, n.W - Math.min(s.hut.W.length, s.hut.E.length, s.hut.R.length));
      return miss * (TUNE.cdSide * 2 + TUNE.cdRoof) / 3;
    }
    return wallNeed(s, this.cfg).ticks;
  }

  // ─── 小屋の中 ───
  private home(s: GameState): Action {
    const p = s.player;
    if (p.cd > 0) return { type: 'wait' };
    const st = s.storm;
    const h = s.hut;
    if (st.phase === 'storm') {
      if (!this.cfg.hand) return { type: 'wait' };
      const cur = st.dir as Face;
      const left = st.arrive + TUNE.dur - s.dayT;
      // 風見の前触れ: 回る先を、回った後の残りの時間ぶん重ねる
      if (this.cfg.veerRead && st.veerWarned && !st.veered && st.veerTo) {
        const vt = st.veerTo as Face;
        const after = Math.max(0, st.arrive + TUNE.dur - st.veerAt);
        const n = Math.max(1, Math.ceil(needHp(st.rate, after, true, this.cfg.thick) / h.maxHp));
        if (h[vt].length < n && s.money >= buildCost(vt)) return { type: 'build', face: vt };
        if (h[vt].length && h[vt][h[vt].length - 1] < h.maxHp - TUNE.repairHp && s.money >= TUNE.repairCost) return { type: 'repair', face: vt };
      }
      const L = h[cur];
      if (!L.length && s.money >= buildCost(cur)) return { type: 'build', face: cur };
      // 傷んでいれば直す（重ねるより速い）
      if (L.length && L[L.length - 1] <= h.maxHp - TUNE.repairHp && s.money >= TUNE.repairCost) return { type: 'repair', face: cur };
      // 直しても残りの嵐に足りなければ重ねる（嵐の中は遅い）
      if (faceHp(L) + (TUNE.repairHp / TUNE.repairCd) * left * 0.8 < st.rate * left && s.money >= buildCost(cur)) return { type: 'build', face: cur };
      return { type: 'wait' };
    }
    if (st.phase === 'done') return { type: 'wait' };
    // 予告が出ていれば足りない壁を先に重ねる
    if (st.phase !== 'calm' && this.cfg.read !== 'none') {
      const need = this.cfg.random ? this.randomBuild(s) : wallNeed(s, this.cfg);
      if (need.face) return { type: 'build', face: need.face };
    }
    // 時間があれば潜る（最低 25 秒の潜り）
    const left = this.toStorm(s);
    if (s.dive < divesPerDay() && (!this.cfg.deadline || left - this.buildTicks(s) - this.cfg.dlSafety > this.cfg.minDive)) return { type: 'move', dir: 2 };
    // 時間が無い: 傷んだ壁を直して待つ
    for (const f of FACES) {
      const L = h[f];
      if (L.length && L[L.length - 1] <= h.maxHp - TUNE.repairHp && s.money >= TUNE.repairCost) return { type: 'repair', face: f };
    }
    return { type: 'wait' };
  }

  private randomBuild(s: GameState): { face: Face | null } {
    const n = wallPlan(s, { ...this.cfg, read: 'all' }).W;
    const tot = FACES.reduce((a, f) => a + s.hut[f].length, 0);
    if (tot >= n + 2) return { face: null };
    const f = FACES[Math.floor(this.rng() * 3)];
    return { face: s.money >= buildCost(f) ? f : null };
  }

  // ─── 潜っている間 ───
  private diveAct(s: GameState): Action {
    const p = s.player;
    const k = s.day * 100 + s.dive;
    if (k !== this.diveN) {
      if (this.diveN >= 0) this.log.reasons.push(this.reason || 'none');
      this.diveN = k;
      this.returning = false;
      this.reason = '';
      if (this.cfg.random) this.fixedFrac = 0.15 + this.rng() * 0.55;
    }
    if (p.cd > 0) return { type: 'wait' };
    const W = s.W;
    const setRet = (why: string) => {
      if (!this.returning) this.reason = why;
      this.returning = true;
    };
    if (this.cfg.fixedFrac && p.left && p.o2 < this.fixedFrac * p.o2Max) setRet('o2');
    // 嵐の中に潜っている: すぐ帰る（荒れた海・壁が無人）
    if (this.cfg.deadline && s.storm.phase === 'storm' && p.left) setRet('storm');
    const toStorm = this.toStorm(s);
    const bt = this.buildTicks(s);
    const slackT = toStorm - bt - this.cfg.dlSafety;
    if (this.cfg.deadline && p.left && p.returnTime >= slackT && s.storm.phase !== 'done') setRet('deadline');
    if (this.returning) return this.goHome(s);
    this.dijkstra(s);
    let best = -1;
    let bestScore = 0;
    let bestDrop: number[] = [];
    const curRet = p.returnEst;
    let risk = this.cfg.readFall ? p.returnRisk : 0;
    if (this.cfg.dodge && s.falls.length) {
      this.awareHome(s);
      risk = Math.min(risk, Math.max(0, this.awareCost - p.returnEst));
    }
    const nRand: number[] = [];
    let exclDL = 0;
    let exclO2 = 0;
    for (let j = 0; j < s.tiles.length; j++) {
      const o = s.ore[j] || s.loose[j];
      if (!o) continue;
      if (s.tiles[j] === T.WATER && !s.loose[j]) continue;
      const c = this.dist[j];
      if (!isFinite(c)) continue;
      const y = (j / W) | 0;
      if (y > this.cfg.maxY || y > p.maxRow) continue;
      const inf = oreInfo(o);
      let gain = inf.v;
      let drop: number[] = [];
      let w2 = p.bagW + inf.w;
      if (w2 > p.bagCap) {
        if (!this.cfg.swap) continue;
        const order = p.bag.map((b, i) => ({ i, d: b.v / b.w, b })).sort((a, b) => a.d - b.d);
        let lost = 0;
        let w = p.bagW;
        for (const q of order) {
          if (w + inf.w <= p.bagCap) break;
          if (q.d >= inf.v / inf.w) break;
          w -= q.b.w;
          lost += q.b.v;
          drop.push(q.i);
        }
        if (w + inf.w > p.bagCap) continue;
        gain = inf.v - lost;
        w2 = w + inf.w;
        if (gain <= 0) continue;
        drop = drop.sort((a, b) => b - a);
      }
      const sc = estScale(effW(p.bagW, s.upgrades.bag), effW(w2, s.upgrades.bag));
      let ret = Math.min(s.surfCost[j], this.back[j] + p.returnEst) * sc * (s.storm.phase === 'storm' ? TUNE.stormDrain : 1) + risk;
      // 嵐で水面に上がれない間は、その分も待つ（core の returnEst と同じ式）
      if (locked(s)) ret = Math.max(ret, Math.max(0, unlockAt(s) - s.dayT - this.tdist[j]) * drainAt(1, effW(w2, s.upgrades.bag)) * TUNE.stormDrain + s.surfCost[j] * sc);
      if (!this.cfg.fixedFrac) {
        if (p.o2 - c - ret * this.cfg.margin - this.cfg.buffer < 0) {
          exclO2++;
          continue;
        }
      } else if (p.o2 - c < 0) continue;
      // 嵐の締め切り: 行きの時間＋帰りの時間が収まるか
      if (this.cfg.deadline && s.storm.phase !== 'done') {
        const retT = Math.min(s.surfTime[j], this.tback(j) + p.returnTime) * (swimCdOf(effW(w2, s.upgrades.bag), 0) / swimCdOf(effW(p.bagW, s.upgrades.bag), 0));
        if (this.tdist[j] + retT > slackT) {
          exclDL++;
          continue;
        }
      }
      if (this.cfg.random) {
        nRand.push(j);
        continue;
      }
      const extra = Math.max(0, ret - curRet - risk);
      const score = gain / (c + extra + this.cfg.near);
      if (score > bestScore) {
        bestScore = score;
        best = j;
        bestDrop = drop;
      }
    }
    if (this.cfg.random && nRand.length) {
      if (this.randTarget >= 0 && nRand.includes(this.randTarget)) best = this.randTarget;
      else {
        nRand.sort((x, y) => this.dist[x] - this.dist[y]);
        best = nRand[Math.floor(this.rng() * Math.min(6, nRand.length))];
        this.randTarget = best;
      }
      bestDrop = [];
      const o = s.ore[best] || s.loose[best];
      if (p.bagW + oreInfo(o).w > p.bagCap) best = -1;
    }
    if (best < 0) {
      if (!p.left) return { type: 'move', dir: 2 };
      setRet(exclDL > 0 && exclDL >= exclO2 ? 'deadline' : exclO2 > 0 ? 'o2' : 'full');
      return this.goHome(s);
    }
    let j = best;
    let first = j;
    const here = p.y * W + p.x;
    while (this.prev[j] !== here && this.prev[j] >= 0) {
      j = this.prev[j];
      first = j;
    }
    if (this.prev[best] === here) first = best;
    const fx = first % W;
    const fy = (first / W) | 0;
    const dir = (fx > p.x ? 1 : fx < p.x ? 3 : fy > p.y ? 2 : 0) as Dir;
    if (s.tiles[first] !== T.WATER) {
      if (first === best && bestDrop.length && s.ore[first]) {
        const hitsLeft = Math.ceil(hardOf(s.tiles[first]) / p.pick) - s.dmg[first];
        if (hitsLeft <= 1) {
          this.log.swaps++;
          return { type: 'drop', slot: bestDrop[0] };
        }
      }
      return { type: 'dig', dir };
    }
    if (first === best && s.loose[first] && bestDrop.length) {
      this.log.swaps++;
      return { type: 'drop', slot: bestDrop[0] };
    }
    return { type: 'move', dir };
  }

  /** 狙う所から今の所まで戻る時間（掘った道を泳ぐ、上り下りの区別は粗く） */
  private tback(j: number): number {
    return this.tdist[j] * 0.7;
  }

  /** 潜りが終わった（ラン終わりの最後の潜りの理由を残す） */
  flush(): void {
    if (this.diveN >= 0) this.log.reasons.push(this.reason || 'none');
    this.diveN = -1;
  }

  private goHome(s: GameState): Action {
    const p = s.player;
    const W = s.W;
    let need = p.returnEst + (this.cfg.readFall ? p.returnRisk : 0);
    if (this.cfg.dodge && s.falls.length && this.awareHome(s)) need = Math.min(need, this.awareCost);
    if (this.cfg.emergencyDrop && p.bag.length && p.o2 < need * 1.02) {
      const order = p.bag.map((b, i) => ({ i, d: b.v / b.w })).sort((a, b) => a.d - b.d);
      this.log.emergencyDrops++;
      return { type: 'drop', slot: order[0].i };
    }
    if (this.cfg.dodge && s.falls.length) {
      const a = this.awareHome(s);
      if (a) return a;
    }
    const nx = s.surfNext[p.y * W + p.x];
    if (nx < 0) return { type: 'move', dir: 0 };
    const fx = nx % W;
    const fy = (nx / W) | 0;
    const dir = (fx > p.x ? 1 : fx < p.x ? 3 : fy > p.y ? 2 : 0) as Dir;
    return s.tiles[nx] === T.WATER ? { type: 'move', dir } : { type: 'dig', dir };
  }

  awareCost = 0;
  private awareHome(s: GameState): Action | null {
    const p = s.player;
    const W = s.W;
    const N = s.tiles.length;
    const w = effW(p.bagW, s.upgrades.bag);
    const cds = [swimCdOf(w, 0), swimCdOf(w, 1), swimCdOf(w, 2), swimCdOf(w, 3)];
    const fallAt = new Map<number, { t: number; tile: number }>();
    for (const f of s.falls) fallAt.set(f.y * W + f.x, f);
    const cost = new Float64Array(N).fill(Infinity);
    const tim = new Float64Array(N);
    const prev = new Int32Array(N).fill(-1);
    const src = p.y * W + p.x;
    cost[src] = 0;
    tim[src] = p.cd;
    const h = new Heap();
    h.push(0, src);
    let goal = -1;
    while (h.size) {
      const i = h.pop();
      const x = i % W;
      const y = (i / W) | 0;
      if (y === 0) {
        goal = i;
        break;
      }
      for (let k = 0; k < 4; k++) {
        const nx = x + DX[k];
        const ny = y + DY[k];
        if (nx < 0 || ny < 0 || nx >= W || ny >= s.H || ny > p.maxRow) continue;
        const j = ny * W + nx;
        let t = s.tiles[j];
        if (t === T.BEDROCK) continue;
        const f = fallAt.get(j);
        let ticks = cds[k];
        if (t === T.WATER && f && f.t <= tim[i] + cds[k] + 2) t = f.tile;
        let c = cds[k] * drainAt(ny, w);
        if (t !== T.WATER) {
          const hits = Math.max(1, Math.ceil(hardOf(t) / p.pick) - (s.tiles[j] === t ? s.dmg[j] : 0));
          c += hits * digO2At(y, w);
          ticks += hits * TUNE.digCd;
          if (f && s.tiles[j] === T.WATER) ticks = Math.max(ticks, f.t + hits * TUNE.digCd);
        }
        const nd = cost[i] + c;
        if (nd < cost[j]) {
          cost[j] = nd;
          tim[j] = tim[i] + ticks;
          prev[j] = i;
          h.push(nd, j);
        }
      }
    }
    if (goal < 0) return null;
    this.awareCost = cost[goal] * (s.storm.phase === 'storm' ? TUNE.stormDrain : 1);
    let j = goal;
    while (prev[j] !== src && prev[j] >= 0) j = prev[j];
    const fx = j % W;
    const fy = (j / W) | 0;
    const dir = (fx > p.x ? 1 : fx < p.x ? 3 : fy > p.y ? 2 : 0) as Dir;
    if (s.tiles[j] !== T.WATER) return { type: 'dig', dir };
    const f = fallAt.get(j);
    if (f && f.t <= cds[dir] + 2) return { type: 'wait' };
    return { type: 'move', dir };
  }

  /** 今の位置から各マスへ入る酸素と時間（岩は崩す手間込み、水圧の鍵より深くへは行かない） */
  private dijkstra(s: GameState): void {
    const N = s.tiles.length;
    if (this.dist.length !== N) {
      this.dist = new Float64Array(N);
      this.tdist = new Float64Array(N);
      this.back = new Float64Array(N);
      this.prev = new Int32Array(N);
    }
    const p = s.player;
    const W = s.W;
    this.dist.fill(Infinity);
    this.prev.fill(-1);
    const src = p.y * W + p.x;
    this.dist[src] = 0;
    this.tdist[src] = 0;
    this.back[src] = 0;
    const h = new Heap();
    h.push(0, src);
    const w = effW(p.bagW, s.upgrades.bag);
    const cds = [swimCdOf(w, 0), swimCdOf(w, 1), swimCdOf(w, 2), swimCdOf(w, 3)];
    const sm = s.storm.phase === 'storm' ? TUNE.stormDrain : 1;
    while (h.size) {
      const i = h.pop();
      const di = this.dist[i];
      const x = i % W;
      const y = (i / W) | 0;
      for (let k = 0; k < 4; k++) {
        const nx = x + DX[k];
        const ny = y + DY[k];
        // 水面（0 行）を通ると浮上して潜りが終わるので、行きの道には使わない
        if (nx < 0 || ny < 1 || nx >= W || ny >= s.H || ny > p.maxRow) continue;
        const j = ny * W + nx;
        const t = s.tiles[j];
        if (t === T.BEDROCK) continue;
        let c = cds[k] * drainAt(ny, w) * sm;
        let tt = cds[k];
        if (t !== T.WATER) {
          const hits = Math.max(1, Math.ceil(hardOf(t) / p.pick) - s.dmg[j]);
          c += hits * digO2At(y, w);
          tt += hits * TUNE.digCd;
        }
        const nd = di + c;
        if (nd < this.dist[j]) {
          this.dist[j] = nd;
          this.tdist[j] = this.tdist[i] + tt;
          this.back[j] = this.back[i] + cds[(k + 2) % 4] * drainAt(y, w) * sm;
          this.prev[j] = i;
          h.push(nd, j);
        }
      }
    }
  }

  private shop(s: GameState): Action {
    for (const id of this.cfg.upgrades) {
      if (!s.offers.includes(id) || s.bought.includes(id)) continue;
      if (s.money - priceOf(s.upgrades[id]) >= this.cfg.reserve && s.upgrades[id] < UPGRADES[id].max) return { type: 'buy', id };
    }
    return { type: 'skip' };
  }
}

// ─────────────── 1ラン ───────────────

export interface RunResult {
  name: string;
  seed: number;
  score: number;
  earned: number;
  blackouts: number;
  deepest: number;
  upgrades: Record<string, number>;
  dives: DiveResult[];
  storms: StormResult[];
  ticks: number;
  stormLost: number;
  wallSpend: number;
  repairSpend: number;
  upSpend: number;
  breachTicks: number;
  reasons: string[];
  hut: [number, number, number];
  /** 時間の内訳（tick）: 潜る・小屋で待つだけ・小屋で重ねる/直す（嵐の前）・嵐の中の小屋 */
  time: { dive: number; idle: number; work: number; storm: number };
  /** 日ごとの売上 */
  dayEarn: number[];
  /** 嵐の間に水面の下で待たされた tick */
  locked: number;
}

export function runOne(cfg: BotCfg, seed: number, maxTicks = 40000): RunResult {
  const g = new Game(seed);
  const bot = new Bot(cfg, seed);
  let n = 0;
  const time = { dive: 0, idle: 0, work: 0, storm: 0 };
  let lockedT = 0;
  while (!g.over && n < maxTicks) {
    const st = g.peek();
    const a = bot.decide(st);
    if (st.phase === 'dive') {
      time.dive++;
      if (st.storm.phase === 'storm') lockedT++;
    } else if (st.phase === 'base') {
      if (st.storm.phase === 'storm') time.storm++;
      else if (a.type === 'wait' && st.player.cd <= 0) time.idle++;
      else time.work++;
    }
    g.step(a);
    n++;
  }
  bot.flush();
  const s = g.peek();
  const m = s.metrics;
  return {
    name: cfg.name,
    seed,
    score: scoreOf(s),
    earned: m.earned,
    blackouts: m.blackouts,
    deepest: m.deepest,
    upgrades: { ...s.upgrades },
    dives: s.results,
    storms: s.storms,
    ticks: s.tick,
    stormLost: Math.round(m.stormLost),
    wallSpend: m.wallSpend,
    repairSpend: m.repairSpend,
    upSpend: m.upSpend,
    breachTicks: m.breachTicks,
    reasons: bot.log.reasons,
    hut: [s.hut.W.length, s.hut.E.length, s.hut.R.length],
    time,
    dayEarn: Array.from({ length: s.days }, (_, d) => s.results.filter((r) => r.day === d).reduce((a, r) => a + Math.max(0, r.earned), 0)),
    locked: lockedT,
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
  const up: Record<string, number> = {};
  for (const r of rs) for (const [k, v] of Object.entries(r.upgrades)) up[k] = (up[k] ?? 0) + v;
  const reasons: Record<string, number> = {};
  for (const r of rs) for (const x of r.reasons) reasons[x] = (reasons[x] ?? 0) + 1;
  const storms = rs.flatMap((r) => r.storms);
  return {
    name,
    runs: rs.length,
    score: r2(mean(rs.map((r) => r.score))),
    scoreSe: r2(se(rs.map((r) => r.score))),
    earned: r2(mean(rs.map((r) => r.earned))),
    stormLost: r2(mean(rs.map((r) => r.stormLost))),
    wallSpend: r2(mean(rs.map((r) => r.wallSpend))),
    repairSpend: r2(mean(rs.map((r) => r.repairSpend))),
    upSpend: r2(mean(rs.map((r) => r.upSpend))),
    blackouts: r2(mean(rs.map((r) => r.blackouts))),
    dives: r2(mean(rs.map((r) => r.dives.length))),
    deepest: r2(mean(rs.map((r) => r.deepest))),
    breached: r2(mean(storms.map((x) => (x.breachTicks > 0 ? 1 : 0)))),
    late: r2(mean(storms.map((x) => (x.home ? 0 : 1)))),
    windward: r2(mean(storms.map((x) => x.windward))),
    idle: r2(mean(rs.map((r) => r.time.idle / Math.max(1, r.time.dive + r.time.idle + r.time.work + r.time.storm)))),
    dayEarn: [0, 1, 2].map((d) => r2(mean(rs.map((r) => r.dayEarn[d] ?? 0)))),
    breachDay: [0, 1, 2].map((d) => r2(mean(storms.filter((x) => x.day === d).map((x) => (x.breachTicks > 0 ? 1 : 0))))),
    upgrades: up,
    reasons,
  };
}

// ─────────────── CLI ───────────────

if (typeof process !== 'undefined' && process.argv && /simulate/.test(process.argv[1] ?? '')) {
  const args = process.argv.slice(2);
  const get = (k: string) => {
    const i = args.indexOf(k);
    return i >= 0 ? args[i + 1] : undefined;
  };
  applyPreset(get('--preset') ?? null);
  for (const kv of (get('--tune') ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    if (!(k in TUNE)) throw new Error(`unknown tune ${k}`);
    (TUNE as Record<string, number>)[k] = Number(v);
  }
  const over: Record<string, unknown> = {};
  for (const kv of (get('--bot') ?? '').split(',').filter(Boolean)) {
    const [k, v] = kv.split('=');
    over[k] = k === 'upgrades' ? v.split('+').filter(Boolean) : v === 'true' ? true : v === 'false' ? false : isNaN(Number(v)) ? v : Number(v);
  }
  const [a, b] = (get('--seeds') ?? '1-10').split('-').map(Number);
  const names = (get('--strategies') ?? PERSONAS.map((p) => p.name).join(',')).split(',');
  const runs = args.includes('--runs');
  const out: unknown[] = [];
  const t0 = Date.now();
  for (const n of names) {
    const b0 = PERSONAS.find((p) => p.name === n);
    if (!b0) throw new Error(`unknown strategy ${n}`);
    const cfg = { ...b0, ...over } as BotCfg;
    const rs: RunResult[] = [];
    for (let sd = a; sd <= (b ?? a); sd++) rs.push(runOne(cfg, sd));
    out.push(runs ? { name: n, runs: rs } : summarize(n, rs));
  }
  console.log(JSON.stringify({ version: VERSION, tune: TUNE, ms: Date.now() - t0, results: out }, null, runs ? 0 : 1));
}
