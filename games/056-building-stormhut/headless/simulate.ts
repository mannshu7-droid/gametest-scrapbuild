/**
 * 056-building-stormhut のヘッドレス検証。ボットの型ごとに N シード×5回の降下を回し、指標を JSON で出す。
 *
 *   npm run simulate                                         # 既定: 全型×10シード
 *   npm run simulate -- --seeds 1-80 --strategies hint,noread --tune omni=1
 *   npm run simulate -- --seeds 1-80 --runs                  # 1ランずつの結果
 *
 * ブラウザでも同じボットを動かせるように、CLI 部分は typeof process で守る（docs/ai-interface.md）。
 */
import { Game, TUNE, VERSION, UPGRADES, applyPreset, repairTargetOf } from '../src/core/game';
import { mulberry32 } from '../src/core/rng';
import { T, MAT, DX, DY, type Action, type Dir, type GameState, type UpgradeId, type ExpResult } from '../src/core/types';

export interface BotCfg {
  name: string;
  plan: string;
  /** 'dir' 予告の向きを読む / 'none' 向きを読まない（4方を同じだけ固める＝読みの対照） / 'guess' でたらめな向きを当てにする */
  read: 'dir' | 'none' | 'guess';
  /** 壁の厚みの余裕（必要な HP × safety） */
  safety: number;
  /** 強さが分からない時、目安の上振れをどれだけ見込むか（0 目安どおり〜1 一番強い時） */
  pess: number;
  /** 時刻の窓のどこを当てにするか（0 一番早い〜1 一番遅い） */
  late: number;
  /** 結晶: 'first' 材料と結晶を先に・建てるのは後 / 'after' 外の壁を建ててから / 'none' 拾わない */
  greed: 'first' | 'after' | 'none';
  /** 嵐の何 tick 前までに部屋を閉じるか */
  margin: number;
  /** 直す用に余分に持つ材料 */
  reserve: number;
  /** 大岩を風よけに使う場所選び */
  useBoulders: boolean;
  /** 建てない（対照） */
  nohut?: boolean;
  /** 嵐の中で手を動かさない（対照） */
  still?: boolean;
  /** 強化の優先順（無ければ買わない） */
  upgrades: UpgradeId[];
  /** v2: 回る先が分からない時、左右の候補をどれだけ前もって固めるか（0 固めない〜1 両方とも回る先として固める） */
  hedge?: number;
  /** v2: 回る先が分からない時に、嵐の中で直す用に余分に持ち込む材料 */
  veerRes?: number;
  /** v3: 迎えの候補への近さの重み（既定 1） */
  pickK?: number;
  /** v3: 閉じた後に扉を開けて結晶を取りに出ない（既定は出る） */
  reopen?: boolean;
  /** v3: 閉じた後〜嵐の前に、余りの材料で風上の内の壁を補強しない（対照） */
  noPre?: boolean;
}

export const PERSONAS: BotCfg[] = [
  { name: 'p01', hedge: 0, veerRes: 4, plan: '結晶を先に欲張り、予告の向きだけ大岩と石で固めてギリギリに閉じる', read: 'dir', safety: 1.05, pess: 0.2, late: 0.5, greed: 'first', margin: 30, reserve: 1, useBoulders: true, upgrades: ['lens', 'axe', 'baro', 'frame', 'kit', 'cloak', 'pack'] },
  { name: 'p02', hedge: 0.6, veerRes: 6, plan: '先に厚い小屋を建て、余裕を持って閉じる。結晶は小屋の近くだけ', read: 'dir', safety: 1.3, pess: 1, late: 0, greed: 'after', margin: 200, reserve: 6, useBoulders: true, upgrades: ['frame', 'cloak', 'kit', 'pack', 'baro', 'axe', 'lens'] },
  { name: 'hint', hedge: 0.35, veerRes: 6, plan: 'おすすめ: 予告の向きを読み、大岩を背に建ててから結晶へ', read: 'dir', safety: 1.15, pess: 0.6, late: 0.2, greed: 'after', margin: 80, reserve: 3, useBoulders: true, upgrades: ['frame', 'axe', 'baro', 'lens', 'cloak', 'kit', 'pack'] },
  { name: 'noread', hedge: 0.35, veerRes: 6, plan: 'hint と同じだが予告の向きを読まない（4方を同じだけ固める＝読みの対照）', read: 'none', safety: 1.15, pess: 0.6, late: 0.2, greed: 'after', margin: 80, reserve: 3, useBoulders: true, upgrades: ['frame', 'axe', 'baro', 'lens', 'cloak', 'kit', 'pack'] },
  { name: 'noboulder', hedge: 0.35, veerRes: 6, plan: 'hint と同じだが大岩を使わず発着場の近くに建てる（風よけの対照）', read: 'dir', safety: 1.15, pess: 0.6, late: 0.2, greed: 'after', margin: 80, reserve: 3, useBoulders: false, upgrades: ['frame', 'axe', 'baro', 'lens', 'cloak', 'kit', 'pack'] },
  { name: 'noup', hedge: 0.35, veerRes: 6, plan: 'hint と同じだが強化を買わない（持ち帰りの対照）', read: 'dir', safety: 1.15, pess: 0.6, late: 0.2, greed: 'after', margin: 80, reserve: 3, useBoulders: true, upgrades: [] },
  { name: 'random', hedge: 0.35, veerRes: 6, plan: 'でたらめな向きを当てにして固める・強化もでたらめ', read: 'guess', safety: 1.15, pess: 0.6, late: 0.2, greed: 'after', margin: 80, reserve: 2, useBoulders: true, upgrades: ['axe', 'frame', 'pack', 'baro', 'cloak', 'lens', 'kit'] },
  { name: 'still', plan: 'hint と同じだが嵐の中で手を動かさない（直す・建て直すの値打ちの対照）', read: 'dir', safety: 1.15, pess: 0.6, late: 0.2, greed: 'after', margin: 80, reserve: 3, useBoulders: true, hedge: 0.35, veerRes: 6, still: true, upgrades: ['frame', 'axe', 'baro', 'lens', 'cloak', 'kit', 'pack'] },
  { name: 'hedge', plan: 'hint と同じだが回る先の候補を両方とも前もって固める（嵐の中で直さずに済ませる説）', read: 'dir', safety: 1.15, pess: 0.6, late: 0.2, greed: 'after', margin: 80, reserve: 3, useBoulders: true, hedge: 1, veerRes: 0, upgrades: ['frame', 'axe', 'baro', 'lens', 'cloak', 'kit', 'pack'] },
  { name: 'nohut', plan: '建てない（結晶だけ拾って嵐の中で待つ＝建築の値打ちの対照）', read: 'dir', safety: 1, pess: 0, late: 0.5, greed: 'first', margin: 0, reserve: 0, useBoulders: false, nohut: true, upgrades: ['lens', 'axe', 'cloak'] },
];

const walkable = (k: number) => k === T.GRASS || k === T.PAD;
const clearable = (k: number) => k === T.TREE || k === T.ROCK || k === T.CRYSTAL;

interface Plan {
  P: number;
  /** 建てる所 → 材料（1 木 / 2 石） */
  place: Map<number, 1 | 2>;
  inner: number[];
  wood: number;
  stone: number;
  cost: number;
}

export class Bot {
  plan: Plan | null = null;
  private expSeen = -1;
  private planned = false;
  private rng = mulberry32(1);
  private guessDir: Dir = 0;
  constructor(public cfg: BotCfg) {}

  // ─────────────── 道（幅優先） ───────────────

  /** 自分から歩いて行ける所の距離と1歩目 */
  private bfs(s: GameState, throughWalls = false): { dist: Int32Array; first: Int8Array } {
    // throughWalls: 壁と木・岩・結晶も通れる物として数える（壊す・切る）
    const W = s.W;
    const N = W * s.H;
    const dist = new Int32Array(N).fill(-1);
    const first = new Int8Array(N).fill(-1);
    const st = s.player.y * W + s.player.x;
    dist[st] = 0;
    const q = [st];
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      const x = i % W;
      const y = (i - x) / W;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d];
        const ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= W || ny >= s.H) continue;
        const j = ny * W + nx;
        if (dist[j] >= 0) continue;
        const k = s.kind[j];
        if (!(walkable(k) || (throughWalls && (k === T.WALL || clearable(k))))) continue;
        dist[j] = dist[i] + 1;
        first[j] = i === st ? d : first[i];
        q.push(j);
      }
    }
    return { dist, first };
  }

  /** 対象マス tgt の隣に立って向く手。着いていれば作業の向き、着いていなければ1歩、行けなければ null */
  private approach(s: GameState, b: { dist: Int32Array; first: Int8Array }, tgt: number, avoid?: Set<number>): { at: boolean; dir: Dir; d: number } | null {
    const W = s.W;
    const tx = tgt % W;
    const ty = (tgt - tx) / W;
    let best = -1;
    let bestD = 1e9;
    let bestDir: Dir = 0;
    for (let d = 0; d < 4; d++) {
      const nx = tx - DX[d];
      const ny = ty - DY[d];
      if (nx < 0 || ny < 0 || nx >= W || ny >= s.H) continue;
      const j = ny * W + nx;
      if (b.dist[j] < 0) continue;
      if (avoid && avoid.has(j) && !(nx === s.player.x && ny === s.player.y)) continue;
      if (b.dist[j] < bestD) {
        bestD = b.dist[j];
        best = j;
        bestDir = d as Dir;
      }
    }
    if (best < 0) return null;
    if (bestD === 0) return { at: true, dir: bestDir, d: 0 };
    return { at: false, dir: b.first[best] as Dir, d: bestD };
  }

  // ─────────────── 小屋の計画 ───────────────

  private winds(s: GameState): { d: number; t: number }[] {
    const st = s.storm;
    const L = TUNE.stormLen;
    if (this.cfg.read === 'none' || (this.cfg.read === 'dir' && !st.known)) return [0, 1, 2, 3].map((d) => ({ d, t: L * TUNE.noreadK }));
    if (this.cfg.read === 'guess') return [{ d: this.guessDir, t: L }];
    if (st.omni) return [0, 1, 2, 3].map((d) => ({ d, t: L * TUNE.omniK }));
    if (st.veer && (st.dir2 as number) < 0) {
      const h = this.cfg.hedge ?? 0;
      const d1 = st.dir1 as number;
      const out = [{ d: d1, t: L * 0.5 }];
      if (h > 0) out.push({ d: (d1 + 1) % 4, t: L * 0.5 * h }, { d: (d1 + 3) % 4, t: L * 0.5 * h });
      return out;
    }
    if (st.veer) return [{ d: st.dir1 as number, t: L * 0.5 }, { d: st.dir2 as number, t: L * 0.5 }];
    return [{ d: st.dir1 as number, t: L }];
  }

  private makePlan(s: GameState, P: number, stoneHp: number, stoneBudget: number): Plan | null {
    const W = s.W;
    const H = s.H;
    const px = P % W;
    const py = (P - px) / W;
    if (s.kind[P] !== T.GRASS) return null;
    const place = new Map<number, 1 | 2>();
    const inner: number[] = [];
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? -1 : y * W + x);
    for (let d = 0; d < 4; d++) {
      const q = at(px + DX[d], py + DY[d]);
      if (q < 0) return null;
      const k = s.kind[q];
      if (k === T.BOULDER || k === T.WALL) continue;
      if (k === T.PAD) return null;
      inner.push(q);
      place.set(q, 1);
    }
    const hpOf = (m: number) => (m === 2 ? stoneHp : TUNE.woodHp);
    const str = s.storm.strKnown ? s.storm.str : s.storm.str * (1 + TUNE.strJit * this.cfg.pess);
    let stone = 0;
    let penalty = 0;
    for (const w of this.winds(s)) {
      const need = (TUNE.wind * str * w.t + (w.t / 40) * TUNE.gust * str * 0.5) * this.cfg.safety;
      for (const q of inner) {
        const qx = q % W;
        const qy = (q - qx) / W;
        // 風上の隣が部屋（P）なら晒されない
        if (qx + DX[w.d] === px && qy + DY[w.d] === py) continue;
        let sum = hpOf(place.get(q) ?? 1);
        let cx = qx;
        let cy = qy;
        let depth = 0;
        while (sum < need && depth < 5) {
          cx += DX[w.d];
          cy += DY[w.d];
          const j = at(cx, cy);
          if (j < 0) {
            penalty += 400;
            break;
          }
          const k = s.kind[j];
          if (k === T.BOULDER || (k === T.WALL && s.mat[j] === 2)) {
            sum = Infinity;
            break;
          }
          if (k === T.PAD) {
            penalty += 400;
            break;
          }
          if (place.has(j)) {
            sum += hpOf(place.get(j)!);
          } else {
            const useStone = stone + 2 <= stoneBudget;
            place.set(j, useStone ? 2 : 1);
            if (useStone) stone += 2;
            sum += hpOf(useStone ? 2 : 1);
          }
          depth++;
        }
        if (sum < need) {
          // 内の壁も石に
          if (place.get(q) === 1 && stone + 2 <= stoneBudget) {
            place.set(q, 2);
            stone += 2;
            sum += stoneHp - TUNE.woodHp;
          }
          if (sum < need) penalty += (need - sum) * 0.5;
        }
      }
    }
    let wood = 0;
    stone = 0;
    let clears = 0;
    for (const [j, m] of place) {
      if (m === 1) wood += TUNE.wallCost;
      else stone += TUNE.wallCost;
      if (clearable(s.kind[j])) clears++;
    }
    return { P, place, inner, wood, stone, cost: wood * 5 + stone * 11 + clears * 8 + penalty };
  }

  private choosePlan(s: GameState): void {
    const W = s.W;
    const b = this.bfs(s);
    const p = s.player;
    const stoneHp = TUNE.stoneHp * (s.upgrades.includes('frame') ? 1.6 : 1);
    let rocks = 0;
    for (let i = 0; i < s.kind.length; i++) if (s.kind[i] === T.ROCK) rocks++;
    const budget = p.stone + Math.min(rocks, 10) * TUNE.yieldRock;
    let best: Plan | null = null;
    let bestScore = Infinity;
    const padI = s.pad.y * W + s.pad.x;
    for (let P = 0; P < s.kind.length; P++) {
      if (s.kind[P] !== T.GRASS || b.dist[P] < 0) continue;
      const x = P % W;
      const y = (P - x) / W;
      const dPad = Math.abs(x - s.pad.x) + Math.abs(y - s.pad.y);
      if (dPad < 2) continue;
      if (!this.cfg.useBoulders) {
        // 発着場のすぐそば（距離2〜3）だけ、大岩に触れない所
        if (dPad > 3) continue;
        let nearB = false;
        for (let d = 0; d < 4; d++) {
          for (let k = 1; k <= 3; k++) {
            const nx = x + DX[d] * k;
            const ny = y + DY[d] * k;
            if (nx >= 0 && ny >= 0 && nx < W && ny < s.H && s.kind[ny * W + nx] === T.BOULDER) nearB = true;
          }
        }
        if (nearB) continue;
      }
      const pl = this.makePlan(s, P, stoneHp, budget);
      if (!pl || pl.place.has(padI)) continue;
      // v3: 迎えの候補が出ていれば、候補への平均の近さで選ぶ（発着場の近さの代わり）
      const cands = s.pod.cands;
      const dPick = cands.length ? cands.reduce((a, c) => a + Math.abs(x - c.x) + Math.abs(y - c.y), 0) / cands.length : dPad;
      if (cands.length && pl.place.size && [...pl.place.keys()].some((j) => cands.some((c) => c.y * W + c.x === j))) continue;
      const score = pl.cost + b.dist[P] * 1.5 + dPick * (cands.length ? this.cfg.pickK ?? 1 : 1);
      if (score < bestScore) {
        bestScore = score;
        best = pl;
      }
    }
    this.plan = best;
  }

  // ─────────────── 決める ───────────────

  decide(s: GameState): Action {
    if (s.phase === 'camp') return this.camp(s);
    if (s.phase !== 'expedition') return { type: 'wait' };
    if (s.exp !== this.expSeen) {
      this.expSeen = s.exp;
      this.plan = null;
      this.planned = false;
      this.rng = mulberry32((s.seed * 131 + s.exp * 17 + 1) >>> 0);
      this.guessDir = Math.floor(this.rng() * 4) as Dir;
    }
    const p = s.player;
    if (p.busy > 0) return { type: 'wait' };
    const st = s.storm;
    const cfg = this.cfg;
    // 嵐が止んだ: 船へ
    if (s.pod.landed) return this.goPad(s);
    if (st.active) return this.inStorm(s);
    // 計画（予告が出たら。読まない型は予告の時刻に）
    // v3: 読む型は予告を待つ（1回目は予告が遅い）。予告なしの対照だけ TUNE.forecastAt で見切って計画する
    // 読まない・でたらめの型も計画する時刻は同じ（対照は「向きを使うか」の1つだけ違う）
    const planTime = st.known || (TUNE.noForecast ? s.et >= TUNE.forecastAt : false);
    if (!cfg.nohut && planTime && !this.planned) {
      this.planned = true;
      this.choosePlan(s);
    }
    const start = st.start >= 0 ? st.start : st.known ? st.startMin + (st.startMax - st.startMin) * this.cfg.late : TUNE.stormAt;
    const b = this.bfs(s);
    const speed = s.upgrades.includes('axe') ? 1.6 : 1;
    if (cfg.nohut) {
      const c = this.nearestRes(s, b, [T.CRYSTAL], (t) => s.et + t < start + TUNE.stormLen);
      return c ?? { type: 'wait' };
    }
    if (!this.plan) {
      // 予告の前: 材料を少し、あとは近くの結晶
      if (cfg.greed === 'first') {
        const c = this.nearestRes(s, b, [T.CRYSTAL], () => true);
        if (c) return c;
      }
      if (p.stone < 6) {
        const r = this.nearestRes(s, b, [T.ROCK], () => true);
        if (r) return r;
      }
      if (p.wood < 8) {
        const r = this.nearestRes(s, b, [T.TREE], () => true);
        if (r) return r;
      }
      const c = this.nearestRes(s, b, [T.CRYSTAL], (t) => t < 120);
      return c ?? { type: 'wait' };
    }
    const pl = this.plan;
    // 残りの手間の見積もり
    const todo = [...pl.place.keys()].filter((j) => s.kind[j] !== T.WALL);
    const buildLeft = todo.length * (TUNE.buildTicks + 6) + todo.filter((j) => clearable(s.kind[j])).length * 14;
    const distP = b.dist[pl.P] >= 0 ? b.dist[pl.P] : 10;
    const needW = [...pl.place].filter(([j, m]) => m === 1 && s.kind[j] !== T.WALL).length * TUNE.wallCost;
    const needS = [...pl.place].filter(([j, m]) => m === 2 && s.kind[j] !== T.WALL).length * TUNE.wallCost;
    const res = cfg.reserve + (cfg.read === 'dir' && st.known && st.veer && (st.dir2 as number) < 0 ? cfg.veerRes ?? 0 : 0);
    const reserveW = Math.ceil(res / 2);
    const reserveS = res - reserveW;
    const lackS = Math.max(0, needS + reserveS - p.stone);
    const lackW = Math.max(0, needW + reserveW - p.wood + Math.max(0, lackS - this.rocksLeft(s) * TUNE.yieldRock));
    // 急ぎの判定は「建てるのに足りない分」だけで見る（直す用の余りは急ぎでなければ集める）
    const lackS0 = Math.max(0, needS - p.stone);
    const lackW0 = Math.max(0, needW - p.wood + Math.max(0, lackS0 - this.rocksLeft(s) * TUNE.yieldRock));
    const gatherLeft = (lackS0 / TUNE.yieldRock) * (TUNE.workRock / speed + 12) + (lackW0 / TUNE.yieldTree) * (TUNE.workTree / speed + 8);
    const resLeft = ((lackS - lackS0) / TUNE.yieldRock) * (TUNE.workRock / speed + 12) + ((lackW - lackW0) / TUNE.yieldTree) * (TUNE.workTree / speed + 8);
    const slack = start - s.et - buildLeft - gatherLeft - distP * 2 - cfg.margin;
    void resLeft;
    const urgent = slack <= 0;
    // 結晶（欲張る型は材料より先に）
    const crystalOk = (t: number) => t + (TUNE.workCrystal / speed) * (s.upgrades.includes('lens') ? 0.8 : 1) + 30 < slack;
    if (!urgent && cfg.greed === 'first') {
      const c = this.nearestRes(s, b, [T.CRYSTAL], crystalOk);
      if (c) return c;
    }
    // 材料
    if (!urgent || p.stone + p.wood < 8) {
      if (lackS > 0 && this.rocksLeft(s) > 0) {
        const r = this.nearestRes(s, b, [T.ROCK], () => true);
        if (r) return r;
      }
      if (lackW > 0) {
        const r = this.nearestRes(s, b, [T.TREE], () => true);
        if (r) return r;
      }
    }
    // 外の壁（遠い順に。邪魔な木や岩は先に片付ける）
    const P = pl.P;
    const innerSet = new Set(pl.inner);
    const outer = todo.filter((j) => !innerSet.has(j));
    const distFromP = (j: number) => Math.abs((j % s.W) - (P % s.W)) + Math.abs(Math.floor(j / s.W) - Math.floor(P / s.W));
    outer.sort((a, c) => distFromP(c) - distFromP(a));
    const avoid = new Set<number>(pl.place.keys());
    avoid.add(P);
    if (!urgent || slack > -40) {
      for (const j of outer) {
        const ap = this.approach(s, b, j, avoid) ?? this.approach(s, b, j);
        if (!ap) continue;
        const want = pl.place.get(j)!;
        const mat = this.pickMat(s, want);
        if (!mat && !clearable(s.kind[j])) continue;
        if (!ap.at) return { type: 'move', dir: ap.dir };
        if (clearable(s.kind[j])) return { type: 'work', dir: ap.dir };
        return { type: 'build', dir: ap.dir, mat: mat! };
      }
    }
    // 結晶（建ててから）
    if (!urgent && cfg.greed === 'after') {
      const c = this.nearestRes(s, b, [T.CRYSTAL], crystalOk);
      if (c) return c;
    }
    // 内側の邪魔物を片付けてから部屋に入って閉じる
    for (const j of pl.inner) {
      if (clearable(s.kind[j])) {
        const ap = this.approach(s, b, j);
        if (ap) return ap.at ? { type: 'work', dir: ap.dir } : { type: 'move', dir: ap.dir };
      }
    }
    if (p.y * s.W + p.x !== P) {
      if (b.dist[P] < 0) {
        // 入れない: 道を塞いでいる壁を壊す
        return this.digTo(s, P);
      }
      const ap = this.stepTo(s, b, P);
      return ap;
    }
    for (let d = 0; d < 4; d++) {
      const j = (p.y + DY[d]) * s.W + p.x + DX[d];
      if (s.kind[j] === T.GRASS && innerSet.has(j)) {
        const mat = this.pickMat(s, pl.place.get(j) ?? 1);
        if (mat) return { type: 'build', dir: d as Dir, mat };
      }
    }
    // v3: 閉じた後〜嵐の前に時間が余っていれば、扉（内の壁）を開けて近くの結晶を取りに出る（戻って閉じ直す）
    if (cfg.reopen !== false && TUNE.reopen) {
      const open = this.reopen(s, slack, speed);
      if (open) return open;
    }
    // v3: 閉じた後〜嵐の前: 直す用の余り（res）を超える材料で、風上（読めている向き）の内の壁を補強する
    if (TUNE.overMax > 1 && !cfg.noPre) {
      const pre = this.reinforce(s, res);
      if (pre) return pre;
    }
    return { type: 'wait' };
  }

  /**
   * 扉を開けて結晶へ: 壁を通れるとした道で一番近い結晶まで、往復＋掘る＋閉じ直すが余裕（slack）に収まるなら、
   * その道の1歩目の内の壁を壊す（材料が1つ戻る）。後は普段の流れ（結晶→部屋へ→内の壁を建てる）が続く
   */
  private reopen(s: GameState, slack: number, speed: number): Action | null {
    const st = s.storm;
    if (st.active || slack <= 0) return null;
    const b = this.bfs(s, true);
    let best = -1;
    let bestD = 1e9;
    for (let i = 0; i < s.kind.length; i++) {
      if (s.kind[i] !== T.CRYSTAL || b.dist[i] < 0) continue;
      if (b.dist[i] < bestD) {
        bestD = b.dist[i];
        best = i;
      }
    }
    if (best < 0) return null;
    const t = bestD * 2 * 2 + TUNE.workCrystal / speed + TUNE.buildTicks * 2 + 20 + TUNE.reopenPad;
    if (t > slack) return null;
    const d = b.first[best] as Dir;
    const j = (s.player.y + DY[d]) * s.W + s.player.x + DX[d];
    if (s.kind[j] !== T.WALL) return null;
    this.reopens++;
    return { type: 'dismantle', dir: d };
  }
  reopens = 0;

  /** 閉じた部屋の中から、これから風を受ける内の壁を補強する手（余り keep を残す） */
  private reinforce(s: GameState, keep: number): Action | null {
    const p = s.player;
    const st = s.storm;
    const threat: number[] = [];
    if (this.cfg.read === 'dir' && st.known && !st.omni) {
      threat.push(st.dir1 as number);
      if (st.veer && (st.dir2 as number) >= 0) threat.push(st.dir2 as number);
    } else if (this.cfg.read === 'guess') threat.push(this.guessDir);
    else threat.push(0, 1, 2, 3);
    const frame = s.upgrades.includes('frame');
    const add = TUNE.repairHp * (s.upgrades.includes('kit') ? 2 : 1);
    const out = outsideAirOf(s);
    let best = -1;
    let bestK = 1e9;
    for (let d = 0; d < 4; d++) {
      const j = repairTargetOf(s, d as Dir, frame);
      if (j < 0) continue;
      const max = (s.mat[j] === MAT.STONE ? TUNE.stoneHp * (frame ? 1.6 : 1) : TUNE.woodHp) * TUNE.overMax;
      if (s.hp[j] > max - add * 0.7) continue;
      const have = s.mat[j] === MAT.STONE ? p.stone : p.wood;
      if (p.stone + p.wood - 1 < keep || have <= 0) continue;
      // その壁の列の外側が風上の外の空気か
      let hit = false;
      for (const w of threat) {
        let x = p.x;
        let y = p.y;
        for (let k = 0; k < 6; k++) {
          x += DX[d];
          y += DY[d];
          if (x < 0 || y < 0 || x >= s.W || y >= s.H) break;
          const i = y * s.W + x;
          if (s.kind[i] !== T.WALL) break;
          const ox = x + DX[w];
          const oy = y + DY[w];
          if (ox < 0 || oy < 0 || ox >= s.W || oy >= s.H || (s.kind[oy * s.W + ox] !== T.WALL && s.kind[oy * s.W + ox] !== T.BOULDER && out[oy * s.W + ox])) hit = true;
        }
      }
      if (!hit) continue;
      const r = s.hp[j] / max;
      if (r < bestK) {
        bestK = r;
        best = d;
      }
    }
    return best >= 0 ? { type: 'repair', dir: best as Dir } : null;
  }

  private rocksLeft(s: GameState): number {
    let n = 0;
    for (const k of s.kind) if (k === T.ROCK) n++;
    return n;
  }

  private pickMat(s: GameState, want: number): 1 | 2 | null {
    const p = s.player;
    if (want === 2 && p.stone >= TUNE.wallCost) return 2;
    if (want === 1 && p.wood >= TUNE.wallCost) return 1;
    if (p.stone >= TUNE.wallCost) return 2;
    if (p.wood >= TUNE.wallCost) return 1;
    return null;
  }

  private stepTo(_s: GameState, b: { dist: Int32Array; first: Int8Array }, tgt: number): Action {
    if (b.dist[tgt] <= 0) return { type: 'wait' };
    return { type: 'move', dir: b.first[tgt] as Dir };
  }

  /** 壁を壊しながら tgt へ */
  private digTo(s: GameState, tgt: number): Action {
    const b = this.bfs(s, true);
    if (b.dist[tgt] < 0) return { type: 'wait' };
    const d = b.first[tgt] as Dir;
    const j = (s.player.y + DY[d]) * s.W + s.player.x + DX[d];
    if (s.kind[j] === T.WALL) return { type: 'dismantle', dir: d };
    if (clearable(s.kind[j])) return { type: 'work', dir: d };
    return { type: 'move', dir: d };
  }

  /** 一番近い資源へ（ok(往復の見積もり tick) が真の物だけ） */
  private nearestRes(s: GameState, b: { dist: Int32Array; first: Int8Array }, kinds: number[], ok: (t: number) => boolean): Action | null {
    const W = s.W;
    let best = -1;
    let bestD = 1e9;
    let bestAp: { at: boolean; dir: Dir; d: number } | null = null;
    const avoid = this.plan ? new Set<number>([...this.plan.place.keys(), this.plan.P]) : undefined;
    for (let i = 0; i < s.kind.length; i++) {
      if (!kinds.includes(s.kind[i])) continue;
      if (avoid && this.plan && this.plan.place.has(i) && s.kind[i] !== T.CRYSTAL) {
        // 計画の場所の木や岩は建てる時に片付ける
      }
      const ap = this.approach(s, b, i);
      if (!ap) continue;
      let back = 0;
      if (this.plan) {
        const P = this.plan.P;
        back = Math.abs((i % W) - (P % W)) + Math.abs(Math.floor(i / W) - Math.floor(P / W));
      }
      const t = ap.d * 2 + back * 2.4;
      if (!ok(t)) continue;
      if (ap.d < bestD) {
        bestD = ap.d;
        best = i;
        bestAp = ap;
      }
    }
    if (best < 0 || !bestAp) return null;
    return bestAp.at ? { type: 'work', dir: bestAp.dir } : { type: 'move', dir: bestAp.dir };
  }

  private inStorm(s: GameState): Action {
    const p = s.player;
    const pl = this.plan;
    if (!pl) return { type: 'wait' };
    const here = p.y * s.W + p.x;
    if (here !== pl.P) {
      // 部屋の外で嵐: 部屋へ急ぐ
      const b = this.bfs(s);
      if (b.dist[pl.P] > 0) return this.stepTo(s, b, pl.P);
      if (b.dist[pl.P] < 0) return this.digTo(s, pl.P);
    }
    if (this.cfg.still) return { type: 'wait' };
    // 割れた内の壁を建て直す → 風を受けている（これから受ける）内の壁を直す → 一番弱い内の壁を直す
    const st = s.storm;
    const threat = new Set<number>();
    if (st.cur >= 0) threat.add(st.cur as number);
    if (st.veer && (st.dir2 as number) >= 0) threat.add(st.dir2 as number);
    const out = outsideAirOf(s);
    const frame = s.upgrades.includes('frame');
    const kitAdd = TUNE.repairHp * (s.upgrades.includes('kit') ? 2 : 1);
    const isOut = (x: number, y: number) => x < 0 || y < 0 || x >= s.W || y >= s.H || (s.kind[y * s.W + x] !== T.WALL && s.kind[y * s.W + x] !== T.BOULDER && out[y * s.W + x] === 1);
    let hot = -1;
    let hotK = 2;
    for (let d = 0; d < 4; d++) {
      const j = repairTargetOf(s, d as Dir, frame);
      if (j < 0) continue;
      const jx = j % s.W;
      const jy = (j - jx) / s.W;
      const max = s.mat[j] === MAT.STONE ? TUNE.stoneHp * (frame ? 1.6 : 1) : TUNE.woodHp;
      const have = s.mat[j] === MAT.STONE ? p.stone : p.wood;
      if (have <= 0 || s.hp[j] > max * TUNE.overMax - kitAdd * 0.7) continue;
      // その列のどれかが風（今・これから）を受けているか
      let exposed = false;
      for (const w of threat) {
        let x = p.x;
        let y = p.y;
        for (let k = 0; k < Math.max(1, TUNE.lineRepair); k++) {
          x += DX[d];
          y += DY[d];
          if (x < 0 || y < 0 || x >= s.W || y >= s.H || s.kind[y * s.W + x] !== T.WALL) break;
          if (isOut(x + DX[w], y + DY[w])) exposed = true;
        }
      }
      void jy;
      if (!exposed) continue;
      const r = s.hp[j] / max;
      if (r < hotK) {
        hotK = r;
        hot = d;
      }
    }
    let worst = -1;
    let worstK = 0.5;
    for (let d = 0; d < 4; d++) {
      const nx = p.x + DX[d];
      const ny = p.y + DY[d];
      const j = ny * s.W + nx;
      const k = s.kind[j];
      if (k === T.GRASS) {
        const mat = this.pickMat(s, 2);
        if (mat) return { type: 'build', dir: d as Dir, mat };
      }
      if (k === T.WALL) {
        const max = s.mat[j] === MAT.STONE ? TUNE.stoneHp * (s.upgrades.includes('frame') ? 1.6 : 1) : TUNE.woodHp;
        const r = s.hp[j] / max;
        const have = s.mat[j] === MAT.STONE ? p.stone : p.wood;
        if (r < worstK && have > 0) {
          worstK = r;
          worst = d;
        }
      }
    }
    if (hot >= 0) return { type: 'repair', dir: hot as Dir };
    if (worst >= 0) return { type: 'repair', dir: worst as Dir };
    return { type: 'wait' };
  }

  /** 迎えの船へ（v3: 船は端の候補に降りる。壁は壊し、木や岩は切って通る） */
  private goPad(s: GameState): Action {
    const padI = s.pod.y * s.W + s.pod.x;
    const b = this.bfs(s);
    if (b.dist[padI] > 0) return this.stepTo(s, b, padI);
    return this.digTo(s, padI);
  }

  private camp(s: GameState): Action {
    if (TUNE.noUpgrades) return { type: 'skip' };
    let order = this.cfg.upgrades;
    if (this.cfg.read === 'guess') {
      const r = mulberry32((s.seed * 53 + s.exp) >>> 0);
      order = [...order].sort(() => r() - 0.5);
    }
    for (const id of order) {
      if (s.offers.includes(id) && UPGRADES[id].cost <= s.bank) return { type: 'upgrade', id };
    }
    return { type: 'skip' };
  }
}

/** 外の空気（ゲームの判定と同じ: 地図の縁から壁と大岩を通らずにつながるマス） */
export function outsideAirOf(s: GameState): Uint8Array {
  const W = s.W;
  const H = s.H;
  const o = new Uint8Array(W * H);
  const solid = (k: number) => k === T.WALL || k === T.BOULDER;
  const q: number[] = [];
  const seed = (i: number) => {
    if (!o[i] && !solid(s.kind[i])) {
      o[i] = 1;
      q.push(i);
    }
  };
  for (let x = 0; x < W; x++) (seed(x), seed((H - 1) * W + x));
  for (let y = 0; y < H; y++) (seed(y * W), seed(y * W + W - 1));
  for (let h = 0; h < q.length; h++) {
    const i = q[h];
    const x = i % W;
    const y = (i - x) / W;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d];
      const ny = y + DY[d];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      seed(ny * W + nx);
    }
  }
  return o;
}

// ─────────────── 1ラン ───────────────

export interface RunResult {
  name: string;
  seed: number;
  survived: number;
  flags: boolean[];
  bankTotal: number;
  upgrades: string[];
  exps: ExpResult[];
  ticks: number;
}

export function runOne(cfg: BotCfg, seed: number, maxTicks = 20000): RunResult {
  const g = new Game(seed);
  const bot = new Bot(cfg);
  let n = 0;
  while (!g.over && n < maxTicks) {
    g.step(bot.decide(g.peek()));
    n++;
  }
  const s = g.peek();
  return {
    name: cfg.name,
    seed,
    survived: s.metrics.survived,
    flags: s.metrics.survivedFlags,
    bankTotal: s.metrics.bankTotal,
    upgrades: [...s.upgrades],
    exps: s.results,
    ticks: s.tick,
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
  const per = [0, 1, 2, 3, 4].map((e) => {
    const xs = rs.map((r) => r.exps[e]).filter(Boolean);
    const surv = xs.map((x) => (x.survived ? 1 : 0));
    const tt = (k: keyof ExpResult['t']) => mean(xs.map((x) => x.t[k]));
    const tot = tt('gather') + tt('crystal') + tt('build') + tt('walk') + tt('idle');
    return {
      exp: e + 1,
      surv: r2(mean(surv)),
      se: r2(se(surv)),
      hp: xs.filter((x) => x.cause === 'hp').length,
      strand: xs.filter((x) => x.cause === 'strand').length,
      crystals: r2(mean(xs.map((x) => x.crystals))),
      built: r2(mean(xs.map((x) => x.wallsBuilt))),
      broken: r2(mean(xs.map((x) => x.wallsBroken))),
      repairs: r2(mean(xs.map((x) => x.repairs))),
      stormBusy: r2(mean(xs.map((x) => x.stormBusy))),
      stormRepairs: r2(mean(xs.map((x) => x.stormRepairs))),
      stormRebuilds: r2(mean(xs.map((x) => x.stormRebuilds))),
      margin: r2(mean(xs.map((x) => x.margin))),
      exposed: r2(mean(xs.map((x) => x.exposedTicks))),
      minHp: r2(mean(xs.map((x) => x.minHp))),
      buildShare: r2(tot ? tt('build') / tot : 0),
      gatherShare: r2(tot ? tt('gather') / tot : 0),
      crystalShare: r2(tot ? tt('crystal') / tot : 0),
      walkShare: r2(tot ? tt('walk') / tot : 0),
    };
  });
  const up: Record<string, number> = {};
  for (const r of rs) for (const u of r.upgrades) up[u] = (up[u] ?? 0) + 1;
  return {
    name,
    runs: rs.length,
    survivedMean: r2(mean(rs.map((r) => r.survived))),
    allFive: r2(mean(rs.map((r) => (r.survived === 5 ? 1 : 0)))),
    bankTotal: r2(mean(rs.map((r) => r.bankTotal))),
    upgrades: r2(mean(rs.map((r) => r.upgrades.length))),
    upgradeCounts: up,
    per,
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
  const [a, b] = (get('--seeds') ?? '1-10').split('-').map(Number);
  const names = (get('--strategies') ?? PERSONAS.map((p) => p.name).join(',')).split(',');
  const runs = args.includes('--runs');
  const out: unknown[] = [];
  const t0 = Date.now();
  for (const n of names) {
    const cfg = PERSONAS.find((p) => p.name === n);
    if (!cfg) throw new Error(`unknown strategy ${n}`);
    const rs: RunResult[] = [];
    for (let sd = a; sd <= (b ?? a); sd++) rs.push(runOne(cfg, sd));
    out.push(runs ? { name: n, runs: rs.map((r) => ({ seed: r.seed, flags: r.flags, bank: r.bankTotal, upgrades: r.upgrades, exps: r.exps })) } : summarize(n, rs));
  }
  console.log(JSON.stringify({ version: VERSION, tune: TUNE, ms: Date.now() - t0, results: out }, null, runs ? 0 : 1));
}
