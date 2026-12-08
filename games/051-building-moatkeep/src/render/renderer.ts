import { T_BASE, T_GRASS, T_MOAT, T_ROCK, T_WALL, type EnemyKind, type GameEvent, type GameState, type Side, type TrapKind } from '../core/types';
import { TUNE, trapCost } from '../core/game';
import {
  Interp,
  Particles,
  Floaters,
  Shake,
  Flash,
  Light,
  glowFrame,
  duskVignette,
  hereMarker,
  easeOutBack,
  clamp01,
  type LightSpot,
} from './juice';
import { drawEnemy, drawPlayer, drawShadow, drawLegend, tileGrass, tileRock, tileMoat, drawWall, drawSpike, drawBarrel, drawOilPot, drawKeep, type EnemyShape } from './sprites';

/** 1マスの大きさ（px） */
export const TS = 32;
export const HUD_H = 64;
export const LEG_H = 52;

const SIDE_NAME: Record<Side, string> = { N: '北', E: '東', S: '南', W: '西' };
const KIND_COLOR: Record<EnemyKind, string> = { grunt: '#8fbf4a', runner: '#d8a440', brute: '#a8523e' };
const KIND_SHAPE: Record<EnemyKind, EnemyShape> = { grunt: 'grunt', runner: 'runner', brute: 'brute' };
const KIND_NAME: Record<EnemyKind, string> = { grunt: '雑兵', runner: '走り', brute: '壊し屋' };
const SIDE_COLOR: Record<Side, string> = { N: '#ff6b5a', E: '#ffae3a', S: '#ff5aa8', W: '#c06bff' };

interface Banner {
  text: string;
  sub: string;
  color: string;
  at: number;
  ms: number;
}

/**
 * 描画（毎フレーム）。core の state と、tick ごとの出来事（events）を受けて手応えを出す。
 * 盤面の上の帯は使わず、節目の文字は盤面の外の HUD（上）に出す（050-final のスマホの課題: 帯が盤面を覆う）。
 */
export class Renderer {
  private ctx: CanvasRenderingContext2D;
  readonly cw: number;
  readonly ch: number;
  private pI = new Interp(190);
  private eI: Record<EnemyKind, Interp> = { grunt: new Interp(470), runner: new Interp(290), brute: new Interp(660) };
  private parts = new Particles(900);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light();
  private swingAt = -1e9;
  private squashAt = -1e9;
  private banner: Banner | null = null;
  private arrows: { fx: number; fy: number; tx: number; ty: number; at: number }[] = [];
  private lunge = new Map<number, { at: number; dx: number; dy: number }>();
  private baseHitAt = -1e9;
  private boomAt: { x: number; y: number; at: number }[] = [];
  private report: { lines: string[]; at: number } | null = null;
  private trapLabels: { x: number; y: number; text: string; at: number }[] = [];
  private fallAt = new Map<number, number>();
  private lastAim = -Math.PI / 2;
  private shotAt = -1e9;
  private now = 0;
  private lastState: GameState | null = null;
  /** v0.3.0: 掘る／積むのキーを押したまま（main が毎フレーム入れる）→ 歩く先に影の列 */
  trailWork: 'dig' | 'build' | null = null;
  /** v0.3.0: 燃えている堀のマス */
  private burnAt: { x: number; y: number; at: number }[] = [];
  /** v0.3.0: 堀から登った敵の知らせ（方角ごとにまとめる） */
  private climbAlerts: { side: Side; n: number; x: number; y: number; at: number; cells: { x: number; y: number; at: number }[] }[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.cw = TUNE.W * TS;
    this.ch = HUD_H + TUNE.H * TS + LEG_H;
    canvas.width = this.cw;
    canvas.height = this.ch;
    this.ctx = canvas.getContext('2d')!;
    // 帯の文字は盤面の外なので、数字の逃がし先は要らない
    this.floats.avoid = null;
  }

  reset(): void {
    this.banner = null;
    this.report = null;
    this.trapLabels = [];
    this.arrows = [];
    this.burnAt = [];
    this.climbAlerts = [];
    this.lastState = null;
  }

  /** 拠点から見た方角（堀から登った敵の知らせ用） */
  private sideOf(s: GameState, x: number, y: number): Side {
    const dx = x - (s.base.x + s.base.w / 2 - 0.5);
    const dy = y - (s.base.y + s.base.h / 2 - 0.5);
    return Math.abs(dy) >= Math.abs(dx) ? (dy < 0 ? 'N' : 'S') : dx < 0 ? 'W' : 'E';
  }

  /** 油壺から oilReach マス以内のつながった堀（core の chainCells と同じたどり方） */
  private oilCells(s: GameState, x0: number, y0: number): Set<number> {
    const i0 = y0 * s.W + x0;
    const seen = new Map<number, number>([[i0, 0]]);
    const q = [i0];
    for (let h = 0; h < q.length; h++) {
      const c = q[h];
      const d = seen.get(c)!;
      if (d >= TUNE.oilReach) continue;
      for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
        const nx = (c % s.W) + dx;
        const ny = ((c / s.W) | 0) + dy;
        if (nx < 0 || ny < 0 || nx >= s.W || ny >= s.H) continue;
        const m = ny * s.W + nx;
        if (seen.has(m) || s.tiles[m] !== T_MOAT) continue;
        seen.set(m, d + 1);
        q.push(m);
      }
    }
    return new Set(seen.keys());
  }

  /** 押した瞬間に振る（作業キー） */
  swing(): void {
    this.swingAt = performance.now();
  }

  refuse(why: string): void {
    const s = this.lastState;
    if (!s) return;
    const c = this.cellCenter(s.player.x, s.player.y);
    this.floats.add(c.x, c.y - 26, why, '#c8c8c8', 12, 1.2);
  }

  private cellCenter(x: number, y: number): { x: number; y: number } {
    return { x: x * TS + TS / 2, y: HUD_H + y * TS + TS / 2 };
  }

  private setBanner(text: string, sub: string, color: string, ms = 2600): void {
    this.banner = { text, sub, color, at: this.now, ms };
  }

  /** 押しっぱなしの範囲の作業: 続けて掘る／積むと「×N」を自分の頭の上に（v0.2.0） */
  private streak = { op: '', n: 0, at: -1e9 };
  private streakHit(s: GameState, op: string): void {
    const now = this.now;
    if (this.streak.op === op && now - this.streak.at < 700) this.streak.n++;
    else this.streak = { op, n: 1, at: now };
    this.streak.at = now;
    if (this.streak.n >= 3) {
      const c = this.cellCenter(s.player.x, s.player.y);
      this.floats.add(c.x + 14, c.y - 26, `${op === 'dig' ? '堀' : '壁'} ×${this.streak.n}`, op === 'dig' ? '#9fd0f0' : '#e0b47a', 12 + Math.min(6, this.streak.n), 0.6);
    }
  }

  /** 1tick 分の出来事を拾う */
  consume(s: GameState, events: GameEvent[]): void {
    const now = performance.now();
    this.now = now;
    for (const ev of events) {
      const c = ev.x !== undefined && ev.y !== undefined ? this.cellCenter(ev.x, ev.y) : { x: 0, y: 0 };
      switch (ev.t) {
        case 'dig':
          this.streakHit(s, 'dig');
          this.parts.emit(c.x, c.y, { count: 14, colors: ['#6b4a2f', '#85603e', '#3e2a18'], speed: [60, 170], angle: -Math.PI / 2, spread: 1.2, gravity: 420, life: [0.35, 0.7], size: [2, 4], floor: c.y + 12 });
          this.parts.emit(c.x, c.y, { count: 5, colors: ['rgba(150,120,90,0.5)'], shape: 'smoke', speed: [10, 30], life: [0.5, 0.9], size: [6, 10] });
          this.floats.add(c.x, c.y - 10, '+土1', '#e0b47a', 12, 0.8);
          this.swingAt = now;
          break;
        case 'unbuild':
          this.parts.emit(c.x, c.y, { count: 16, colors: ['#957049', '#6b4a2f'], speed: [50, 140], gravity: 300, life: [0.3, 0.6] });
          this.floats.add(c.x, c.y - 10, `解体 +土${ev.v}`, '#e0b47a', 12);
          this.swingAt = now;
          break;
        case 'build':
          this.streakHit(s, 'build');
          this.parts.emit(c.x, c.y + 10, { count: 12, colors: ['rgba(170,140,100,0.55)'], shape: 'smoke', speed: [20, 60], life: [0.5, 0.9], size: [6, 12] });
          this.parts.emit(c.x, c.y, { count: 8, colors: ev.v === 2 ? ['#c8ccd0', '#8d9096'] : ['#957049', '#7fae58'], speed: [40, 110], gravity: 300, life: [0.3, 0.6] });
          this.floats.add(c.x, c.y - 16, ev.v === 2 ? '厚壁!' : '土壁', ev.v === 2 ? '#dfe6ee' : '#e0b47a', ev.v === 2 ? 15 : 13);
          this.flash.hit('w' + (ev.y! * s.W + ev.x!), now, 160);
          this.shake.add(ev.v === 2 ? 0.12 : 0.06);
          this.swingAt = now;
          this.squashAt = now;
          break;
        case 'repair':
          this.parts.emit(c.x, c.y, { count: 10, colors: ['#ffe08a', '#ffffff'], shape: 'spark', speed: [40, 120], life: [0.25, 0.5] });
          this.floats.add(c.x, c.y - 16, '直した', '#9ee87a', 13);
          this.flash.hit('w' + (ev.y! * s.W + ev.x!), now, 160);
          this.swingAt = now;
          break;
        case 'bury': {
          const n = ev.n ?? 0;
          this.parts.emit(c.x, c.y, { count: 26 + n * 6, colors: ['#6b4a2f', '#85603e', '#3e2a18', '#2b3d4f'], speed: [80, 240], gravity: 500, life: [0.4, 0.9], size: [2, 5], floor: c.y + 14 });
          this.parts.emit(c.x, c.y, { count: 10, colors: ['rgba(140,110,80,0.6)'], shape: 'smoke', speed: [20, 70], life: [0.6, 1.1], size: [8, 16] });
          if (n > 0) {
            this.floats.add(c.x, c.y - 20, `生き埋め ×${n}`, '#ffcf5a', 14 + Math.min(10, n * 2), 1.3);
            this.shake.add(0.18 + n * 0.06);
          } else this.floats.add(c.x, c.y - 14, '埋め戻した', '#c8b08a', 12);
          this.swingAt = now;
          this.squashAt = now;
          break;
        }
        case 'buryChain': {
          // 崩れた土がつながった堀へ流れ込む（v0.2.0）
          const n = ev.n ?? 0;
          this.parts.emit(c.x, c.y, { count: 10 + n * 6, colors: ['#6b4a2f', '#85603e', '#2b3d4f'], speed: [40, 140], gravity: 420, life: [0.3, 0.7], size: [2, 4], floor: c.y + 12 });
          this.parts.emit(c.x, c.y + 4, { count: 1, colors: ['rgba(150,110,70,0.7)'], shape: 'ring', speed: [0, 0], life: [0.45, 0.45], size: [16, 16] });
          if (n > 0) this.floats.add(c.x, c.y - 12, `×${n}`, '#ffcf5a', 13, 0.9);
          break;
        }
        case 'trap':
          this.parts.emit(c.x, c.y, { count: 8, colors: ['#ffffff', '#ffd84a'], shape: 'spark', speed: [40, 100], life: [0.2, 0.45] });
          this.floats.add(c.x, c.y - 16, `${ev.kind === 'spike' ? 'トゲ' : ev.kind === 'oil' ? '油壺' : '樽'} -¥${trapCost((ev.kind ?? 'spike') as TrapKind)}`, '#ffd84a', 12);
          this.swingAt = now;
          break;
        case 'hitWall': {
          this.parts.emit(c.x, c.y - 4, { count: 4, colors: ['#957049', '#c8ccd0', '#5a3d24'], speed: [40, 120], gravity: 380, life: [0.25, 0.5], size: [2, 3] });
          this.flash.hit('w' + (ev.y! * s.W + ev.x!), now, 90);
          const e = s.enemies.find((q) => q.id === ev.id);
          if (e) this.lunge.set(e.id, { at: now, dx: ev.x! - e.x, dy: ev.y! - e.y });
          break;
        }
        case 'breakWall':
          this.parts.emit(c.x, c.y, { count: 34, colors: ev.v === 2 ? ['#8d9096', '#c8ccd0', '#5a5d62'] : ['#957049', '#6b4a2f', '#7fae58'], speed: [80, 260], gravity: 520, life: [0.4, 1.0], size: [3, 6], floor: c.y + 14 });
          this.parts.emit(c.x, c.y, { count: 14, colors: ['rgba(160,140,120,0.6)'], shape: 'smoke', speed: [20, 80], life: [0.7, 1.3], size: [10, 18] });
          this.floats.add(c.x, c.y - 20, '壁が破られた!', '#ff6b5a', 15, 1.3);
          this.shake.add(ev.v === 2 ? 0.45 : 0.32);
          break;
        case 'fall':
          this.parts.emit(c.x, c.y + 4, { count: 14, colors: ['#9fd0f0', '#e0f4ff', '#5d8db0'], shape: 'drop', speed: [60, 160], angle: -Math.PI / 2, spread: 1.1, gravity: 500, life: [0.3, 0.6] });
          this.parts.emit(c.x, c.y + 6, { count: 1, colors: ['rgba(200,230,255,0.8)'], shape: 'ring', speed: [0, 0], life: [0.5, 0.5], size: [18, 18] });
          this.floats.add(c.x, c.y - 14, '落ちた', '#9fd0f0', 12, 0.8);
          if (ev.id !== undefined) this.fallAt.set(ev.id, now);
          break;
        case 'climb': {
          this.parts.emit(c.x, c.y + 4, { count: 8, colors: ['#9fd0f0', '#e0f4ff'], shape: 'drop', speed: [40, 110], angle: -Math.PI / 2, spread: 1, gravity: 400, life: [0.25, 0.5] });
          // v0.3.0: 堀から登った敵の知らせ（同じ方角の3秒以内はまとめて「北の堀から3体登った」）
          if (s.phase === 'wave' && ev.x !== undefined && ev.y !== undefined) {
            const side = this.sideOf(s, ev.x, ev.y);
            const g = this.climbAlerts.find((a) => a.side === side && now - a.at < 3000);
            if (g) {
              g.n++;
              g.at = now;
              g.x = ev.x;
              g.y = ev.y;
              g.cells.push({ x: ev.x, y: ev.y, at: now });
            } else this.climbAlerts.push({ side, n: 1, x: ev.x, y: ev.y, at: now, cells: [{ x: ev.x, y: ev.y, at: now }] });
          }
          break;
        }
        case 'burnCell':
          this.burnAt.push({ x: ev.x!, y: ev.y!, at: now });
          this.parts.emit(c.x, c.y, { count: 12, colors: ['#fff1a8', '#ffa630', '#e8532b'], speed: [40, 140], angle: -Math.PI / 2, spread: 0.9, gravity: -60, life: [0.35, 0.8], size: [3, 6] });
          this.parts.emit(c.x, c.y - 6, { count: 4, colors: ['rgba(60,50,45,0.6)'], shape: 'smoke', speed: [20, 50], angle: -Math.PI / 2, spread: 0.6, life: [0.8, 1.4], size: [8, 14] });
          break;
        case 'burn': {
          const n = ev.n ?? 0;
          this.floats.add(c.x, c.y - 24, n > 0 ? `油 ×${n} 撃破!` : '油が燃えた', '#ff8a3a', 16 + Math.min(10, n * 2), 1.4);
          this.shake.add(0.3 + n * 0.04);
          this.boomAt.push({ x: c.x, y: c.y, at: now });
          break;
        }
        case 'planKeep':
          this.setBanner('外堀の作り方に切り替えた', '「次の1つ」が外堀・内壁の手順を勧める', '#9fd0f0', 2600);
          break;
        case 'spike':
          this.parts.emit(c.x, c.y, { count: 4, colors: ['#ffffff', '#ff9a8a'], shape: 'spark', speed: [40, 110], life: [0.15, 0.3] });
          break;
        case 'hurt':
          if (ev.id !== undefined) this.flash.hit('e' + ev.id, now, 130);
          break;
        case 'kill': {
          const col = KIND_COLOR[(ev.kind as EnemyKind) ?? 'grunt'];
          this.parts.emit(c.x, c.y, { count: ev.kind === 'brute' ? 26 : 14, colors: [col, '#2a2a2a', '#ffffff'], speed: [60, 200], gravity: 300, life: [0.35, 0.8], size: [2, 5] });
          this.parts.emit(c.x, c.y - 6, { count: 3, colors: ['#ffd84a'], shape: 'circle', speed: [40, 90], angle: -Math.PI / 2, spread: 0.6, gravity: 360, life: [0.4, 0.7], size: [3, 4] });
          this.floats.add(c.x, c.y - 12, `+¥${ev.v ?? 1}`, '#ffd84a', 12, 0.8);
          break;
        }
        case 'boom': {
          const n = ev.n ?? 0;
          this.parts.emit(c.x, c.y, { count: 60, colors: ['#fff1a8', '#ffa630', '#e8532b', '#5a5a5a'], speed: [120, 380], life: [0.35, 0.9], size: [3, 7], drag: 2 });
          this.parts.emit(c.x, c.y, { count: 2, colors: ['rgba(255,200,120,0.9)'], shape: 'ring', speed: [0, 0], life: [0.5, 0.6], size: [TS * 2.5, TS * 2.5] });
          this.parts.emit(c.x, c.y, { count: 18, colors: ['rgba(80,70,60,0.6)'], shape: 'smoke', speed: [30, 120], life: [0.8, 1.5], size: [12, 22] });
          this.floats.add(c.x, c.y - 24, n > 0 ? `樽 ×${n} 撃破!` : '樽 ドン!', '#ffa630', 16 + Math.min(10, n * 2), 1.4);
          this.shake.add(0.55);
          this.boomAt.push({ x: c.x, y: c.y, at: now });
          break;
        }
        case 'base': {
          this.baseHitAt = now;
          this.shake.add(0.3);
          this.parts.emit(c.x, c.y, { count: 10, colors: ['#ff6b5a', '#ffffff'], shape: 'spark', speed: [60, 160], life: [0.2, 0.45] });
          const b = this.cellCenter(s.base.x + 1, s.base.y);
          this.floats.add(b.x - TS / 2, b.y - 20, `拠点 -${ev.v}`, '#ff5a4a', 15, 1.1);
          break;
        }
        case 'shot': {
          const b = this.cellCenter(s.base.x, s.base.y);
          const fx = b.x + TS * 0.35;
          const fy = b.y - 2;
          this.arrows.push({ fx, fy, tx: c.x, ty: c.y - 6, at: now });
          this.lastAim = Math.atan2(c.y - fy, c.x - fx);
          this.shotAt = now;
          break;
        }
        case 'bigKill':
          this.setBanner(`まとめて ×${ev.n} 撃破!`, '', '#ffcf5a', 1800);
          break;
        case 'waveStart': {
          const spec = s.nextWave;
          const sides = spec ? spec.sides.map((q) => SIDE_NAME[q]).join('・') : '';
          this.setBanner(`大波 ${ev.n}/${s.waves} が来た!`, `${sides}から ${ev.v}体`, '#ff6b5a', 3000);
          this.shake.add(0.25);
          break;
        }
        case 'waveEnd': {
          const r = s.reports[s.reports.length - 1];
          if (r) {
            const parts: string[] = [];
            if (r.kills.base) parts.push(`弩 ${r.kills.base}`);
            if (r.kills.spike) parts.push(`トゲ ${r.kills.spike}`);
            if (r.kills.barrel) parts.push(`樽 ${r.kills.barrel}`);
            if (r.kills.bury) parts.push(`生き埋め ${r.kills.bury}`);
            if (r.kills.oil) parts.push(`油 ${r.kills.oil}`);
            const br = (Object.keys(r.breachBySide) as Side[]).filter((k) => r.breachBySide[k] > 0).map((k) => `${SIDE_NAME[k]}${r.breachBySide[k]}`);
            this.report = {
              lines: [
                `大波 ${r.wave + 1} の戦績: ${parts.join('・') || '撃破なし'}`,
                `落ちた ${r.falls}・壊された壁 ${r.wallsBroken}・抜かれた ${r.breaches}${br.length ? `（${br.join('・')}）` : ''}・拠点 -${r.baseDmg}`,
              ],
              at: now,
            };
            for (const t of r.perTrap) this.trapLabels.push({ x: t.x, y: t.y, text: `${t.kills}体`, at: now });
            this.setBanner(r.breaches === 0 ? `大波 ${r.wave + 1} を守り切った!` : `大波 ${r.wave + 1} を凌いだ`, `抜かれた ${r.breaches}・拠点 -${r.baseDmg}`, r.breaches === 0 ? '#9ee87a' : '#ffd84a', 3200);
          }
          break;
        }
        case 'bonus':
          this.floats.add(this.cellCenter(s.base.x + 1, s.base.y).x - TS / 2, this.cellCenter(s.base.x, s.base.y).y - 34, `+¥${ev.v}`, '#ffd84a', 15, 1.4);
          break;
        case 'won':
          this.setBanner('守り切った!', `拠点 ${s.base.hp}/${s.base.maxHp}・点 ${s.score}（R でもう一度）`, '#9ee87a', 1e9);
          break;
        case 'lost':
          this.setBanner('拠点が落ちた', `大波 ${s.wave + 1} で・点 ${s.score}（R でもう一度）`, '#ff5a4a', 1e9);
          break;
        case 'refuse':
          if (ev.why) {
            const p = this.cellCenter(s.player.x, s.player.y);
            this.floats.add(p.x, p.y - 26, ev.why, '#c8c8c8', 12, 1.2);
          }
          break;
        case 'spawn':
          this.parts.emit(c.x, c.y, { count: 5, colors: ['rgba(120,100,80,0.6)'], shape: 'smoke', speed: [10, 40], life: [0.4, 0.7], size: [6, 10] });
          break;
      }
    }
    this.lastState = s;
  }

  // ───────────── 描画 ─────────────

  draw(s: GameState, now: number, dt: number): void {
    this.now = now;
    this.lastState = s;
    const ctx = this.ctx;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    ctx.fillStyle = '#121519';
    ctx.fillRect(0, 0, this.cw, this.ch);

    const off = this.shake.offset(now, 9);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, HUD_H, this.cw, TUNE.H * TS);
    ctx.clip();
    ctx.translate(off.x, off.y);
    this.drawBoard(s, now);
    ctx.restore();

    this.drawHud(s, now);
    this.drawLegendBar();
  }

  private drawBoard(s: GameState, now: number): void {
    const ctx = this.ctx;
    const { W, H } = s;
    const isMoat = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && s.tiles[y * W + x] === T_MOAT;
    // 地面
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const px = x * TS;
        const py = HUD_H + y * TS;
        const t = s.tiles[y * W + x];
        if (t === T_MOAT) tileMoat(ctx, px, py, TS, x, y, [!isMoat(x, y - 1), !isMoat(x + 1, y), !isMoat(x, y + 1), !isMoat(x - 1, y)], now);
        else if (t === T_ROCK) {
          tileGrass(ctx, px, py, TS, x, y);
          tileRock(ctx, px + 1, py + 1, TS - 2, x, y, '#6d6a64');
        } else tileGrass(ctx, px, py, TS, x, y);
      }
    // 盤の端（敵の出る所）
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(0, HUD_H, W * TS, TS);
    ctx.fillRect(0, HUD_H + (H - 1) * TS, W * TS, TS);
    ctx.fillRect(0, HUD_H + TS, TS, (H - 2) * TS);
    ctx.fillRect((W - 1) * TS, HUD_H + TS, TS, (H - 2) * TS);
    // 弩の射程（薄い輪）
    {
      const b = s.base;
      const r = TUNE.baseRange;
      ctx.save();
      ctx.strokeStyle = 'rgba(255,230,150,0.22)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.5;
      ctx.strokeRect((b.x - r) * TS + 1, HUD_H + (b.y - r) * TS + 1, (b.w + r * 2) * TS - 2, (b.h + r * 2) * TS - 2);
      ctx.restore();
    }
    // 予想の道
    this.drawPaths(s, now);
    // 罠（地面の高さ）
    for (const tr of s.traps) {
      const px = tr.x * TS;
      const py = HUD_H + tr.y * TS;
      const inW = s.tiles[tr.y * W + tr.x] === T_MOAT;
      if (tr.kind === 'spike') drawSpike(ctx, px, py, TS, inW, tr.dur / TUNE.spikeDur, now);
      else if (tr.kind === 'oil') {
        // 油壺: つながった堀に沈んだ敵の数（n/3）で油膜と火が育つ。届く堀を薄い油の色で
        const cells = this.oilCells(s, tr.x, tr.y);
        let sunk = 0;
        for (const e of s.enemies) if (e.stuck > 0 && cells.has(e.y * W + e.x)) sunk++;
        ctx.save();
        ctx.fillStyle = `rgba(120,70,40,${0.12 + 0.05 * Math.sin(now / 300)})`;
        for (const c of cells) if (c !== tr.y * W + tr.x) ctx.fillRect((c % W) * TS + 3, HUD_H + ((c / W) | 0) * TS + 3, TS - 6, TS - 6);
        ctx.restore();
        drawOilPot(ctx, px, py, TS, clamp01(sunk / TUNE.oilTrigger), now);
        if (sunk > 0) this.smallLabel(px + TS / 2, py - 2, `${sunk}/${TUNE.oilTrigger}`, '#ff9a5a');
      } else {
        let near = 0;
        for (const e of s.enemies) if (Math.abs(e.x - tr.x) <= 1 && Math.abs(e.y - tr.y) <= 1) near++;
        drawBarrel(ctx, px, py, TS, clamp01(near / TUNE.barrelTrigger), now);
        if (near > 0) this.smallLabel(px + TS / 2, py - 2, `${near}/${TUNE.barrelTrigger}`, '#ffb36a');
      }
    }
    // 燃えている堀（0.9 秒）
    this.burnAt = this.burnAt.filter((b) => now - b.at < 900);
    for (const b of this.burnAt) {
      const k = (now - b.at) / 900;
      ctx.fillStyle = `rgba(255,${140 - k * 80},40,${0.55 * (1 - k)})`;
      ctx.fillRect(b.x * TS, HUD_H + b.y * TS, TS, TS);
    }
    // 範囲の作業の影の列（押したまま歩くと、今いるマスと向きの先2マスに作業する）
    this.drawTrailGhost(s, now);
    // 次の1つ
    if (s.hint && !s.over) {
      const pulse = 0.5 + 0.5 * Math.sin(now / 220);
      glowFrame(ctx, s.hint.x * TS + 1, HUD_H + s.hint.y * TS + 1, TS - 2, TS - 2, '#ffd84a', pulse);
    }
    // 向いているマス
    this.drawTarget(s, now);
    // 行ごとに: 壁 → 敵・自分 → 砦（奥から手前へ）
    const ents: { y: number; draw: () => void }[] = [];
    const keep = new Set<number>();
    for (const e of s.enemies) {
      keep.add(e.id);
      const ip = this.eI[e.kind].get(e.id, e.x, e.y, now);
      ents.push({ y: ip.y, draw: () => this.drawEnemyAt(s, e, ip, now) });
    }
    for (const k of Object.values(this.eI)) k.keep(keep);
    const pp = this.pI.get('p', s.player.x, s.player.y, now);
    ents.push({ y: pp.y + 0.01, draw: () => this.drawPlayerAt(s, pp, now) });
    ents.sort((a, b) => a.y - b.y);
    let ei = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (s.tiles[i] !== T_WALL) continue;
        const max = s.wallLvl[i] === 2 ? TUNE.wall2Hp : TUNE.wall1Hp;
        const fl = this.flash.level('w' + i, now, 160);
        ctx.save();
        if (fl > 0) ctx.translate(0, -fl * 2);
        drawWall(ctx, x * TS, HUD_H + y * TS, TS, s.wallLvl[i], s.wallHp[i] / max, x, y);
        if (fl > 0) {
          ctx.fillStyle = `rgba(255,255,255,${fl * 0.45})`;
          ctx.fillRect(x * TS + 1, HUD_H + y * TS - TS * 0.22, TS - 2, TS * 1.22);
        }
        ctx.restore();
        if (s.wallHp[i] < max) this.bar(x * TS + 3, HUD_H + y * TS - TS * 0.22 - 5, TS - 6, s.wallHp[i] / max, s.wallLvl[i] === 2 ? '#c8d4e0' : '#e0b47a');
      }
      if (y === s.base.y + s.base.h - 1) {
        const b = s.base;
        const rec = clamp01(1 - (now - this.shotAt) / 140);
        drawKeep(ctx, b.x * TS, HUD_H + b.y * TS, TS, b.hp / b.maxHp, now, this.lastAim, rec);
        const hitK = clamp01(1 - (now - this.baseHitAt) / 260);
        if (hitK > 0) {
          ctx.fillStyle = `rgba(255,60,40,${hitK * 0.4})`;
          ctx.fillRect(b.x * TS, HUD_H + b.y * TS - TS * 0.3, TS * 2, TS * 2.3);
        }
      }
      while (ei < ents.length && ents[ei].y < y + 0.5) ents[ei++].draw();
    }
    while (ei < ents.length) ents[ei++].draw();
    // 弩の矢
    this.arrows = this.arrows.filter((a) => now - a.at < 140);
    for (const a of this.arrows) {
      const k = (now - a.at) / 140;
      const x = a.fx + (a.tx - a.fx) * k;
      const y = a.fy + (a.ty - a.fy) * k;
      const ang = Math.atan2(a.ty - a.fy, a.tx - a.fx);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ang);
      ctx.strokeStyle = '#f4e2b0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-9, 0);
      ctx.lineTo(4, 0);
      ctx.stroke();
      ctx.fillStyle = '#dfe6ee';
      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(2, -2.5);
      ctx.lineTo(2, 2.5);
      ctx.fill();
      ctx.restore();
    }
    this.parts.draw(ctx, 0, 0);
    // 夜（大波の間）
    const night = s.phase === 'wave' ? 0.5 : 0;
    const duskK = s.phase === 'prep' && s.countdown < 100 ? (100 - s.countdown) / 100 : 0;
    if (night > 0) {
      const spots: LightSpot[] = [];
      const kc = this.cellCenter(s.base.x, s.base.y);
      spots.push({ x: kc.x + TS / 2, y: kc.y + TS / 2 - HUD_H, r: TS * 5.5, power: 0.9, flicker: 0.05 });
      spots.push({ x: pp.x * TS + TS / 2, y: pp.y * TS + TS / 2, r: TS * 2.6, power: 0.85, flicker: 0.04 });
      // 堀でもがく敵の所は水が月明かりを返す（夜でも沈んだ走りが見える、v0.2.0）
      for (const e of s.enemies) if (e.stuck > 0) spots.push({ x: e.x * TS + TS / 2, y: e.y * TS + TS / 2, r: TS * 0.9, power: 0.55, flicker: 0.1 });
      for (const tr of s.traps) if (tr.kind !== 'spike') spots.push({ x: tr.x * TS + TS / 2, y: tr.y * TS + TS / 2, r: TS * 1.1, power: 0.5, flicker: 0.2 });
      this.boomAt = this.boomAt.filter((b) => now - b.at < 600);
      for (const b of this.boomAt) spots.push({ x: b.x, y: b.y - HUD_H, r: TS * 5 * (1 - (now - b.at) / 600), power: 1 });
      this.light.draw(ctx, 0, HUD_H, s.W * TS, s.H * TS, night, '#0a1030', spots, now);
      // 暗がりで光る目
      for (const e of s.enemies) {
        const ip = this.eI[e.kind].get(e.id, e.x, e.y, now);
        const cx = ip.x * TS + TS / 2;
        const cy = HUD_H + ip.y * TS + TS * 0.38 + (e.stuck > 0 ? TS * 0.25 : 0);
        ctx.fillStyle = e.kind === 'brute' ? 'rgba(255,90,60,0.9)' : 'rgba(255,220,90,0.85)';
        ctx.fillRect(cx - 4, cy, 2.5, 2.5);
        ctx.fillRect(cx + 2, cy, 2.5, 2.5);
      }
    }
    if (duskK > 0) {
      ctx.save();
      ctx.translate(0, HUD_H);
      duskVignette(ctx, s.W * TS, s.H * TS, duskK * 0.8);
      ctx.restore();
    }
    // 出てくる方角の印（盤の縁）
    this.drawSideMarks(s, now);
    // 堀から登った敵の知らせ
    this.drawClimbAlerts(s, now);
    // 罠ごとの撃破（波のあと 6 秒）
    this.trapLabels = this.trapLabels.filter((l) => now - l.at < 6000);
    for (const l of this.trapLabels) {
      const k = clamp01((now - l.at) / 300);
      const c = this.cellCenter(l.x, l.y);
      ctx.save();
      ctx.globalAlpha = now - l.at > 5000 ? 1 - (now - l.at - 5000) / 1000 : 1;
      ctx.font = `bold ${Math.round(14 * easeOutBack(k))}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      const w = ctx.measureText(l.text).width + 10;
      ctx.fillRect(c.x - w / 2, c.y - 30, w, 18);
      ctx.fillStyle = '#ffd84a';
      ctx.fillText(l.text, c.x, c.y - 16);
      ctx.restore();
    }
    this.floats.draw(ctx, 0, 0);
    // 波の戦績（盤面の下の 12% 以内）
    if (this.report && now - this.report.at < 7000) {
      const k = clamp01((now - this.report.at) / 250);
      const a = now - this.report.at > 6200 ? 1 - (now - this.report.at - 6200) / 800 : 1;
      const h = 52;
      const y0 = HUD_H + s.H * TS - h * k;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = 'rgba(10,14,20,0.82)';
      ctx.fillRect(0, y0, s.W * TS, h);
      ctx.fillStyle = '#ffd84a';
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(this.report.lines[0], 12, y0 + 20);
      ctx.fillStyle = '#dfe6ee';
      ctx.font = '13px sans-serif';
      ctx.fillText(this.report.lines[1], 12, y0 + 41);
      ctx.restore();
    }
    // 拠点が叩かれた時の赤い縁
    const hk = clamp01(1 - (now - this.baseHitAt) / 400);
    if (hk > 0) {
      ctx.save();
      ctx.strokeStyle = `rgba(255,40,30,${hk * 0.7})`;
      ctx.lineWidth = 14;
      ctx.strokeRect(7, HUD_H + 7, s.W * TS - 14, s.H * TS - 14);
      ctx.restore();
    }
  }

  private drawPaths(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const dash = (now / 40) % 16;
    for (let j = 0; j < s.paths.length; j++) {
      const p = s.paths[j];
      const mid = j % 3 === 1;
      ctx.strokeStyle = SIDE_COLOR[p.side];
      ctx.globalAlpha = s.phase === 'prep' ? (mid ? 0.85 : 0.45) : mid ? 0.5 : 0.25;
      ctx.lineWidth = mid ? 3 : 2;
      ctx.setLineDash([8, 8]);
      ctx.lineDashOffset = -dash;
      ctx.beginPath();
      p.cells.forEach(([x, y], k) => {
        const c = this.cellCenter(x, y);
        const ox = (j % 3) * 3 - 3;
        if (k === 0) ctx.moveTo(c.x + ox, c.y + ox);
        else ctx.lineTo(c.x + ox, c.y + ox);
      });
      ctx.stroke();
      // 壁を叩く所に拳の印
      ctx.setLineDash([]);
      for (const [x, y] of p.cells) {
        if (s.tiles[y * s.W + x] === T_WALL && mid) {
          const c = this.cellCenter(x, y);
          ctx.globalAlpha = 0.9;
          ctx.fillStyle = SIDE_COLOR[p.side];
          ctx.beginPath();
          ctx.arc(c.x + 10, c.y - 12, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#000';
          ctx.font = 'bold 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('!', c.x + 10, c.y - 8.5);
        }
        if (s.tiles[y * s.W + x] === T_BASE) break;
      }
    }
    ctx.restore();
  }

  private drawSideMarks(s: GameState, now: number): void {
    const spec = s.nextWave;
    if (!spec || s.over) return;
    const ctx = this.ctx;
    const per = Math.ceil((spec.grunt + spec.runner + spec.brute) / spec.sides.length);
    for (const side of spec.sides) {
      const bob = Math.sin(now / 200) * 3;
      let x = (s.W * TS) / 2;
      let y = HUD_H + (s.H * TS) / 2;
      let rot = 0;
      if (side === 'N') {
        y = HUD_H + 14 + bob;
        rot = Math.PI / 2;
      } else if (side === 'S') {
        y = HUD_H + s.H * TS - 14 - bob;
        rot = -Math.PI / 2;
      } else if (side === 'W') {
        x = 14 + bob;
        rot = 0;
      } else {
        x = s.W * TS - 14 - bob;
        rot = Math.PI;
      }
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = SIDE_COLOR[side];
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 2;
      ctx.save();
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(-6, -9);
      ctx.lineTo(-6, 9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      const label = s.phase === 'prep' ? `${SIDE_NAME[side]} ${per}体` : SIDE_NAME[side];
      const ly = side === 'N' ? 22 : side === 'S' ? -14 : 24;
      const lx = side === 'W' ? 18 : side === 'E' ? -18 : 0;
      ctx.lineWidth = 3;
      ctx.strokeText(label, lx, ly);
      ctx.fillText(label, lx, ly);
      ctx.restore();
    }
  }

  /** v0.3.0: 押したまま歩く時の影の列（今いるマス＋向きの先2マス。作業できるマスだけ） */
  private drawTrailGhost(s: GameState, now: number): void {
    const w = this.trailWork;
    if (!w || s.over || !TUNE.trail) return;
    const ctx = this.ctx;
    const p = s.player;
    const d = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[p.face];
    const a = 0.35 + 0.15 * Math.sin(now / 160);
    let soil = s.soil;
    for (let k = 0; k < 3; k++) {
      const x = p.x + d[0] * k;
      const y = p.y + d[1] * k;
      if (x <= 0 || y <= 0 || x >= s.W - 1 || y >= s.H - 1) break;
      const t = s.tiles[y * s.W + x];
      if (t === T_ROCK || t === T_BASE) break;
      if (t !== T_GRASS || s.traps.some((q) => q.x === x && q.y === y)) continue;
      if (w === 'build') {
        if (soil < TUNE.wall1Soil) break;
        soil -= TUNE.wall1Soil;
      }
      const px = x * TS;
      const py = HUD_H + y * TS;
      ctx.save();
      ctx.globalAlpha = a * (1 - k * 0.25);
      if (w === 'dig') {
        ctx.fillStyle = '#2b5f86';
        ctx.fillRect(px + 3, py + 3, TS - 6, TS - 6);
      } else {
        ctx.fillStyle = '#8a6340';
        ctx.fillRect(px + 3, py - TS * 0.15, TS - 6, TS * 1.05);
      }
      ctx.globalAlpha = 0.9 * (1 - k * 0.25);
      ctx.strokeStyle = w === 'dig' ? '#9fd0f0' : '#e0b47a';
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px + 3, py + 3, TS - 6, TS - 6);
      ctx.restore();
    }
  }

  /** v0.3.0: 堀から登った敵の知らせ: 登ったマスに拠点へ向く赤い矢印、方角ごとに「北の堀から3体登った」（v2 レビュー軽微#4） */
  private drawClimbAlerts(s: GameState, now: number): void {
    this.climbAlerts = this.climbAlerts.filter((a) => now - a.at < 2600);
    if (!this.climbAlerts.length) return;
    const ctx = this.ctx;
    const bx = (s.base.x + s.base.w / 2) * TS;
    const by = HUD_H + (s.base.y + s.base.h / 2) * TS;
    for (const a of this.climbAlerts) {
      for (const c of a.cells) {
        const age = now - c.at;
        if (age > 2000) continue;
        const cc = this.cellCenter(c.x, c.y);
        const ang = Math.atan2(by - cc.y, bx - cc.x);
        const push = ((now / 12) % 10) - 5;
        ctx.save();
        ctx.globalAlpha = 1 - age / 2000;
        ctx.translate(cc.x + Math.cos(ang) * (14 + push), cc.y + Math.sin(ang) * (14 + push));
        ctx.rotate(ang);
        ctx.fillStyle = '#ff5a4a';
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(9, 0);
        ctx.lineTo(-5, -7);
        ctx.lineTo(-2, 0);
        ctx.lineTo(-5, 7);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      const age = now - a.at;
      const k = easeOutBack(clamp01((now - a.cells[0].at) / 220));
      const c = this.cellCenter(a.x, a.y);
      const text = `${SIDE_NAME[a.side]}の堀から${a.n}体登った!`;
      ctx.save();
      ctx.globalAlpha = age > 2000 ? 1 - (age - 2000) / 600 : 1;
      ctx.font = `bold ${Math.round(13 * k)}px sans-serif`;
      ctx.textAlign = 'center';
      const w = ctx.measureText(text).width + 12;
      const tx = Math.max(w / 2 + 4, Math.min(s.W * TS - w / 2 - 4, c.x));
      const ty = Math.max(HUD_H + 18, c.y - 26);
      ctx.fillStyle = 'rgba(40,0,0,0.75)';
      ctx.fillRect(tx - w / 2, ty - 14, w, 19);
      ctx.strokeStyle = '#ff5a4a';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(tx - w / 2, ty - 14, w, 19);
      ctx.fillStyle = '#ffb0a0';
      ctx.fillText(text, tx, ty);
      ctx.restore();
    }
  }

  private drawTarget(s: GameState, now: number): void {
    if (s.over) return;
    const p = s.player;
    const d = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[p.face];
    const tx = p.x + d[0];
    const ty = p.y + d[1];
    if (tx < 0 || ty < 0 || tx >= s.W || ty >= s.H) return;
    const ctx = this.ctx;
    const t = s.tiles[ty * s.W + tx];
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.lineDashOffset = -(now / 60) % 7;
    ctx.strokeRect(tx * TS + 2, HUD_H + ty * TS + 2, TS - 4, TS - 4);
    ctx.restore();
    let label = '';
    const i = ty * s.W + tx;
    if (t === T_WALL) {
      const max = s.wallLvl[i] === 2 ? TUNE.wall2Hp : TUNE.wall1Hp;
      label = s.wallHp[i] < max ? 'K 直す 土1' : s.wallLvl[i] === 1 ? `K 厚壁 土${TUNE.wall2Soil}` : 'J 解体';
    } else if (t === T_MOAT) label = TUNE.oil ? `K 埋め戻す 土1 / 3 油¥${TUNE.oilCost}` : 'K 埋め戻す 土1';
    else if (t !== T_ROCK && t !== T_BASE) label = `J 堀 / K 壁 土${TUNE.wall1Soil}`;
    if (label) this.smallLabel(tx * TS + TS / 2, HUD_H + ty * TS + TS + 12, label, '#ffffff');
  }

  private smallLabel(cx: number, y: number, text: string, color: string): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    const w = ctx.measureText(text).width + 8;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(cx - w / 2, y - 11, w, 14);
    ctx.fillStyle = color;
    ctx.fillText(text, cx, y);
    ctx.restore();
  }

  private bar(x: number, y: number, w: number, k: number, color: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x - 1, y - 1, w + 2, 5);
    ctx.fillStyle = k > 0.5 ? color : k > 0.25 ? '#ffb040' : '#ff5a4a';
    ctx.fillRect(x, y, w * clamp01(k), 3);
  }

  private drawEnemyAt(s: GameState, e: GameState['enemies'][number], ip: { x: number; y: number; walk: number; moving: boolean; face: number }, now: number): void {
    const ctx = this.ctx;
    let cx = ip.x * TS + TS / 2;
    let cy = HUD_H + ip.y * TS + TS / 2;
    const size = e.kind === 'brute' ? TS * 1.05 : e.kind === 'runner' ? TS * 0.78 : TS * 0.88;
    const inMoat = s.tiles[e.y * s.W + e.x] === T_MOAT && e.stuck > 0;
    const lg = this.lunge.get(e.id);
    let lunge = 0;
    if (lg) {
      const k = (now - lg.at) / 220;
      if (k >= 1) this.lunge.delete(e.id);
      else {
        lunge = Math.sin(k * Math.PI);
        cx += lg.dx * lunge * 7;
        cy += lg.dy * lunge * 7;
      }
    }
    const fl = this.flash.level('e' + e.id, now, 130);
    if (inMoat) {
      // 堀の中: 胸まで水に沈み、もがく
      const fa = this.fallAt.get(e.id) ?? now - 1000;
      const drop = clamp01((now - fa) / 180);
      const wob = Math.sin(now / 90 + e.id) * 2.5;
      ctx.save();
      ctx.beginPath();
      ctx.rect(cx - TS, cy - TS * 1.5, TS * 2, TS * 1.5 + 4 * drop);
      ctx.clip();
      drawEnemy(ctx, cx + wob, cy + TS * 0.16 * drop, size, KIND_SHAPE[e.kind], KIND_COLOR[e.kind], ip.face, { flash: fl, squash: Math.sin(now / 120 + e.id) * 0.06 });
      ctx.restore();
      ctx.strokeStyle = 'rgba(200,230,255,0.7)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 5, size * 0.42 + Math.sin(now / 140) * 1.5, 4, 0, 0, Math.PI * 2);
      ctx.stroke();
      // 沈んだ敵の種類の印（頭の上の小さな三角、種類の色）
      ctx.fillStyle = KIND_COLOR[e.kind];
      ctx.strokeStyle = '#0b0f14';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      const my = cy - size * 0.55 - 12;
      ctx.moveTo(cx - 5, my - 6);
      ctx.lineTo(cx + 5, my - 6);
      ctx.lineTo(cx, my);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // 登るまでの残り
      ctx.strokeStyle = '#9fd0f0';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy - size * 0.55, 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (Math.min(1, e.stuck / TUNE.moatStuck)));
      ctx.stroke();
    } else {
      drawShadow(ctx, cx, cy + size * 0.42, size * 0.7);
      const bob = ip.moving ? ip.walk : 0;
      drawEnemy(ctx, cx, cy - 2, size, KIND_SHAPE[e.kind], KIND_COLOR[e.kind], ip.face, { bob, flash: fl, lunge, windup: e.bashing >= 0 && !lg ? 0.3 + 0.2 * Math.sin(now / 120 + e.id) : 0 });
    }
    if (e.scout) this.smallLabel(cx, cy - size * 0.62, '偵察', '#c8e0ff');
    if (e.hp < e.maxHp) this.bar(cx - 10, cy - size * 0.66 - (e.scout ? 12 : 0), 20, e.hp / e.maxHp, '#9ee87a');
    if (e.kind === 'brute') {
      // 壊し屋の旗（本隊の目印、050 から）
      ctx.strokeStyle = '#2a1a10';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + size * 0.35, cy - size * 0.2);
      ctx.lineTo(cx + size * 0.35, cy - size * 0.75);
      ctx.stroke();
      ctx.fillStyle = '#d83a3a';
      ctx.beginPath();
      ctx.moveTo(cx + size * 0.35, cy - size * 0.75);
      ctx.lineTo(cx + size * 0.6, cy - size * 0.65);
      ctx.lineTo(cx + size * 0.35, cy - size * 0.55);
      ctx.fill();
    }
  }

  private drawPlayerAt(s: GameState, pp: { x: number; y: number; walk: number; moving: boolean; face: number }, now: number): void {
    const ctx = this.ctx;
    const cx = pp.x * TS + TS / 2;
    const cy = HUD_H + pp.y * TS + TS / 2;
    const sw = clamp01((now - this.swingAt) / 220);
    const swing = sw < 1 ? Math.sin(sw * Math.PI) : 0;
    const sq = clamp01((now - this.squashAt) / 200);
    const face = s.player.face === 'left' ? -1 : s.player.face === 'right' ? 1 : pp.face;
    if (s.phase === 'wave') hereMarker(ctx, cx, cy + TS * 0.42, TS, now);
    drawShadow(ctx, cx, cy + TS * 0.44, TS * 0.6);
    drawPlayer(ctx, cx, cy - 2, TS * 0.95, { face, tool: 'pick', lamp: s.phase === 'wave', walk: pp.moving ? pp.walk : 0, swing, squash: sq < 1 ? -Math.sin(sq * Math.PI) * 0.12 : 0, idle: now });
  }

  // ───────────── HUD（盤面の外・上） ─────────────

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#1b2027';
    ctx.fillRect(0, 0, this.cw, HUD_H);
    ctx.fillStyle = '#2c333d';
    ctx.fillRect(0, HUD_H - 2, this.cw, 2);
    // 拠点の耐久
    const b = s.base;
    ctx.font = 'bold 13px sans-serif';
    ctx.fillStyle = '#dfe6ee';
    ctx.fillText('拠点', 10, 20);
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(46, 8, 150, 16);
    const k = b.hp / b.maxHp;
    ctx.fillStyle = k > 0.5 ? '#4fb86a' : k > 0.25 ? '#e0a030' : '#d83a3a';
    ctx.fillRect(47, 9, 148 * k, 14);
    ctx.fillStyle = '#fff';
    ctx.fillText(`${b.hp}/${b.maxHp}`, 100, 21);
    // 土・お金
    ctx.font = 'bold 17px sans-serif';
    ctx.fillStyle = '#8a6340';
    ctx.fillRect(12, 34, 16, 16);
    ctx.fillStyle = '#e0b47a';
    ctx.fillText(`土 ${s.soil}`, 34, 49);
    ctx.fillStyle = '#ffd84a';
    ctx.beginPath();
    ctx.arc(110, 42, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillText(`¥${s.money}`, 124, 49);
    // 真ん中: 残り時間と次の波（または節目の帯）
    const cxm = 384;
    const bn = this.banner;
    ctx.textAlign = 'center';
    if (bn && now - bn.at < bn.ms) {
      const t = now - bn.at;
      const pop = easeOutBack(clamp01(t / 260));
      ctx.save();
      ctx.translate(cxm, 28);
      ctx.scale(pop, pop);
      ctx.font = 'bold 24px sans-serif';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#000';
      ctx.strokeText(bn.text, 0, 0);
      ctx.fillStyle = bn.color;
      ctx.fillText(bn.text, 0, 0);
      ctx.restore();
      if (bn.sub) {
        ctx.font = '13px sans-serif';
        ctx.fillStyle = '#dfe6ee';
        ctx.fillText(bn.sub, cxm, 52);
      }
    } else if (s.phase === 'prep' && s.nextWave) {
      const sec = Math.ceil(s.countdown / 10);
      const w = s.nextWave;
      const urgent = sec <= 10;
      ctx.font = `bold ${urgent ? 24 : 21}px sans-serif`;
      ctx.fillStyle = urgent ? (Math.floor(now / 250) % 2 ? '#ff6b5a' : '#ffd84a') : '#ffd84a';
      ctx.fillText(`大波 ${s.wave + 1}/${s.waves} まで ${sec}秒`, cxm, 26);
      ctx.font = '13px sans-serif';
      ctx.fillStyle = '#dfe6ee';
      const parts = [`${KIND_NAME.grunt}${w.grunt}`, `${KIND_NAME.runner}${w.runner}`];
      if (w.brute) parts.push(`${KIND_NAME.brute}${w.brute}`);
      ctx.fillText(`${w.sides.map((q) => SIDE_NAME[q]).join('・')}から ${w.grunt + w.runner + w.brute}体（${parts.join('・')}）`, cxm, 48);
    } else if (s.phase === 'wave') {
      ctx.font = 'bold 21px sans-serif';
      ctx.fillStyle = '#ff8a6a';
      ctx.fillText(`大波 ${s.wave + 1}/${s.waves}・残り ${s.enemies.length}体`, cxm, 26);
      ctx.font = '13px sans-serif';
      ctx.fillStyle = '#dfe6ee';
      const c = s.cur.kills;
      ctx.fillText(`弩 ${c.base}・トゲ ${c.spike}・樽 ${c.barrel}・生き埋め ${c.bury}${c.oil ? `・油 ${c.oil}` : ''}・抜かれた ${s.cur.breaches}`, cxm, 48);
    } else if (bn) {
      ctx.font = 'bold 22px sans-serif';
      ctx.fillStyle = bn.color;
      ctx.fillText(bn.text, cxm, 28);
    }
    ctx.textAlign = 'left';
    // 右: 次の1つ
    if (s.hint && !s.over) {
      ctx.font = 'bold 12px sans-serif';
      ctx.fillStyle = '#ffd84a';
      ctx.fillText(`次の1つ（光る枠${s.hint.plan === 'keep' ? '・外堀と内壁' : s.hint.plan === 'corridor' ? '・キルコリドー' : ''}）`, 560, 18);
      ctx.font = '12px sans-serif';
      ctx.fillStyle = '#f0e6c8';
      this.wrap(s.hint.text, 560, 35, 200, 15);
    }
  }

  private wrap(text: string, x: number, y: number, maxW: number, lh: number): void {
    const ctx = this.ctx;
    let line = '';
    let yy = y;
    for (const ch of text) {
      if (ctx.measureText(line + ch).width > maxW) {
        ctx.fillText(line, x, yy);
        line = ch;
        yy += lh;
        if (yy > y + lh * 1.5) break;
      } else line += ch;
    }
    if (line && yy <= y + lh * 1.5) ctx.fillText(line, x, yy);
  }

  private drawLegendBar(): void {
    const ctx = this.ctx;
    const y0 = HUD_H + TUNE.H * TS;
    ctx.fillStyle = '#1b2027';
    ctx.fillRect(0, y0, this.cw, LEG_H);
    // v0.2.0: 規則の一行（v1 レビュー中#5「壁は止めるだけ」が画面に無い）
    ctx.save();
    ctx.font = '12px sans-serif';
    ctx.fillStyle = '#ffd84a';
    ctx.textAlign = 'right';
    ctx.fillText(
      TUNE.oil ? '壁・堀は止めるだけ ／ 倒すのは 弩(射程4)・樽・トゲ・油・生き埋め ／ J・K を押したまま歩くと1列' : '壁・堀は止めるだけ ／ 倒すのは 弩(射程4)・樽・トゲ・生き埋め ／ J・K を押したまま歩くと1列',
      this.cw - 8,
      y0 + LEG_H - 6,
    );
    ctx.restore();
    const s = 20;
    drawLegend(
      ctx,
      8,
      y0 + 4,
      s,
      [
        { label: '自分', draw: (c, x, y, z) => drawPlayer(c, x + z / 2, y + z / 2, z, { tool: 'pick' }) },
        { label: '雑兵', draw: (c, x, y, z) => drawEnemy(c, x + z / 2, y + z / 2, z, 'grunt', KIND_COLOR.grunt) },
        { label: '走り', draw: (c, x, y, z) => drawEnemy(c, x + z / 2, y + z / 2, z * 0.85, 'runner', KIND_COLOR.runner) },
        { label: '壊し屋', draw: (c, x, y, z) => drawEnemy(c, x + z / 2, y + z / 2, z, 'brute', KIND_COLOR.brute) },
        { label: '土壁', draw: (c, x, y, z) => drawWall(c, x, y + 3, z - 2, 1, 1, 0, 0) },
        { label: '厚壁', draw: (c, x, y, z) => drawWall(c, x, y + 3, z - 2, 2, 1, 0, 0) },
        { label: '堀', draw: (c, x, y, z) => tileMoat(c, x, y, z, 0, 0, [true, true, true, true]) },
        { label: 'トゲ', draw: (c, x, y, z) => drawSpike(c, x, y, z, false) },
        { label: '樽', draw: (c, x, y, z) => drawBarrel(c, x, y, z) },
        ...(TUNE.oil ? [{ label: '油壺', draw: (c: CanvasRenderingContext2D, x: number, y: number, z: number) => (tileMoat(c, x, y, z, 0, 0, [true, true, true, true]), drawOilPot(c, x, y, z)) }] : []),
        { label: '岩', draw: (c, x, y, z) => tileRock(c, x, y, z, 0, 0, '#6d6a64') },
        { label: '拠点(弩)', draw: (c, x, y, z) => drawKeep(c, x, y + z * 0.25, z / 2, 1) },
        {
          label: '敵の道',
          draw: (c, x, y, z) => {
            c.save();
            c.strokeStyle = '#ff6b5a';
            c.lineWidth = 3;
            c.setLineDash([5, 4]);
            c.beginPath();
            c.moveTo(x, y + z / 2);
            c.lineTo(x + z, y + z / 2);
            c.stroke();
            c.restore();
          },
        },
      ],
      this.cw - 16,
    );
  }
}
