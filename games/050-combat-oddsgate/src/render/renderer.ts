/**
 * 050-combat-oddsgate の描画。core の state と、tick ごとの出来事（state.events）だけを見る（core は触らない）。
 * 盤面: 中央の拠点、北・東・南の3本の道（土）、道ごとの門（柵を張る所）、道の入口の予報の雲（%の大きな字）。
 */
import { drawBarricade, drawEnemy, drawHouse, drawLegend, drawPlayer, drawShadow, hash01, shade, tileDirt, type LegendItem } from './sprites';
import { Flash, Floaters, Interp, Light, Particles, Shake, SmoothValue, clamp01, easeOutBack, glowFrame, hereMarker, lerp, type LightSpot } from './juice';
import { LANE_NAMES, type GameEvent, type GameState, type LaneId } from '../core/types';

export const TILE = 40;
const HUD_H = 70;
const LEG_H = 46;
const LANE_COL = ['#7fc8ff', '#ffd36b', '#b98cff'];

interface Banner {
  text: string;
  sub: string;
  color: string;
  t0: number;
}

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private interp = new Interp(100);
  private parts = new Particles(700);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light();
  private dark = new SmoothValue(3, 2);
  private swingAt = -1e9;
  private hurtAt = -1e9;
  private baseHitAt = -1e9;
  private banner: Banner | null = null;
  private lastNow = 0;
  private fenceHitAt = [-1e9, -1e9, -1e9];
  private brokeAt = [-1e9, -1e9, -1e9];
  /** 夜明けに残る「外れた柵」の札（灰色に割れた¥） */
  private wasted: { lane: number; spent: number; t0: number }[] = [];
  private duskFences: { layers: number; spent: number }[] = [];
  private raidSeen: LaneId | null = null;
  /** v2: 今夜の分隊の道（湧いてから） */
  private detachSeen: LaneId | null = null;
  private refused: { text: string; t0: number } | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    canvas.width = 21 * TILE;
    canvas.height = HUD_H + 15 * TILE + LEG_H;
  }

  /** 張れなかった理由を頭の上に出す */
  refuse(text: string): void {
    this.refused = { text, t0: this.lastNow };
  }

  /** 1tick ぶんの出来事を受け取って、粒子・数字・揺れ・帯の文字にする */
  consume(s: GameState, evs: GameEvent[]): void {
    const now = this.lastNow;
    const px = (x: number) => x * TILE + TILE / 2;
    const py = (y: number) => HUD_H + y * TILE + TILE / 2;
    for (const e of evs) {
      switch (e.k) {
        case 'swing':
          this.swingAt = now;
          break;
        case 'hit': {
          const x = px(e.x);
          const y = py(e.y);
          this.flash.hit(`e${e.id}`, now, 120);
          const col = e.by === 'thorn' ? '#c8a36a' : '#ffe08a';
          this.parts.emit(x, y, { count: e.kill ? 14 : 5, colors: [col, '#fff', '#ff8a5a'], shape: 'spark', speed: [60, 200], life: [0.15, 0.4], gravity: 0 });
          this.floats.add(x, y - 14, `-${e.dmg}`, e.by === 'thorn' ? '#d9b27a' : '#fff2c0', 13, 0.6);
          if (e.kill) {
            this.parts.emit(x, y, { count: 16, colors: ['#5d2a2a', '#8e3b3b', '#2b1414'], speed: [40, 160], life: [0.3, 0.7], floor: y + 12, size: [2, 4] });
            this.parts.emit(x, y, { count: 4, colors: ['#ffd84a', '#fff2a8'], shape: 'circle', speed: [60, 120], angle: -Math.PI / 2, spread: 0.7, gravity: 300, life: [0.4, 0.6], size: [2.5, 3.5], floor: y + 10 });
            this.floats.add(x, y - 26, `+¥${e.reward}`, '#ffd84a', 15, 0.9);
            this.shake.add(0.06);
          }
          break;
        }
        case 'leak': {
          this.baseHitAt = now;
          this.shake.add(e.kind === 'brute' ? 0.45 : 0.22);
          const x = px(e.x);
          const y = py(e.y);
          this.parts.emit(x, y, { count: 18, colors: ['#ff5a3a', '#ffb03a', '#5a2a1a'], speed: [80, 220], life: [0.3, 0.7], size: [2, 5] });
          this.floats.add(px(10), py(7) - 40, `拠点 -${e.dmg}`, '#ff6a5a', 17, 1.1);
          break;
        }
        case 'fenceHit': {
          this.fenceHitAt[e.lane] = now;
          const g = s.gates[e.lane];
          this.parts.emit(px(g.x), py(g.y), { count: 4, colors: ['#a8713c', '#8b5a2b', '#e0b070'], speed: [40, 130], life: [0.2, 0.5], floor: py(g.y) + 14, size: [2, 3] });
          break;
        }
        case 'fenceBreak': {
          this.brokeAt[e.lane] = now;
          const g = s.gates[e.lane];
          this.parts.emit(px(g.x), py(g.y), { count: 30, colors: ['#a8713c', '#8b5a2b', '#e0b070', '#5a3a1a'], speed: [80, 260], life: [0.4, 0.9], floor: py(g.y) + 16, size: [2, 5] });
          this.floats.add(px(g.x), py(g.y) - 30, '柵が破られた!', '#ff8a5a', 16, 1.2);
          this.shake.add(0.4);
          break;
        }
        case 'build': {
          const g = s.gates[e.lane];
          this.parts.emit(px(g.x), py(g.y), { count: 12, colors: ['#c89050', '#e0b070', '#fff0c0'], speed: [50, 140], life: [0.3, 0.6], floor: py(g.y) + 14, size: [2, 4] });
          this.parts.emit(px(g.x), py(g.y) + 10, { count: 5, colors: ['#d8c8a8'], shape: 'smoke', speed: [10, 30], life: [0.5, 0.9], gravity: -20, size: [4, 7] });
          this.floats.add(px(g.x), py(g.y) - 28, `柵 +${e.hp}  ¥${e.cost}`, e.cost > 10 ? '#ffae5a' : '#ffe08a', 15, 1.0);
          break;
        }
        case 'playerHit':
          this.hurtAt = now;
          this.flash.hit('p', now, 140);
          this.shake.add(0.12);
          this.floats.add(px(s.player.x), py(s.player.y) - 30, `-${e.dmg}`, '#ff7a7a', 14, 0.7);
          break;
        case 'down':
          this.shake.add(0.5);
          this.banner = { text: '倒れた', sub: '拠点で起き上がるまで動けない', color: '#ff7a7a', t0: now };
          break;
        case 'dusk': {
          const p = e.prob === null ? '予報なし' : `予報 ${e.prob}%`;
          this.banner = { text: `第${s.night}夜`, sub: `本隊は日が暮れると湧く（${p}）`, color: '#ffcf6a', t0: now };
          this.raidSeen = null;
          this.detachSeen = null;
          this.duskFences = s.fences.map((f) => ({ layers: f.layers, spent: f.spent }));
          break;
        }
        case 'spawn':
          if (e.raid && s.raidLane !== null && e.lane !== s.raidLane && this.detachSeen === null) {
            // v2: 分隊（本隊の一部が別の道から）
            this.detachSeen = e.lane;
            const g = s.gates[e.lane];
            const fenced = s.fences[e.lane].layers > 0;
            this.floats.add(px(g.x), py(g.y) - 30, `分隊が${LANE_NAMES[e.lane]}から!${fenced ? '' : ' 柵なし'}`, fenced ? '#ffd36b' : '#ff8a5a', 16, 1.6);
          }
          if (e.raid && e.lane === s.raidLane && this.raidSeen === null) {
            this.raidSeen = e.lane;
            const fc = s.forecast;
            const p = fc ? `予報 ${fc[e.lane]}%` : '予報なし';
            const fenced = s.fences[e.lane].layers > 0;
            this.banner = { text: `${LANE_NAMES[e.lane]}から来た!`, sub: `${p}・${fenced ? `柵${s.fences[e.lane].layers}枚` : '柵なし!'}`, color: fenced ? '#ffd36b' : '#ff6a5a', t0: now };
            this.shake.add(0.25);
          }
          break;
        case 'dawn': {
          const sub = e.leaked > 0 ? `本隊に${e.leaked}体抜かれた` : '本隊を止めた';
          this.banner = { text: '夜明け', sub, color: e.leaked > 0 ? '#ffae8a' : '#9ff0a8', t0: now };
          // 外れた柵（本隊が来なかった道）は灰色に割れた¥の札で残す
          this.duskFences.forEach((f, l) => {
            if (f.layers > 0 && l !== this.raidSeen && l !== this.detachSeen) this.wasted.push({ lane: l, spent: f.spent, t0: now });
          });
          break;
        }
      }
    }
  }

  /** 新しいゲーム（AIP の reset）で、前のゲームの粒子・札・帯を消す */
  reset(): void {
    this.parts = new Particles(700);
    this.floats = new Floaters();
    this.wasted = [];
    this.banner = null;
    this.duskFences = [];
    this.raidSeen = null;
    this.detachSeen = null;
  }

  draw(s: GameState, now: number, dt = 1 / 60): void {
    this.lastNow = now;
    const c = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    c.save();
    c.fillStyle = '#10141a';
    c.fillRect(0, 0, W, H);
    const off = this.shake.offset(now, 9);
    c.translate(off.x, off.y);
    const X = (x: number) => x * TILE;
    const Y = (y: number) => HUD_H + y * TILE;
    // ── 地面（草地）と道（土）
    for (let ty = 0; ty < s.h; ty++)
      for (let tx = 0; tx < s.w; tx++) {
        const onLane = (tx === 10 && (ty <= 6 || ty >= 8)) || (ty === 7 && tx >= 11 && tx <= 17);
        if (onLane) tileDirt(c, X(tx), Y(ty), TILE, tx, ty);
        else grass(c, X(tx), Y(ty), TILE, tx, ty);
      }
    // 道の入口（湧く所）の暗い洞
    s.spawns.forEach((sp, l) => {
      const raidHere = s.phase === 'night' && s.raidLane === l;
      c.fillStyle = raidHere ? 'rgba(120,20,20,0.75)' : 'rgba(20,16,12,0.7)';
      c.beginPath();
      c.ellipse(X(sp.x) + TILE / 2, Y(sp.y) + TILE / 2, TILE * 0.46, TILE * 0.32, 0, 0, Math.PI * 2);
      c.fill();
    });
    // ── 拠点（3×3、柵の囲いと家）
    const bx = X(9);
    const by = Y(6);
    c.fillStyle = '#5b4a36';
    c.fillRect(bx + 2, by + 2, TILE * 3 - 4, TILE * 3 - 4);
    c.strokeStyle = '#2a2016';
    c.lineWidth = 3;
    c.strokeRect(bx + 2, by + 2, TILE * 3 - 4, TILE * 3 - 4);
    c.lineWidth = 1;
    const hitK = clamp01(1 - (now - this.baseHitAt) / 300);
    drawHouse(c, bx + TILE * 1.5, by + TILE * 2.1, TILE * 1.6, hitK > 0 ? '#e05a4a' : '#3a78c8');
    if (hitK > 0) {
      c.fillStyle = `rgba(255,60,40,${0.35 * hitK})`;
      c.fillRect(bx, by, TILE * 3, TILE * 3);
    }
    // 拠点の耐久（家の上の棒）
    bar(c, bx + 8, by - 2, TILE * 3 - 16, 7, s.baseHp / s.baseMax, s.baseHp > 40 ? '#6fd36f' : s.baseHp > 15 ? '#e0c04a' : '#e05a4a');
    // ── 門と柵
    const nearGate = gateNear(s);
    s.gates.forEach((g, l) => {
      const gx = X(g.x);
      const gy = Y(g.y);
      const f = s.fences[l];
      // 門柱（2本の杭）
      const vertical = l !== 1;
      for (const k of [-1, 1]) {
        const ox = vertical ? k * TILE * 0.62 : 0;
        const oy = vertical ? 0 : k * TILE * 0.62;
        c.fillStyle = '#6b4219';
        c.fillRect(gx + TILE / 2 + ox - 4, gy + TILE / 2 + oy - 14, 8, 22);
        c.fillStyle = LANE_COL[l];
        c.fillRect(gx + TILE / 2 + ox - 4, gy + TILE / 2 + oy - 16, 8, 4);
      }
      if (f.layers > 0) {
        const shakeK = clamp01(1 - (now - this.fenceHitAt[l]) / 120);
        const jx = shakeK * (Math.sin(now * 0.9) * 2);
        for (let i = 0; i < f.layers; i++) {
          const o = (i - (f.layers - 1) / 2) * 6;
          c.save();
          c.globalAlpha = f.hp > 0 ? 1 : 0.35;
          if (vertical) drawBarricade(c, gx + jx, gy + o, TILE);
          else {
            c.translate(gx + TILE / 2 + o, gy + TILE / 2 + jx);
            c.rotate(Math.PI / 2);
            drawBarricade(c, -TILE / 2, -TILE / 2, TILE);
          }
          c.restore();
        }
        if (f.hp > 0) bar(c, gx + 2, gy - 6, TILE - 4, 5, f.hp / f.maxHp, '#e0b070');
        // 柵の重なりの札（枚数と耐久）
        tag(c, gx + (l === 1 ? TILE / 2 : -TILE * 1.1), gy + (l === 1 ? TILE + 10 : TILE / 2), `柵${f.layers} ${f.hp}/${f.maxHp}`, f.hp > 0 ? '#ffe8b0' : '#999', 'rgba(30,20,10,0.8)');
      }
      // 昼: 次の1枚（値段と耐久）。立っている門は強く光らせる
      if (s.phase === 'day' && s.fenceOn) {
        const n = s.fenceNext[l];
        const here = nearGate === l;
        const pulse = 0.5 + 0.5 * Math.sin(now / 240);
        if (here) glowFrame(c, gx, gy, TILE, TILE, n.why ? '#ff7a6a' : '#ffe08a', pulse);
        else glowFrame(c, gx + 3, gy + 3, TILE - 6, TILE - 6, LANE_COL[l], pulse, true);
        if (!here && n.why && n.why !== `お金が足りない（¥${n.cost}）`) return;
        const txt = here && n.why ? n.why : `次 +${n.hp} ¥${n.cost}${n.split ? '（2本目）' : ''}`;
        // 札は門の外側（道の入口の側）に寄せて、自分と柵の札に重ねない
        const ox = l === 1 ? TILE * 0.5 : TILE * 2.0;
        const oy = l === 0 ? -TILE * 0.2 : l === 2 ? TILE * 1.2 : TILE * 1.45;
        c.save();
        if (!here && n.why) c.globalAlpha = 0.45;
        tag(c, gx + ox, gy + oy, txt, here && n.why ? '#ffb0a0' : n.split ? '#ffae5a' : '#fff2c0', 'rgba(0,0,0,0.65)', here ? 13 : 11);
        c.restore();
      }
    });
    // ── 夜明けの外れた柵（灰色に割れた¥の札）
    this.wasted = this.wasted.filter((w) => now - w.t0 < 3500);
    for (const w of this.wasted) {
      const g = s.gates[w.lane];
      const k = (now - w.t0) / 3500;
      c.save();
      c.globalAlpha = 1 - k;
      const x = X(g.x) + TILE / 2;
      const y = Y(g.y) - 10 - k * 20;
      tag(c, x, y, `外れ ¥${w.spent}`, '#bbb', 'rgba(60,60,60,0.85)', 13);
      c.strokeStyle = '#eee';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(x - 22, y - 8);
      c.lineTo(x - 4, y + 2);
      c.lineTo(x + 6, y - 6);
      c.lineTo(x + 24, y + 8);
      c.stroke();
      c.restore();
    }
    // ── 予報の雲（道の入口の上、見込みで大きさ）
    s.spawns.forEach((sp, l) => {
      const fc = s.forecast;
      const p = fc ? fc[l] : null;
      const raidNow = s.phase === 'night' && s.raidLane === l;
      const detNow = s.phase === 'night' && this.detachSeen === l;
      if (s.phase === 'night' && s.raidLane !== null && !raidNow && !detNow) return;
      const cx = X(sp.x) + TILE / 2 + (l === 1 ? -TILE * 1.2 : TILE * 1.9);
      const cy = Y(sp.y) + TILE / 2 + (l === 0 ? TILE * 0.9 : l === 2 ? -TILE * 0.9 : -TILE * 1.6);
      const r = p === null ? 18 : 14 + 22 * Math.sqrt(p / 100);
      cloud(c, cx, cy + Math.sin(now / 700 + l) * 2, r, raidNow ? '#a83a3a' : detNow ? '#a8683a' : p !== null && p >= 50 ? '#5a6a8a' : '#4a5468');
      c.save();
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = raidNow ? '#ffd0c0' : '#fff';
      c.font = `bold ${Math.round(12 + r * 0.55)}px sans-serif`;
      c.fillText(raidNow ? '来た!' : detNow ? '分隊' : p === null ? '?' : `${p}%`, cx, cy + 1);
      c.font = 'bold 11px sans-serif';
      c.fillStyle = LANE_COL[l];
      c.fillText(LANE_NAMES[l], cx, cy - r * 0.62 - 8);
      c.restore();
    });
    // ── 敵
    const keys: number[] = [];
    const eyes: { x: number; y: number; raid: boolean }[] = [];
    const ents = s.enemies.slice().sort((a, b) => a.y - b.y);
    for (const e of ents) {
      keys.push(e.id);
      const it = this.interp.get(e.id, e.x, e.y, now);
      const cx = it.x * TILE + TILE / 2 + (e.blocked ? hash01(e.id, 1) * 10 - 5 : 0);
      const cy = HUD_H + it.y * TILE + TILE / 2 + (e.blocked ? hash01(e.id, 2) * 10 - 5 : 0);
      const brute = e.kind === 'brute';
      // v2: 本隊は大きく黄緑・赤い旗、分隊は橙の旗、小勢は小さく灰青（夜に草地へ沈まないよう明るい縁）
      const main = e.raid && e.lane === s.raidLane;
      const size = brute ? TILE * 1.05 : e.raid ? TILE * 0.8 : TILE * 0.62;
      drawShadow(c, cx, cy + size * 0.42, size * 0.7);
      const face = e.lane === 1 ? -1 : 1;
      const lunge = e.blocked ? Math.max(0, Math.sin(now / 90 + e.id)) : 0;
      c.save();
      c.strokeStyle = e.raid ? (main ? 'rgba(255,120,90,0.55)' : 'rgba(255,180,90,0.55)') : 'rgba(190,210,230,0.4)';
      c.lineWidth = 2;
      c.beginPath();
      c.ellipse(cx, cy + size * 0.42, size * 0.42, size * 0.16, 0, 0, Math.PI * 2);
      c.stroke();
      c.restore();
      drawEnemy(c, cx, cy, size, brute ? 'brute' : 'grunt', brute ? '#8a3a3a' : e.raid ? '#7ea83a' : '#6a7a8e', face, { bob: e.blocked ? 0 : (now / 400 + e.id * 0.37) % 1, lunge, flash: this.flash.level(`e${e.id}`, now) });
      if (e.raid && (e.id % 4 === 0 || brute)) raidFlag(c, cx - face * size * 0.32, cy - size * 0.45, main ? '#d8402a' : '#e08a2a', now + e.id * 97);
      if (e.hp < e.maxHp) bar(c, cx - 12, cy - size * 0.62, 24, 4, e.hp / e.maxHp, '#e05a4a');
      eyes.push({ x: cx, y: cy - size * 0.12, raid: e.raid });
    }
    this.interp.keep([...keys, 'p']);
    // ── 自分
    const p = s.player;
    const pi = this.interp.get('p', p.x, p.y, now);
    const pcx = pi.x * TILE + TILE / 2;
    const pcy = HUD_H + pi.y * TILE + TILE / 2;
    const swingK = clamp01((now - this.swingAt) / 220);
    if (p.down > 0) {
      c.save();
      c.globalAlpha = 0.5;
      c.translate(pcx, pcy + 6);
      c.rotate(Math.PI / 2);
      drawPlayer(c, 0, 0, TILE * 0.9, { tool: 'sword', body: '#3a7bd5' });
      c.restore();
      tag(c, pcx, pcy - 26, `起き上がるまで ${Math.ceil(p.down / 10)}秒`, '#ffb0b0', 'rgba(0,0,0,0.7)', 12);
    } else {
      drawShadow(c, pcx, pcy + TILE * 0.42, TILE * 0.6);
      if (p.hp <= 3) {
        // v2: 退くべき時（HP3以下）は自分の縁が赤く脈打つ
        const k = 0.5 + 0.5 * Math.sin(now / 110);
        c.save();
        c.strokeStyle = `rgba(255,60,50,${0.45 + 0.45 * k})`;
        c.lineWidth = 3 + 2 * k;
        c.beginPath();
        c.arc(pcx, pcy, TILE * (0.55 + 0.08 * k), 0, Math.PI * 2);
        c.stroke();
        c.restore();
      }
      if (swingK < 1) {
        // 薙ぎ払いの弧（手の届く範囲）
        c.save();
        c.strokeStyle = `rgba(255,240,180,${0.8 * (1 - swingK)})`;
        c.lineWidth = 4 * (1 - swingK) + 1;
        c.beginPath();
        c.arc(pcx, pcy, TILE * 1.5 * (0.6 + 0.4 * swingK), -Math.PI * 0.9 + swingK * Math.PI * 1.6, -Math.PI * 0.1 + swingK * Math.PI * 1.6);
        c.stroke();
        c.restore();
      }
      drawPlayer(c, pcx, pcy, TILE * 0.95, {
        tool: 'sword',
        body: '#3a7bd5',
        face: p.face === 'left' ? -1 : p.face === 'right' ? 1 : pi.face,
        walk: pi.moving ? pi.walk : 0,
        swing: swingK < 1 ? 1 - swingK : 0,
        flash: this.flash.level('p', now, 140),
        idle: now,
      });
      hereMarker(c, pcx, pcy - TILE * 0.62, TILE * 0.95, now);
      if (p.hp < p.maxHp) bar(c, pcx - 14, pcy + TILE * 0.5, 28, 4, p.hp / p.maxHp, '#6fd36f');
      if (nearGate !== null && s.phase === 'day' && s.fenceOn) {
        const n = s.fenceNext[nearGate];
        if (!n.why) tag(c, pcx, pcy - TILE * 1.05, `F 柵 +${n.hp} ¥${n.cost}`, n.split ? '#ffae5a' : '#ffe08a', 'rgba(0,0,0,0.7)', 13);
      }
      if (this.refused && now - this.refused.t0 < 1400) tag(c, pcx, pcy - TILE * 1.4, this.refused.text, '#ffb0a0', 'rgba(60,0,0,0.75)', 12);
    }
    this.parts.draw(c, 0, 0);
    // ── 夜の暗さと明かり
    const nightK = s.phase === 'night' ? 1 - clamp01((s.phaseTick - (s.phaseLen - 30)) / 30) : clamp01((s.phaseTick - (s.phaseLen - 40)) / 40) * 0.8;
    const dk = this.dark.update(nightK * 0.62, dt);
    const spots: LightSpot[] = [
      { x: X(10) + TILE / 2, y: Y(7) + TILE / 2, r: TILE * 3.2, flicker: 0.08 },
      { x: pcx, y: pcy, r: TILE * 2.4, power: 0.9 },
    ];
    s.gates.forEach((g, l) => {
      if (s.fences[l].layers > 0 && s.fences[l].hp > 0) spots.push({ x: X(g.x) + TILE / 2, y: Y(g.y) + TILE / 2, r: TILE * 1.9, flicker: 0.15 });
    });
    if (s.raidLane !== null) {
      const sp = s.spawns[s.raidLane];
      spots.push({ x: X(sp.x) + TILE / 2, y: Y(sp.y) + TILE / 2, r: TILE * 1.6, power: 0.7, flicker: 0.3 });
    }
    this.light.draw(c, 0, HUD_H, W, s.h * TILE, dk, '#0a0c22', spots.map((q) => ({ ...q, y: q.y - HUD_H })), now);
    // v2: 暗い時は敵の目が光る（本隊は赤、小勢は薄い黄）。草地に沈まないように
    if (dk > 0.15) {
      c.save();
      for (const e of eyes) {
        c.fillStyle = e.raid ? `rgba(255,70,50,${dk})` : `rgba(255,230,150,${dk * 0.8})`;
        c.fillRect(e.x - 5, e.y - 1, 3, 3);
        c.fillRect(e.x + 2, e.y - 1, 3, 3);
      }
      c.restore();
    }
    // 被弾で画面の縁が赤く
    const hurt = clamp01(1 - (now - this.hurtAt) / 350);
    if (hurt > 0) {
      const g = c.createRadialGradient(W / 2, HUD_H + (s.h * TILE) / 2, W * 0.3, W / 2, HUD_H + (s.h * TILE) / 2, W * 0.7);
      g.addColorStop(0, 'rgba(255,0,0,0)');
      g.addColorStop(1, `rgba(255,30,30,${0.45 * hurt})`);
      c.fillStyle = g;
      c.fillRect(0, HUD_H, W, s.h * TILE);
    }
    this.floats.draw(c, 0, 0);
    c.restore();
    this.drawHud(s, now);
    this.drawBanner(now);
    this.drawLegend(s);
  }

  private drawHud(s: GameState, now: number): void {
    const c = this.ctx;
    const W = this.canvas.width;
    c.fillStyle = '#161b24';
    c.fillRect(0, 0, W, HUD_H);
    c.fillStyle = '#2a3140';
    c.fillRect(0, HUD_H - 2, W, 2);
    c.textBaseline = 'middle';
    c.font = 'bold 18px sans-serif';
    c.fillStyle = s.phase === 'night' ? '#9fb4ff' : '#ffe08a';
    c.fillText(`${s.phase === 'night' ? '☾ 夜' : '☀ 昼'} ${s.night}/${s.nights}`, 12, 20);
    // 時間の棒
    bar(c, 12, 34, 120, 6, 1 - s.phaseTick / s.phaseLen, s.phase === 'night' ? '#6a7ad8' : '#e0b04a');
    c.font = '11px sans-serif';
    c.fillStyle = '#9aa4b4';
    c.fillText(s.phase === 'day' ? `日暮れまで ${Math.ceil((s.phaseLen - s.phaseTick) / 10)}秒` : `夜明けまで ${Math.ceil((s.phaseLen - s.phaseTick) / 10)}秒`, 12, 52);
    c.font = 'bold 18px sans-serif';
    c.fillStyle = '#ffd84a';
    c.fillText(`¥${s.money}`, 150, 20);
    c.fillStyle = '#cfe8cf';
    c.font = '13px sans-serif';
    c.fillText(`拠点 ${s.baseHp}/${s.baseMax}`, 150, 44);
    c.fillStyle = '#9aa4b4';
    c.fillText(`点 ${s.metrics.score}`, 150, 60);
    // v2: 自分の HP を大きく（HP3以下は赤く脈打つ）
    {
      const p = s.player;
      const low = p.hp <= 3;
      const k = low ? 0.5 + 0.5 * Math.sin(now / 110) : 0;
      c.font = 'bold 15px sans-serif';
      c.fillStyle = low ? `rgb(255,${Math.round(90 + 80 * k)},${Math.round(80 + 60 * k)})` : '#9ff0a8';
      c.fillText(p.down > 0 ? '倒れた' : `HP ${p.hp}`, 214, 20);
      bar(c, 214, 28, 44, 6, p.hp / p.maxHp, low ? '#ff5a4a' : '#6fd36f');
    }
    // 予報の行（大きな字）
    const fc = s.forecast;
    c.font = 'bold 13px sans-serif';
    c.fillStyle = '#cfd6e0';
    c.fillText(s.phase === 'day' ? '今夜の本隊の見込み' : '今夜の予報', 270, 14);
    if (s.raidSize !== null && s.raidSize !== 1) {
      // v2: 本隊の大きさの予報
      const big = s.raidSize > 1;
      const txt = `本隊 ${big ? '大群' : '少なめ'} ×${s.raidSize}`;
      c.font = `bold ${big ? 15 : 13}px sans-serif`;
      const w = c.measureText(txt).width + 12;
      c.fillStyle = big ? `rgba(200,60,40,${0.55 + 0.25 * Math.sin(now / 250)})` : 'rgba(60,110,80,0.6)';
      c.fillRect(398, 4, w, 18);
      c.fillStyle = '#fff';
      c.fillText(txt, 404, 14);
    }
    for (let l = 0; l < 3; l++) {
      const x = 270 + l * 108;
      const p = fc ? fc[l] : null;
      const hit = s.raidLane === l;
      c.fillStyle = hit ? 'rgba(200,60,60,0.5)' : 'rgba(255,255,255,0.06)';
      c.fillRect(x, 24, 100, 40);
      c.fillStyle = LANE_COL[l];
      c.font = 'bold 13px sans-serif';
      c.fillText(LANE_NAMES[l], x + 6, 36);
      c.font = `bold ${p !== null && p >= 50 ? 26 : 22}px sans-serif`;
      c.fillStyle = p === null ? '#888' : p >= 50 ? '#fff' : '#c8d0dc';
      c.fillText(p === null ? '?' : `${p}%`, x + 30, 46);
      const f = s.fences[l];
      if (f.layers > 0) {
        c.font = '11px sans-serif';
        c.fillStyle = '#e0b070';
        c.fillText(`柵${f.layers}`, x + 6, 56);
      }
    }
    c.font = '11px sans-serif';
    c.fillStyle = '#9aa4b4';
    const mode = s.forecastMode === 'odds' ? '確率つき（はずれる夜がある）' : s.forecastMode === 'sure' ? '確かな予報' : '予報なし';
    c.fillText(mode, 600, 14);
    if (!s.fenceOn) c.fillText('柵なしの対照', 600, 30);
    else if (s.phase === 'day') {
      c.fillStyle = '#cfd6e0';
      c.fillText('柵: 門で F（1枚目 ¥' + s.fenceNext.reduce((a, n) => Math.min(a, n.cost), 99) + '〜）', 600, 30);
      c.fillStyle = '#9aa4b4';
      c.fillText('重ねるほど耐久↓・2本目の道は高い', 600, 46);
      c.fillText('柵は一夜で燃え尽きる', 600, 60);
    } else {
      c.fillStyle = '#cfd6e0';
      c.fillText(`敵 ${s.enemies.length}体・抜かれた ${s.metrics.leaks}`, 600, 30);
      c.fillStyle = '#9aa4b4';
      c.fillText(`撃破 ${s.metrics.kills}`, 600, 46);
    }
  }

  private drawBanner(now: number): void {
    const b = this.banner;
    if (!b) return;
    const t = (now - b.t0) / 1000;
    if (t > 2.2) {
      this.banner = null;
      return;
    }
    const c = this.ctx;
    const W = this.canvas.width;
    const k = t < 0.35 ? easeOutBack(t / 0.35) : t > 1.8 ? 1 - (t - 1.8) / 0.4 : 1;
    const y = HUD_H + 120;
    c.save();
    c.globalAlpha = clamp01(k);
    c.fillStyle = 'rgba(0,0,0,0.55)';
    c.fillRect(0, y - 34, W, 68);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `bold ${Math.round(lerp(18, 34, clamp01(k)))}px sans-serif`;
    c.fillStyle = b.color;
    c.fillText(b.text, W / 2, y - 8);
    c.font = '14px sans-serif';
    c.fillStyle = '#e8e8e8';
    c.fillText(b.sub, W / 2, y + 20);
    c.restore();
  }

  private drawLegend(s: GameState): void {
    const c = this.ctx;
    const W = this.canvas.width;
    const y0 = HUD_H + s.h * TILE;
    c.fillStyle = '#161b24';
    c.fillRect(0, y0, W, LEG_H);
    const items: LegendItem[] = [
      { label: '自分', draw: (cc, x, y, z) => drawPlayer(cc, x + z / 2, y + z / 2, z, { tool: 'sword', body: '#3a7bd5' }) },
      { label: '本隊（赤い旗）', draw: (cc, x, y, z) => { drawEnemy(cc, x + z / 2, y + z / 2, z * 0.9, 'grunt', '#7ea83a'); raidFlag(cc, x + 3, y + z * 0.4, '#d8402a', 0); } },
      { label: '分隊（橙の旗）', draw: (cc, x, y, z) => { drawEnemy(cc, x + z / 2, y + z / 2, z * 0.9, 'grunt', '#7ea83a'); raidFlag(cc, x + 3, y + z * 0.4, '#e08a2a', 0); } },
      { label: '小勢', draw: (cc, x, y, z) => drawEnemy(cc, x + z / 2, y + z / 2, z * 0.7, 'grunt', '#6a7a8e') },
      { label: '重兵', draw: (cc, x, y, z) => drawEnemy(cc, x + z / 2, y + z / 2, z, 'brute', '#8a3a3a') },
      { label: '柵（門）', draw: (cc, x, y, z) => drawBarricade(cc, x, y, z) },
      { label: '拠点', draw: (cc, x, y, z) => drawHouse(cc, x + z / 2, y + z, z, '#3a78c8') },
      { label: '道（土）', draw: (cc, x, y, z) => tileDirt(cc, x, y, z, 3, 4) },
      { label: '草地', draw: (cc, x, y, z) => grass(cc, x, y, z, 5, 6) },
      { label: '予報の雲', draw: (cc, x, y, z) => cloud(cc, x + z / 2, y + z / 2, z * 0.45, '#5a6a8a') },
    ];
    drawLegend(c, 10, y0 + 6, 16, items, W - 20);
  }
}

function gateNear(s: GameState): LaneId | null {
  for (let l = 0; l < 3; l++) {
    const g = s.gates[l];
    if (Math.abs(g.x - s.player.x) <= 1 && Math.abs(g.y - s.player.y) <= 1) return l as LaneId;
  }
  return null;
}

function grass(c: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number): void {
  const v = hash01(tx, ty, 3);
  c.fillStyle = shade('#3e5a32', (v - 0.5) * 0.18);
  c.fillRect(x, y, s, s);
  c.strokeStyle = '#5a7a44';
  c.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    const px = x + hash01(tx, ty, i + 5) * (s - 4) + 2;
    const py = y + hash01(tx, ty, i + 11) * (s - 6) + 5;
    c.beginPath();
    c.moveTo(px, py);
    c.lineTo(px - 1, py - 4);
    c.moveTo(px + 2, py);
    c.lineTo(px + 3, py - 3);
    c.stroke();
  }
  if (hash01(tx, ty, 21) > 0.86) {
    // 小石
    c.fillStyle = '#7a7a72';
    c.beginPath();
    c.ellipse(x + s * 0.3 + hash01(tx, ty, 22) * s * 0.4, y + s * 0.6, 3.5, 2.5, 0, 0, Math.PI * 2);
    c.fill();
  }
}

function cloud(c: CanvasRenderingContext2D, x: number, y: number, r: number, col: string): void {
  c.save();
  c.fillStyle = col;
  c.beginPath();
  c.arc(x - r * 0.55, y + r * 0.1, r * 0.6, 0, Math.PI * 2);
  c.arc(x + r * 0.55, y + r * 0.1, r * 0.6, 0, Math.PI * 2);
  c.arc(x, y - r * 0.2, r * 0.75, 0, Math.PI * 2);
  c.fill();
  c.restore();
}

function bar(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, k: number, col: string): void {
  c.fillStyle = 'rgba(0,0,0,0.6)';
  c.fillRect(x - 1, y - 1, w + 2, h + 2);
  c.fillStyle = col;
  c.fillRect(x, y, w * clamp01(k), h);
}

function tag(c: CanvasRenderingContext2D, x: number, y: number, text: string, fg: string, bg: string, size = 12): void {
  c.save();
  c.font = `bold ${size}px sans-serif`;
  const w = c.measureText(text).width + 10;
  const lx = Math.max(2, Math.min(21 * TILE - w - 2, x - w / 2));
  c.fillStyle = bg;
  c.fillRect(lx, y - size / 2 - 3, w, size + 6);
  c.fillStyle = fg;
  c.textBaseline = 'middle';
  c.fillText(text, lx + 5, y);
  c.restore();
}

/** v2: 本隊・分隊の旗（はためく小さな三角） */
function raidFlag(c: CanvasRenderingContext2D, x: number, y: number, col: string, t: number): void {
  const w = Math.sin(t / 160) * 2;
  c.save();
  c.strokeStyle = '#3a2a1a';
  c.lineWidth = 1.5;
  c.beginPath();
  c.moveTo(x, y + 10);
  c.lineTo(x, y - 10);
  c.stroke();
  c.fillStyle = col;
  c.beginPath();
  c.moveTo(x, y - 10);
  c.lineTo(x + 10, y - 7 + w);
  c.lineTo(x, y - 3);
  c.closePath();
  c.fill();
  c.restore();
}
