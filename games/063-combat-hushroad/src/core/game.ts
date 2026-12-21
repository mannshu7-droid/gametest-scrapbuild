/**
 * 063-combat-hushroad のロジック（純TS、描画なし）。
 * 横に長い一本道を右へ、安全部屋から安全部屋まで進む。見えない指揮者が「強度」（受けた傷と近くで倒した数）を見て
 * 敵の出し方を ビルドアップ → ピーク（出すのを止める）→ 静けさ（30 秒、前へ進むと 2 倍の速さで減る）と切り替える。
 * 静けさの間に「前へ進む」か「物置を探して弾・キット・鳴り玉を拾う」かを決める（参考: geme-list Left_4_Dead_2 §3.1・§9.1）。
 */
import { mulberry32, randInt, type Rng } from './rng';
import {
  YMAX,
  YMIN,
  type Action,
  type Cache,
  type CacheKind,
  type Director,
  type Enemy,
  type EnemyKind,
  type Events,
  type GameState,
  type Metrics,
  type Phase,
} from './types';

/** 調整できる数（?tune=k=v / --tune k=v） */
export const TUNE = {
  chapters: 4,
  len: 260,
  safeW: 6,
  /** 一定の量の対照: 1 で指揮者なし（ピークも静けさも無く、いつも build） */
  flat: 0,
  /** 対照で出す間隔を何倍に延ばすか */
  flatRate: 1.3,
  /** 対照で静けさの物置を開ける間隔（tick） */
  flatEvery: 1000,
  /** 指揮者の気配の札を見せる（ボットの noread は札を見ない型として別に作る） */
  reveal: 1,
  pSpeed: 0.3,
  hpMax: 100,
  magMax: 15,
  reserveStart: 75,
  reserveMax: 150,
  /** 安全部屋で予備をここまで戻す */
  safeReserve: 110,
  fireCd: 3,
  reloadT: 12,
  coneBase: 0.7,
  coneK: 0.16,
  range: 9,
  pierce: 1,
  gunDmg: 1,
  shoveCd: 8,
  shoveR: 1.6,
  bombFuse: 15,
  bombR: 3,
  bombDmg: 8,
  lureR: 9,
  bombsStart: 1,
  bombsMax: 3,
  kitsStart: 1,
  kitsMax: 2,
  searchTicks: 25,
  healTicks: 30,
  healFrac: 0.8,
  ammoGain: 70,
  cachesPer: 2,
  /** 静けさが始まると指揮者が近くに開ける物置の数 */
  relaxCaches: 3,
  relaxAhead: 20,
  // 敵
  cHp: 2,
  cSpeed: 0.27,
  cDmg: 4,
  cAtkCd: 10,
  cRange: 0.8,
  wakeR: 5,
  noiseR: 7,
  bHp: 24,
  bSpeed: 0.15,
  bDmg: 14,
  bWindup: 8,
  bRange: 1.1,
  bruteChance: 0.3,
  // 指揮者
  peakAt: 70,
  dmgK: 1.5,
  nearKillK: 2,
  nearR: 7,
  decay: 0.1,
  relaxSec: 30,
  relaxBurnMove: 2,
  calmTicks: 20,
  calmR: 20,
  mobFirst: 150,
  mobMin: 250,
  mobMax: 400,
  mobBase: 11,
  mobPerCh: 3,
  maxAlive: 32,
  wanderCap: 8,
  wanderEvery: 16,
  /** build で前へ進まずにこの tick を越えると、寄ってくる徘徊者が出る */
  stillTicks: 30,
  stillChance: 0.7,
  stillGroup: 2,
  campTicks: 150,
  campBonus: 0.05,
  campMax: 15,
  maxTicks: 18000,
};
export type Tune = typeof TUNE;

const DEFAULTS = { ...TUNE };
export function applyPreset(name: string | null | undefined): void {
  Object.assign(TUNE, DEFAULTS);
  if (!name) return;
}

function emptyEvents(): Events {
  return { shots: [], hits: [], kills: [], hurt: [], booms: [], opened: [], closed: [], healed: 0, phase: null, mob: null, mobWarn: false, shove: false, reload: false, chapter: null, survived: null };
}

function emptyMetrics(): Metrics {
  return {
    score: 0,
    chapters: 0,
    progress: 0,
    won: false,
    died: false,
    ticks: 0,
    kills: 0,
    bombKills: 0,
    dmgTaken: 0,
    peaks: 0,
    survived: 0,
    firstPeak: -1,
    relaxTicks: 0,
    relaxAdvance: 0,
    relaxSearch: 0,
    relaxMissed: 0,
    relaxOffered: 0,
    buildSearch: 0,
    cachesTaken: 0,
    medTaken: 0,
    ammoTaken: 0,
    bombTaken: 0,
    wasted: 0,
    kitsUsed: 0,
    healedHp: 0,
    mobs: 0,
    spawned: 0,
    campMobs: 0,
    dryTicks: 0,
    shots: 0,
    dmgWindows: [],
    quietSpans: 0,
  };
}

const clampY = (y: number) => (y < YMIN ? YMIN : y > YMAX ? YMAX : y);

export class Game {
  readonly seed: number;
  private s: GameState;
  private rng: Rng;
  private nextId = 1;
  private t: Tune;
  private lastHurt = 0;
  private winDmg = 0;
  private lastAdvance = 0;

  constructor(seed: number, tune: Partial<Tune> = {}) {
    this.seed = seed;
    this.t = { ...TUNE, ...tune };
    this.rng = mulberry32(seed * 7919 + 13);
    const t = this.t;
    this.s = {
      seed,
      tick: 0,
      chapter: 0,
      chapters: t.chapters,
      len: t.len,
      player: {
        x: 3,
        y: 3,
        hp: t.hpMax,
        maxHp: t.hpMax,
        face: 1,
        mag: t.magMax,
        magMax: t.magMax,
        reserve: t.reserveStart,
        reserveMax: t.reserveMax,
        bombs: t.bombsStart,
        kits: t.kitsStart,
        reload: 0,
        fireCd: 0,
        shoveCd: 0,
        healT: 0,
        hurtAt: -999,
        maxX: 3,
      },
      enemies: [],
      caches: [],
      bombsLive: [],
      director: this.freshDirector(t.mobFirst),
      reveal: t.reveal > 0,
      flat: t.flat > 0,
      events: emptyEvents(),
      metrics: emptyMetrics(),
      over: false,
      won: false,
      wave: { dmg: 0, kills: 0, start: 0 },
    };
    this.layCaches();
  }

  get over(): boolean {
    return this.s.over;
  }
  get tune(): Tune {
    return this.t;
  }

  /** 一定の量の対照では、出す間隔を flatRate 倍に延ばす（全体の量を指揮者ありに合わせる） */
  private rate(): number {
    return this.t.flat > 0 ? this.t.flatRate : 1;
  }

  private freshDirector(mobIn: number): Director {
    return { phase: 'build', intensity: 0, relaxLeft: 0, relaxLen: 0, mobIn: Math.round(mobIn * this.rate()), calm: 0, camp: 0, mobBonus: 0, wanderIn: 30, safeLeft: 0, bruteOut: 0, flatSupply: this.t.flatEvery };
  }

  /** 物置を区間に並べる（中身は最初から扉の上に見えている） */
  private layCaches(): void {
    const t = this.t;
    const s = this.s;
    s.caches = [];
    const n = t.cachesPer;
    const kinds: CacheKind[] = (['ammo', 'med', 'ammo', 'bomb'] as CacheKind[]).slice(0, n);
    while (kinds.length < n) {
      const r = this.rng();
      kinds.push(r < 0.5 ? 'ammo' : r < 0.75 ? 'med' : 'bomb');
    }
    // 混ぜる
    for (let i = kinds.length - 1; i > 0; i--) {
      const j = randInt(this.rng, i + 1);
      [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
    }
    const a = 14;
    const b = t.len - t.safeW - 10;
    const span = (b - a) / n;
    for (let i = 0; i < n; i++) {
      const x = Math.round(a + span * i + this.rng() * span * 0.7);
      s.caches.push({ id: this.nextId++, x, y: this.rng() < 0.5 ? 0 : 6, kind: kinds[i], taken: false, prog: 0, relax: false });
    }
  }

  peek(): GameState {
    return this.s;
  }

  getState(): GameState {
    return JSON.parse(JSON.stringify(this.s)) as GameState;
  }

  private spawn(kind: EnemyKind, x: number, y: number, chase: boolean, mob: boolean): Enemy | null {
    const s = this.s;
    if (s.enemies.length >= this.t.maxAlive && kind === 'common') return null;
    const t = this.t;
    const hp = kind === 'brute' ? t.bHp : t.cHp;
    const e: Enemy = { id: this.nextId++, kind, x, y: clampY(y), hp, maxHp: hp, state: chase ? 'chase' : 'idle', atkCd: 5, windup: 0, stun: 0, face: -1, mob };
    s.enemies.push(e);
    s.metrics.spawned++;
    return e;
  }

  private hurtPlayer(dmg: number, by: EnemyKind): void {
    const s = this.s;
    const p = s.player;
    p.hp = Math.max(0, p.hp - dmg);
    p.hurtAt = s.tick;
    s.metrics.dmgTaken += dmg;
    s.wave.dmg += dmg;
    this.winDmg += dmg;
    if (s.tick - this.lastHurt >= 150) s.metrics.quietSpans++;
    this.lastHurt = s.tick;
    s.events.hurt.push({ dmg, x: p.x, y: p.y, by });
    if (s.director.phase === 'build') s.director.intensity = Math.min(100, s.director.intensity + dmg * this.t.dmgK);
  }

  private killEnemy(e: Enemy, by: 'gun' | 'shove' | 'bomb'): void {
    const s = this.s;
    const p = s.player;
    s.metrics.kills++;
    s.wave.kills++;
    if (by === 'bomb') s.metrics.bombKills++;
    s.events.kills.push({ id: e.id, x: e.x, y: e.y, kind: e.kind, by });
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (s.director.phase === 'build' && d <= this.t.nearR) s.director.intensity = Math.min(100, s.director.intensity + this.t.nearKillK * (e.kind === 'brute' ? 3 : 1));
  }

  private damage(e: Enemy, dmg: number, by: 'gun' | 'shove' | 'bomb'): boolean {
    e.hp -= dmg;
    this.s.events.hits.push({ id: e.id, x: e.x, y: e.y, dmg });
    if (e.state === 'idle') e.state = 'chase';
    if (e.hp <= 0) {
      this.killEnemy(e, by);
      return true;
    }
    return false;
  }

  private setPhase(ph: Phase): void {
    this.s.director.phase = ph;
    this.s.events.phase = ph;
  }

  step(a: Action = { type: 'wait' }): void {
    const s = this.s;
    if (s.over) return;
    const t = this.t;
    const p = s.player;
    const d = s.director;
    s.events = emptyEvents();
    s.tick++;
    const m = s.metrics;

    // ── 安全部屋 ──
    if (d.phase === 'safe') {
      d.safeLeft--;
      if (d.safeLeft <= 0) this.nextChapter();
      this.finishTick();
      return;
    }

    // ── 自分の行動 ──
    if (p.fireCd > 0) p.fireCd--;
    if (p.shoveCd > 0) p.shoveCd--;
    if (p.reload > 0) {
      p.reload--;
      if (p.reload === 0) {
        const n = Math.min(p.magMax - p.mag, p.reserve);
        p.mag += n;
        p.reserve -= n;
      }
    }
    const cancelHeal = a.type === 'move' || a.type === 'fire' || a.type === 'shove' || a.type === 'throw' || a.type === 'search';
    if (p.healT > 0 && cancelHeal) p.healT = 0;
    const x0 = p.x;
    switch (a.type) {
      case 'move': {
        let dx = Math.sign(a.dx);
        let dy = Math.sign(a.dy);
        const k = dx && dy ? 0.75 : 1;
        if (dx) p.face = dx;
        p.x = Math.max(1, Math.min(s.len - 0.5, p.x + dx * t.pSpeed * k));
        p.y = clampY(p.y + dy * t.pSpeed * k);
        dx = dy = 0;
        break;
      }
      case 'fire':
        this.fire(a.face);
        break;
      case 'reload':
        if (p.reload === 0 && p.mag < p.magMax && p.reserve > 0) {
          p.reload = t.reloadT;
          s.events.reload = true;
        }
        break;
      case 'shove':
        this.shove(a.face);
        break;
      case 'throw':
        if (a.face) p.face = Math.sign(a.face) || p.face;
        if (p.bombs > 0) {
          p.bombs--;
          s.bombsLive.push({ id: this.nextId++, x: Math.max(1, Math.min(s.len - 1, p.x + p.face * 5)), y: p.y, fuse: t.bombFuse });
        }
        break;
      case 'search':
        this.search();
        break;
      case 'heal':
        if (p.healT === 0 && p.kits > 0 && p.hp < p.maxHp) p.healT = t.healTicks;
        break;
      default:
        break;
    }
    if (p.healT > 0) {
      p.healT--;
      if (p.healT === 0 && p.kits > 0) {
        const gain = Math.round((p.maxHp - p.hp) * t.healFrac);
        p.hp += gain;
        p.kits--;
        m.kitsUsed++;
        m.healedHp += gain;
        s.events.healed = gain;
      }
    }
    const advanced = p.x > p.maxX + 1e-9;
    if (advanced) {
      this.lastAdvance = s.tick;
      if (d.phase === 'relax') m.relaxAdvance += p.x - Math.max(p.maxX, x0);
      p.maxX = p.x;
      d.camp = 0;
    }
    if (p.mag === 0 && p.reserve === 0 && p.reload === 0) m.dryTicks++;

    // ── 鳴り玉 ──
    for (const b of s.bombsLive) {
      b.fuse--;
      if (b.fuse <= 0) this.explode(b.x, b.y);
    }
    s.bombsLive = s.bombsLive.filter((b) => b.fuse > 0);

    // ── 敵 ──
    this.moveEnemies();

    // ── 指揮者 ──
    this.direct(advanced);

    // ── 安全部屋に着いた ──
    if (p.hp > 0 && p.x >= s.len - t.safeW) this.enterSafe();

    if (p.hp <= 0) {
      s.over = true;
      m.died = true;
    }
    if (s.tick >= t.maxTicks) s.over = true;
    this.finishTick();
  }

  private fire(face?: number): void {
    const s = this.s;
    const t = this.t;
    const p = s.player;
    if (face) p.face = Math.sign(face) || p.face;
    if (p.reload > 0 || p.fireCd > 0) return;
    if (p.mag <= 0) {
      if (p.reserve > 0) {
        p.reload = t.reloadT;
        s.events.reload = true;
      }
      return;
    }
    p.mag--;
    p.fireCd = t.fireCd;
    s.metrics.shots++;
    const f = p.face;
    const cands = s.enemies
      .map((e) => ({ e, dx: (e.x - p.x) * f }))
      .filter((c) => c.dx > -0.2 && c.dx <= t.range && Math.abs(c.e.y - p.y) <= t.coneBase + t.coneK * Math.max(0, c.dx))
      .sort((a, b) => a.dx - b.dx);
    const hit = cands.slice(0, 1 + t.pierce);
    let endX = p.x + f * t.range;
    let endY = p.y;
    for (const c of hit) this.damage(c.e, t.gunDmg, 'gun');
    if (hit.length) {
      const last = hit[hit.length - 1].e;
      endX = last.x;
      endY = last.y;
    }
    s.events.shots.push({ x1: p.x, y1: p.y, x2: endX, y2: endY, hits: hit.length });
    // 音で起きる
    for (const e of s.enemies) if (e.state === 'idle' && Math.hypot(e.x - p.x, e.y - p.y) <= t.noiseR) e.state = 'chase';
    s.enemies = s.enemies.filter((e) => e.hp > 0);
    if (p.mag === 0 && p.reserve > 0) {
      p.reload = t.reloadT;
      s.events.reload = true;
    }
  }

  private shove(face?: number): void {
    const s = this.s;
    const t = this.t;
    const p = s.player;
    if (face) p.face = Math.sign(face) || p.face;
    if (p.shoveCd > 0) return;
    p.shoveCd = t.shoveCd;
    s.events.shove = true;
    const f = p.face;
    for (const e of s.enemies) {
      const dx = (e.x - p.x) * f;
      if (dx >= -0.4 && Math.hypot(e.x - p.x, e.y - p.y) <= t.shoveR) {
        e.x += f * (e.kind === 'brute' ? 0.6 : 2);
        e.stun = e.kind === 'brute' ? 3 : 8;
        e.windup = 0;
        e.state = 'stun';
        this.damage(e, 1, 'shove');
      }
    }
    s.enemies = s.enemies.filter((e) => e.hp > 0);
  }

  private explode(x: number, y: number): void {
    const s = this.s;
    const t = this.t;
    let k = 0;
    for (const e of s.enemies) {
      if (Math.hypot(e.x - x, e.y - y) <= t.bombR) {
        if (this.damage(e, t.bombDmg, 'bomb')) k++;
      }
    }
    s.enemies = s.enemies.filter((e) => e.hp > 0);
    s.events.booms.push({ x, y, kills: k });
    const p = s.player;
    if (Math.hypot(p.x - x, p.y - y) <= t.bombR * 0.6) this.hurtPlayer(10, 'common');
  }

  /** 物置の扉の前で探す */
  nearCache(): Cache | null {
    const p = this.s.player;
    let best: Cache | null = null;
    let bd = 1e9;
    for (const c of this.s.caches) {
      if (c.taken) continue;
      const dx = Math.abs(c.x - p.x);
      const dy = Math.abs(c.y - p.y);
      if (dx <= 1.2 && dy <= 1.6 && dx < bd) {
        bd = dx;
        best = c;
      }
    }
    return best;
  }

  private search(): void {
    const s = this.s;
    const t = this.t;
    const p = s.player;
    const c = this.nearCache();
    if (!c) return;
    c.prog++;
    if (c.prog < t.searchTicks) return;
    c.taken = true;
    const m = s.metrics;
    m.cachesTaken++;
    if (s.director.phase === 'relax') m.relaxSearch++;
    else m.buildSearch++;
    let gain = 0;
    if (c.kind === 'ammo') {
      m.ammoTaken++;
      gain = Math.min(t.ammoGain, p.reserveMax - p.reserve);
      m.wasted += (t.ammoGain - gain) / t.ammoGain;
      p.reserve += gain;
    } else if (c.kind === 'med') {
      m.medTaken++;
      if (p.kits < t.kitsMax) {
        p.kits++;
        gain = 1;
      } else m.wasted += 1;
    } else {
      m.bombTaken++;
      if (p.bombs < t.bombsMax) {
        p.bombs++;
        gain = 1;
      } else m.wasted += 1;
    }
    s.events.opened.push({ x: c.x, y: c.y, kind: c.kind, gain });
  }

  private moveEnemies(): void {
    const s = this.s;
    const t = this.t;
    const p = s.player;
    const lure = s.bombsLive[0];
    const es = s.enemies;
    for (const e of es) {
      if (e.atkCd > 0) e.atkCd--;
      if (e.stun > 0) {
        e.stun--;
        if (e.stun === 0) e.state = 'chase';
        continue;
      }
      const dp = Math.hypot(p.x - e.x, p.y - e.y);
      if (e.state === 'idle') {
        if (dp <= t.wakeR) e.state = 'chase';
        else if (lure && e.kind === 'common' && Math.hypot(lure.x - e.x, lure.y - e.y) <= t.lureR) e.state = 'chase';
        else {
          // ふらつく
          if (this.rng() < 0.05) e.face = this.rng() < 0.5 ? -1 : 1;
          e.x += e.face * 0.03;
          continue;
        }
      }
      // 追う先（鳴り玉が鳴っている間は群れ（並の敵）はそちらへ）
      let tx = p.x;
      let ty = p.y;
      if (lure && e.kind === 'common' && Math.hypot(lure.x - e.x, lure.y - e.y) <= t.lureR + 2) {
        tx = lure.x;
        ty = lure.y;
      }
      const dx = tx - e.x;
      const dy = ty - e.y;
      const dd = Math.hypot(dx, dy);
      const range = e.kind === 'brute' ? t.bRange : t.cRange;
      if (dx !== 0) e.face = Math.sign(dx);
      const attacking = tx === p.x && dp <= range + (e.windup > 0 ? 0.4 : 0);
      if (e.kind === 'brute') {
        if (e.windup > 0) {
          e.windup++;
          if (e.windup >= t.bWindup) {
            if (dp <= range + 0.4) this.hurtPlayer(t.bDmg, 'brute');
            e.windup = 0;
            e.atkCd = 15;
          }
          continue;
        }
        if (attacking && e.atkCd <= 0) {
          e.windup = 1;
          continue;
        }
      } else if (attacking) {
        if (e.atkCd <= 0) {
          this.hurtPlayer(t.cDmg, 'common');
          e.atkCd = t.cAtkCd;
        }
        continue;
      }
      if (dd > 0.05) {
        const sp = e.kind === 'brute' ? t.bSpeed : t.cSpeed;
        const step = Math.min(sp, Math.max(0, dd - range * 0.8));
        e.x += (dx / dd) * step;
        e.y = clampY(e.y + (dy / dd) * step);
      }
    }
    // 重ならないように少し押し合う
    for (let i = 0; i < es.length; i++) {
      for (let j = i + 1; j < es.length; j++) {
        const a = es[i];
        const b = es[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (Math.abs(dx) > 0.7 || Math.abs(dy) > 0.7) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 < 0.36 && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const push = (0.6 - d) * 0.25;
          a.x -= (dx / d) * push;
          a.y = clampY(a.y - (dy / d) * push);
          b.x += (dx / d) * push;
          b.y = clampY(b.y + (dy / d) * push);
        } else if (d2 <= 1e-6) {
          b.y = clampY(b.y + 0.1);
        }
      }
    }
    // 遠く後ろに置いていかれた敵は消える
    s.enemies = es.filter((e) => e.x > p.x - 28 && e.x < s.len + 2);
  }

  private chaseNear(r: number): number {
    const p = this.s.player;
    let n = 0;
    for (const e of this.s.enemies) if (e.state !== 'idle' && Math.hypot(e.x - p.x, e.y - p.y) <= r) n++;
    return n;
  }

  private direct(advanced: boolean): void {
    const s = this.s;
    const t = this.t;
    const d = s.director;
    const p = s.player;
    const m = s.metrics;
    // 強度は、近くで追ってくる敵がいない間だけ下がる
    if (this.chaseNear(6) === 0) d.intensity = Math.max(0, d.intensity - t.decay);

    if (d.phase === 'build') {
      // 籠もり
      if (!advanced) {
        d.camp++;
        if (d.camp > t.campTicks) {
          d.mobBonus = Math.min(t.campMax, d.mobBonus + t.campBonus);
          d.mobIn--;
        }
      }
      // 徘徊者を前に置く
      d.wanderIn--;
      if (d.wanderIn <= 0) {
        d.wanderIn = Math.round(t.wanderEvery * this.rate());
        const idleAhead = s.enemies.filter((e) => e.state === 'idle' && e.x > p.x).length;
        if (s.tick - this.lastAdvance > t.stillTicks && this.rng() < t.stillChance) {
          // 立ち止まっていると、物音を聞きつけた徘徊者が横か後ろから寄ってくる（build の間だけ）
          const back = p.x - 9 > 1 && this.rng() < 0.6;
          for (let i = 0; i < t.stillGroup; i++) {
            const x = back ? p.x - 9 - this.rng() * 3 : Math.min(s.len - t.safeW - 1, p.x + 9 + this.rng() * 3);
            this.spawn('common', x, this.rng() < 0.5 ? YMIN : YMAX, true, false);
          }
        } else if (idleAhead < t.wanderCap) {
          const x = p.x + 12 + this.rng() * 14;
          if (x < s.len - t.safeW - 1) this.spawn('common', x, YMIN + this.rng() * (YMAX - YMIN), false, false);
        }
      }
      // 群れ
      d.mobIn--;
      if (d.mobIn === 30) s.events.mobWarn = true;
      if (d.mobIn <= 0) {
        this.spawnMob();
        d.mobIn = Math.round((t.mobMin + randInt(this.rng, t.mobMax - t.mobMin + 1)) * this.rate());

      }
      if (s.flat) {
        // 一定の量の対照: 静けさの物置は時計で開いて閉まる（量は指揮者ありの平均に合わせる）
        d.flatSupply--;
        if (d.flatSupply === t.relaxSec * 10) this.offerRelaxCaches();
        if (d.flatSupply <= 0) {
          this.closeRelaxCaches();
          d.flatSupply = t.flatEvery;
        }
      }
      if (!s.flat && d.intensity >= t.peakAt) {
        this.setPhase('peak');
        m.peaks++;
        if (m.firstPeak < 0) m.firstPeak = s.tick;
        d.calm = 0;
      }
    } else if (d.phase === 'peak') {
      if (this.chaseNear(t.calmR) === 0) d.calm++;
      else d.calm = 0;
      if (d.calm >= t.calmTicks) {
        // 凌いだ → 静けさ。前の徘徊者・遠くの敵は消す（道が空く）
        s.enemies = s.enemies.filter((e) => e.state !== 'idle' && Math.hypot(e.x - p.x, e.y - p.y) <= t.calmR);
        s.events.survived = { dmg: s.wave.dmg, kills: s.wave.kills, secs: Math.round((s.tick - s.wave.start) / 10) };
        m.survived++;
        d.relaxLen = d.relaxLeft = t.relaxSec * 10;
        this.setPhase('relax');
        this.offerRelaxCaches();
      }
    } else if (d.phase === 'relax') {
      m.relaxTicks++;
      d.relaxLeft -= advanced ? t.relaxBurnMove : 1;
      if (d.relaxLeft <= 0) {
        d.relaxLeft = 0;
        this.closeRelaxCaches();
        d.intensity = 0;
        d.wanderIn = 10;
        d.mobIn = Math.max(d.mobIn, 120);
        s.wave = { dmg: 0, kills: 0, start: s.tick };
        this.setPhase('build');
      }
    }
  }

  private closeRelaxCaches(): void {
    const s = this.s;
    for (const c of s.caches) {
      if (c.relax && !c.taken) {
        s.metrics.relaxMissed++;
        s.events.closed.push({ x: c.x, y: c.y, kind: c.kind });
      }
    }
    s.caches = s.caches.filter((c) => !c.relax || c.taken);
  }

  /** 静けさの物置: 自分の少し前（と少し後ろ）の壁に、中身の見える扉を開ける */
  private offerRelaxCaches(): void {
    const s = this.s;
    const t = this.t;
    const p = s.player;
    const lim = s.len - t.safeW - 2;
    const used: number[] = s.caches.filter((c) => !c.taken).map((c) => c.x);
    for (let i = 0; i < t.relaxCaches; i++) {
      let x = 0;
      for (let k = 0; k < 8; k++) {
        x = Math.round(p.x + (i === 0 ? -2 + this.rng() * 6 : 3 + this.rng() * (t.relaxAhead - 3)));
        if (!used.some((u) => Math.abs(u - x) < 3)) break;
      }
      x = Math.max(2, Math.min(lim, x));
      used.push(x);
      const r = this.rng();
      const kind: CacheKind = r < 0.45 ? 'ammo' : r < 0.75 ? 'med' : 'bomb';
      s.caches.push({ id: this.nextId++, x, y: this.rng() < 0.5 ? 0 : 6, kind, taken: false, prog: 0, relax: true });
      s.metrics.relaxOffered++;
    }
  }

  private spawnMob(): void {
    const s = this.s;
    const t = this.t;
    const d = s.director;
    const p = s.player;
    const camp = d.mobBonus >= 2;
    const n = Math.round(t.mobBase + t.mobPerCh * s.chapter + d.mobBonus);
    d.mobBonus = 0;
    s.metrics.mobs++;
    if (camp) s.metrics.campMobs++;
    const backOk = p.x - 14 > 1;
    const r = this.rng();
    const side: 'back' | 'front' | 'both' = !backOk ? 'front' : r < 0.5 ? 'back' : r < 0.75 ? 'both' : 'front';
    for (let i = 0; i < n; i++) {
      const back = side === 'back' || (side === 'both' && i % 2 === 0);
      const x = back ? p.x - 10 - this.rng() * 4 : Math.min(s.len - t.safeW - 1, p.x + 11 + this.rng() * 4);
      this.spawn('common', x, YMIN + this.rng() * (YMAX - YMIN), true, true);
    }
    if (s.chapter >= 1 && d.bruteOut < 1 && this.rng() < t.bruteChance * s.chapter) {
      d.bruteOut++;
      const x = side === 'front' || !backOk ? p.x + 15 : p.x - 15;
      this.spawn('brute', x, 3, true, true);
    }
    s.events.mob = { size: n, side };
  }

  private enterSafe(): void {
    const s = this.s;
    const t = this.t;
    const p = s.player;
    s.enemies = [];
    s.bombsLive = [];
    s.metrics.chapters++;
    p.reserve = Math.max(p.reserve, t.safeReserve);
    p.mag = p.magMax;
    p.reload = 0;
    p.healT = 0;
    if (p.kits < 1) p.kits = 1;
    s.director.phase = 'safe';
    s.director.safeLeft = 30;
    s.events.phase = 'safe';
    if (s.metrics.chapters >= s.chapters) {
      s.over = true;
      s.won = true;
      s.metrics.won = true;
    }
  }

  private nextChapter(): void {
    const s = this.s;
    const p = s.player;
    s.chapter++;
    p.x = 3;
    p.y = 3;
    p.maxX = 3;
    p.face = 1;
    s.director = this.freshDirector(this.t.mobFirst);
    s.wave = { dmg: 0, kills: 0, start: s.tick };
    this.layCaches();
    s.events.chapter = s.chapter;
    s.events.phase = 'build';
  }

  private finishTick(): void {
    const s = this.s;
    const m = s.metrics;
    const p = s.player;
    m.ticks = s.tick;
    if (s.tick % 100 === 0) {
      m.dmgWindows.push(this.winDmg);
      this.winDmg = 0;
    }
    const frac = s.director.phase === 'safe' || s.won ? 0 : Math.max(0, Math.min(1, (p.x - 3) / (s.len - this.t.safeW - 3)));
    m.progress = m.chapters + frac;
    m.score = Math.round((m.progress * 25 + (s.won ? 10 + p.hp / 5 : 0)) * 100) / 100;
    if (s.over && s.tick - this.lastHurt >= 150) m.quietSpans++;
  }
}
