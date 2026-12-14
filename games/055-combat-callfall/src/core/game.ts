/**
 * 055-combat-callfall のロジック（純TS、描画なし）。
 * 「持ち込み4枠の支援を呼び、遅れて落ちる着弾点へ群れを誘い込んで、巣を3つ壊して脱出する」。
 * 参考（geme-list）: Helldivers_2/詳細設計.md §3.1 ストラタジェム（遅延着弾・冷却は着弾から）・§3.3 増援・§3.4 ミッションと脱出・§3.6 AP/AV。
 * 誤射・協力は入れない（シングルプレイ）。
 */
import { mulberry32, type Rng } from './rng';
import {
  STRAT_IDS,
  type Action,
  type Call,
  type Enemy,
  type EnemyKind,
  type GameState,
  type Metrics,
  type StratId,
  type StratInfo,
} from './types';

export const VERSION = '0.3.0';

/** 調整用の値（simulate の --tune k=v、ページの ?tune=k=v で変えられる） */
export const TUNE = {
  /** 着弾までの遅れの倍率（対照: 0＝呼んだ瞬間に落ちる） */
  delayMul: 1,
  /** 締め切り（秒）。v0.3.0 で 330→240（ボットの詰まりを除くと時間切れがほぼ無かった） */
  deadlineSec: 240,
  /** 脱出艇が来るまで（秒） */
  extractSec: 60,
  playerHp: 100,
  /** 歩く速さ（マス/tick） */
  playerSpeed: 0.3,
  lives: 3,
  gunDmg: 7,
  gunRange: 5.5,
  gunEvery: 3,
  throwRange: 7,
  nestHp: 800,
  /** 巣穴の最初の時刻（秒）と間隔（秒）・大きさ */
  breachFirst: 45,
  breachEvery: 40,
  breachBase: 10,
  breachPerMin: 2,
  /** 見回りの間隔（秒） */
  patrolEvery: 28,
  enemyCap: 150,
  /** 敵の強さの倍率（HP）。v0.3.0 で 1→1.3 */
  hpMul: 1.3,
  /** 1分ごとの HP の伸び */
  hpPerMin: 0.06,
  /** 自分の爆撃に巻き込まれて転ぶ長さ（tick、対照 0） */
  stunTicks: 15,
  /** 自然回復（HP/tick、5秒被弾しなければ） */
  regen: 0.1,
  /** v0.2.0: 巣の悲鳴＝巣に初めて当てると、大きな群れが自分に向かって湧く（0 で無し） */
  screamBase: 16,
  screamPerMin: 2,
  /** 悲鳴の群れが湧く距離（自分から） */
  screamDist: 8,
  /** 悲鳴の群れが生きている間、巣は殻を閉じる（受けるダメージの倍率） */
  screamShell: 0.25,
  /** 砲撃の半径・冷却（秒） */
  orbitalR: 3.0,
  orbitalCd: 12,
  /** 機銃座の寿命（秒）・射程 */
  sentryLife: 15,
  sentryR: 5,
  /** 脱出を待つ間の群れ（間隔 tick・上乗せの数） */
  extractWaveEvery: 150,
  extractWaveAdd: 10,
  /** 空爆の列の向き: 1＝投げた向きに直角（横切る列。群れの通り道を読んで置く）/ 0＝投げた向き（v0.1.0） */
  eagleCross: 1,
  /** v0.3.0: 焼夷の炎の中の虫の足の倍率（1＝v0.2.0 まで、遅くならない） */
  fireSlow: 0.5,
  /** v0.3.0: 殻が割れた直後（悲鳴の群れを溶かした褒美）の長さ（秒）と、その間のダメージ倍率 */
  crackSec: 10,
  crackMul: 2,
  /** v0.3.0: 砲撃1発で10体以上を倒すと、冷却をこれだけ縮める（秒、読みの褒美） */
  orbitalRefund: 8,
};

export function applyPreset(name: string | null | undefined): void {
  if (!name) return;
  if (name === 'v2') {
    // v0.2.0 の再現（ボットも v0.2.0 に戻すには simulate の --bot path=0,swarmLine=0）
    Object.assign(TUNE, { fireSlow: 1, crackSec: 0, crackMul: 1, orbitalRefund: 0, deadlineSec: 330, hpMul: 1 });
  }
  if (name === 'v1') {
    // v0.1.0 の再現（悲鳴なし・砲撃 2.6/22秒・機銃座 25秒/6.5・脱出の群れ 13秒ごと+4）
    Object.assign(TUNE, { fireSlow: 1, crackSec: 0, crackMul: 1, orbitalRefund: 0, hpMul: 1, deadlineSec: 420, screamBase: 0, screamPerMin: 0, screamShell: 1, orbitalR: 2.6, orbitalCd: 22, sentryLife: 25, sentryR: 6.5, extractWaveEvery: 130, extractWaveAdd: 4, eagleCross: 0 });
  }
}

const W = 40;
const H = 30;
const TPS = 10;

export const STRATS: Record<StratId, StratInfo & { r: number; dmg: number }> = {
  orbital: { id: 'orbital', name: '砲撃', desc: '3秒後、半径3を一撃（群れを読んで溶かす。巣は2発）', delaySec: 3, cdSec: 12, ap: 5, r: 3.0, dmg: 500 },
  eagle: { id: 'eagle', name: '空爆', desc: '1.5秒後、投げた向きに直角な5発の列（2回まで、再装填40秒）', delaySec: 1.5, cdSec: 40, ap: 4, r: 1.3, dmg: 180 },
  sentry: { id: 'sentry', name: '機銃座', desc: '2秒後に落ちて15秒撃ち続ける（射程5・甲殻に半分）', delaySec: 2, cdSec: 40, ap: 2, r: 5, dmg: 10 },
  mines: { id: 'mines', name: '地雷原', desc: '2秒後、10個の地雷を撒く（踏むと爆発）', delaySec: 2, cdSec: 35, ap: 3, r: 1.3, dmg: 160 },
  napalm: { id: 'napalm', name: '焼夷', desc: '1.5秒後、半径2.2を10秒焼く（巣にも効く）', delaySec: 1.5, cdSec: 30, ap: 4, r: 2.2, dmg: 4 },
  resupply: { id: 'resupply', name: '補給', desc: '2.5秒後に箱。拾うと HP+60・ほかの冷却−10秒', delaySec: 2.5, cdSec: 50, ap: 5, r: 0.9, dmg: 200 },
};

export const RECOMMEND: StratId[] = ['orbital', 'eagle', 'sentry', 'resupply'];

export const ENEMIES: Record<EnemyKind, { name: string; hp: number; av: number; speed: number; dmg: number; atkEvery: number; r: number }> = {
  mite: { name: '小虫', hp: 14, av: 0, speed: 0.19, dmg: 4, atkEvery: 8, r: 0.35 },
  leaper: { name: '跳ね虫', hp: 22, av: 0, speed: 0.33, dmg: 6, atkEvery: 8, r: 0.35 },
  charger: { name: '甲殻', hp: 160, av: 2, speed: 0.16, dmg: 15, atkEvery: 12, r: 0.6 },
};

/** 巣の装甲 */
export const NEST_AV = 4;

/** 貫通と装甲の比べ（Helldivers_2 §3.6 を3段に縮めた）: 上回れば全部・同じなら半分・下なら1割 */
export function apMul(ap: number, av: number): number {
  return ap > av ? 1 : ap === av ? 0.5 : 0.1;
}

const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);

export class Game {
  readonly seed: number;
  private s: GameState;
  private rng: Rng;
  private nextId = 1;
  private field: Int32Array = new Int32Array(W * H);
  private lastHurt = -999;
  /** 呼び出しごとの撃破（「×n」と最多の記録） */
  private callKills = new Map<number, { n: number; strat: StratId | 'pod'; x: number; y: number; nest: boolean }>();

  constructor(seed: number) {
    this.seed = seed;
    this.rng = mulberry32(seed * 2654435761);
    this.s = this.init();
  }

  get over(): boolean {
    return this.s.over;
  }

  /** 描画用（複製しない。書き換えないこと） */
  peek(): GameState {
    return this.s;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s));
  }

  // ───────────── 初期化 ─────────────

  private init(): GameState {
    const map = new Array<number>(W * H).fill(0);
    const set = (x: number, y: number, v: number) => {
      if (x >= 0 && y >= 0 && x < W && y < H) map[y * W + x] = v;
    };
    for (let x = 0; x < W; x++) {
      set(x, 0, 1);
      set(x, H - 1, 1);
    }
    for (let y = 0; y < H; y++) {
      set(0, y, 1);
      set(W - 1, y, 1);
    }
    // 岩の塊（遮蔽と通り道を作る）
    for (let i = 0; i < 16; i++) {
      const cx = 2 + Math.floor(this.rng() * (W - 4));
      const cy = 2 + Math.floor(this.rng() * (H - 4));
      const r = 0.8 + this.rng() * 1.6;
      for (let y = Math.floor(cy - r); y <= cy + r; y++)
        for (let x = Math.floor(cx - r); x <= cx + r; x++) if (dist(x, y, cx, cy) <= r) set(x, y, 1);
    }
    const start = { x: 20.5, y: 26.5 };
    const pad = { x: 20.5, y: 3.5 };
    const clear = (cx: number, cy: number, r: number) => {
      for (let y = Math.floor(cy - r); y <= cy + r; y++)
        for (let x = Math.floor(cx - r); x <= cx + r; x++)
          if (x > 0 && y > 0 && x < W - 1 && y < H - 1 && dist(x + 0.5, y + 0.5, cx, cy) <= r) set(x, y, 0);
    };
    clear(start.x, start.y, 2.5);
    clear(pad.x, pad.y, 2.5);
    // 巣は3つ: 左・右・まん中の北寄り（場所はシードで揺らす）
    const zones = [
      { x0: 4, x1: 12, y0: 8, y1: 20 },
      { x0: 28, x1: 36, y0: 8, y1: 20 },
      { x0: 15, x1: 25, y0: 9, y1: 15 },
    ];
    const nestPos = zones.map((z) => ({ x: z.x0 + Math.floor(this.rng() * (z.x1 - z.x0)) + 0.5, y: z.y0 + Math.floor(this.rng() * (z.y1 - z.y0)) + 0.5 }));
    for (const n of nestPos) clear(n.x, n.y, 2);
    // つながっていない地面は岩にする（どこへでも歩いて行ける）
    const seen = new Uint8Array(W * H);
    const q = [Math.floor(start.y) * W + Math.floor(start.x)];
    seen[q[0]] = 1;
    while (q.length) {
      const c = q.pop()!;
      const cx = c % W;
      const cy = (c / W) | 0;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const n = (cy + dy) * W + cx + dx;
        if (!seen[n] && map[n] === 0) {
          seen[n] = 1;
          q.push(n);
        }
      }
    }
    for (let i = 0; i < W * H; i++) if (map[i] === 0 && !seen[i]) map[i] = 1;

    const metrics: Metrics = {
      kills: 0,
      killsBy: {},
      stuns: 0,
      maxCall: 0,
      maxCallStrat: '',
      firstBig: -1,
      calls: 0,
      callsBy: {},
      misses: 0,
      bigCalls: 0,
      deaths: 0,
      hpLost: 0,
      nestTicks: [],
      extractCalled: -1,
      screams: 0,
      swarmsMelted: 0,
      endTick: -1,
      won: false,
      reason: '',
    };
    const s: GameState = {
      version: VERSION,
      seed: this.seed,
      tick: 0,
      phase: 'loadout',
      over: false,
      won: false,
      W,
      H,
      map,
      delayMul: TUNE.delayMul,
      deadline: TUNE.deadlineSec * TPS,
      player: { x: start.x, y: start.y, hp: TUNE.playerHp, maxHp: TUNE.playerHp, fx: 0, fy: -1, fireCd: 0, invuln: 30, down: 0, lives: TUNE.lives, aim: -1, stun: 0 },
      enemies: [],
      nests: nestPos.map((p) => ({ id: this.nextId++, x: p.x, y: p.y, hp: TUNE.nestHp, maxHp: TUNE.nestHp, alive: true, spawnCd: 0, screamed: false, shell: false, crack: 0 })),
      slots: [],
      calls: [],
      turrets: [],
      mines: [],
      fires: [],
      crates: [],
      breaches: [],
      extract: { x: pad.x, y: pad.y, called: false, eta: 0, landed: false, board: 0 },
      offer: [...STRAT_IDS],
      recommend: [...RECOMMEND],
      note: '持ち込みを4つ選んで降下',
      events: [],
      metrics,
    };
    // 巣の見張り（うろつく小虫）
    for (const n of s.nests) for (let i = 0; i < 5; i++) this.spawnInto(s, 'mite', n.x + (this.rng() - 0.5) * 3, n.y + (this.rng() - 0.5) * 3, 'idle', n.x, n.y);
    return s;
  }

  private passable(x: number, y: number): boolean {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
    return this.s.map[ty * W + tx] === 0;
  }

  private spawnInto(s: GameState, kind: EnemyKind, x: number, y: number, mode: 'hunt' | 'idle', hx = x, hy = y): Enemy | null {
    if (s.enemies.length >= TUNE.enemyCap) return null;
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (tx < 1 || ty < 1 || tx >= W - 1 || ty >= H - 1 || s.map[ty * W + tx] !== 0) return null;
    const k = ENEMIES[kind];
    const hp = Math.round(k.hp * TUNE.hpMul * (1 + TUNE.hpPerMin * (s.tick / 600)));
    const e: Enemy = { id: this.nextId++, kind, x, y, hp, maxHp: hp, vx: 0, vy: 0, atkCd: 10, mode, hx, hy, burn: 0 };
    s.enemies.push(e);
    return e;
  }

  // ───────────── 1 tick ─────────────

  step(a: Action): void {
    const s = this.s;
    if (s.over) return;
    s.events = [];
    if (s.phase === 'loadout') {
      const ids = a.type === 'loadout' ? a.ids : s.recommend;
      const uniq = [...new Set(ids.filter((i) => STRAT_IDS.includes(i)))].slice(0, 4);
      for (const r of s.recommend) if (uniq.length < 4 && !uniq.includes(r)) uniq.push(r);
      s.slots = uniq.map((id) => ({ id, cd: 0, charges: id === 'eagle' ? 2 : 1, pending: false }));
      s.phase = 'mission';
      s.note = '巣を3つ壊して、北の脱出地点へ';
      s.events.push({ k: 'respawn', x: s.player.x, y: s.player.y });
      return;
    }
    s.tick++;
    const p = s.player;

    // 自分
    if (p.down > 0) {
      p.down--;
      if (p.down === 0) this.respawn();
    } else if (p.stun > 0) {
      p.stun--;
      if (p.invuln > 0) p.invuln--;
    } else {
      if (a.type === 'move') this.movePlayer(a.dx, a.dy);
      else if (a.type === 'call') this.call(a.slot, a.x, a.y);
      if (p.invuln > 0) p.invuln--;
      if (s.tick - this.lastHurt > 50 && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + TUNE.regen);
    }

    this.tickSlots();
    this.tickCalls();
    this.buildField();
    this.tickEnemies();
    this.tickGun();
    this.tickTurrets();
    this.tickMines();
    this.tickFires();
    this.tickCrates();
    this.tickNests();
    this.tickDirector();
    this.tickExtract();
    this.flushCallKills();

    s.enemies = s.enemies.filter((e) => e.hp > 0);
    if (!s.over && s.tick >= s.deadline) this.finish(false, 'time');
  }

  private finish(won: boolean, reason: string): void {
    const s = this.s;
    s.over = true;
    s.won = won;
    s.phase = 'over';
    s.metrics.won = won;
    s.metrics.reason = reason;
    s.metrics.endTick = s.tick;
    s.note = won ? '脱出成功' : reason === 'time' ? '時間切れ（脱出できなかった）' : '増援が尽きた';
    s.events.push({ k: 'end', won, reason });
  }

  private movePlayer(dx: number, dy: number): void {
    const p = this.s.player;
    if (!dx && !dy) return;
    const l = Math.hypot(dx, dy);
    // 自分の焼夷の中は足が遅い（半分）
    const sp = TUNE.playerSpeed * (this.s.fires.some((f) => dist(f.x, f.y, p.x, p.y) <= f.r) ? 0.5 : 1);
    const vx = (dx / l) * sp;
    const vy = (dy / l) * sp;
    p.fx = dx / l;
    p.fy = dy / l;
    if (this.passable(p.x + vx + Math.sign(vx) * 0.3, p.y)) p.x += vx;
    if (this.passable(p.x, p.y + vy + Math.sign(vy) * 0.3)) p.y += vy;
  }

  private respawn(): void {
    const s = this.s;
    const p = s.player;
    p.hp = p.maxHp;
    p.invuln = 25;
    s.events.push({ k: 'respawn', x: p.x, y: p.y });
    // 降下の衝撃（Helldivers_2 §3.2: 増援は新しいポッドで降りる）
    const id = this.nextId++;
    this.blast(p.x, p.y, 1.6, 300, 5, 'pod', id);
  }

  // ───────────── 支援 ─────────────

  private call(slot: number, tx: number, ty: number): void {
    const s = this.s;
    const sl = s.slots[slot];
    if (!sl || sl.cd > 0 || sl.pending || sl.charges <= 0) return;
    const p = s.player;
    let dx = tx - p.x;
    let dy = ty - p.y;
    let d = Math.hypot(dx, dy);
    if (!Number.isFinite(d)) return;
    if (d > TUNE.throwRange) {
      tx = p.x + (dx / d) * TUNE.throwRange;
      ty = p.y + (dy / d) * TUNE.throwRange;
    }
    tx = Math.max(1, Math.min(W - 1, tx));
    ty = Math.max(1, Math.min(H - 1, ty));
    if (d < 0.01) {
      dx = p.fx;
      dy = p.fy;
      d = 1;
    }
    const info = STRATS[sl.id];
    const delay = Math.round(info.delaySec * TPS * s.delayMul);
    let ux = dx / d;
    let uy = dy / d;
    // 空爆は投げた向きに直角の列（v0.2.0）: 群れが通る所を横切るように置く
    if (sl.id === 'eagle' && TUNE.eagleCross) [ux, uy] = [-uy, ux];
    const c: Call = { id: this.nextId++, strat: sl.id, slot, x: tx, y: ty, t: delay, delay, dx: ux, dy: uy };
    sl.pending = true;
    s.calls.push(c);
    s.metrics.calls++;
    s.metrics.callsBy[sl.id] = (s.metrics.callsBy[sl.id] ?? 0) + 1;
    this.callKills.set(c.id, { n: 0, strat: sl.id, x: tx, y: ty, nest: false });
    s.events.push({ k: 'call', callId: c.id, strat: sl.id, x: tx, y: ty });
    if (delay === 0) {
      s.calls.pop();
      this.impact(c);
    }
  }

  private tickSlots(): void {
    for (let i = 0; i < this.s.slots.length; i++) {
      const sl = this.s.slots[i];
      if (sl.cd > 0) {
        sl.cd--;
        if (sl.cd === 0) {
          if (sl.charges <= 0) sl.charges = sl.id === 'eagle' ? 2 : 1;
          this.s.events.push({ k: 'ready', slot: i, strat: sl.id });
        }
      }
    }
  }

  private tickCalls(): void {
    const s = this.s;
    const due: Call[] = [];
    for (const c of s.calls) {
      c.t--;
      if (c.t <= 0) due.push(c);
    }
    if (!due.length) return;
    s.calls = s.calls.filter((c) => c.t > 0);
    for (const c of due) this.impact(c);
  }

  private impact(c: Call): void {
    const s = this.s;
    const info = STRATS[c.strat];
    const sl = s.slots[c.slot];
    if (sl) {
      sl.pending = false;
      sl.charges--;
      // 冷却は着弾してから（Helldivers_2 §3.1）
      sl.cd = c.strat === 'eagle' && sl.charges > 0 ? 20 : Math.round((c.strat === 'orbital' ? TUNE.orbitalCd : info.cdSec) * TPS);
    }
    switch (c.strat) {
      case 'orbital': {
        this.blast(c.x, c.y, TUNE.orbitalR, info.dmg, info.ap, 'orbital', c.id);
        // 読みの褒美（v0.3.0）: 1発で10体以上なら冷却を縮める
        const ck = this.callKills.get(c.id);
        if (sl && ck && ck.n >= 10 && TUNE.orbitalRefund > 0) {
          sl.cd = Math.max(1, sl.cd - Math.round(TUNE.orbitalRefund * TPS));
          s.events.push({ k: 'refund', slot: c.slot, strat: 'orbital', x: c.x, y: c.y, sec: TUNE.orbitalRefund });
        }
        break;
      }
      case 'eagle':
        for (let k = -2; k <= 2; k++) this.blast(c.x + c.dx * k, c.y + c.dy * k, info.r, info.dmg, info.ap, 'eagle', c.id);
        break;
      case 'sentry':
        this.blast(c.x, c.y, 0.9, 200, 5, 'sentry', c.id);
        s.turrets.push({ id: this.nextId++, callId: c.id, x: c.x, y: c.y, life: Math.round(TUNE.sentryLife * TPS), cd: 5, aim: -Math.PI / 2, shotAt: -99 });
        break;
      case 'mines':
        s.events.push({ k: 'boom', x: c.x, y: c.y, r: 0.6, strat: 'mines', callId: c.id });
        for (let i = 0; i < 10; i++) {
          const a = this.rng() * Math.PI * 2;
          const r = Math.sqrt(this.rng()) * 2.4;
          const mx = c.x + Math.cos(a) * r;
          const my = c.y + Math.sin(a) * r;
          if (this.passable(mx, my)) s.mines.push({ id: this.nextId++, callId: c.id, x: mx, y: my });
        }
        break;
      case 'napalm':
        s.events.push({ k: 'boom', x: c.x, y: c.y, r: info.r, strat: 'napalm', callId: c.id });
        s.fires.push({ id: this.nextId++, callId: c.id, x: c.x, y: c.y, r: info.r, life: 100 });
        break;
      case 'resupply':
        this.blast(c.x, c.y, 0.9, 200, 5, 'resupply', c.id);
        s.crates.push({ id: this.nextId++, x: c.x, y: c.y, life: 400 });
        break;
    }
  }

  /** 爆発: 半径 r の敵と巣に dmg（貫通 ap） */
  private blast(x: number, y: number, r: number, dmg: number, ap: number, by: StratId | 'pod', callId: number): void {
    const s = this.s;
    s.events.push({ k: 'boom', x, y, r, strat: by, callId });
    // 自分の爆撃に巻き込まれると転ぶ（誤射のダメージは入れない。代わりに動けない時間＝群れに噛まれる）
    const p = s.player;
    if (by !== 'pod' && TUNE.stunTicks > 0 && p.down === 0 && dist(p.x, p.y, x, y) <= r + 0.3) {
      if (p.stun === 0) {
        s.metrics.stuns++;
        s.events.push({ k: 'stun', x: p.x, y: p.y, strat: by });
      }
      p.stun = Math.max(p.stun, TUNE.stunTicks);
    }
    if (!this.callKills.has(callId)) this.callKills.set(callId, { n: 0, strat: by, x, y, nest: false });
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      const d = dist(e.x, e.y, x, y);
      if (d <= r + ENEMIES[e.kind].r * 0.5) this.hurt(e, dmg, ap, by, callId);
    }
    for (const n of s.nests) {
      if (!n.alive) continue;
      if (dist(n.x, n.y, x, y) <= r + 0.6) this.hurtNest(n.id, dmg * apMul(ap, NEST_AV), callId);
    }
  }

  private hurt(e: Enemy, dmg: number, ap: number, by: string, callId: number): void {
    if (e.hp <= 0) return;
    const m = apMul(ap, ENEMIES[e.kind].av);
    const v = dmg * m;
    e.hp -= v;
    if (e.mode === 'idle') e.mode = 'hunt';
    this.s.events.push({ k: 'hit', id: e.id, x: e.x, y: e.y, dmg: v, weak: m < 1 });
    if (e.hp <= 0) {
      const s = this.s;
      s.metrics.kills++;
      s.metrics.killsBy[by] = (s.metrics.killsBy[by] ?? 0) + 1;
      s.events.push({ k: 'kill', id: e.id, x: e.x, y: e.y, kind: e.kind, by });
      const ck = this.callKills.get(callId);
      if (ck) ck.n++;
    }
  }

  private hurtNest(id: number, dmg: number, callId: number): void {
    const s = this.s;
    const n = s.nests.find((q) => q.id === id);
    if (!n || !n.alive || dmg <= 0) return;
    // 悲鳴の群れが生きている間は殻を閉じる（群れを溶かすと、また割れる）
    if (this.swarmAlive(n.id)) dmg *= TUNE.screamShell;
    else if (n.crack > 0) dmg *= TUNE.crackMul;
    n.hp -= dmg;
    if (!n.screamed && TUNE.screamBase > 0) {
      n.screamed = true;
      this.scream(n.id, n.x, n.y);
    }
    const ck = this.callKills.get(callId);
    if (ck) ck.nest = true;
    s.events.push({ k: 'nestHit', id, x: n.x, y: n.y, dmg });
    if (n.hp <= 0) {
      n.hp = 0;
      n.alive = false;
      s.metrics.nestTicks.push(s.tick);
      const left = s.nests.filter((q) => q.alive).length;
      s.events.push({ k: 'nest', id, x: n.x, y: n.y, left });
      s.note = left > 0 ? `巣 残り${left}` : '巣を全部壊した！北の脱出地点へ';
    }
  }

  /** 巣 id の悲鳴の群れがまだ生きているか */
  private swarmAlive(nestId: number): boolean {
    const s = this.s;
    return s.enemies.some((e) => e.hp > 0 && e.swarm === nestId) || s.breaches.some((b) => b.swarm === nestId);
  }

  /** 巣の悲鳴: 自分から screamDist 離れた所（巣の側）に大きな巣穴が開き、群れがまっすぐ向かってくる */
  private scream(nestId: number, nx: number, ny: number): void {
    const s = this.s;
    const p = s.player;
    const min = s.tick / 600;
    const n = TUNE.screamBase + Math.round(TUNE.screamPerMin * min);
    // 巣の向き（自分から見て）の ±60度に開く＝来る方向が読める
    const base = Math.atan2(ny - p.y, nx - p.x);
    let spot: { x: number; y: number } | null = null;
    for (let t = 0; t < 40 && !spot; t++) {
      const a = base + (this.rng() - 0.5) * (t < 20 ? 2.1 : 6.2);
      const r = TUNE.screamDist + (this.rng() - 0.5) * 2;
      const x = Math.floor(p.x + Math.cos(a) * r) + 0.5;
      const y = Math.floor(p.y + Math.sin(a) * r) + 0.5;
      if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
      if (s.map[Math.floor(y) * W + Math.floor(x)] !== 0 || this.field[Math.floor(y) * W + Math.floor(x)] < 0) continue;
      spot = { x, y };
    }
    if (!spot) spot = { x: nx, y: ny };
    const mix: EnemyKind[] = [];
    for (let i = 0; i < n; i++) mix.push(i % 4 === 3 ? 'leaper' : 'mite');
    if (min >= 2) mix.push('charger');
    s.breaches.push({ id: this.nextId++, x: spot.x, y: spot.y, warn: 20, left: mix.length, mix, swarm: nestId });
    s.metrics.screams++;
    s.events.push({ k: 'scream', id: nestId, x: spot.x, y: spot.y, nx, ny, n: mix.length });
    s.note = '巣の悲鳴！群れを溶かせ';
  }

  /** 呼び出しごとの撃破を記録して「×n」の出来事にする（続く攻撃＝機銃座・地雷・炎は消えた時に締める） */
  private flushCallKills(): void {
    const s = this.s;
    const live = new Set<number>([...s.calls.map((c) => c.id), ...s.turrets.map((t) => t.callId), ...s.mines.map((m) => m.callId), ...s.fires.map((f) => f.callId)]);
    for (const [id, ck] of this.callKills) {
      if (live.has(id)) continue;
      this.callKills.delete(id);
      if (ck.strat !== 'pod' && ck.n === 0 && !ck.nest) s.metrics.misses++;
      if (ck.n > 0) s.events.push({ k: 'callKills', callId: id, strat: ck.strat, x: ck.x, y: ck.y, n: ck.n });
      if (ck.n > s.metrics.maxCall) {
        s.metrics.maxCall = ck.n;
        s.metrics.maxCallStrat = ck.strat;
      }
      if (ck.n >= 10) {
        s.metrics.bigCalls++;
        if (s.metrics.firstBig < 0) s.metrics.firstBig = s.tick;
      }
    }
  }

  private tickTurrets(): void {
    const s = this.s;
    const info = STRATS.sentry;
    for (const t of s.turrets) {
      t.life--;
      if (t.cd > 0) {
        t.cd--;
        continue;
      }
      let best: Enemy | null = null;
      let bd = TUNE.sentryR;
      for (const e of s.enemies) {
        if (e.hp <= 0) continue;
        const d = dist(e.x, e.y, t.x, t.y);
        if (d < bd) {
          bd = d;
          best = e;
        }
      }
      if (best) {
        t.aim = Math.atan2(best.y - t.y, best.x - t.x);
        t.shotAt = s.tick;
        t.cd = 1;
        s.events.push({ k: 'turretShot', x: t.x, y: t.y, tx: best.x, ty: best.y });
        this.hurt(best, info.dmg, info.ap, 'sentry', t.callId);
      }
    }
    s.turrets = s.turrets.filter((t) => t.life > 0);
  }

  private tickMines(): void {
    const s = this.s;
    if (!s.mines.length) return;
    const info = STRATS.mines;
    const gone = new Set<number>();
    for (const m of s.mines) {
      if (gone.has(m.id)) continue;
      let hit = false;
      for (const e of s.enemies) if (e.hp > 0 && dist(e.x, e.y, m.x, m.y) < 0.6) hit = true;
      if (!hit) continue;
      gone.add(m.id);
      s.events.push({ k: 'mineBoom', x: m.x, y: m.y });
      this.blast(m.x, m.y, info.r, info.dmg, info.ap, 'mines', m.callId);
    }
    if (gone.size) s.mines = s.mines.filter((m) => !gone.has(m.id));
  }

  private tickFires(): void {
    const s = this.s;
    const info = STRATS.napalm;
    for (const f of s.fires) {
      f.life--;
      for (const e of s.enemies) {
        if (e.hp > 0 && dist(e.x, e.y, f.x, f.y) <= f.r) {
          e.burn = 5;
          this.hurt(e, info.dmg, info.ap, 'napalm', f.callId);
        }
      }
      for (const n of s.nests) if (n.alive && dist(n.x, n.y, f.x, f.y) <= f.r + 0.6) this.hurtNest(n.id, info.dmg * apMul(info.ap, NEST_AV), f.callId);
    }
    s.fires = s.fires.filter((f) => f.life > 0);
    for (const e of s.enemies) if (e.burn > 0) e.burn--;
  }

  private tickCrates(): void {
    const s = this.s;
    const p = s.player;
    for (const c of s.crates) {
      c.life--;
      if (p.down === 0 && dist(c.x, c.y, p.x, p.y) < 1.0) {
        c.life = 0;
        p.hp = Math.min(p.maxHp, p.hp + 60);
        for (const sl of s.slots) if (sl.id !== 'resupply' && sl.cd > 0) sl.cd = Math.max(1, sl.cd - 100);
        s.events.push({ k: 'pickup', x: c.x, y: c.y });
      }
    }
    s.crates = s.crates.filter((c) => c.life > 0);
  }

  // ───────────── 敵 ─────────────

  /** 自分のマスからの歩数（岩をよける流れ場） */
  private buildField(): void {
    const s = this.s;
    const f = this.field;
    f.fill(-1);
    const p = s.player;
    const start = Math.floor(p.y) * W + Math.floor(p.x);
    if (s.map[start] !== 0) return;
    const q = new Int32Array(W * H);
    let qh = 0;
    let qt = 0;
    q[qt++] = start;
    f[start] = 0;
    while (qh < qt) {
      const c = q[qh++];
      const cx = c % W;
      const cy = (c / W) | 0;
      const nd = f[c] + 1;
      if (nd > 40) continue;
      if (cx > 0 && s.map[c - 1] === 0 && f[c - 1] < 0) ((f[c - 1] = nd), (q[qt++] = c - 1));
      if (cx < W - 1 && s.map[c + 1] === 0 && f[c + 1] < 0) ((f[c + 1] = nd), (q[qt++] = c + 1));
      if (cy > 0 && s.map[c - W] === 0 && f[c - W] < 0) ((f[c - W] = nd), (q[qt++] = c - W));
      if (cy < H - 1 && s.map[c + W] === 0 && f[c + W] < 0) ((f[c + W] = nd), (q[qt++] = c + W));
    }
  }

  private tickEnemies(): void {
    const s = this.s;
    const p = s.player;
    const alive = p.down === 0;
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      const k = ENEMIES[e.kind];
      if (e.atkCd > 0) e.atkCd--;
      const dp = dist(e.x, e.y, p.x, p.y);
      if (e.mode === 'idle' && alive && (dp < 7 || e.swarm)) e.mode = 'hunt';
      let tx: number;
      let ty: number;
      if (e.mode === 'hunt' && alive) {
        if (dp < 1.6) {
          tx = p.x;
          ty = p.y;
        } else {
          const c = Math.floor(e.y) * W + Math.floor(e.x);
          const fd = this.field[c];
          if (fd < 0) {
            tx = p.x;
            ty = p.y;
          } else {
            // 一番近づく隣（斜めは両側が通れる時だけ）
            let bx = e.x;
            let by = e.y;
            let bv = fd;
            const cx = c % W;
            const cy = (c / W) | 0;
            for (const [dx, dy] of [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
              [1, 1],
              [1, -1],
              [-1, 1],
              [-1, -1],
            ]) {
              const nx = cx + dx;
              const ny = cy + dy;
              if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
              const v = this.field[ny * W + nx];
              if (v < 0) continue;
              if (dx && dy && (s.map[cy * W + nx] !== 0 || s.map[ny * W + cx] !== 0)) continue;
              const vv = v + (dx && dy ? 0.4 : 0);
              if (vv < bv) {
                bv = vv;
                bx = nx + 0.5;
                by = ny + 0.5;
              }
            }
            tx = bx;
            ty = by;
          }
        }
      } else {
        // うろつく（見回りは自分の居た所へ歩いてくる）
        if (dist(e.x, e.y, e.hx, e.hy) < 1) {
          if (e.mode === 'hunt' || ((e.id * 7 + s.tick) % 40 === 0 && this.rng() < 0.5)) {
            e.hx = e.hx + (this.rng() - 0.5) * 4;
            e.hy = e.hy + (this.rng() - 0.5) * 4;
          }
        }
        tx = e.hx;
        ty = e.hy;
      }
      // 少しずつずらす（重なりすぎない）
      const jx = (((e.id * 37) % 7) - 3) * 0.06;
      const jy = (((e.id * 53) % 7) - 3) * 0.06;
      let dx = tx + (dp < 1.6 ? 0 : jx) - e.x;
      let dy = ty + (dp < 1.6 ? 0 : jy) - e.y;
      const d = Math.hypot(dx, dy);
      const sp = (e.mode === 'idle' ? k.speed * 0.5 : k.speed) * (e.burn > 0 ? TUNE.fireSlow : 1);
      let vx = 0;
      let vy = 0;
      if (d > 0.05 && !(e.mode === 'hunt' && alive && dp < 0.55)) {
        const m = Math.min(sp, d);
        vx = (dx / d) * m;
        vy = (dy / d) * m;
        if (this.passable(e.x + vx, e.y)) e.x += vx;
        else vx = 0;
        if (this.passable(e.x, e.y + vy)) e.y += vy;
        else vy = 0;
      }
      e.vx = vx;
      e.vy = vy;
      dx = dy = 0;
      // 噛みつき
      if (e.mode === 'hunt' && alive && dp < 0.55 + k.r && e.atkCd === 0) {
        e.atkCd = k.atkEvery;
        if (p.invuln === 0) {
          p.hp -= k.dmg;
          s.metrics.hpLost += k.dmg;
          this.lastHurt = s.tick;
          s.events.push({ k: 'hurt', dmg: k.dmg });
          if (p.hp <= 0) this.playerDown();
        }
      }
    }
  }

  private playerDown(): void {
    const s = this.s;
    const p = s.player;
    if (p.down > 0) return;
    p.hp = 0;
    s.metrics.deaths++;
    s.events.push({ k: 'down', x: p.x, y: p.y, lives: p.lives });
    if (p.lives <= 0) {
      this.finish(false, 'dead');
      return;
    }
    p.lives--;
    p.down = 30;
    // 追っていた敵は散る
    for (const e of s.enemies) if (e.mode === 'hunt') ((e.mode = 'idle'), (e.hx = e.x), (e.hy = e.y));
  }

  private tickGun(): void {
    const s = this.s;
    const p = s.player;
    p.aim = -1;
    if (p.down > 0 || p.stun > 0) return;
    if (p.fireCd > 0) {
      p.fireCd--;
      return;
    }
    let best: Enemy | null = null;
    let bd = TUNE.gunRange;
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      const d = dist(e.x, e.y, p.x, p.y);
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    if (!best) return;
    p.fireCd = TUNE.gunEvery - 1;
    p.aim = best.id;
    s.events.push({ k: 'shot', x: p.x, y: p.y, tx: best.x, ty: best.y, ap: 1 });
    this.hurt(best, TUNE.gunDmg, 1, 'gun', -1);
  }

  private tickNests(): void {
    const s = this.s;
    const p = s.player;
    for (const n of s.nests) {
      if (!n.alive) continue;
      const sh = this.swarmAlive(n.id);
      if (n.shell && !sh) {
        s.metrics.swarmsMelted++;
        s.events.push({ k: 'swarmMelted', id: n.id, x: n.x, y: n.y });
        s.note = TUNE.crackSec > 0 ? `殻が割れた！${TUNE.crackSec}秒だけダメージ×${TUNE.crackMul}` : '殻が開いた！今だ';
        n.crack = Math.round(TUNE.crackSec * TPS);
      } else if (n.crack > 0) n.crack--;
      n.shell = sh;
      if (n.spawnCd > 0) {
        n.spawnCd--;
        continue;
      }
      if (p.down === 0 && dist(n.x, n.y, p.x, p.y) < 11) {
        n.spawnCd = 45;
        for (let i = 0; i < 2; i++) this.spawnInto(s, s.tick > 1800 && this.rng() < 0.3 ? 'leaper' : 'mite', n.x + (this.rng() - 0.5) * 1.6, n.y + (this.rng() - 0.5) * 1.6, 'hunt');
      }
    }
  }

  /** 見回りと巣穴（時間で大きくなる）。脱出を待つ間は巣穴が脱出地点のまわりで続けて開く */
  private tickDirector(): void {
    const s = this.s;
    const p = s.player;
    const min = s.tick / 600;
    // 見回り
    const pe = Math.max(150, Math.round(TUNE.patrolEvery * TPS - 15 * min));
    if (s.tick % pe === 0) {
      const n = 3 + Math.floor(min * 0.8);
      const spot = this.findSpot(p.x, p.y, 13, 20);
      if (spot) {
        for (let i = 0; i < n; i++) {
          const kind: EnemyKind = min >= 3 && i === 0 ? 'charger' : min >= 1 && this.rng() < 0.3 ? 'leaper' : 'mite';
          this.spawnInto(s, kind, spot.x + (this.rng() - 0.5) * 2, spot.y + (this.rng() - 0.5) * 2, 'idle', p.x, p.y);
        }
        s.events.push({ k: 'patrol', x: spot.x, y: spot.y, n });
      }
    }
    // 巣穴
    const ex = s.extract;
    const waiting = ex.called && !ex.landed;
    const be = waiting ? TUNE.extractWaveEvery : Math.max(250, Math.round(TUNE.breachEvery * TPS - 30 * min));
    const first = TUNE.breachFirst * TPS;
    if (s.tick >= first && (s.tick - first) % be === 0 && p.down === 0) {
      const cx = waiting ? ex.x : p.x;
      const cy = waiting ? ex.y : p.y;
      const spot = this.findSpot(cx, cy, 6, 9);
      if (spot) {
        const n = TUNE.breachBase + Math.round(TUNE.breachPerMin * min) + (waiting ? TUNE.extractWaveAdd : 0);
        const mix: EnemyKind[] = [];
        for (let i = 0; i < n; i++) mix.push(min >= 2 && i % 5 === 4 ? 'leaper' : 'mite');
        if (min >= 2.5) mix.push('charger');
        if (min >= 6 || waiting) mix.push('charger');
        s.breaches.push({ id: this.nextId++, x: spot.x, y: spot.y, warn: 20, left: mix.length, mix });
        s.events.push({ k: 'breach', x: spot.x, y: spot.y, n: mix.length });
      }
    }
    for (const b of s.breaches) {
      if (b.warn > 0) {
        b.warn--;
        if (b.warn === 0) s.events.push({ k: 'breachOpen', x: b.x, y: b.y });
        continue;
      }
      for (let i = 0; i < (b.swarm ? 3 : 2) && b.left > 0; i++) {
        const kind = b.mix[b.mix.length - b.left];
        b.left--;
        const e = this.spawnInto(s, kind, b.x + (this.rng() - 0.5) * 0.8, b.y + (this.rng() - 0.5) * 0.8, 'hunt');
        if (e && b.swarm) e.swarm = b.swarm;
      }
    }
    s.breaches = s.breaches.filter((b) => b.left > 0);
  }

  /** (cx,cy) から r0〜r1 の通れるマスを探す */
  private findSpot(cx: number, cy: number, r0: number, r1: number): { x: number; y: number } | null {
    for (let t = 0; t < 30; t++) {
      const a = this.rng() * Math.PI * 2;
      const r = r0 + this.rng() * (r1 - r0);
      const x = Math.floor(cx + Math.cos(a) * r) + 0.5;
      const y = Math.floor(cy + Math.sin(a) * r) + 0.5;
      if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
      if (this.s.map[Math.floor(y) * W + Math.floor(x)] !== 0) continue;
      if (this.field[Math.floor(y) * W + Math.floor(x)] < 0 && this.s.player.down === 0) continue;
      return { x, y };
    }
    return null;
  }

  private tickExtract(): void {
    const s = this.s;
    const ex = s.extract;
    const p = s.player;
    const done = s.nests.every((n) => !n.alive);
    if (!done) return;
    const near = p.down === 0 && dist(p.x, p.y, ex.x, ex.y) < 1.5;
    if (!ex.called) {
      if (near) {
        ex.called = true;
        ex.eta = TUNE.extractSec * TPS;
        s.metrics.extractCalled = s.tick;
        s.note = `脱出艇が来るまで ${TUNE.extractSec} 秒、ここを守れ`;
        s.events.push({ k: 'extractCalled', x: ex.x, y: ex.y });
      }
      return;
    }
    if (!ex.landed) {
      ex.eta--;
      if (ex.eta <= 0) {
        ex.landed = true;
        s.note = '脱出艇が着いた！乗り込め';
        s.events.push({ k: 'shuttle', x: ex.x, y: ex.y });
      }
      return;
    }
    if (near) {
      ex.board++;
      if (ex.board >= 15) this.finish(true, 'extracted');
    } else ex.board = 0;
  }
}
