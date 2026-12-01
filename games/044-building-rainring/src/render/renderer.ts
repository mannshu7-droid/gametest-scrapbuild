import type { GameState, TowerState } from '../core/types';
import { SIDE_JA, TUNE } from '../core/game';
import { drawEnemy, drawHouse, drawLegend, drawPlayer, drawTurret, tileDirt, tileRock, type LegendItem } from './sprites';

const CELL = 36;
const BOARD = 17 * CELL; // 612
const PANEL = 300;
const W = BOARD + PANEL;
const LEGEND_H = 92;
const H = BOARD + LEGEND_H;

const MODE_JA: Record<string, string> = { fixed: '固定（変わらない）', seen: '夜ごとに変わる・昼に見える', hidden: '夜ごとに変わる・夜まで見えない' };
const GROUND_JA: Record<string, string> = { rock: '岩', soil: '土', marsh: '湿地', mixed: '辺ごとに違う' };
const WEATHER_JA: Record<string, string> = { still: '雨なし', rain: `夜ごとに${TUNE.rainSides}辺に雨・昼に見える`, rainHidden: `夜ごとに${TUNE.rainSides}辺に雨・夜まで見えない` };

/**
 * 真上から見た盤面（17×17マス、1マス36px）。右に HUD、下に凡例。
 * 塔は砲台の絵＋右の縦ゲージ（梁より下=灰、自由長の上限まで=青、超えた段=赤）で高さと危うさを見せる
 */
export class Renderer {
  private ctx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext('2d')!;
  }

  private ground(s: GameState, tx: number, ty: number): void {
    const ctx = this.ctx;
    const x = tx * CELL;
    const y = ty * CELL;
    // v0.3.0: 辺ごとの地盤（拠点から見て上下左右の4つの三角）。一様な地盤なら4つとも同じ
    const dx = tx - s.baseX;
    const dy = ty - s.baseY;
    const side = Math.abs(dy) >= Math.abs(dx) ? (dy < 0 ? 0 : 2) : dx > 0 ? 1 : 3;
    const g = s.sideGround[side];
    if (g === 'rock') {
      tileRock(ctx, x, y, CELL, tx, ty, '#6f6f73');
    } else {
      tileDirt(ctx, x, y, CELL, tx, ty);
      if (g === 'marsh') {
        ctx.fillStyle = 'rgba(70,165,175,0.36)';
        ctx.fillRect(x, y, CELL, CELL);
        if ((tx * 7 + ty * 3) % 5 === 0) {
          ctx.strokeStyle = 'rgba(170,230,235,0.55)';
          ctx.beginPath();
          ctx.ellipse(x + CELL * 0.5, y + CELL * 0.55, CELL * 0.3, CELL * 0.1, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }
  }

  /** 044: 辺 k の三角に雨を描く（now=今夜の雨は筋と青い影、昼の予報は点線の青い枠と雲） */
  private rain(s: GameState, k: number, now: boolean): void {
    const ctx = this.ctx;
    const cx = s.baseX * CELL + CELL / 2;
    const cy = s.baseY * CELL + CELL / 2;
    const corners: Array<[number, number]> = [
      [0, 0],
      [BOARD, 0],
      [BOARD, BOARD],
      [0, BOARD],
    ];
    const a = corners[k];
    const b = corners[(k + 1) % 4];
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.closePath();
    if (now) {
      ctx.fillStyle = 'rgba(40,90,200,0.28)';
      ctx.fill();
      ctx.clip();
      ctx.strokeStyle = 'rgba(170,200,255,0.75)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 140; i++) {
        const x = ((i * 97 + s.tick * 7) % (BOARD + 40)) - 20;
        const y = ((i * 53 + s.tick * 19) % (BOARD + 40)) - 20;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 4, y + 12);
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = 'rgba(60,110,230,0.14)';
      ctx.fill();
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = 'rgba(120,170,255,0.9)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
    // 雲（辺の外寄り）
    const ang = -Math.PI / 2 + (k * Math.PI) / 2;
    const ox = cx + Math.cos(ang) * CELL * 6.3 + (k === 0 || k === 2 ? CELL * 2.2 : 0);
    const oy = cy + Math.sin(ang) * CELL * 6.3 + (k === 1 || k === 3 ? CELL * 2.2 : 0);
    ctx.fillStyle = now ? '#7f8fa8' : '#b9c8e6';
    ctx.strokeStyle = '#1b2433';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(ox - 10, oy, 9, 0, Math.PI * 2);
    ctx.arc(ox + 2, oy - 6, 11, 0, Math.PI * 2);
    ctx.arc(ox + 13, oy + 1, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(ox - 12, oy, 26, 8);
    ctx.fillStyle = '#4f8dff';
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.ellipse(ox - 8 + i * 9, oy + 16, 2.5, 4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.lineWidth = 1;
  }

  private tower(s: GameState, t: TowerState): void {
    const ctx = this.ctx;
    const x = t.x * CELL;
    const y = t.y * CELL;
    // 台座（石の基礎）
    ctx.fillStyle = '#4b4b52';
    ctx.strokeStyle = '#c9c9d2';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(x + 3, y + 3, CELL - 6, CELL - 6, 4);
    ctx.fill();
    ctx.stroke();
    if (t.h <= 0) {
      ctx.fillStyle = '#9aa';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('台座', x + CELL / 2, y + CELL / 2 + 4);
      ctx.textAlign = 'left';
      return;
    }
    drawTurret(ctx, x, y - 4, CELL, t.aim, s.night);
    // 高さの縦ゲージ（右側）
    const gx = x + CELL - 4;
    const seg = Math.min(6, (CELL * 1.7) / Math.max(10, t.h));
    ctx.fillStyle = '#000';
    ctx.fillRect(gx - 1, y + CELL - 3 - t.h * seg, 12, t.h * seg + 2);
    // 044: 昼は次の夜の上限（雨）で超える段を橙で見せる
    const lim = s.night ? t.limit : Math.min(t.limit, t.nextLimit);
    for (let i = 0; i < t.h; i++) {
      const lvl = i + 1;
      ctx.fillStyle = lvl <= t.beamTop ? '#8a8f98' : lvl - t.beamTop <= lim ? '#3fa2ff' : lvl - t.beamTop <= t.limit ? '#ffa030' : '#ff4040';
      ctx.fillRect(gx, y + CELL - 2 - (i + 1) * seg, 10, seg - 1);
    }
    ctx.font = 'bold 12px sans-serif';
    const rainOver = !s.night && t.h - t.beamTop > t.nextLimit;
    ctx.fillStyle = t.over > 0 ? '#ff6b6b' : rainOver ? '#ffb050' : '#ffffff';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 3;
    const label = `h${t.h}`;
    ctx.strokeText(label, x + 2, y + 12);
    ctx.fillText(label, x + 2, y + 12);
    ctx.lineWidth = 1;
  }

  draw(s: GameState): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#101214';
    ctx.fillRect(0, 0, W, H);
    for (let ty = 0; ty < s.h; ty++) for (let tx = 0; tx < s.w; tx++) this.ground(s, tx, ty);
    // 044: 雨（今夜の雨の辺＝青い雨の筋、昼は次の夜の雨の辺に雲と点線）
    if (s.night) for (const k of s.rainSides ?? []) this.rain(s, k, true);
    if (!s.night && s.rainKnown) for (const k of s.nextRains ?? []) this.rain(s, k, false);

    const c = (v: number) => v * CELL + CELL / 2;
    // 梁の通り道（輪）の下書き
    ctx.setLineDash([4, 6]);
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.strokeRect(c(5), c(5), 6 * CELL, 6 * CELL);
    ctx.setLineDash([]);
    // 射程（夜だけ薄く）
    if (s.night) {
      for (const t of s.towers) {
        if (t.h <= 0) continue;
        ctx.strokeStyle = 'rgba(80,170,255,0.18)';
        ctx.beginPath();
        ctx.arc(c(t.x), c(t.y), t.range * CELL, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(200,120,255,0.25)';
      ctx.setLineDash([2, 5]);
      ctx.beginPath();
      ctx.arc(c(s.baseX), c(s.baseY), 7 * CELL, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // 敵の来る辺: 今夜=赤の帯、次の夜=黄色の矢（昼だけ）
    const sideBand = (k: number, col: string, w: number) => {
      ctx.fillStyle = col;
      if (k === 0) ctx.fillRect(0, 0, BOARD, w);
      else if (k === 1) ctx.fillRect(BOARD - w, 0, w, BOARD);
      else if (k === 2) ctx.fillRect(0, BOARD - w, BOARD, w);
      else ctx.fillRect(0, 0, w, BOARD);
    };
    if (s.night && s.side >= 0) sideBand(s.side, 'rgba(230,50,50,0.45)', 12);
    if (!s.night && s.nextSide >= 0) {
      sideBand(s.nextSide, 'rgba(255,210,60,0.5)', 10);
      const ang = -Math.PI / 2 + (s.nextSide * Math.PI) / 2;
      const ox = c(s.baseX) + Math.cos(ang) * CELL * 7.6;
      const oy = c(s.baseY) + Math.sin(ang) * CELL * 7.6;
      ctx.save();
      ctx.translate(ox, oy);
      ctx.rotate(ang + Math.PI);
      ctx.fillStyle = '#ffd23c';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.lineTo(-6, -13);
      ctx.lineTo(-6, 13);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      ctx.lineWidth = 1;
    }
    // 拠点
    drawHouse(ctx, c(s.baseX), s.baseY * CELL + CELL - 2, CELL * 1.1, '#c0392b');
    // 梁
    for (const b of s.beams) {
      if (b.h <= 0) continue;
      const [ax, ay] = [s.towers[b.a].x, s.towers[b.a].y];
      const [bx, by] = [s.towers[b.b].x, s.towers[b.b].y];
      const k = b.hp / Math.max(1, b.maxHp);
      ctx.strokeStyle = '#3a2410';
      ctx.lineWidth = 11;
      ctx.beginPath();
      ctx.moveTo(c(ax), c(ay));
      ctx.lineTo(c(bx), c(by));
      ctx.stroke();
      ctx.strokeStyle = k > 0.5 ? '#e69a3c' : k > 0.25 ? '#e0662f' : '#d02a2a';
      ctx.lineWidth = 3 + 5 * k;
      ctx.stroke();
      ctx.lineWidth = 1;
      const mx = (c(ax) + c(bx)) / 2;
      const my = (c(ay) + c(by)) / 2;
      ctx.font = 'bold 11px sans-serif';
      ctx.fillStyle = '#ffe0b0';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 3;
      const txt = `梁${b.h} ${b.hp}/${b.maxHp}`;
      ctx.strokeText(txt, mx - 22, my - 7);
      ctx.fillText(txt, mx - 22, my - 7);
      ctx.lineWidth = 1;
    }
    for (const t of s.towers) this.tower(s, t);
    // 射手の矢（撃ってから0.6秒、拠点へは赤・梁へは橙の線）
    for (const e of s.enemies) {
      if (e.kind !== 'archer' || e.shotAt < 0 || s.tick - e.shotAt > 6) continue;
      let tx = c(s.baseX);
      let ty = c(s.baseY);
      if (e.shotEdge >= 0) {
        const b = s.beams[e.shotEdge];
        tx = (c(s.towers[b.a].x) + c(s.towers[b.b].x)) / 2;
        ty = (c(s.towers[b.a].y) + c(s.towers[b.b].y)) / 2;
      }
      ctx.strokeStyle = e.shotEdge >= 0 ? 'rgba(255,170,60,0.9)' : 'rgba(255,60,60,0.9)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(e.x * CELL + CELL / 2, e.y * CELL + CELL / 2);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
    }
    // 敵
    for (const e of s.enemies) {
      const ex = e.x * CELL + CELL / 2;
      const ey = e.y * CELL + CELL / 2;
      if (e.kind === 'archer') drawEnemy(ctx, ex, ey, CELL * 0.85, 'archer', '#9b59b6', e.x < s.baseX ? 1 : -1);
      else drawEnemy(ctx, ex, ey, CELL * 0.85, 'grunt', e.holdEdge >= 0 ? '#e67e22' : e.chewTower >= 0 ? '#7b241c' : '#c0392b', e.x < s.baseX ? 1 : -1);
      ctx.fillStyle = '#000';
      ctx.fillRect(ex - 12, ey - 22, 24, 4);
      ctx.fillStyle = '#5f5';
      ctx.fillRect(ex - 12, ey - 22, (24 * e.hp) / e.maxHp, 4);
    }
    // プレイヤー
    const p = s.player;
    drawPlayer(ctx, c(p.x), c(p.y), CELL * 0.95, { face: p.face, tool: 'pick', glow: p.busy > 0 ? 'rgba(255,230,120,0.35)' : null });
    if (p.busy > 0) {
      ctx.fillStyle = '#222';
      ctx.fillRect(c(p.x) - 16, c(p.y) + 20, 32, 5);
      ctx.fillStyle = '#ffd34d';
      const total = p.busyKind === 'raise' ? 20 : p.busyKind === 'unbeam' ? 20 : 30;
      ctx.fillRect(c(p.x) - 16, c(p.y) + 20, 32 * (1 - p.busy / total), 5);
    }
    // 夜の暗さ
    if (s.night) {
      ctx.fillStyle = 'rgba(10,20,60,0.16)';
      ctx.fillRect(0, 0, BOARD, BOARD);
    }
    this.hud(s);
    this.legend();
  }

  private hud(s: GameState): void {
    const ctx = this.ctx;
    const x0 = BOARD + 12;
    let y = 22;
    const line = (txt: string, col = '#dfe6ee', size = 14) => {
      ctx.font = `${size}px sans-serif`;
      ctx.fillStyle = col;
      ctx.fillText(txt, x0, y);
      y += size + 6;
    };
    line(`${s.night ? '夜' : '昼'} ${s.day}/6  あと${Math.ceil(s.phaseLeft / 10)}秒`, s.night ? '#9fb4ff' : '#ffe08a', 18);
    line(`所持金 ${Math.floor(s.gold)}   スコア ${s.metrics.score}`, '#ffffff', 16);
    line(`向き: ${MODE_JA[s.mode]}`, '#cfe8c8', 13);
    line(`天気: ${WEATHER_JA[s.weather]}`, '#8fb8ff', 13);
    const now = s.side >= 0 ? SIDE_JA[s.side] : '-';
    const nxt = s.nextSide >= 0 ? SIDE_JA[s.nextSide] : '？';
    line(s.night ? `今夜は${now}から  次の夜: ${s.mode === 'fixed' ? nxt : '夜明けに' + (s.mode === 'seen' ? '見える' : '？')}` : `次の夜は${nxt}から（前の夜: ${now}）`, '#ffd23c', 15);
    // 044: 雨
    const rainTxt = s.night
      ? s.rainSide >= 0
        ? `今夜は${s.rainSides.map((k) => SIDE_JA[k]).join('と')}に雨（上限3・梁まで崩れる）`
        : '今夜は晴れ'
      : s.weather === 'still'
        ? '雨は降らない'
        : s.rainKnown
          ? s.nextRain >= 0
            ? `次の夜は${s.nextRains.map((k) => SIDE_JA[k]).join('と')}に雨（上限3${TUNE.rainCheck > 0 ? '・日暮れに崩れる' : ''}）`
            : '次の夜は晴れ'
          : '次の夜の雨: 夜まで分からない';
    line(rainTxt, '#8fb8ff', 13);
    const risk = s.towers.filter((t) => t.h - t.beamTop > (s.night ? t.limit : t.nextLimit) && t.h - t.beamTop <= t.base).length;
    if (risk > 0) line(`雨で崩れる塔 ${risk}基（橙）→ 梁で支える`, '#ffb050', 13);
    line(`地盤: ${GROUND_JA[s.ground]}   梁の材 ${s.beamsUp}/${s.beamMax}本   外した${s.metrics.unbeams}`, '#cfe8c8', 13);
    if (s.ground === 'mixed') {
      line(`辺の地盤: ${s.sideGround.map((g, k) => SIDE_JA[k] + GROUND_JA[g]).join(' ')}`, '#cfe8c8', 13);
      line('上限 岩5・土4・湿地3（角は小さい方）', '#cfe8c8', 12);
    } else line(`単独で立つ高さ（自由長の上限）: ${s.slender}段`, '#cfe8c8', 13);
    // v0.3.0: 荒らしはほぼ起きない（歩兵は内側の塔を叩く）ので、失った額をまとめて出し、荒らしは起きた時だけ添える
    line(`撃破${s.metrics.kills}  失った額 −${Math.round(s.metrics.plunder)}（矢${s.metrics.arrowLoss}${s.metrics.leaks > 0 ? `・荒らし${s.metrics.leaks}回` : ''}）`, '#dfe6ee', 13);
    line(`折れた塔${s.metrics.collapses}（雨で−${s.metrics.rainLost}段）  崩された段${s.metrics.chewed}`, '#dfe6ee', 13);
    if (s.night) line(`残りの敵 ${s.enemies.length + s.toSpawn}${s.gustIn >= 0 ? '  突風が来る' : ''}`, '#ffb0b0', 14);
    y += 4;
    line('塔  高さ 梁 自由長/上限 射程', '#9aa4b0', 12);
    for (const t of s.towers) {
      const col = t.over > 0 ? '#ff7070' : t.h > 0 ? '#dfe6ee' : '#6c7580';
      const lim = s.night ? t.limit : t.nextLimit;
      line(`${t.id + 1}   h${t.h}   ${t.beamTop || '-'}   ${t.free}/${lim}${lim < t.base ? '雨' : ''}${t.over > 0 ? '超' : ''}   ${t.range.toFixed(1)}`, col, 12);
    }
    y += 4;
    ctx.font = '11px sans-serif';
    for (const ev of s.events.slice(-6)) {
      ctx.fillStyle = '#b8c2cc';
      ctx.fillText(ev, x0, y);
      y += 15;
    }
    if (s.over) {
      ctx.font = 'bold 22px sans-serif';
      ctx.fillStyle = '#ffd34d';
      ctx.fillText(`終了 スコア ${s.metrics.score}`, x0, BOARD - 20);
    }
  }

  private legend(): void {
    const ctx = this.ctx;
    const items: LegendItem[] = [
      { label: '自分', draw: (c, x, y, s) => drawPlayer(c, x + s / 2, y + s / 2, s, { tool: 'pick' }) },
      { label: '歩兵（梁で止まる）', draw: (c, x, y, s) => drawEnemy(c, x + s / 2, y + s / 2, s, 'grunt', '#c0392b') },
      { label: '内側で塔を叩く歩兵', draw: (c, x, y, s) => drawEnemy(c, x + s / 2, y + s / 2, s, 'grunt', '#7b241c') },
      { label: '射手（7マス・湿地6で撃つ）', draw: (c, x, y, s) => drawEnemy(c, x + s / 2, y + s / 2, s, 'archer', '#9b59b6') },
      { label: '塔', draw: (c, x, y, s) => drawTurret(c, x, y, s) },
      {
        label: '梁',
        draw: (c, x, y, s) => {
          c.strokeStyle = '#e69a3c';
          c.lineWidth = 6;
          c.beginPath();
          c.moveTo(x, y + s / 2);
          c.lineTo(x + s, y + s / 2);
          c.stroke();
          c.lineWidth = 1;
        },
      },
      {
        label: '矢（赤=拠点 橙=梁）',
        draw: (c, x, y, s) => {
          c.strokeStyle = '#ff3c3c';
          c.lineWidth = 2;
          c.setLineDash([5, 3]);
          c.beginPath();
          c.moveTo(x, y + s);
          c.lineTo(x + s, y);
          c.stroke();
          c.setLineDash([]);
          c.lineWidth = 1;
        },
      },
      { label: '拠点', draw: (c, x, y, s) => drawHouse(c, x + s / 2, y + s, s, '#c0392b') },
      { label: '岩', draw: (c, x, y, s) => tileRock(c, x, y, s, 1, 1, '#6f6f73') },
      { label: '土', draw: (c, x, y, s) => tileDirt(c, x, y, s, 2, 1) },
      {
        label: '湿地',
        draw: (c, x, y, s) => {
          tileDirt(c, x, y, s, 3, 1);
          c.fillStyle = 'rgba(70,165,175,0.42)';
          c.fillRect(x, y, s, s);
        },
      },
      {
        label: '次の夜の辺（黄）・今夜の辺（赤）',
        draw: (c, x, y, s) => {
          c.fillStyle = '#ffd23c';
          c.fillRect(x, y, s, s * 0.35);
          c.fillStyle = 'rgba(230,50,50,0.8)';
          c.fillRect(x, y + s * 0.6, s, s * 0.35);
        },
      },
      {
        label: '雨（青い筋=今夜・点線と雲=次の夜）',
        draw: (c, x, y, s) => {
          c.fillStyle = 'rgba(60,110,230,0.45)';
          c.fillRect(x, y, s, s);
          c.strokeStyle = '#cfe0ff';
          c.lineWidth = 1.5;
          for (let i = 0; i < 3; i++) {
            c.beginPath();
            c.moveTo(x + 4 + i * 6, y + 2);
            c.lineTo(x + 1 + i * 6, y + s - 2);
            c.stroke();
          }
          c.lineWidth = 1;
        },
      },
      {
        label: '塔のゲージ 灰=梁の下 青=安全 橙=雨で崩れる 赤=上限超え',
        draw: (c, x, y, s) => {
          c.fillStyle = '#8a8f98';
          c.fillRect(x + s * 0.35, y + s * 0.66, s * 0.3, s * 0.3);
          c.fillStyle = '#3fa2ff';
          c.fillRect(x + s * 0.35, y + s * 0.34, s * 0.3, s * 0.3);
          c.fillStyle = '#ffa030';
          c.fillRect(x + s * 0.7, y + s * 0.34, s * 0.25, s * 0.3);
          c.fillStyle = '#ff4040';
          c.fillRect(x + s * 0.35, y + s * 0.02, s * 0.3, s * 0.3);
        },
      },
    ];
    drawLegend(ctx, 8, BOARD + 6, 22, items, W - 16);
  }
}
