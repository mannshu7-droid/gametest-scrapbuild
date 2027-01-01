/**
 * 共通スプライト（Canvas 2D で手続き的に描く。画像ファイルを使わない）
 *
 * 2026-12-02: キャラクターにアニメの引数（PlayerLook の walk/swing/flash/squash/idle、drawEnemy の anim）と足元の影 drawShadow を足した。
 * 動きは juice.ts（補間・粒子・数字のポップ・揺れ・明かり）と組で使う。改良したらこのテンプレートへ戻す
 *
 * 目的: レビュー・観戦で「キャラクター／敵／土／石／鉱石／建物」が一目で分かること。
 * 単色の円や四角（ドット）だけで描かない（2026-11-24、ユーザー指摘「すべてがドットでわからない」への対応）。
 *
 * 使い方: このファイルを games/NNN-名前/src/render/sprites.ts へコピーして import する（各ゲームは独立したフォーク）。
 * - 描画専用。core（ゲームロジック）からは import しない。乱数は使わず、座標のハッシュで模様を決める（毎フレーム同じ絵）
 * - 関数はすべて (ctx, 左上x, 左上y, 一辺px, ...) か (ctx, 中心x, 中心y, 大きさpx, ...)。大きさに比例して描く
 */

/** 座標から決まる 0〜1 の擬似乱数（描画の模様用。ゲームの乱数ではない） */
export function hash01(x: number, y: number, k = 0): number {
  let h = (x * 374761393 + y * 668265263 + k * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f))));
  return `rgb(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)})`;
}
/** 2026-12-02: 被弾の白フラッシュ用。hex 色を白へ k（0〜1）だけ寄せる */
function whiten(hex: string, k: number): string {
  return k > 0 ? shade(hex, Math.min(1, k)) : hex;
}

/** 2026-12-02: 足元の影（キャラクターを地面に置く。cx・足元の y・幅 w） */
export function drawShadow(ctx: CanvasRenderingContext2D, cx: number, footY: number, w: number, alpha = 0.35): void {
  ctx.save();
  ctx.fillStyle = `rgba(0,0,0,${alpha})`;
  ctx.beginPath();
  ctx.ellipse(cx, footY, w / 2, w / 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ───────────── 地形タイル（左上 x,y・一辺 s、tx,ty はタイル座標＝模様の種） ─────────────

/** 掘った床: 暗い地面に小石 */
export function tileFloor(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number): void {
  ctx.fillStyle = '#1c1a18';
  ctx.fillRect(x, y, s, s);
  ctx.fillStyle = '#2a2622';
  for (let i = 0; i < 3; i++) {
    const px = x + hash01(tx, ty, i) * (s - 3);
    const py = y + hash01(tx, ty, i + 9) * (s - 3);
    ctx.fillRect(px, py, 2, 2);
  }
}

/** 土: 茶色に濃淡の粒と、上辺の明るい縁（柔らかい・掘りやすい） */
export function tileDirt(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number): void {
  ctx.fillStyle = '#6b4a2f';
  ctx.fillRect(x, y, s, s);
  for (let i = 0; i < 7; i++) {
    const px = x + hash01(tx, ty, i) * (s - 3);
    const py = y + hash01(tx, ty, i + 20) * (s - 3);
    ctx.fillStyle = i % 2 ? '#553821' : '#85603e';
    ctx.fillRect(px, py, 2 + (i % 3 === 0 ? 1 : 0), 2);
  }
  ctx.fillStyle = 'rgba(255,220,170,0.10)';
  ctx.fillRect(x, y, s, 2);
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.strokeRect(x + 0.5, y + 0.5, s - 1, s - 1);
}

/** 石: 灰色の石積み（2段のブロックと目地、立体の縁）＝硬い */
export function tileRock(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, base = '#707070'): void {
  ctx.fillStyle = base;
  ctx.fillRect(x, y, s, s);
  ctx.strokeStyle = shade(base, -0.45);
  ctx.lineWidth = 1;
  const h = s / 2;
  const off = (ty + tx) % 2 ? s * 0.5 : s * 0.25;
  ctx.beginPath();
  ctx.moveTo(x, y + h + 0.5);
  ctx.lineTo(x + s, y + h + 0.5);
  ctx.moveTo(x + off + 0.5, y);
  ctx.lineTo(x + off + 0.5, y + h);
  ctx.moveTo(x + ((off + s * 0.5) % s) + 0.5, y + h);
  ctx.lineTo(x + ((off + s * 0.5) % s) + 0.5, y + s);
  ctx.stroke();
  // 立体の縁: 上左が明るく、下右が暗い
  ctx.fillStyle = shade(base, 0.25);
  ctx.fillRect(x, y, s, 1.5);
  ctx.fillRect(x, y, 1.5, s);
  ctx.fillStyle = shade(base, -0.5);
  ctx.fillRect(x, y + s - 1.5, s, 1.5);
  ctx.fillRect(x + s - 1.5, y, 1.5, s);
  // ひび
  if (hash01(tx, ty, 77) < 0.4) {
    ctx.strokeStyle = shade(base, -0.55);
    ctx.beginPath();
    const cx = x + s * (0.3 + 0.4 * hash01(tx, ty, 5));
    ctx.moveTo(cx, y + 3);
    ctx.lineTo(cx + s * 0.12, y + s * 0.3);
    ctx.lineTo(cx - s * 0.05, y + s * 0.42);
    ctx.stroke();
  }
}

/** 鉱石: 石の中に色つきの結晶（ひし形）ときらめき */
export function tileOre(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, gem: string): void {
  tileRock(ctx, x, y, s, tx, ty, '#5c5c5c');
  const n = 3;
  for (let i = 0; i < n; i++) {
    const cx = x + s * (0.22 + 0.56 * hash01(tx, ty, i + 30));
    const cy = y + s * (0.22 + 0.56 * hash01(tx, ty, i + 40));
    const r = s * (0.13 + 0.06 * hash01(tx, ty, i + 50));
    ctx.fillStyle = gem;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r * 0.75, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r * 0.75, cy);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = shade(gem, -0.5);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.fillRect(cx - r * 0.3, cy - r * 0.5, 2, 2);
  }
}

/** ガス溜まり: 緑の地面に泡 */
export function tileGas(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, t = 0): void {
  ctx.fillStyle = '#2f5e3c';
  ctx.fillRect(x, y, s, s);
  ctx.strokeStyle = '#8fe0a5';
  for (let i = 0; i < 3; i++) {
    const r = s * (0.08 + 0.06 * hash01(tx, ty, i));
    const cx = x + s * (0.2 + 0.6 * hash01(tx, ty, i + 3));
    const cy = y + s * (0.85 - ((hash01(tx, ty, i + 6) + t * 0.02) % 1) * 0.7);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** 崩れやすい岩: 石に赤いひびの網 */
export function tileUnstable(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number): void {
  tileRock(ctx, x, y, s, tx, ty, '#6a4a4a');
  ctx.strokeStyle = '#ff6b5a';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x + s * 0.15, y + s * 0.2);
  ctx.lineTo(x + s * 0.45, y + s * 0.5);
  ctx.lineTo(x + s * 0.35, y + s * 0.85);
  ctx.moveTo(x + s * 0.45, y + s * 0.5);
  ctx.lineTo(x + s * 0.85, y + s * 0.4);
  ctx.stroke();
  ctx.lineWidth = 1;
}

/** 霧（未調査）: 暗い地面に「?」 */
export function tileFog(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.fillStyle = '#23232c';
  ctx.fillRect(x, y, s, s);
  ctx.fillStyle = '#4a4a5c';
  ctx.font = `bold ${Math.round(s * 0.5)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', x + s / 2, y + s / 2 + 1);
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}

/** 割れ目: 紫に光る裂け目 */
export function tileRift(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, t = 0): void {
  ctx.fillStyle = '#2a1640';
  ctx.fillRect(x, y, s, s);
  const glow = 0.6 + 0.4 * Math.sin(t / 3);
  ctx.strokeStyle = `rgba(200,140,255,${glow})`;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x + s * 0.5, y + 2);
  ctx.lineTo(x + s * 0.38, y + s * 0.35);
  ctx.lineTo(x + s * 0.6, y + s * 0.6);
  ctx.lineTo(x + s * 0.45, y + s - 2);
  ctx.stroke();
  ctx.lineWidth = 1;
}

// ───────────── キャラクター（中心 cx,cy・大きさ size＝おおよその背丈） ─────────────

export interface PlayerLook {
  /** 向き（-1 左 / 1 右） */
  face?: number;
  /** 服の色 */
  body?: string;
  /** 持ち物: 'pick'（つるはし）| 'sword'（剣） */
  tool?: 'pick' | 'sword' | 'gun' | 'none';
  /** ヘルメットのランプ */
  lamp?: boolean;
  /** 目立たせる外周の光（ダッシュ可能など） */
  glow?: string | null;
  /** 2026-12-02 アニメ: 歩きの位相（0〜1、動いている間だけ進める）。0 で立ち姿 */
  walk?: number;
  /** 2026-12-02 アニメ: 振り（0〜1、攻撃・掘るの1振り。0 で構え） */
  swing?: number;
  /** 2026-12-02 アニメ: 白フラッシュ（0〜1、被弾） */
  flash?: number;
  /** 2026-12-02 アニメ: 伸び縮み（+で縦に伸び、−で潰れる。着地・作業の弾み） */
  squash?: number;
  /** 2026-12-02 アニメ: 待機の呼吸（時刻ms。省略で止まる） */
  idle?: number;
}

/**
 * プレイヤー: 頭（顔と目）・ヘルメット・胴・足・道具を持った人の形。白い縁取りで地形から浮かせる。
 * 2026-12-02: walk（足を交互に振り、体が上下に弾む）・swing（道具を振り下ろす）・flash（被弾で白く）・squash・idle（呼吸）
 */
export function drawPlayer(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, look: PlayerLook = {}): void {
  const f = look.face ?? 1;
  const u = size / 10;
  const walk = look.walk ?? 0;
  const ph = walk * Math.PI * 2;
  const step = walk > 0 ? Math.sin(ph) : 0;
  const bob = walk > 0 ? -Math.abs(Math.sin(ph)) * u * 0.9 : look.idle !== undefined ? Math.sin(look.idle / 420) * u * 0.25 : 0;
  const sq = (look.squash ?? 0) + (look.idle !== undefined && walk === 0 ? Math.sin(look.idle / 420) * 0.02 : 0);
  const fl = look.flash ?? 0;
  ctx.save();
  if (look.glow) {
    ctx.fillStyle = look.glow;
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.62, 0, Math.PI * 2);
    ctx.fill();
  }
  // 伸び縮みは足元を支点に
  const foot = cy + u * 4.6;
  ctx.translate(cx, foot + bob);
  ctx.scale(1 - sq * 0.5, 1 + sq);
  ctx.translate(-cx, -foot);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // 道具（肩を軸に回す。swing 0→1 で振りかぶり→振り下ろし）
  const sw = look.swing ?? 0;
  const swingA = sw > 0 ? (sw < 0.35 ? -(sw / 0.35) * 1.1 : -1.1 + ((sw - 0.35) / 0.65) * 2.3) : walk > 0 ? step * 0.15 : 0;
  ctx.save();
  ctx.translate(cx + f * u * 1.6, cy + u * 0.2);
  ctx.rotate(f * swingA);
  ctx.translate(-(cx + f * u * 1.6), -(cy + u * 0.2));
  if (look.tool !== 'none') {
    ctx.strokeStyle = '#8a5a2b';
    ctx.lineWidth = Math.max(1.5, u * 0.8);
    ctx.beginPath();
    ctx.moveTo(cx + f * u * 2, cy + u * 1.5);
    ctx.lineTo(cx + f * u * 4.2, cy - u * 2.5);
    ctx.stroke();
  }
  if (look.tool === 'none') {
    // 2026-12-26（068）: 手ぶら（住民。振りは腕の弾みだけ）
  } else if ((look.tool ?? 'pick') === 'pick') {
    ctx.strokeStyle = whiten('#d8dde3', fl);
    ctx.lineWidth = Math.max(1.5, u * 0.9);
    ctx.beginPath();
    ctx.moveTo(cx + f * u * 2.6, cy - u * 3.6);
    ctx.quadraticCurveTo(cx + f * u * 4.4, cy - u * 3.4, cx + f * u * 5.6, cy - u * 1.6);
    ctx.stroke();
  } else if (look.tool === 'gun') {
    // 2026-12-13（055）: 小銃（手元から前へ水平に。撃つと swing で少し跳ねる）
    const kick = sw > 0 ? (1 - sw) * u * 0.8 : 0;
    ctx.fillStyle = '#2a2f36';
    ctx.strokeStyle = '#c9d2dc';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.rect(Math.min(cx + f * u * 2.4, cx + f * (u * 7 - kick)), cy - u * 3.2 - kick * 0.4, Math.abs(u * 4.6 - kick), u * 1.3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#5a4630';
    ctx.fillRect(Math.min(cx + f * u * 1.2, cx + f * u * 2.6), cy - u * 2.6, u * 1.4, u * 1.6);
  } else {
    ctx.strokeStyle = '#e8eef5';
    ctx.lineWidth = Math.max(1.5, u * 0.9);
    ctx.beginPath();
    ctx.moveTo(cx + f * u * 4.2, cy - u * 2.5);
    ctx.lineTo(cx + f * u * 5.4, cy - u * 5);
    ctx.stroke();
  }
  // 振りの残像（振り下ろしの間だけ）
  if (sw > 0.35 && sw < 0.9) {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = u * 1.2;
    ctx.beginPath();
    ctx.arc(cx + f * u * 1.6, cy + u * 0.2, u * 5.2, f > 0 ? -1.9 : Math.PI + 1.9 - 1.4, f > 0 ? -1.9 + 1.4 : Math.PI + 1.9);
    ctx.stroke();
  }
  ctx.restore();
  // 足（歩きで交互に前後）
  ctx.strokeStyle = '#2b2f3a';
  ctx.lineWidth = Math.max(1.5, u * 1.1);
  ctx.beginPath();
  ctx.moveTo(cx - u * 1, cy + u * 2);
  ctx.lineTo(cx - u * 1.3 + step * u * 1.4, cy + u * 4.6 - Math.max(0, step) * u * 0.6);
  ctx.moveTo(cx + u * 1, cy + u * 2);
  ctx.lineTo(cx + u * 1.3 - step * u * 1.4, cy + u * 4.6 - Math.max(0, -step) * u * 0.6);
  ctx.stroke();
  // 胴（服）
  ctx.fillStyle = whiten(look.body ?? '#2f7fd8', fl);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, u * 0.5);
  ctx.beginPath();
  ctx.moveTo(cx - u * 2.2, cy + u * 2.4);
  ctx.lineTo(cx - u * 1.8, cy - u * 1.2);
  ctx.lineTo(cx + u * 1.8, cy - u * 1.2);
  ctx.lineTo(cx + u * 2.2, cy + u * 2.4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 頭（肌色の顔）
  ctx.fillStyle = whiten('#f2c9a0', fl);
  ctx.beginPath();
  ctx.arc(cx, cy - u * 2.8, u * 1.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // ヘルメット
  ctx.fillStyle = whiten('#f1c40f', fl);
  ctx.beginPath();
  ctx.arc(cx, cy - u * 3.1, u * 2.05, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
  if (look.lamp ?? true) {
    ctx.fillStyle = '#fffbe0';
    ctx.beginPath();
    ctx.arc(cx + f * u * 1.2, cy - u * 4.1, u * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  // 目（向いている側に寄せる。被弾中は「><」）
  ctx.fillStyle = '#1a1a1a';
  if (fl > 0.3) {
    ctx.strokeStyle = '#1a1a1a';
    ctx.lineWidth = Math.max(1, u * 0.4);
    for (const ex of [cx + f * u * 0.4, cx + f * u * 1.3]) {
      ctx.beginPath();
      ctx.moveTo(ex - u * 0.35, cy - u * 2.8);
      ctx.lineTo(ex + u * 0.35, cy - u * 2.4);
      ctx.moveTo(ex - u * 0.35, cy - u * 2.0);
      ctx.lineTo(ex + u * 0.35, cy - u * 2.4);
      ctx.stroke();
    }
  } else {
    // まばたき（idle の時刻で約3秒に1回）
    const blink = look.idle !== undefined && look.idle % 3100 < 110;
    const eh = blink ? u * 0.15 : u * 0.8;
    ctx.fillRect(cx + f * u * 0.4 - u * 0.35, cy - u * 2.7 + (u * 0.8 - eh) / 2, u * 0.7, eh);
    ctx.fillRect(cx + f * u * 1.3 - u * 0.35, cy - u * 2.7 + (u * 0.8 - eh) / 2, u * 0.7, eh);
  }
  ctx.restore();
}

/** 2026-12-02: 敵のアニメ（すべて省略可。省略で止まった絵＝前と同じ） */
export interface EnemyAnim {
  /** 歩き・待機の位相（0〜1、くり返し） */
  bob?: number;
  /** 白フラッシュ（0〜1、被弾） */
  flash?: number;
  /** 伸び縮み（+縦に伸びる、−潰れる） */
  squash?: number;
  /** 突き出し（0〜1、攻撃の瞬間に向いている側へ寄る） */
  lunge?: number;
  /** 振りかぶり（0〜1、重兵の予兆で後ろへ反る） */
  windup?: number;
}

export type EnemyShape = 'grunt' | 'runner' | 'brute' | 'archer';

/**
 * 敵: 種類ごとに形を変えた怪物（目・牙・角・手足）。暗い縁取りで地形と区別し、プレイヤー（人の形・黄色いヘルメット）と混ざらない。
 * - grunt（雑兵）: 丸い体に2本の角と牙
 * - runner（走り屋）: 細身のトゲトゲ、尖った耳、前傾
 * - brute（重兵）: 大きな四角い体に太い腕と棍棒
 * - archer（射手）: フードをかぶった細い体と弓
 */
export function drawEnemy(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  shape: EnemyShape,
  color: string,
  face = -1,
  anim: EnemyAnim = {},
): void {
  const u = size / 10;
  ctx.save();
  // 2026-12-02: アニメ（弾み・突き出し・振りかぶり・伸び縮み・白フラッシュ）
  {
    const b = anim.bob ?? 0;
    const hop = b > 0 ? -Math.abs(Math.sin(b * Math.PI * 2)) * u * 0.8 : 0;
    const lx = face * ((anim.lunge ?? 0) * u * 2.2 - (anim.windup ?? 0) * u * 1.2);
    const foot = cy + u * 4.6;
    const sq = (anim.squash ?? 0) + (b > 0 ? Math.sin(b * Math.PI * 4) * 0.05 : 0);
    ctx.translate(cx + lx, foot + hop);
    ctx.rotate(-face * (anim.windup ?? 0) * 0.25);
    ctx.scale(1 - sq * 0.5, 1 + sq);
    ctx.translate(-cx, -foot);
    if (anim.flash) color = whiten(color, anim.flash);
  }
  ctx.lineJoin = 'round';
  const dark = shade(color, -0.55);
  ctx.strokeStyle = dark;
  ctx.lineWidth = Math.max(1, u * 0.6);
  // 足
  ctx.beginPath();
  ctx.moveTo(cx - u * 1.6, cy + u * 2.6);
  ctx.lineTo(cx - u * 2.0, cy + u * 4.6);
  ctx.moveTo(cx + u * 1.6, cy + u * 2.6);
  ctx.lineTo(cx + u * 2.0, cy + u * 4.6);
  ctx.stroke();
  ctx.fillStyle = color;
  if (shape === 'brute') {
    // 棍棒
    ctx.strokeStyle = '#6b4219';
    ctx.lineWidth = Math.max(2, u * 1.3);
    ctx.beginPath();
    ctx.moveTo(cx + face * u * 3.4, cy + u * 1.5);
    ctx.lineTo(cx + face * u * 5.2, cy - u * 3.5);
    ctx.stroke();
    ctx.strokeStyle = dark;
    ctx.lineWidth = Math.max(1, u * 0.6);
    ctx.beginPath();
    ctx.roundRect(cx - u * 3.6, cy - u * 3.6, u * 7.2, u * 6.6, u * 1.6);
    ctx.fill();
    ctx.stroke();
    // 角
    ctx.fillStyle = '#efe6d0';
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + sgn * u * 2.2, cy - u * 3.4);
      ctx.lineTo(cx + sgn * u * 3.4, cy - u * 5.6);
      ctx.lineTo(cx + sgn * u * 1.2, cy - u * 3.6);
      ctx.closePath();
      ctx.fill();
    }
  } else if (shape === 'runner') {
    ctx.beginPath();
    ctx.moveTo(cx - face * u * 3.4, cy + u * 1.2);
    for (let i = 0; i <= 6; i++) {
      const a = Math.PI + (i / 6) * Math.PI;
      const r = i % 2 ? u * 3.4 : u * 2.4;
      ctx.lineTo(cx + Math.cos(a) * r, cy - u * 0.2 + Math.sin(a) * r);
    }
    ctx.lineTo(cx + face * u * 3.4, cy + u * 1.2);
    ctx.lineTo(cx, cy + u * 2.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (shape === 'archer') {
    // 弓
    ctx.strokeStyle = '#c8a06a';
    ctx.lineWidth = Math.max(1.2, u * 0.6);
    ctx.beginPath();
    ctx.arc(cx + face * u * 2.8, cy - u * 0.5, u * 3.2, -Math.PI / 2.2, Math.PI / 2.2, face < 0);
    ctx.stroke();
    ctx.strokeStyle = dark;
    ctx.lineWidth = Math.max(1, u * 0.6);
    // フード（三角）＋胴
    ctx.beginPath();
    ctx.moveTo(cx, cy - u * 5);
    ctx.lineTo(cx + u * 2.8, cy + u * 2.8);
    ctx.lineTo(cx - u * 2.8, cy + u * 2.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    // grunt: 丸い体＋角
    ctx.beginPath();
    ctx.arc(cx, cy, u * 3.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#efe6d0';
    for (const sgn of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + sgn * u * 1.4, cy - u * 2.8);
      ctx.lineTo(cx + sgn * u * 2.4, cy - u * 4.8);
      ctx.lineTo(cx + sgn * u * 0.4, cy - u * 3.2);
      ctx.closePath();
      ctx.fill();
    }
  }
  // 目（白目＋黒目、怒った眉）
  const ey = shape === 'archer' ? cy - u * 1 : cy - u * 1.2;
  for (const sgn of [-1, 1]) {
    const ex = cx + sgn * u * 1.2 + face * u * 0.4;
    ctx.fillStyle = '#fff6d6';
    ctx.beginPath();
    ctx.arc(ex, ey, u * 0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.arc(ex + face * u * 0.3, ey + u * 0.1, u * 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#111';
    ctx.lineWidth = Math.max(1, u * 0.45);
    ctx.beginPath();
    ctx.moveTo(ex - u * 0.9, ey - u * 1.0 - sgn * u * 0.3);
    ctx.lineTo(ex + u * 0.9, ey - u * 1.0 + sgn * u * 0.3);
    ctx.stroke();
  }
  // 口と牙
  if (shape !== 'archer') {
    ctx.fillStyle = '#2a0c0c';
    ctx.fillRect(cx - u * 1.4, cy + u * 0.6, u * 2.8, u * 0.9);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(cx - u * 1.1, cy + u * 0.6);
    ctx.lineTo(cx - u * 0.7, cy + u * 1.4);
    ctx.lineTo(cx - u * 0.3, cy + u * 0.6);
    ctx.moveTo(cx + u * 0.3, cy + u * 0.6);
    ctx.lineTo(cx + u * 0.7, cy + u * 1.4);
    ctx.lineTo(cx + u * 1.1, cy + u * 0.6);
    ctx.fill();
  }
  ctx.restore();
}

// ───────────── 建物・設置物（左上 x,y・一辺 s） ─────────────

/** 木の柵（バリケード）: 横板2枚と杭 */
export function drawBarricade(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.fillStyle = '#8b5a2b';
  ctx.strokeStyle = '#4a2c12';
  for (const fx of [0.15, 0.5, 0.85]) {
    ctx.fillRect(x + s * fx - s * 0.07, y + s * 0.12, s * 0.14, s * 0.8);
    ctx.strokeRect(x + s * fx - s * 0.07, y + s * 0.12, s * 0.14, s * 0.8);
  }
  for (const fy of [0.3, 0.62]) {
    ctx.fillStyle = '#a8713c';
    ctx.fillRect(x + 1, y + s * fy, s - 2, s * 0.14);
    ctx.strokeRect(x + 1, y + s * fy, s - 2, s * 0.14);
  }
}

/** 砲台（タレット）: 石の台座と回る砲身 */
export function drawTurret(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, aim = 0, active = true): void {
  ctx.fillStyle = '#3d4a5a';
  ctx.strokeStyle = '#a9c6e8';
  ctx.beginPath();
  ctx.roundRect(x + s * 0.12, y + s * 0.45, s * 0.76, s * 0.45, 3);
  ctx.fill();
  ctx.stroke();
  const cx = x + s / 2;
  const cy = y + s * 0.45;
  ctx.strokeStyle = active ? '#4aa3e0' : '#2a4a66';
  ctx.lineWidth = Math.max(2, s * 0.14);
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(aim) * s * 0.42, cy + Math.sin(aim) * s * 0.42);
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.fillStyle = active ? '#4aa3e0' : '#2a4a66';
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#d8ecff';
  ctx.stroke();
}

/** 拠点（家）: 三角屋根と扉 */
export function drawHouse(ctx: CanvasRenderingContext2D, cx: number, bottom: number, s: number, roof = '#3498db'): void {
  const w = s * 0.9;
  const h = s * 0.55;
  ctx.fillStyle = '#d9c7a3';
  ctx.strokeStyle = '#3b3024';
  ctx.fillRect(cx - w / 2, bottom - h, w, h);
  ctx.strokeRect(cx - w / 2, bottom - h, w, h);
  ctx.fillStyle = roof;
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.62, bottom - h);
  ctx.lineTo(cx, bottom - h - s * 0.4);
  ctx.lineTo(cx + w * 0.62, bottom - h);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#6b4219';
  ctx.fillRect(cx - w * 0.12, bottom - h * 0.6, w * 0.24, h * 0.6);
}

/** 篝火: 薪と炎（熱 0〜1 で炎の大きさ） */
export function drawCampfire(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t = 0, power = 0.5): void {
  ctx.strokeStyle = '#6b4219';
  ctx.lineWidth = Math.max(2, s * 0.12);
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.4, cy + s * 0.3);
  ctx.lineTo(cx + s * 0.4, cy + s * 0.12);
  ctx.moveTo(cx + s * 0.4, cy + s * 0.3);
  ctx.lineTo(cx - s * 0.4, cy + s * 0.12);
  ctx.stroke();
  ctx.lineWidth = 1;
  const fl = (0.55 + 0.45 * power) * (1 + 0.08 * Math.sin(t * 0.9));
  const layer = (col: string, k: number) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.3 * k, cy + s * 0.2);
    ctx.quadraticCurveTo(cx - s * 0.35 * k, cy - s * 0.2 * fl * k, cx, cy - s * 0.65 * fl * k);
    ctx.quadraticCurveTo(cx + s * 0.35 * k, cy - s * 0.2 * fl * k, cx + s * 0.3 * k, cy + s * 0.2);
    ctx.closePath();
    ctx.fill();
  };
  layer('#e8532b', 1);
  layer('#ffa630', 0.72);
  layer('#fff1a8', 0.42);
}

/** 支柱（坑道の柱）: 縦の木材と上下の梁 */
export function drawProp(ctx: CanvasRenderingContext2D, x: number, top: number, s: number, h: number): void {
  ctx.fillStyle = '#c88a3e';
  ctx.strokeStyle = '#5a3612';
  ctx.fillRect(x + s / 2 - s * 0.12, top, s * 0.24, h);
  ctx.strokeRect(x + s / 2 - s * 0.12, top, s * 0.24, h);
  ctx.fillStyle = '#8b5a2b';
  ctx.fillRect(x + 2, top, s - 4, s * 0.16);
  ctx.fillRect(x + 2, top + h - s * 0.16, s - 4, s * 0.16);
}

// ───────────── 凡例 ─────────────

export interface LegendItem {
  label: string;
  draw: (ctx: CanvasRenderingContext2D, x: number, y: number, s: number) => void;
}

/** 凡例を1行で描く（左上 x,y、アイコン一辺 s）。返り値は使った幅 */
export function drawLegend(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, items: LegendItem[], maxW = Infinity): number {
  ctx.save();
  const font = `${Math.max(10, Math.round(s * 0.62))}px sans-serif`;
  let cx = x;
  let cy = y;
  for (const it of items) {
    // 絵の関数が font や textBaseline を変えても、字の大きさがずれないよう毎回戻す（2026-12-27、068 v0.2.0）
    ctx.font = font;
    ctx.textBaseline = 'middle';
    const w = s + 4 + ctx.measureText(it.label).width + 10;
    if (cx + w - x > maxW && cx > x) {
      cx = x;
      cy += s + 4;
    }
    ctx.save();
    it.draw(ctx, cx, cy, s);
    ctx.restore();
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#cfd6e0';
    ctx.fillText(it.label, cx + s + 4, cy + s / 2);
    cx += w;
  }
  ctx.restore();
  return cy + s - y;
}

// ───────────── 2026-12-08（051-building-moatkeep）: 掘って積める格子の部品 ─────────────

/** 草地: 緑の地面に濃淡の草の房（掘れる・積める空き地） */
export function tileGrass(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number): void {
  ctx.fillStyle = (tx + ty) % 2 ? '#4f7a3a' : '#4a7436';
  ctx.fillRect(x, y, s, s);
  for (let i = 0; i < 5; i++) {
    const px = x + 2 + hash01(tx, ty, i) * (s - 6);
    const py = y + 4 + hash01(tx, ty, i + 11) * (s - 7);
    ctx.strokeStyle = i % 2 ? '#6c9a4a' : '#3a5f2a';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(px, py + 3);
    ctx.lineTo(px - 1.5, py - 1);
    ctx.moveTo(px + 1, py + 3);
    ctx.lineTo(px + 2.5, py - 1.5);
    ctx.stroke();
  }
  ctx.lineWidth = 1;
}

/**
 * 堀: 掘った溝。縁（隣が堀でない辺）に土の崖、底は暗い水と波紋。隣どうしの堀はつながって見える。
 * open は [上,右,下,左] の「隣が堀でない」か。t は時刻ms（波紋）
 */
export function tileMoat(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, open: [boolean, boolean, boolean, boolean], t = 0): void {
  ctx.fillStyle = '#2b3d4f';
  ctx.fillRect(x, y, s, s);
  // 水のゆらぎ
  const ph = t / 700 + hash01(tx, ty, 3) * 6;
  ctx.fillStyle = 'rgba(120,170,210,0.22)';
  for (let i = 0; i < 2; i++) {
    const wy = y + s * (0.35 + i * 0.3) + Math.sin(ph + i * 2) * 2;
    ctx.fillRect(x + s * 0.15 + Math.cos(ph + i) * 3, wy, s * 0.5, 1.5);
  }
  // 崖（土の縁）
  const e = Math.max(3, s * 0.2);
  ctx.fillStyle = '#5a3d24';
  if (open[0]) ctx.fillRect(x, y, s, e);
  if (open[2]) ctx.fillRect(x, y + s - e * 0.6, s, e * 0.6);
  if (open[3]) ctx.fillRect(x, y, e * 0.7, s);
  if (open[1]) ctx.fillRect(x + s - e * 0.7, y, e * 0.7, s);
  ctx.fillStyle = '#7a5434';
  if (open[0]) ctx.fillRect(x, y, s, 2);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  if (open[0]) ctx.fillRect(x, y + e, s, 2);
}

/**
 * 壁: lvl 1 土壁（土嚢を積んだ茶色の段と草の頭）、lvl 2 厚壁（石の積みと木の梁）。
 * hp は 0〜1（減るほどひびが増え、2割を切ると欠ける）。手前（下側）に厚みを描いて立体に見せる
 */
export function drawWall(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, lvl: number, hp: number, tx: number, ty: number): void {
  const top = y - s * 0.22;
  const h = s * 1.22;
  ctx.save();
  if (lvl >= 2) {
    ctx.fillStyle = '#6f7378';
    ctx.fillRect(x + 1, top, s - 2, h);
    ctx.strokeStyle = '#3c3f44';
    ctx.lineWidth = 1;
    const rows = 4;
    for (let r = 0; r < rows; r++) {
      const ry = top + (h / rows) * r;
      ctx.strokeRect(x + 1.5, ry + 0.5, s - 3, h / rows);
      const off = r % 2 ? s * 0.5 : s * 0.25;
      ctx.beginPath();
      ctx.moveTo(x + off, ry);
      ctx.lineTo(x + off, ry + h / rows);
      ctx.stroke();
      ctx.fillStyle = r === 0 ? '#9aa0a6' : 'rgba(255,255,255,0.06)';
      ctx.fillRect(x + 2, ry + 1, s - 4, 2);
    }
    ctx.fillStyle = '#7a4f28';
    ctx.fillRect(x, top + h * 0.48, s, s * 0.12);
    ctx.fillStyle = '#c8ccd0';
    ctx.fillRect(x + 1, top, s - 2, 2);
  } else {
    ctx.fillStyle = '#7b5634';
    ctx.fillRect(x + 1, top + 2, s - 2, h - 2);
    // 土嚢の段
    for (let r = 0; r < 3; r++) {
      const ry = top + 4 + r * (h / 3.2);
      for (let c = 0; c < 2; c++) {
        const cx = x + 2 + c * (s / 2) + (r % 2 ? s * 0.12 : 0);
        ctx.fillStyle = (r + c) % 2 ? '#957049' : '#8a6340';
        ctx.beginPath();
        ctx.roundRect(cx, ry, s * 0.46, h / 3.6, 4);
        ctx.fill();
        ctx.strokeStyle = '#4e331c';
        ctx.stroke();
      }
    }
    // 草の頭
    ctx.fillStyle = '#5f8c42';
    ctx.fillRect(x + 1, top, s - 2, 4);
    ctx.fillStyle = '#7fae58';
    ctx.fillRect(x + 1, top, s - 2, 1.5);
  }
  // 手前の影
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(x + 1, y + s - 3, s - 2, 3);
  // ひび
  const dmg = 1 - Math.max(0, Math.min(1, hp));
  if (dmg > 0.05) {
    ctx.strokeStyle = 'rgba(20,12,6,0.85)';
    ctx.lineWidth = 1.4;
    const n = Math.ceil(dmg * 5);
    for (let i = 0; i < n; i++) {
      let px = x + s * (0.2 + hash01(tx, ty, i + 40) * 0.6);
      let py = top + h * (0.1 + hash01(tx, ty, i + 50) * 0.4);
      ctx.beginPath();
      ctx.moveTo(px, py);
      for (let k = 0; k < 3; k++) {
        px += (hash01(tx, ty, i * 7 + k) - 0.5) * s * 0.35;
        py += s * 0.14;
        ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    if (hp < 0.2) {
      ctx.fillStyle = '#2f2418';
      ctx.beginPath();
      ctx.moveTo(x + s * 0.55, top);
      ctx.lineTo(x + s * 0.85, top);
      ctx.lineTo(x + s * 0.72, top + h * 0.3);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

/** トゲ: 板に打った鉄のトゲ。水の中（堀）なら水面から突き出す。dur は残り 0〜1 */
export function drawSpike(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, inWater: boolean, dur = 1, t = 0): void {
  ctx.save();
  if (!inWater) {
    ctx.fillStyle = '#6b4a2a';
    ctx.fillRect(x + s * 0.1, y + s * 0.55, s * 0.8, s * 0.3);
    ctx.strokeStyle = '#3a2612';
    ctx.strokeRect(x + s * 0.1, y + s * 0.55, s * 0.8, s * 0.3);
  }
  const n = dur > 0.5 ? 4 : dur > 0.2 ? 3 : 2;
  for (let i = 0; i < n; i++) {
    const bx = x + s * (0.18 + (i * 0.64) / Math.max(1, n - 1));
    const base = y + s * (inWater ? 0.72 : 0.6);
    const tip = base - s * (0.45 + (i % 2) * 0.1);
    ctx.fillStyle = '#c9ced4';
    ctx.strokeStyle = '#3a3f46';
    ctx.beginPath();
    ctx.moveTo(bx - s * 0.07, base);
    ctx.lineTo(bx, tip);
    ctx.lineTo(bx + s * 0.07, base);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillRect(bx - 0.5, tip + 2, 1, s * 0.12);
  }
  if (inWater) {
    ctx.strokeStyle = 'rgba(190,220,240,0.5)';
    ctx.beginPath();
    ctx.ellipse(x + s / 2, y + s * 0.74, s * 0.38 + Math.sin(t / 300) * 1.5, s * 0.08, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/** 樽（火薬）: 赤い樽に帯と導火線。armed は 0〜1（まわりの敵が起爆の数に近いほど導火線が燃えて光る） */
export function drawBarrel(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, armed = 0, t = 0): void {
  const cx = x + s / 2;
  const w = s * 0.56;
  const top = y + s * 0.18;
  const h = s * 0.7;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(cx, y + s * 0.9, w * 0.55, s * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#b8402e';
  ctx.strokeStyle = '#4a160e';
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, top, w, h, 5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#d8604a';
  ctx.fillRect(cx - w / 2 + 3, top + 2, 3, h - 4);
  ctx.fillStyle = '#3b3b3b';
  ctx.fillRect(cx - w / 2, top + h * 0.22, w, 3);
  ctx.fillRect(cx - w / 2, top + h * 0.7, w, 3);
  // 危険の印
  ctx.fillStyle = '#ffd84a';
  ctx.beginPath();
  ctx.moveTo(cx, top + h * 0.33);
  ctx.lineTo(cx + 5, top + h * 0.6);
  ctx.lineTo(cx - 5, top + h * 0.6);
  ctx.closePath();
  ctx.fill();
  // 導火線
  ctx.strokeStyle = '#d9c39a';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx + 2, top);
  ctx.quadraticCurveTo(cx + 7, top - 6, cx + 4, top - 10);
  ctx.stroke();
  if (armed > 0) {
    const r = 2 + armed * 3 + Math.sin(t / 60) * 1;
    ctx.fillStyle = `rgba(255,${200 - armed * 120},60,${0.5 + armed * 0.5})`;
    ctx.beginPath();
    ctx.arc(cx + 4, top - 10, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * 砦（拠点）: 2×2 マスの石の塔。上に弩（aim の向き）と旗。hp 0〜1 で旗の色と壁のひび。
 * x,y は左上、s は1マス
 */
export function drawKeep(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, hp: number, t = 0, aim = -Math.PI / 2, recoil = 0): void {
  const w = s * 2;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(x + 4, y + w - 6, w - 4, 8);
  // 台
  ctx.fillStyle = '#8d8a80';
  ctx.strokeStyle = '#3d3a34';
  ctx.fillRect(x + 3, y + s * 0.5, w - 6, w - s * 0.5 - 2);
  ctx.strokeRect(x + 3.5, y + s * 0.5 + 0.5, w - 7, w - s * 0.5 - 3);
  for (let r = 0; r < 4; r++) {
    const ry = y + s * 0.5 + r * (s * 0.36);
    ctx.beginPath();
    ctx.moveTo(x + 4, ry);
    ctx.lineTo(x + w - 4, ry);
    ctx.stroke();
  }
  // 胸壁
  ctx.fillStyle = '#a7a397';
  for (let i = 0; i < 5; i++) ctx.fillRect(x + 4 + i * (w - 8) / 4.6, y + s * 0.32, (w - 8) / 7, s * 0.2);
  // 扉
  ctx.fillStyle = '#5a3a1e';
  ctx.beginPath();
  ctx.roundRect(x + w / 2 - s * 0.28, y + w - s * 0.62, s * 0.56, s * 0.6, [8, 8, 0, 0]);
  ctx.fill();
  // 旗
  const fx = x + w * 0.78;
  ctx.strokeStyle = '#2a2a2a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(fx, y + s * 0.34);
  ctx.lineTo(fx, y - s * 0.35);
  ctx.stroke();
  ctx.fillStyle = hp > 0.5 ? '#3a8fd8' : hp > 0.25 ? '#e0a030' : '#d83a3a';
  const wav = Math.sin(t / 200) * 3;
  ctx.beginPath();
  ctx.moveTo(fx, y - s * 0.35);
  ctx.lineTo(fx + s * 0.5, y - s * 0.25 + wav);
  ctx.lineTo(fx, y - s * 0.1);
  ctx.closePath();
  ctx.fill();
  // 弩（屋上の真ん中）
  const ax = x + w * 0.42;
  const ay = y + s * 0.42;
  ctx.translate(ax, ay);
  ctx.rotate(aim + Math.PI / 2);
  ctx.translate(0, recoil * 3);
  ctx.fillStyle = '#6b4626';
  ctx.fillRect(-2.5, -s * 0.42, 5, s * 0.5);
  ctx.strokeStyle = '#2f2010';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(0, -s * 0.12, s * 0.32, Math.PI * 1.15, Math.PI * 1.85);
  ctx.stroke();
  ctx.restore();
  // ひび
  if (hp < 0.7) {
    ctx.save();
    ctx.strokeStyle = 'rgba(30,20,10,0.8)';
    ctx.lineWidth = 1.5;
    const n = Math.ceil((1 - hp) * 6);
    for (let i = 0; i < n; i++) {
      let px = x + 8 + hash01(i, 3, 77) * (w - 16);
      let py = y + s * 0.6 + hash01(i, 5, 77) * s * 0.6;
      ctx.beginPath();
      ctx.moveTo(px, py);
      for (let k = 0; k < 3; k++) {
        px += (hash01(i, k, 78) - 0.5) * 10;
        py += 6;
        ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * 油壺（堀に浮かべる素焼きの壺と、まわりに広がる油の膜）。armed 0〜1 で油膜が濃く・口の火が大きくなる（051 v0.3.0）。
 * 水の上に置く罠（堀の中で効く物）の絵として次のゲームも使える。
 */
export function drawOilPot(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, armed = 0, t = 0): void {
  const cx = x + s / 2;
  const cy = y + s * 0.58;
  const bob = Math.sin(t / 420 + x * 0.1) * s * 0.03;
  ctx.save();
  // 油の膜（虹色の照り）
  const film = ctx.createRadialGradient(cx, cy + s * 0.12, 1, cx, cy + s * 0.12, s * 0.48);
  film.addColorStop(0, `rgba(60,40,20,${0.45 + armed * 0.35})`);
  film.addColorStop(0.6, `rgba(120,70,160,${0.18 + armed * 0.2})`);
  film.addColorStop(1, 'rgba(60,140,120,0)');
  ctx.fillStyle = film;
  ctx.beginPath();
  ctx.ellipse(cx, cy + s * 0.12, s * 0.48, s * 0.2, 0, 0, Math.PI * 2);
  ctx.fill();
  // 壺（素焼き）
  const py = cy + bob;
  ctx.fillStyle = '#a8643a';
  ctx.strokeStyle = '#3e1f10';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.1, py - s * 0.28);
  ctx.quadraticCurveTo(cx - s * 0.32, py - s * 0.12, cx - s * 0.22, py + s * 0.1);
  ctx.lineTo(cx + s * 0.22, py + s * 0.1);
  ctx.quadraticCurveTo(cx + s * 0.32, py - s * 0.12, cx + s * 0.1, py - s * 0.28);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 照りと黒い帯
  ctx.fillStyle = 'rgba(255,210,160,0.45)';
  ctx.fillRect(cx - s * 0.17, py - s * 0.14, s * 0.05, s * 0.16);
  ctx.fillStyle = '#2b1a10';
  ctx.fillRect(cx - s * 0.22, py - s * 0.04, s * 0.44, s * 0.05);
  // 口（油が覗く）
  ctx.fillStyle = '#1a120a';
  ctx.beginPath();
  ctx.ellipse(cx, py - s * 0.28, s * 0.1, s * 0.04, 0, 0, Math.PI * 2);
  ctx.fill();
  // 水面の線（壺の下は水の中）
  ctx.strokeStyle = 'rgba(200,230,255,0.6)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.ellipse(cx, cy + s * 0.1, s * 0.27, s * 0.05, 0, 0, Math.PI);
  ctx.stroke();
  // 口の火（溜まるほど大きく）
  const r = s * (0.05 + armed * 0.1) + Math.sin(t / 70) * s * 0.015;
  ctx.fillStyle = `rgba(255,${190 - armed * 90},60,${0.55 + armed * 0.45})`;
  ctx.beginPath();
  ctx.moveTo(cx - r, py - s * 0.3);
  ctx.quadraticCurveTo(cx, py - s * 0.3 - r * 3.2, cx + r, py - s * 0.3);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// ───────────── 2026-12-09（052-combat-meltfield）: 野原で群れが溶けるランの部品 ─────────────

/** コウモリ: 黒紫の体に羽ばたく2枚の翼と赤い目（flap は 0〜1 の羽ばたきの位相） */
export function drawBat(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, flap = 0, flash = 0): void {
  const u = size / 10;
  const col = flash > 0 ? whiten('#4a2f5e', flash) : '#4a2f5e';
  const wing = Math.sin(flap * Math.PI * 2);
  ctx.save();
  ctx.fillStyle = col;
  ctx.strokeStyle = '#1a0f24';
  ctx.lineWidth = Math.max(1, u * 0.5);
  for (const sgn of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(cx + sgn * u * 1.2, cy);
    ctx.lineTo(cx + sgn * u * 5.2, cy - u * (1.5 + 2.2 * wing));
    ctx.lineTo(cx + sgn * u * 4.2, cy + u * 0.6);
    ctx.lineTo(cx + sgn * u * 3.2, cy - u * 0.1);
    ctx.lineTo(cx + sgn * u * 2.4, cy + u * 1.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.ellipse(cx, cy, u * 1.8, u * 2.1, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // 耳
  ctx.beginPath();
  ctx.moveTo(cx - u * 1.2, cy - u * 1.4);
  ctx.lineTo(cx - u * 0.9, cy - u * 3);
  ctx.lineTo(cx - u * 0.2, cy - u * 1.8);
  ctx.moveTo(cx + u * 1.2, cy - u * 1.4);
  ctx.lineTo(cx + u * 0.9, cy - u * 3);
  ctx.lineTo(cx + u * 0.2, cy - u * 1.8);
  ctx.fill();
  ctx.fillStyle = '#ff4646';
  ctx.fillRect(cx - u * 0.9, cy - u * 0.6, u * 0.6, u * 0.6);
  ctx.fillRect(cx + u * 0.3, cy - u * 0.6, u * 0.6, u * 0.6);
  ctx.restore();
}

/** 骨（骸骨の兵）: 白い頭蓋と肋骨、細い手足。bob は歩きの位相 */
export function drawSkeleton(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, face = 1, bob = 0, flash = 0): void {
  const u = size / 10;
  const bone = flash > 0 ? '#ffffff' : '#e8e2cf';
  const hop = bob > 0 ? -Math.abs(Math.sin(bob * Math.PI * 2)) * u * 0.7 : 0;
  const st = bob > 0 ? Math.sin(bob * Math.PI * 2) : 0;
  ctx.save();
  ctx.translate(0, hop);
  ctx.strokeStyle = bone;
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(1.5, u * 0.8);
  // 足と腕
  ctx.beginPath();
  ctx.moveTo(cx, cy + u * 1.8);
  ctx.lineTo(cx - u * 1.4 - st * u, cy + u * 4.6);
  ctx.moveTo(cx, cy + u * 1.8);
  ctx.lineTo(cx + u * 1.4 + st * u, cy + u * 4.6);
  ctx.moveTo(cx - u * 1.8, cy - u * 0.6);
  ctx.lineTo(cx - u * 2.8 + face * u, cy + u * 1.6);
  ctx.moveTo(cx + u * 1.8, cy - u * 0.6);
  ctx.lineTo(cx + u * 2.8 + face * u, cy + u * 1.6);
  ctx.stroke();
  // 背骨と肋
  ctx.strokeStyle = '#4b4636';
  ctx.lineWidth = Math.max(1, u * 0.4);
  ctx.fillStyle = bone;
  ctx.beginPath();
  ctx.roundRect(cx - u * 1.9, cy - u * 1.2, u * 3.8, u * 3.2, u * 0.8);
  ctx.fill();
  ctx.stroke();
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(cx - u * 1.5, cy - u * 0.5 + i * u);
    ctx.lineTo(cx + u * 1.5, cy - u * 0.5 + i * u);
    ctx.stroke();
  }
  // 頭蓋
  ctx.beginPath();
  ctx.arc(cx + face * u * 0.3, cy - u * 3.1, u * 2.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#1b1b1b';
  ctx.beginPath();
  ctx.arc(cx + face * u * 0.3 - u * 0.8, cy - u * 3.3, u * 0.6, 0, Math.PI * 2);
  ctx.arc(cx + face * u * 0.3 + u * 0.8, cy - u * 3.3, u * 0.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(cx + face * u * 0.3 - u * 0.7, cy - u * 2, u * 1.4, u * 0.35);
  ctx.restore();
}

/** 経験の石: 値で色が変わる菱形（1＝青、2〜5＝緑、6以上＝赤）。t は時刻ms（きらめき） */
export function drawGem(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, v: number, t = 0): void {
  const col = v >= 6 ? '#ff5a6e' : v >= 2 ? '#47e08a' : '#4ab3ff';
  const r = s * (v >= 6 ? 0.34 : v >= 2 ? 0.27 : 0.22);
  const bob = Math.sin(t / 260 + cx * 0.1) * s * 0.05;
  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.fillStyle = col;
  ctx.strokeStyle = shade(col, -0.5);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.lineTo(r * 0.7, 0);
  ctx.lineTo(0, r);
  ctx.lineTo(-r * 0.7, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.7);
  ctx.lineTo(r * 0.3, -r * 0.1);
  ctx.lineTo(0, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** 宝箱: 金の縁の木箱と光（強敵が落とす。進化の鍵） */
export function drawChest(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t = 0): void {
  const w = s * 0.8;
  const h = s * 0.6;
  ctx.save();
  const glow = 0.5 + 0.5 * Math.sin(t / 200);
  ctx.shadowColor = '#ffe066';
  ctx.shadowBlur = 8 + glow * 10;
  ctx.fillStyle = '#8a5a2b';
  ctx.strokeStyle = '#3a2410';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, cy - h / 2, w, h, 3);
  ctx.fill();
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#f2c94c';
  ctx.fillRect(cx - w / 2, cy - h * 0.08, w, h * 0.16);
  ctx.fillRect(cx - w * 0.1, cy - h / 2, w * 0.2, h);
  ctx.fillStyle = '#fff3b0';
  ctx.fillRect(cx - w * 0.06, cy - h * 0.06, w * 0.12, h * 0.12);
  ctx.restore();
}

/** 武器のアイコン（HUD・選択肢）。id は whip/wand/knife/orbit/aura/pot。evo で金の縁 */
export function drawWeaponIcon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, id: string, evo = false): void {
  ctx.save();
  ctx.fillStyle = evo ? '#5a3d0a' : '#24303f';
  ctx.strokeStyle = evo ? '#ffd84a' : '#8899aa';
  ctx.lineWidth = evo ? 2 : 1;
  ctx.beginPath();
  ctx.roundRect(x, y, s, s, 4);
  ctx.fill();
  ctx.stroke();
  const cx = x + s / 2;
  const cy = y + s / 2;
  const u = s / 10;
  ctx.lineCap = 'round';
  if (id === 'whip') {
    ctx.strokeStyle = evo ? '#ff5a5a' : '#c98a4b';
    ctx.lineWidth = u * 1.1;
    ctx.beginPath();
    ctx.moveTo(cx - u * 3, cy + u * 3);
    ctx.quadraticCurveTo(cx + u * 4, cy + u * 2, cx + u * 2, cy - u * 3);
    ctx.stroke();
  } else if (id === 'wand') {
    ctx.strokeStyle = '#a77b4a';
    ctx.lineWidth = u;
    ctx.beginPath();
    ctx.moveTo(cx - u * 3, cy + u * 3);
    ctx.lineTo(cx + u * 1.5, cy - u * 1.5);
    ctx.stroke();
    ctx.fillStyle = evo ? '#fff6a0' : '#8fd3ff';
    ctx.beginPath();
    ctx.arc(cx + u * 2, cy - u * 2, u * 1.6, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'knife') {
    ctx.fillStyle = evo ? '#ffe9a0' : '#d8dee8';
    for (const o of evo ? [-1.6, 0, 1.6] : [0]) {
      ctx.beginPath();
      ctx.moveTo(cx - u * 3 + o * u, cy + u * 3);
      ctx.lineTo(cx + u * 3 + o * u * 0.3, cy - u * 3);
      ctx.lineTo(cx - u * 1.6 + o * u, cy + u * 3.4);
      ctx.closePath();
      ctx.fill();
    }
  } else if (id === 'orbit') {
    ctx.fillStyle = evo ? '#ffd84a' : '#f4f0e0';
    ctx.strokeStyle = '#7a6a3a';
    for (let i = 0; i < (evo ? 3 : 2); i++) {
      const a = (i / (evo ? 3 : 2)) * Math.PI * 2 + 0.4;
      ctx.save();
      ctx.translate(cx + Math.cos(a) * u * 2.4, cy + Math.sin(a) * u * 2.4);
      ctx.rotate(a);
      ctx.fillRect(-u * 1.2, -u * 1.6, u * 2.4, u * 3.2);
      ctx.strokeRect(-u * 1.2, -u * 1.6, u * 2.4, u * 3.2);
      ctx.restore();
    }
  } else if (id === 'aura') {
    ctx.fillStyle = evo ? 'rgba(190,120,255,0.55)' : 'rgba(255,200,120,0.45)';
    ctx.beginPath();
    ctx.arc(cx, cy, u * 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#b08850';
    ctx.fillRect(cx - u * 1.6, cy - u * 0.4, u * 3.2, u * 2.6);
    ctx.fillStyle = '#ffdca0';
    ctx.fillRect(cx - u * 0.4, cy - u * 2.4, u * 0.8, u * 2);
  } else if (id === 'pot') {
    ctx.fillStyle = evo ? '#ff3a6e' : '#ff8a2a';
    ctx.beginPath();
    ctx.moveTo(cx - u * 2, cy - u * 3.5);
    ctx.quadraticCurveTo(cx, cy - u * 6, cx + u * 2, cy - u * 3.5);
    ctx.fill();
    ctx.fillStyle = '#8a4a2a';
    ctx.beginPath();
    ctx.ellipse(cx, cy + u * 0.8, u * 3, u * 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#5a2a1a';
    ctx.fillRect(cx - u * 1.4, cy - u * 3, u * 2.8, u * 1.4);
  }
  ctx.restore();
}

/** 受け身のアイコン（力の指輪・広がりの灯・速射の書・写しの鏡・磁石・心臓） */
export function drawPassiveIcon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, id: string): void {
  ctx.save();
  ctx.fillStyle = '#2a2638';
  ctx.strokeStyle = '#8a80aa';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, s, s, 4);
  ctx.fill();
  ctx.stroke();
  const cx = x + s / 2;
  const cy = y + s / 2;
  const u = s / 10;
  if (id === 'might') {
    ctx.strokeStyle = '#ffcf4a';
    ctx.lineWidth = u * 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy + u, u * 2.6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#ff4a4a';
    ctx.beginPath();
    ctx.arc(cx, cy - u * 1.8, u * 1.3, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'area') {
    ctx.fillStyle = '#ffe9a0';
    ctx.beginPath();
    ctx.arc(cx, cy, u * 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,233,160,0.7)';
    ctx.lineWidth = u * 0.6;
    for (const r of [2.8, 4]) {
      ctx.beginPath();
      ctx.arc(cx, cy, u * r, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (id === 'haste') {
    ctx.fillStyle = '#4a7adf';
    ctx.fillRect(cx - u * 3, cy - u * 3.5, u * 6, u * 7);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(cx + u * 0.6, cy - u * 2.8);
    ctx.lineTo(cx - u * 1.4, cy + u * 0.4);
    ctx.lineTo(cx + u * 0.2, cy + u * 0.4);
    ctx.lineTo(cx - u * 0.6, cy + u * 2.8);
    ctx.lineTo(cx + u * 1.6, cy - u * 0.6);
    ctx.lineTo(cx, cy - u * 0.6);
    ctx.closePath();
    ctx.fill();
  } else if (id === 'amount') {
    ctx.fillStyle = '#9fd8ff';
    ctx.strokeStyle = '#3a6a8a';
    ctx.fillRect(cx - u * 3.4, cy - u * 3, u * 4, u * 5);
    ctx.strokeRect(cx - u * 3.4, cy - u * 3, u * 4, u * 5);
    ctx.fillRect(cx - u * 0.6, cy - u * 1.6, u * 4, u * 5);
    ctx.strokeRect(cx - u * 0.6, cy - u * 1.6, u * 4, u * 5);
  } else if (id === 'magnet') {
    ctx.strokeStyle = '#e04a4a';
    ctx.lineWidth = u * 2;
    ctx.beginPath();
    ctx.arc(cx, cy - u * 0.4, u * 2.4, Math.PI, 0);
    ctx.lineTo(cx + u * 2.4, cy + u * 2.6);
    ctx.moveTo(cx - u * 2.4, cy - u * 0.4);
    ctx.lineTo(cx - u * 2.4, cy + u * 2.6);
    ctx.stroke();
    ctx.fillStyle = '#ddd';
    ctx.fillRect(cx - u * 3.4, cy + u * 2.2, u * 2, u * 1.4);
    ctx.fillRect(cx + u * 1.4, cy + u * 2.2, u * 2, u * 1.4);
  } else if (id === 'mason') {
    // 石工: レンガ積みとこて
    ctx.fillStyle = '#b5653a';
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 2; c++) ctx.fillRect(cx - u * 3.4 + c * u * 3.4 + (r % 2) * u * 1.2, cy - u * 2.2 + r * u * 1.8, u * 3, u * 1.4);
    ctx.fillStyle = '#ccd';
    ctx.beginPath();
    ctx.moveTo(cx + u * 1.5, cy - u * 3.8);
    ctx.lineTo(cx + u * 4, cy - u * 2.4);
    ctx.lineTo(cx + u * 2.2, cy - u * 1.6);
    ctx.fill();
  } else if (id === 'miner') {
    // 鉱夫: つるはしと金のかけら
    ctx.strokeStyle = '#a07040';
    ctx.lineWidth = u;
    ctx.beginPath();
    ctx.moveTo(cx - u * 3, cy + u * 3.2);
    ctx.lineTo(cx + u * 1.6, cy - u * 1.4);
    ctx.stroke();
    ctx.strokeStyle = '#c8d0d8';
    ctx.lineWidth = u * 1.1;
    ctx.beginPath();
    ctx.arc(cx + u * 1.6, cy - u * 1.4, u * 3, Math.PI * 0.95, Math.PI * 1.75);
    ctx.stroke();
    ctx.fillStyle = '#ffd23a';
    ctx.beginPath();
    ctx.arc(cx + u * 2.6, cy + u * 2.4, u * 1.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (id === 'oil') {
    // 油職人: 油のしずくと火
    ctx.fillStyle = '#3a2a1a';
    ctx.beginPath();
    ctx.moveTo(cx, cy - u * 3.6);
    ctx.quadraticCurveTo(cx + u * 3, cy + u * 0.6, cx, cy + u * 3.2);
    ctx.quadraticCurveTo(cx - u * 3, cy + u * 0.6, cx, cy - u * 3.6);
    ctx.fill();
    ctx.fillStyle = '#ff9a2a';
    ctx.beginPath();
    ctx.moveTo(cx, cy - u * 0.4);
    ctx.quadraticCurveTo(cx + u * 1.6, cy + u * 1.4, cx, cy + u * 2.4);
    ctx.quadraticCurveTo(cx - u * 1.6, cy + u * 1.4, cx, cy - u * 0.4);
    ctx.fill();
  } else if (id === 'heart') {
    ctx.fillStyle = '#ff4a6a';
    ctx.beginPath();
    ctx.moveTo(cx, cy + u * 3.4);
    ctx.bezierCurveTo(cx - u * 5, cy - u * 0.5, cx - u * 2.2, cy - u * 4.4, cx, cy - u * 1.6);
    ctx.bezierCurveTo(cx + u * 2.2, cy - u * 4.4, cx + u * 5, cy - u * 0.5, cx, cy + u * 3.4);
    ctx.fill();
  }
  ctx.restore();
}

// ───────────── 2026-12-10（053-mining-lastlift）: 横から見た地下・機械をつなぐ部品 ─────────────

/** 横から見た坑道: 暗い土の奥壁に梁と、上下がつながっていれば梯子 */
export function tileTunnel(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, ladder: boolean, beam: boolean): void {
  ctx.fillStyle = (tx + ty) % 2 ? '#2a1f18' : '#2d2119';
  ctx.fillRect(x, y, s, s);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  for (let i = 0; i < 3; i++) {
    const px = x + s * hash01(tx, ty, i + 70);
    const py = y + s * hash01(tx, ty, i + 80);
    ctx.fillRect(px, py, 3, 2);
  }
  if (beam) {
    // 天井の梁と柱（坑道らしさ）
    ctx.fillStyle = '#6b4a2b';
    ctx.fillRect(x, y, s, s * 0.09);
    ctx.fillStyle = '#4e3520';
    ctx.fillRect(x + 1, y, s * 0.08, s);
  }
  if (ladder) {
    ctx.strokeStyle = '#a77a45';
    ctx.lineWidth = Math.max(2, s * 0.06);
    ctx.beginPath();
    ctx.moveTo(x + s * 0.3, y);
    ctx.lineTo(x + s * 0.3, y + s);
    ctx.moveTo(x + s * 0.7, y);
    ctx.lineTo(x + s * 0.7, y + s);
    for (let k = 0; k < 3; k++) {
      const yy = y + s * (0.18 + k * 0.32);
      ctx.moveTo(x + s * 0.3, yy);
      ctx.lineTo(x + s * 0.7, yy);
    }
    ctx.stroke();
    ctx.lineWidth = 1;
  }
}

/** 縦坑: 両側のレールと巻き上げの綱（上に巻き上げ機の櫓） */
export function tileShaft(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, ty: number): void {
  ctx.fillStyle = '#17120f';
  ctx.fillRect(x, y, s, s);
  ctx.fillStyle = '#5a4a3a';
  ctx.fillRect(x + 2, y, s * 0.1, s);
  ctx.fillRect(x + s * 0.9 - 2, y, s * 0.1, s);
  ctx.fillStyle = '#3c3128';
  if (ty % 2 === 0) ctx.fillRect(x, y + s * 0.45, s, s * 0.08);
  ctx.strokeStyle = 'rgba(200,190,170,0.6)';
  ctx.beginPath();
  ctx.moveTo(x + s * 0.5, y);
  ctx.lineTo(x + s * 0.5, y + s);
  ctx.stroke();
}

/** 鉱石のかけら（ベルト・背負い袋・飛ぶ粒）。gem は段の色 */
export function drawOreChunk(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, gem: string): void {
  ctx.fillStyle = '#4a4a4a';
  ctx.beginPath();
  ctx.moveTo(cx - r, cy + r * 0.3);
  ctx.lineTo(cx - r * 0.4, cy - r * 0.8);
  ctx.lineTo(cx + r * 0.7, cy - r * 0.6);
  ctx.lineTo(cx + r, cy + r * 0.4);
  ctx.lineTo(cx + r * 0.2, cy + r * 0.9);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#1a1a1a';
  ctx.stroke();
  ctx.fillStyle = gem;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 0.55);
  ctx.lineTo(cx + r * 0.45, cy);
  ctx.lineTo(cx, cy + r * 0.5);
  ctx.lineTo(cx - r * 0.45, cy);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.fillRect(cx - r * 0.2, cy - r * 0.35, Math.max(1, r * 0.2), Math.max(1, r * 0.2));
}

/**
 * ベルト: 黒いゴムの帯に流れる向きの山形（t で流れる）。dir 0上 1右 2下 3左。jam（0〜1）で赤く脈打つ
 */
export function drawBelt(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, dir: number, t = 0, jam = 0): void {
  ctx.save();
  ctx.translate(x + s / 2, y + s / 2);
  ctx.rotate((dir - 1) * (Math.PI / 2));
  const w = s * 0.62;
  ctx.fillStyle = '#3b3b40';
  ctx.fillRect(-s / 2, -w / 2, s, w);
  ctx.fillStyle = '#8a8f99';
  ctx.fillRect(-s / 2, -w / 2 - 2, s, 3);
  ctx.fillRect(-s / 2, w / 2 - 1, s, 3);
  ctx.strokeStyle = jam > 0 ? `rgba(255,${120 - jam * 80},90,0.95)` : '#f2c14e';
  ctx.lineWidth = 2;
  const ph = ((t % 1) + 1) % 1;
  for (let k = -1; k < 2; k++) {
    const cx = (k + ph) * (s / 2);
    if (cx < -s / 2 + 2 || cx > s / 2 - 2) continue;
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.18, -w * 0.28);
    ctx.lineTo(cx + w * 0.1, 0);
    ctx.lineTo(cx - w * 0.18, w * 0.28);
    ctx.stroke();
  }
  if (jam > 0) {
    ctx.fillStyle = `rgba(255,60,40,${0.25 * jam})`;
    ctx.fillRect(-s / 2, -w / 2, s, w);
  }
  ctx.restore();
}

/**
 * ドリル: 黄色い箱にエンジンの煙突、狙った鉱石の方へ回る刃。spin（ms）で刃が回る、busy=false で灰色の止まった姿。
 * aim はラジアン（刃の向き）。buf（0〜1）は溜まりの帯
 */
export function drawDrill(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, aim: number, spin: number, busy: boolean, buf = 0): void {
  const cx = x + s / 2;
  const cy = y + s / 2;
  ctx.save();
  // 刃（腕の先の円錐）
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(aim);
  ctx.fillStyle = '#6d6d6d';
  ctx.fillRect(0, -s * 0.07, s * 0.42, s * 0.14);
  const bx = s * 0.42;
  ctx.fillStyle = busy ? '#cfd6de' : '#8a8f96';
  ctx.beginPath();
  ctx.moveTo(bx, -s * 0.16);
  ctx.lineTo(bx + s * 0.3, 0);
  ctx.lineTo(bx, s * 0.16);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#333';
  ctx.stroke();
  if (busy) {
    ctx.strokeStyle = '#555';
    const k = (spin / 60) % 1;
    for (let i = 0; i < 3; i++) {
      const xx = bx + ((i / 3 + k) % 1) * s * 0.28;
      const hh = s * 0.16 * (1 - (xx - bx) / (s * 0.3));
      ctx.beginPath();
      ctx.moveTo(xx, -hh);
      ctx.lineTo(xx + s * 0.04, hh);
      ctx.stroke();
    }
  }
  ctx.restore();
  // 本体
  const shake = busy ? Math.sin(spin / 25) * 0.8 : 0;
  ctx.fillStyle = busy ? '#f0b429' : '#9c8a5a';
  ctx.strokeStyle = '#3a2a08';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x + s * 0.16 + shake, y + s * 0.28, s * 0.68, s * 0.56, 4);
  ctx.fill();
  ctx.stroke();
  // 黒黄の縞
  ctx.fillStyle = '#2b2b2b';
  for (let i = 0; i < 3; i++) ctx.fillRect(x + s * (0.22 + i * 0.2) + shake, y + s * 0.72, s * 0.08, s * 0.1);
  // 煙突
  ctx.fillStyle = '#555';
  ctx.fillRect(x + s * 0.62 + shake, y + s * 0.1, s * 0.12, s * 0.2);
  // 窓（ランプ）
  ctx.fillStyle = busy ? '#fff2a8' : '#555';
  ctx.beginPath();
  ctx.arc(cx + shake, y + s * 0.5, s * 0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // 溜まりの帯
  if (buf > 0) {
    ctx.fillStyle = '#111';
    ctx.fillRect(x + s * 0.16, y + s * 0.9, s * 0.68, s * 0.08);
    ctx.fillStyle = buf >= 1 ? '#ff5a4a' : '#7fe07f';
    ctx.fillRect(x + s * 0.16, y + s * 0.9, s * 0.68 * Math.min(1, buf), s * 0.08);
  }
  ctx.restore();
  ctx.lineWidth = 1;
}

/** 地上の巻き上げ機の櫓: 鉄骨の三角と回る滑車。spin（ラジアン）、lv で旗の数 */
export function drawHeadframe(ctx: CanvasRenderingContext2D, cx: number, ground: number, s: number, spin: number, lv: number): void {
  ctx.save();
  const h = s * 2.6;
  ctx.strokeStyle = '#6f7b88';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.7, ground);
  ctx.lineTo(cx, ground - h);
  ctx.lineTo(cx + s * 0.7, ground);
  ctx.moveTo(cx - s * 0.45, ground - h * 0.35);
  ctx.lineTo(cx + s * 0.45, ground - h * 0.35);
  ctx.moveTo(cx - s * 0.25, ground - h * 0.65);
  ctx.lineTo(cx + s * 0.25, ground - h * 0.65);
  ctx.moveTo(cx + s * 0.7, ground);
  ctx.lineTo(cx + s * 1.3, ground - h * 0.5);
  ctx.lineTo(cx, ground - h);
  ctx.stroke();
  // 滑車
  const wy = ground - h;
  ctx.fillStyle = '#2b2f36';
  ctx.beginPath();
  ctx.arc(cx, wy, s * 0.32, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#c9d2dc';
  ctx.lineWidth = 2;
  ctx.stroke();
  for (let i = 0; i < 3; i++) {
    const a = spin + (i * Math.PI * 2) / 3;
    ctx.beginPath();
    ctx.moveTo(cx, wy);
    ctx.lineTo(cx + Math.cos(a) * s * 0.3, wy + Math.sin(a) * s * 0.3);
    ctx.stroke();
  }
  // 段の旗
  for (let i = 0; i < lv; i++) {
    ctx.fillStyle = ['#7fd6ff', '#8cff9a', '#ffd84a', '#ff8a5a'][i] ?? '#fff';
    ctx.fillRect(cx + s * 0.75 + i * s * 0.22, ground - h * 0.45 - s * 0.1, s * 0.16, s * 0.28);
  }
  ctx.restore();
  ctx.lineWidth = 1;
}

/** 巻き上げの籠: 鉄の枠に鉱石の山（load 0〜1） */
export function drawLiftCage(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, load: number, gem = '#ffb347'): void {
  ctx.save();
  ctx.fillStyle = '#4b5563';
  ctx.fillRect(x + s * 0.12, y + s * 0.2, s * 0.76, s * 0.66);
  ctx.strokeStyle = '#c0c8d2';
  ctx.lineWidth = 2;
  ctx.strokeRect(x + s * 0.12, y + s * 0.2, s * 0.76, s * 0.66);
  ctx.beginPath();
  ctx.moveTo(x + s * 0.5, y);
  ctx.lineTo(x + s * 0.5, y + s * 0.2);
  ctx.stroke();
  const n = Math.round(load * 4);
  for (let i = 0; i < n; i++) drawOreChunk(ctx, x + s * (0.28 + (i % 2) * 0.44), y + s * (0.68 - Math.floor(i / 2) * 0.22), s * 0.12, gem);
  ctx.restore();
  ctx.lineWidth = 1;
}

/** 背負い袋（HUD・頭の上）: 麻の袋に数 */
export function drawSack(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, fill: number): void {
  ctx.save();
  ctx.fillStyle = fill >= 1 ? '#d9824b' : '#c9a66b';
  ctx.strokeStyle = '#4a3416';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.18, cy - s * 0.4);
  ctx.quadraticCurveTo(cx - s * 0.5, cy + s * 0.1, cx - s * 0.35, cy + s * 0.42);
  ctx.lineTo(cx + s * 0.35, cy + s * 0.42);
  ctx.quadraticCurveTo(cx + s * 0.5, cy + s * 0.1, cx + s * 0.18, cy - s * 0.4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#4a3416';
  ctx.fillRect(cx - s * 0.2, cy - s * 0.42, s * 0.4, s * 0.08);
  ctx.restore();
  ctx.lineWidth = 1;
}

// ───────────── 2026-12-11（054-flagship-liftwall）: 横から見た地上の守り ─────────────

/**
 * 横から見た壁（地上の1マス）。lvl 1 木の柵・2 石積み・3 鉄で補強。hp は 0〜1（減るほどひびと欠け、2割を切ると傾く）。
 * 自分は通れる門の絵（真ん中に細い戸）を描いて「自分だけ通れる」を見せる
 */
export function drawPalisade(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, lvl: number, hp: number, tx: number, t = 0): void {
  ctx.save();
  const lean = hp < 0.2 ? Math.sin(t / 90 + tx) * 0.04 : 0;
  ctx.translate(x + s / 2, y + s);
  ctx.rotate(lean);
  ctx.translate(-s / 2, -s);
  const top = -s * 0.35;
  const h = s * 1.35;
  if (lvl <= 1) {
    for (let k = 0; k < 4; k++) {
      const px = k * (s / 4) + 1;
      const pw = s / 4 - 2;
      ctx.fillStyle = k % 2 ? '#8a5a2b' : '#9c6a35';
      ctx.fillRect(px, top + 4, pw, h - 4);
      ctx.beginPath();
      ctx.moveTo(px, top + 4);
      ctx.lineTo(px + pw / 2, top - 2);
      ctx.lineTo(px + pw, top + 4);
      ctx.fill();
    }
    ctx.fillStyle = '#5a3a1a';
    ctx.fillRect(0, top + h * 0.3, s, 3);
    ctx.fillRect(0, top + h * 0.72, s, 3);
  } else {
    const base = lvl === 2 ? '#8c8c8c' : '#6f7784';
    ctx.fillStyle = shade(base, -0.25);
    ctx.fillRect(0, top, s, h);
    for (let r = 0; r < 4; r++)
      for (let c = 0; c < 3; c++) {
        const bx = c * (s / 3) + (r % 2 ? s / 6 : 0) - (r % 2 ? s / 3 : 0);
        ctx.fillStyle = shade(base, (hash01(tx * 3 + c, r, 7) - 0.5) * 0.3);
        ctx.fillRect(Math.max(0, bx + 1), top + r * (h / 4) + 1, Math.min(s / 3 - 2, s - Math.max(0, bx + 1)), h / 4 - 2);
      }
    // 胸壁
    ctx.fillStyle = shade(base, 0.1);
    for (let c = 0; c < 3; c++) ctx.fillRect(c * (s / 3) + 2, top - 6, s / 3 - 6, 7);
    if (lvl >= 3) {
      ctx.fillStyle = '#3a404a';
      ctx.fillRect(0, top + h * 0.25, s, 4);
      ctx.fillRect(0, top + h * 0.65, s, 4);
      ctx.fillStyle = '#c8d0d8';
      for (let c = 0; c < 4; c++) ctx.fillRect(c * (s / 4) + 3, top + h * 0.25 + 1, 2, 2);
    }
  }
  // 自分だけ通れる戸
  ctx.fillStyle = 'rgba(30,20,10,0.75)';
  ctx.fillRect(s * 0.38, top + h * 0.45, s * 0.24, h * 0.55);
  // ひび
  if (hp < 0.75) {
    ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const n = hp < 0.25 ? 4 : hp < 0.5 ? 3 : 2;
    for (let k = 0; k < n; k++) {
      const sx = hash01(tx, k, 3) * s;
      ctx.moveTo(sx, top + hash01(tx, k, 4) * h * 0.4);
      ctx.lineTo(sx + (hash01(tx, k, 5) - 0.5) * s * 0.5, top + h * (0.4 + hash01(tx, k, 6) * 0.5));
    }
    ctx.stroke();
  }
  // HP の帯
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(2, top - 12, s - 4, 4);
  ctx.fillStyle = hp > 0.5 ? '#8cff9a' : hp > 0.25 ? '#ffd84a' : '#ff5a4a';
  ctx.fillRect(2, top - 12, (s - 4) * Math.max(0, Math.min(1, hp)), 4);
  ctx.restore();
}

/**
 * 横から見た拠点（巻き上げ機の櫓の足元の砦）。幅 3 マス、hp は 0〜1（減ると煙と火）。
 * 櫓（drawHeadframe）はこの上に重ねて描く
 */
export function drawCoreFort(ctx: CanvasRenderingContext2D, cx: number, ground: number, s: number, hp: number, t = 0, hurt = 0): void {
  ctx.save();
  const w = s * 3;
  const h = s * 1.3;
  const x = cx - w / 2;
  const y = ground - h;
  ctx.fillStyle = '#5a4634';
  ctx.fillRect(x, y, w, h);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 7; c++) {
      ctx.fillStyle = shade('#7a6248', (hash01(c, r, 11) - 0.5) * 0.3);
      ctx.fillRect(x + c * (w / 7) + (r % 2 ? 4 : 0) + 1, y + r * (h / 3) + 1, w / 7 - 3, h / 3 - 2);
    }
  // 屋根の胸壁と旗
  ctx.fillStyle = '#8a7258';
  for (let c = 0; c < 6; c++) ctx.fillRect(x + c * (w / 6) + 2, y - 7, w / 6 - 6, 8);
  ctx.strokeStyle = '#3a2a1a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + 8, y - 7);
  ctx.lineTo(x + 8, y - s * 1.1);
  ctx.stroke();
  ctx.fillStyle = hp > 0.3 ? '#e0453a' : '#777';
  ctx.beginPath();
  const wv = Math.sin(t / 200) * 3;
  ctx.moveTo(x + 9, y - s * 1.1);
  ctx.lineTo(x + 26, y - s * 0.98 + wv);
  ctx.lineTo(x + 9, y - s * 0.82);
  ctx.fill();
  // 門
  ctx.fillStyle = '#2a1a0e';
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.35, ground);
  ctx.lineTo(cx - s * 0.35, ground - s * 0.55);
  ctx.arc(cx, ground - s * 0.55, s * 0.35, Math.PI, 0);
  ctx.lineTo(cx + s * 0.35, ground);
  ctx.fill();
  // 窓の灯
  ctx.fillStyle = `rgba(255,200,90,${0.7 + 0.2 * Math.sin(t / 300)})`;
  ctx.fillRect(x + w * 0.12, y + h * 0.3, 6, 8);
  ctx.fillRect(x + w * 0.82, y + h * 0.3, 6, 8);
  if (hurt > 0) {
    ctx.fillStyle = `rgba(255,60,40,${hurt * 0.45})`;
    ctx.fillRect(x, y - 8, w, h + 8);
  }
  if (hp < 0.5) {
    // 煙
    ctx.fillStyle = 'rgba(60,60,60,0.5)';
    for (let k = 0; k < 3; k++) {
      const ph = ((t / 900 + k / 3) % 1);
      ctx.beginPath();
      ctx.arc(x + w * (0.3 + k * 0.2), y - ph * s * 1.5, 5 + ph * 9, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

// ───────────── 2026-12-13（055-combat-callfall）: 呼んで落ちる支援の部品 ─────────────

/** 支援の色（ビーコンの光・輪・アイコンで同じ色を使う） */
export const STRAT_COLOR: Record<string, string> = {
  orbital: '#ff5a3c',
  eagle: '#ffb13c',
  sentry: '#4aa3e0',
  mines: '#e04ab0',
  napalm: '#ff7a1a',
  resupply: '#4ae07a',
};

/** 支援のアイコン（持ち込みのカード・枠の札・凡例）。x,y は左上、s は一辺 */
export function drawStratIcon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, id: string, dim = false): void {
  const c = STRAT_COLOR[id] ?? '#ccc';
  const cx = x + s / 2;
  const cy = y + s / 2;
  ctx.save();
  ctx.globalAlpha = dim ? 0.45 : 1;
  ctx.fillStyle = '#1b2430';
  ctx.strokeStyle = c;
  ctx.lineWidth = Math.max(1.5, s * 0.06);
  ctx.beginPath();
  ctx.roundRect(x + 1, y + 1, s - 2, s - 2, s * 0.18);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = c;
  ctx.strokeStyle = c;
  const u = s / 10;
  switch (id) {
    case 'orbital': {
      // 照準と上から落ちる矢
      ctx.lineWidth = u * 0.7;
      ctx.beginPath();
      ctx.arc(cx, cy + u, u * 2.6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - u * 3.6, cy + u);
      ctx.lineTo(cx + u * 3.6, cy + u);
      ctx.moveTo(cx, cy - u * 1.6);
      ctx.lineTo(cx, cy + u * 3.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy - u * 0.4);
      ctx.lineTo(cx - u * 1.3, cy - u * 2.6);
      ctx.lineTo(cx + u * 1.3, cy - u * 2.6);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(cx - u * 0.4, cy - u * 4.2, u * 0.8, u * 1.8);
      break;
    }
    case 'eagle': {
      // 翼の機体
      ctx.beginPath();
      ctx.moveTo(cx, cy - u * 3.6);
      ctx.lineTo(cx + u * 0.9, cy - u * 0.6);
      ctx.lineTo(cx + u * 3.8, cy + u * 1.2);
      ctx.lineTo(cx + u * 0.9, cy + u * 1.0);
      ctx.lineTo(cx + u * 1.6, cy + u * 3.2);
      ctx.lineTo(cx, cy + u * 2.6);
      ctx.lineTo(cx - u * 1.6, cy + u * 3.2);
      ctx.lineTo(cx - u * 0.9, cy + u * 1.0);
      ctx.lineTo(cx - u * 3.8, cy + u * 1.2);
      ctx.lineTo(cx - u * 0.9, cy - u * 0.6);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'sentry': {
      ctx.fillRect(cx - u * 2.6, cy + u * 1.2, u * 5.2, u * 2.2);
      ctx.beginPath();
      ctx.arc(cx, cy + u * 0.6, u * 1.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = u * 0.9;
      ctx.beginPath();
      ctx.moveTo(cx, cy + u * 0.4);
      ctx.lineTo(cx + u * 3.4, cy - u * 2.4);
      ctx.stroke();
      break;
    }
    case 'mines': {
      for (const [ox, oy] of [
        [-1.8, -1.2],
        [1.8, -0.6],
        [0, 1.8],
      ]) {
        ctx.beginPath();
        ctx.arc(cx + ox * u, cy + oy * u, u * 1.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(cx + ox * u, cy + oy * u, u * 0.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = c;
      }
      break;
    }
    case 'napalm': {
      ctx.beginPath();
      ctx.moveTo(cx, cy - u * 3.8);
      ctx.quadraticCurveTo(cx + u * 3.4, cy - u * 0.2, cx + u * 2.2, cy + u * 2.6);
      ctx.quadraticCurveTo(cx, cy + u * 4, cx - u * 2.2, cy + u * 2.6);
      ctx.quadraticCurveTo(cx - u * 3.2, cy, cx, cy - u * 3.8);
      ctx.fill();
      ctx.fillStyle = '#ffe08a';
      ctx.beginPath();
      ctx.moveTo(cx, cy - u * 0.6);
      ctx.quadraticCurveTo(cx + u * 1.4, cy + u * 1.2, cx, cy + u * 2.6);
      ctx.quadraticCurveTo(cx - u * 1.4, cy + u * 1.2, cx, cy - u * 0.6);
      ctx.fill();
      break;
    }
    case 'resupply': {
      ctx.fillRect(cx - u * 3, cy - u * 2.4, u * 6, u * 4.8);
      ctx.fillStyle = '#1b2430';
      ctx.fillRect(cx - u * 0.6, cy - u * 1.8, u * 1.2, u * 3.6);
      ctx.fillRect(cx - u * 1.8, cy - u * 0.6, u * 3.6, u * 1.2);
      break;
    }
  }
  ctx.restore();
}

/** 虫の巣: 盛り上がった土の塚に脈打つ穴。hp は 0〜1、t は時刻 ms */
export function drawNest(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, hp: number, t = 0, flash = 0): void {
  const pulse = 0.5 + 0.5 * Math.sin(t / 260);
  ctx.save();
  drawShadow(ctx, cx, cy + s * 0.45, s * 1.6, 0.4);
  // 塚
  const g = ctx.createRadialGradient(cx, cy - s * 0.1, s * 0.1, cx, cy, s * 0.9);
  g.addColorStop(0, '#6d4b5e');
  g.addColorStop(1, '#3a2430');
  ctx.fillStyle = g;
  ctx.strokeStyle = '#1c0f16';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx, cy, s * 0.85, s * 0.6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // 3つの穴（脈打つ赤）
  for (const [ox, oy, r] of [
    [-0.35, -0.1, 0.2],
    [0.3, -0.18, 0.17],
    [0.05, 0.22, 0.22],
  ]) {
    ctx.fillStyle = '#12070b';
    ctx.beginPath();
    ctx.ellipse(cx + ox * s, cy + oy * s, r * s, r * s * 0.7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(255,70,90,${0.35 + pulse * 0.4})`;
    ctx.beginPath();
    ctx.ellipse(cx + ox * s, cy + oy * s, r * s * 0.55, r * s * 0.38, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // 触手のような突起
  ctx.strokeStyle = '#8a5d73';
  ctx.lineWidth = 3;
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + Math.sin(t / 700 + k) * 0.2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * s * 0.7, cy + Math.sin(a) * s * 0.48);
    ctx.quadraticCurveTo(cx + Math.cos(a) * s * 0.95, cy + Math.sin(a) * s * 0.7 - s * 0.2, cx + Math.cos(a + 0.3) * s * 1.05, cy + Math.sin(a + 0.3) * s * 0.75 - s * 0.05);
    ctx.stroke();
  }
  if (flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${flash * 0.6})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy, s * 0.85, s * 0.6, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // HP の帯
  const w = s * 1.4;
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(cx - w / 2, cy - s * 0.95, w, 6);
  ctx.fillStyle = hp > 0.5 ? '#e0607a' : '#ff9a3c';
  ctx.fillRect(cx - w / 2 + 1, cy - s * 0.95 + 1, (w - 2) * Math.max(0, hp), 4);
  ctx.restore();
}

/** 壊れた巣（黒く焦げた穴） */
export function drawNestRuin(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number): void {
  ctx.save();
  ctx.fillStyle = 'rgba(20,14,12,0.75)';
  ctx.beginPath();
  ctx.ellipse(cx, cy, s * 0.9, s * 0.62, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(120,80,60,0.6)';
  ctx.lineWidth = 2;
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * s * 0.3, cy + Math.sin(a) * s * 0.2);
    ctx.lineTo(cx + Math.cos(a) * s * 1.0, cy + Math.sin(a) * s * 0.7);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * ビーコン（呼んだ支援の落ちる所）: 地面の輪（効く範囲）と、残り時間で縮む輪、空へ伸びる光の柱。
 * r は効く範囲（px）、k は残りの割合（1→0）、t は時刻 ms
 */
export function drawBeacon(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, k: number, color: string, t = 0): void {
  ctx.save();
  // 効く範囲（点線、赤みを帯びた塗り）
  ctx.fillStyle = color + '22';
  ctx.beginPath();
  ctx.ellipse(cx, cy, r, r * 0.72, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.setLineDash([6, 5]);
  ctx.lineDashOffset = -t / 40;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([]);
  // 縮む輪（着弾まで）
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(cx, cy, r * (0.15 + 0.85 * k), r * 0.72 * (0.15 + 0.85 * k), 0, 0, Math.PI * 2);
  ctx.stroke();
  // 光の柱
  const g = ctx.createLinearGradient(cx, cy - 220, cx, cy);
  g.addColorStop(0, color + '00');
  g.addColorStop(1, color + 'aa');
  ctx.globalAlpha = 0.55 + 0.35 * Math.sin(t / 90);
  ctx.fillStyle = g;
  ctx.fillRect(cx - 3, cy - 220, 6, 220);
  ctx.globalAlpha = 1;
  // ビーコンの筒
  ctx.fillStyle = '#20262e';
  ctx.fillRect(cx - 3, cy - 10, 6, 10);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy - 11, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 地雷: 地面に半分埋まった円盤と点滅する灯 */
export function drawMine(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t = 0): void {
  ctx.save();
  ctx.fillStyle = '#2b2f36';
  ctx.strokeStyle = '#8a93a0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(cx, cy, s * 0.28, s * 0.18, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  const on = Math.sin(t / 160 + cx) > 0.3;
  ctx.fillStyle = on ? '#ff3b6b' : '#5a1a2a';
  ctx.beginPath();
  ctx.arc(cx, cy - 1, s * 0.07, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 補給の箱: 緑の十字の木箱。落下の弾み squash */
export function drawSupplyCrate(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t = 0): void {
  ctx.save();
  drawShadow(ctx, cx, cy + s * 0.32, s * 0.9);
  const w = s * 0.7;
  const h = s * 0.55;
  ctx.shadowColor = '#4ae07a';
  ctx.shadowBlur = 6 + 4 * Math.sin(t / 220);
  ctx.fillStyle = '#5a6b3a';
  ctx.strokeStyle = '#1e2614';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, cy - h / 2, w, h, 3);
  ctx.fill();
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#e8f5e0';
  ctx.fillRect(cx - w * 0.08, cy - h * 0.36, w * 0.16, h * 0.72);
  ctx.fillRect(cx - w * 0.28, cy - h * 0.1, w * 0.56, h * 0.2);
  ctx.restore();
}

/** 脱出地点の発着場（H の印と灯）。active で灯が点く */
export function drawPad(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, active: boolean, t = 0): void {
  ctx.save();
  ctx.fillStyle = '#3a3f46';
  ctx.strokeStyle = active ? '#6cff9a' : '#8a929c';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(cx, cy, s * 1.4, s * 1.0, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = active ? '#c8ffd8' : '#aab2bc';
  ctx.font = `bold ${Math.round(s * 0.9)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('H', cx, cy + 1);
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    const on = active && Math.floor(t / 150) % 8 === k;
    ctx.fillStyle = on ? '#ffffff' : active ? '#3cd070' : '#555c66';
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * s * 1.25, cy + Math.sin(a) * s * 0.88, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** 脱出艇（上から見た箱型の機体と2つの推進器）。lift は 0（着地）〜1（上空） */
export function drawDropship(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, lift = 0, t = 0): void {
  ctx.save();
  drawShadow(ctx, cx, cy + s * 0.5, s * 2.4 * (1 - lift * 0.5), 0.45 * (1 - lift * 0.6));
  const y = cy - lift * s * 5 - s * 0.3;
  ctx.fillStyle = '#56606c';
  ctx.strokeStyle = '#1d2228';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(cx - s * 0.9, y - s * 1.1, s * 1.8, s * 2.0, s * 0.3);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#8fd0ff';
  ctx.beginPath();
  ctx.roundRect(cx - s * 0.5, y - s * 1.0, s * 1.0, s * 0.45, 4);
  ctx.fill();
  for (const sx of [-1, 1]) {
    ctx.fillStyle = '#3c444e';
    ctx.beginPath();
    ctx.roundRect(cx + sx * s * 1.25 - s * 0.35, y - s * 0.5, s * 0.7, s * 1.1, 5);
    ctx.fill();
    ctx.stroke();
    const fl = 0.6 + 0.4 * Math.sin(t / 50 + sx);
    ctx.fillStyle = `rgba(255,${150 + Math.round(fl * 80)},60,${0.5 + lift * 0.4})`;
    ctx.beginPath();
    ctx.ellipse(cx + sx * s * 1.25, y + s * 0.7, s * 0.25, s * (0.3 + fl * 0.3), 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#ffd84a';
  ctx.fillRect(cx - s * 0.9, y + s * 0.6, s * 1.8, s * 0.12);
  ctx.restore();
}

/** 巣穴（地面の割れ目→開いた穴）。warn は 0〜1（1＝開く直前）、open で黒い穴 */
export function drawBreach(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, warn: number, open: boolean, t = 0): void {
  ctx.save();
  if (open) {
    ctx.fillStyle = '#120a08';
    ctx.strokeStyle = '#6a4a30';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, s * 0.8, s * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,80,60,0.25)';
    ctx.beginPath();
    ctx.ellipse(cx, cy, s * 0.5, s * 0.32, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.strokeStyle = `rgba(255,${120 - warn * 80},60,${0.5 + 0.5 * Math.sin(t / 60)})`;
    ctx.lineWidth = 2 + warn * 2;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + 0.3;
      const len = s * (0.3 + warn * 0.7);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * len * 0.5, cy + Math.sin(a) * len * 0.35 + 2);
      ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len * 0.7);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * 殻を閉じた巣（v0.2.0、055）: 悲鳴の群れが生きている間、巣の上に青白い甲羅の板が重なり、ダメージをほとんど通さない。
 * s は drawNest と同じ大きさ、t は時刻 ms
 */
export function drawNestShell(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t = 0): void {
  const pulse = 0.5 + 0.5 * Math.sin(t / 180);
  ctx.save();
  for (let k = 0; k < 6; k++) {
    const a0 = (k / 6) * Math.PI * 2 + 0.1;
    const a1 = a0 + Math.PI / 3 - 0.12;
    ctx.fillStyle = k % 2 ? '#6c7f9a' : '#7f94b0';
    ctx.strokeStyle = '#1f2836';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy - s * 0.15);
    ctx.ellipse(cx, cy, s * 0.95, s * 0.68, 0, a0, a1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  // 板の継ぎ目が脈打って光る
  ctx.strokeStyle = `rgba(160,210,255,${0.25 + pulse * 0.5})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx, cy, s * 0.98, s * 0.7, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.font = `bold ${Math.round(s * 0.34)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#000';
  ctx.strokeText('殻', cx, cy - s * 0.05);
  ctx.fillStyle = '#cfe6ff';
  ctx.fillText('殻', cx, cy - s * 0.05);
  ctx.restore();
}

/**
 * 投げる先の予告の輪（v0.2.0、055）: 投げる前に「ここに落ちる・この範囲」を薄く見せる。
 * r は効く範囲（px）、a は濃さ、line は空爆の列（1マスの向きのベクトルと片側の数）、label は輪の上の字
 */
export function drawAimRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  a: number,
  t = 0,
  line: { dx: number; dy: number; n: number } | null = null,
  label = '',
): void {
  ctx.save();
  ctx.globalAlpha = a;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.setLineDash([3, 6]);
  ctx.lineDashOffset = t / 60;
  const pts = line ? Array.from({ length: line.n * 2 + 1 }, (_, i) => i - line.n).map((q) => ({ x: cx + line.dx * q, y: cy + line.dy * q })) : [{ x: cx, y: cy }];
  for (const p of pts) {
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, r, r * 0.72, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  // 十字
  ctx.beginPath();
  ctx.moveTo(cx - 6, cy);
  ctx.lineTo(cx + 6, cy);
  ctx.moveTo(cx, cy - 5);
  ctx.lineTo(cx, cy + 5);
  ctx.stroke();
  if (label) {
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000';
    ctx.strokeText(label, cx, cy - r * 0.72 - 6);
    ctx.fillStyle = color;
    ctx.fillText(label, cx, cy - r * 0.72 - 6);
  }
  ctx.restore();
}

/** 虫の種類（v0.3.0、055）: 小虫＝丸い甲虫、跳ね虫＝長い後ろ脚のバッタ型、甲殻＝板の甲羅と角の大きな甲虫 */
export type BugKind = 'mite' | 'leaper' | 'charger';

/**
 * 虫（v0.3.0、055）: 見下ろしで歩く虫を種類ごとに描き分ける。脚は歩きの位相で交互に動く。
 * swarm＝悲鳴の群れの印（背中の赤い紋と足元の赤い輪）。face は左右の向き（1 右・-1 左）
 */
export function drawBug(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  kind: BugKind,
  face = 1,
  anim: EnemyAnim & { swarm?: boolean; t?: number } = {},
): void {
  const u = size / 10;
  const ph = (anim.bob ?? 0) * Math.PI * 2;
  ctx.save();
  ctx.translate(cx + face * (anim.lunge ?? 0) * u * 2, cy);
  ctx.scale(face, 1);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const base = kind === 'mite' ? '#a07a3c' : kind === 'leaper' ? '#c8603a' : '#4f5f8c';
  const body = anim.flash ? whiten(base, anim.flash) : base;
  const dark = shade(base, -0.6);
  if (anim.swarm) {
    // 悲鳴の群れ: 足元の赤い輪（脈打つ）
    const pl = 0.5 + 0.5 * Math.sin((anim.t ?? 0) / 140);
    ctx.strokeStyle = `rgba(255,80,120,${0.35 + pl * 0.4})`;
    ctx.lineWidth = Math.max(1.5, u * 0.5);
    ctx.beginPath();
    ctx.ellipse(0, u * 3.2, u * 4.4, u * 1.6, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = dark;
  ctx.lineWidth = Math.max(1, u * (kind === 'charger' ? 0.7 : 0.55));
  // 脚: 3対（交互に前後へ）
  for (let i = -1; i <= 1; i++) {
    const sw = Math.sin(ph + i * 2.1) * u * 0.9;
    const x0 = i * u * 1.4;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x0, side * u * 0.8);
      ctx.lineTo(x0 + sw * side + i * u * 0.8, side * u * 2.6);
      ctx.lineTo(x0 + sw * side + i * u * 1.4, side * u * 3.4);
      ctx.stroke();
    }
  }
  if (kind === 'leaper') {
    // 長い後ろ脚（折れた膝が背より上に出る）
    const k = Math.sin(ph) * u * 0.6;
    ctx.lineWidth = Math.max(1.5, u * 0.75);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(-u * 1.5, side * u * 0.9);
      ctx.lineTo(-u * 1.0 + k, side * u * 3.2 - u * 1.2);
      ctx.lineTo(-u * 4.6 + k, side * u * 3.0);
      ctx.stroke();
    }
  }
  // 体: 腹・胸・頭
  ctx.fillStyle = body;
  ctx.strokeStyle = dark;
  ctx.lineWidth = Math.max(1, u * 0.5);
  if (kind === 'mite') {
    ctx.beginPath();
    ctx.ellipse(-u * 0.8, 0, u * 2.6, u * 2.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // 背の筋
    ctx.beginPath();
    ctx.moveTo(-u * 3.2, 0);
    ctx.lineTo(u * 1.6, 0);
    ctx.stroke();
  } else if (kind === 'leaper') {
    ctx.beginPath();
    ctx.ellipse(-u * 1.2, 0, u * 3.2, u * 1.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // 縞
    ctx.strokeStyle = shade(base, -0.35);
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.moveTo(-u * (3 - k * 1.1), -u * 1.1);
      ctx.lineTo(-u * (3 - k * 1.1), u * 1.1);
      ctx.stroke();
    }
    ctx.strokeStyle = dark;
  } else {
    // 甲殻: 板を重ねた甲羅
    ctx.beginPath();
    ctx.ellipse(-u * 0.8, 0, u * 3.6, u * 2.9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = anim.flash ? whiten('#7f94b0', anim.flash) : '#7f94b0';
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.ellipse(-u * (2.6 - k * 1.3), 0, u * 1.1, u * 2.4 - k * u * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  // 頭
  const hx = kind === 'charger' ? u * 3.2 : kind === 'leaper' ? u * 2.4 : u * 2.0;
  const hr = kind === 'charger' ? u * 1.6 : u * 1.15;
  ctx.fillStyle = anim.flash ? whiten(shade(base, -0.25), anim.flash) : shade(base, -0.25);
  ctx.beginPath();
  ctx.arc(hx, 0, hr, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  // 顎（噛む時に開く）／甲殻は角
  const open = 0.35 + (anim.lunge ?? 0) * 0.5;
  ctx.strokeStyle = kind === 'charger' ? '#e8e0c8' : '#2a1a0a';
  ctx.lineWidth = Math.max(1.2, u * 0.55);
  if (kind === 'charger') {
    ctx.beginPath();
    ctx.moveTo(hx + hr * 0.6, -hr * 0.4);
    ctx.quadraticCurveTo(hx + hr * 2.2, -hr * 1.2, hx + hr * 2.4, -hr * 0.1);
    ctx.moveTo(hx + hr * 0.6, hr * 0.4);
    ctx.quadraticCurveTo(hx + hr * 2.2, hr * 1.2, hx + hr * 2.4, hr * 0.1);
    ctx.stroke();
  } else {
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(hx + hr * 0.7, side * hr * 0.3);
      ctx.lineTo(hx + hr * 1.6, side * hr * (0.3 + open));
      ctx.lineTo(hx + hr * 1.9, side * hr * 0.1);
      ctx.stroke();
    }
    // 触角
    ctx.strokeStyle = dark;
    ctx.lineWidth = Math.max(1, u * 0.35);
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(hx, side * hr * 0.6);
      ctx.quadraticCurveTo(hx + hr * 1.2, side * hr * 2.2, hx + hr * 2.4, side * hr * (2.0 + Math.sin(ph * 2) * 0.3));
      ctx.stroke();
    }
  }
  // 目（赤く光る）
  ctx.fillStyle = anim.swarm ? '#ff4060' : '#ffd040';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(hx + hr * 0.45, side * hr * 0.45, Math.max(1, hr * 0.25), 0, Math.PI * 2);
    ctx.fill();
  }
  if (anim.swarm) {
    // 背中の赤い紋（悲鳴の群れの印）
    ctx.fillStyle = '#ff3d6a';
    ctx.strokeStyle = '#3a0010';
    ctx.lineWidth = 1;
    const mx = kind === 'charger' ? -u * 1.2 : -u * 0.9;
    ctx.beginPath();
    ctx.moveTo(mx, -u * 1.0);
    ctx.lineTo(mx + u * 0.9, 0);
    ctx.lineTo(mx, u * 1.0);
    ctx.lineTo(mx - u * 0.9, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 殻が割れた直後の巣（v0.3.0、055）: 金色のひびが光り、残り秒とダメージの倍率を出す。k は残りの割合（1→0）
 */
export function drawNestCrack(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, k: number, label: string, t = 0): void {
  const pulse = 0.5 + 0.5 * Math.sin(t / 90);
  ctx.save();
  ctx.strokeStyle = `rgba(255,216,74,${0.55 + pulse * 0.45})`;
  ctx.shadowColor = '#ffd84a';
  ctx.shadowBlur = 8 + pulse * 8;
  ctx.lineWidth = 2.5;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.4;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * s * 0.15, cy + Math.sin(a) * s * 0.1);
    ctx.lineTo(cx + Math.cos(a + 0.25) * s * 0.45, cy + Math.sin(a + 0.25) * s * 0.32);
    ctx.lineTo(cx + Math.cos(a - 0.1) * s * 0.8, cy + Math.sin(a - 0.1) * s * 0.56);
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
  // 残りの弧
  ctx.strokeStyle = '#ffd84a';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.ellipse(cx, cy, s * 1.0, s * 0.72, 0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, Math.min(1, k)));
  ctx.stroke();
  if (label) {
    ctx.font = `bold ${Math.round(s * 0.3)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000';
    ctx.strokeText(label, cx, cy - s * 0.82);
    ctx.fillStyle = '#ffd84a';
    ctx.fillText(label, cx, cy - s * 0.82);
  }
  ctx.restore();
}

// ─────────────── 2026-12-14（056 v0.1.0）: 嵐の森と避難小屋 ───────────────

/**
 * 見下ろしの木: 幹と、重なった丸い葉の塊。sway（−1〜1）で葉が風下へ傾く、hit（0〜1）で切られて揺れる
 */
export function drawTree(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, sway = 0, hit = 0, cut = 0): void {
  const cx = x + s / 2;
  const cy = y + s / 2;
  ctx.save();
  drawShadow(ctx, cx + s * 0.08, cy + s * 0.36, s * 0.8, 0.3);
  ctx.fillStyle = '#5a3a1e';
  ctx.fillRect(cx - s * 0.08, cy, s * 0.16, s * 0.38);
  const jig = hit > 0 ? Math.sin(hit * 40) * s * 0.06 * hit : 0;
  const ox = sway * s * 0.16 + jig;
  const oy = Math.abs(sway) * s * 0.03;
  const v = hash01(tx, ty, 3);
  const leaf = v < 0.33 ? '#2f6b2a' : v < 0.66 ? '#357a2f' : '#2a6332';
  const blobs: [number, number, number][] = [
    [-0.18, -0.05, 0.28],
    [0.18, -0.02, 0.27],
    [0, -0.24, 0.3],
    [0.02, 0.06, 0.26],
  ];
  for (const [bx, by, br] of blobs) {
    ctx.fillStyle = shade(leaf, -0.18);
    ctx.beginPath();
    ctx.arc(cx + bx * s + ox * 1.1, cy + by * s + oy + s * 0.03, br * s, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const [bx, by, br] of blobs) {
    ctx.fillStyle = leaf;
    ctx.beginPath();
    ctx.arc(cx + bx * s + ox, cy + by * s + oy, br * s * 0.92, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(190,240,140,0.35)';
  ctx.beginPath();
  ctx.arc(cx - s * 0.08 + ox, cy - s * 0.3 + oy, s * 0.11, 0, Math.PI * 2);
  ctx.fill();
  if (cut > 0) {
    // 切られた所（幹の白い切り口）
    ctx.fillStyle = '#e8d2a0';
    ctx.fillRect(cx - s * 0.08, cy + s * 0.26 - cut * s * 0.2, s * 0.16, s * 0.05);
  }
  ctx.restore();
}

/** 見下ろしの小さな岩（割ると石になる）: 灰の塊に割れ目。work（0〜1）でひびが増える */
export function drawSmallRock(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, work = 0): void {
  const cx = x + s / 2;
  const cy = y + s * 0.58;
  ctx.save();
  drawShadow(ctx, cx, cy + s * 0.22, s * 0.75, 0.3);
  ctx.fillStyle = '#8b8d90';
  ctx.strokeStyle = '#3b3d40';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.36, cy + s * 0.18);
  ctx.lineTo(cx - s * 0.3, cy - s * 0.12);
  ctx.lineTo(cx - s * 0.06, cy - s * 0.28);
  ctx.lineTo(cx + s * 0.24, cy - s * 0.2);
  ctx.lineTo(cx + s * 0.36, cy + s * 0.12);
  ctx.lineTo(cx + s * 0.12, cy + s * 0.24);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#b4b6b8';
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.22, cy - s * 0.1);
  ctx.lineTo(cx - s * 0.04, cy - s * 0.22);
  ctx.lineTo(cx + s * 0.1, cy - s * 0.14);
  ctx.lineTo(cx - s * 0.1, cy - s * 0.04);
  ctx.closePath();
  ctx.fill();
  const n = 1 + Math.floor(work * 4) + Math.floor(hash01(tx, ty, 9) * 2);
  ctx.strokeStyle = '#2a2c2e';
  ctx.lineWidth = 1.2;
  for (let k = 0; k < n; k++) {
    const a = hash01(tx + k, ty, 11) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * s * 0.22, cy + Math.sin(a) * s * 0.16);
    ctx.stroke();
  }
  ctx.restore();
}

/** 大岩（壊せない・風を止める）: 苔の生えた大きな石。隣の大岩とつなげて塊に見せる（open: 上右下左が大岩か） */
export function drawBoulder(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, link: [boolean, boolean, boolean, boolean]): void {
  ctx.save();
  const pad = s * 0.06;
  const l = x + (link[3] ? 0 : pad);
  const r = x + s - (link[1] ? 0 : pad);
  const t = y + (link[0] ? 0 : pad);
  const b = y + s - (link[2] ? 0 : pad);
  ctx.fillStyle = '#5d6168';
  ctx.fillRect(l, t, r - l, b - t);
  ctx.fillStyle = '#767b83';
  ctx.fillRect(l + s * 0.08, t + s * 0.06, (r - l) * 0.7, (b - t) * 0.45);
  ctx.fillStyle = '#41444a';
  ctx.fillRect(l, b - s * 0.14, r - l, s * 0.14);
  if (hash01(tx, ty, 5) < 0.6) {
    ctx.fillStyle = 'rgba(110,160,70,0.75)';
    ctx.beginPath();
    ctx.ellipse(x + s * (0.3 + hash01(tx, ty, 6) * 0.4), t + s * 0.18, s * 0.16, s * 0.08, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = '#2b2d31';
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (!link[0]) (ctx.moveTo(l, t), ctx.lineTo(r, t));
  if (!link[1]) (ctx.moveTo(r, t), ctx.lineTo(r, b));
  if (!link[2]) (ctx.moveTo(l, b), ctx.lineTo(r, b));
  if (!link[3]) (ctx.moveTo(l, t), ctx.lineTo(l, b));
  ctx.stroke();
  ctx.restore();
}

/** 地面から生えた結晶（持ち帰る宝）: 紫の柱が3本、脈打つ光。work（0〜1）で根元が欠ける */
export function drawCrystal(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, t = 0, work = 0): void {
  const cx = x + s / 2;
  const by = y + s * 0.82;
  ctx.save();
  const pulse = 0.5 + 0.5 * Math.sin(t / 300 + x * 0.05);
  const g = ctx.createRadialGradient(cx, by - s * 0.3, 2, cx, by - s * 0.3, s * 0.7);
  g.addColorStop(0, `rgba(210,140,255,${0.35 + 0.25 * pulse})`);
  g.addColorStop(1, 'rgba(210,140,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(x - s * 0.2, y - s * 0.2, s * 1.4, s * 1.4);
  ctx.fillStyle = '#4a3a2a';
  ctx.beginPath();
  ctx.ellipse(cx, by, s * 0.32, s * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();
  const spikes: [number, number, number][] = [
    [-0.16, 0.42, -0.25],
    [0.15, 0.36, 0.3],
    [0, 0.6 - work * 0.2, 0],
  ];
  for (const [dx, h, lean] of spikes) {
    const bx = cx + dx * s;
    ctx.fillStyle = '#9b59d0';
    ctx.strokeStyle = '#3a1e57';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(bx - s * 0.08, by);
    ctx.lineTo(bx - s * 0.08 + lean * s * 0.2, by - h * s * 0.8);
    ctx.lineTo(bx + lean * s * 0.24, by - h * s);
    ctx.lineTo(bx + s * 0.08 + lean * s * 0.2, by - h * s * 0.8);
    ctx.lineTo(bx + s * 0.08, by);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(240,210,255,0.7)';
    ctx.beginPath();
    ctx.moveTo(bx - s * 0.04, by - s * 0.05);
    ctx.lineTo(bx - s * 0.04 + lean * s * 0.2, by - h * s * 0.75);
    ctx.lineTo(bx + lean * s * 0.18, by - h * s * 0.85);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * 避難小屋の壁（見下ろし）: mat 1＝木の板（横板と釘）、2＝石積み。hp（0〜1）で割れ目が増え、flash（0〜1）で白く光る。
 * face（0〜3、−1 なし）は今風を受けている面: その辺を赤く縁取る
 */
export function drawHutWall(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, mat: number, hp: number, tx: number, ty: number, flash = 0, face = -1, shake = 0): void {
  ctx.save();
  const jx = shake ? (hash01(tx, ty, Math.floor(shake * 50)) - 0.5) * 3 * shake : 0;
  x += jx;
  if (mat === 2) {
    ctx.fillStyle = '#7d8088';
    ctx.fillRect(x, y, s, s);
    ctx.strokeStyle = '#4a4c52';
    ctx.lineWidth = 1.5;
    const rows = 3;
    for (let r = 0; r < rows; r++) {
      const yy = y + (r * s) / rows;
      ctx.beginPath();
      ctx.moveTo(x, yy);
      ctx.lineTo(x + s, yy);
      ctx.stroke();
      const off = r % 2 ? s * 0.5 : s * 0.25;
      for (let c = off; c < s; c += s * 0.5) {
        ctx.beginPath();
        ctx.moveTo(x + c, yy);
        ctx.lineTo(x + c, yy + s / rows);
        ctx.stroke();
      }
    }
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x + 2, y + 2, s - 4, s * 0.12);
  } else {
    ctx.fillStyle = '#9a6a3a';
    ctx.fillRect(x, y, s, s);
    ctx.strokeStyle = '#5b3b1c';
    ctx.lineWidth = 1.5;
    for (let r = 1; r < 4; r++) {
      ctx.beginPath();
      ctx.moveTo(x, y + (r * s) / 4);
      ctx.lineTo(x + s, y + (r * s) / 4);
      ctx.stroke();
    }
    ctx.fillStyle = '#d8d0c0';
    for (let r = 0; r < 4; r++) {
      ctx.fillRect(x + s * 0.12, y + (r * s) / 4 + s * 0.1, 2, 2);
      ctx.fillRect(x + s * 0.84, y + (r * s) / 4 + s * 0.1, 2, 2);
    }
  }
  ctx.strokeStyle = '#1e1e22';
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 1, y + 1, s - 2, s - 2);
  // 割れ目（HP が減るほど増える）
  const cracks = hp > 0.75 ? 0 : hp > 0.5 ? 1 : hp > 0.25 ? 3 : 5;
  ctx.strokeStyle = 'rgba(20,10,5,0.85)';
  ctx.lineWidth = 1.6;
  for (let k = 0; k < cracks; k++) {
    let px = x + s * (0.2 + hash01(tx, ty, k) * 0.6);
    let py = y + s * (0.2 + hash01(tx, ty, k + 7) * 0.6);
    ctx.beginPath();
    ctx.moveTo(px, py);
    for (let j = 0; j < 3; j++) {
      px += (hash01(tx + j, ty + k, 3) - 0.5) * s * 0.4;
      py += (hash01(tx + k, ty + j, 4) - 0.5) * s * 0.4;
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  if (face >= 0) {
    ctx.strokeStyle = 'rgba(255,80,60,0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (face === 0) (ctx.moveTo(x, y + 1.5), ctx.lineTo(x + s, y + 1.5));
    if (face === 1) (ctx.moveTo(x + s - 1.5, y), ctx.lineTo(x + s - 1.5, y + s));
    if (face === 2) (ctx.moveTo(x, y + s - 1.5), ctx.lineTo(x + s, y + s - 1.5));
    if (face === 3) (ctx.moveTo(x + 1.5, y), ctx.lineTo(x + 1.5, y + s));
    ctx.stroke();
  }
  if (flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${0.6 * flash})`;
    ctx.fillRect(x, y, s, s);
  }
  // HP の帯（減っている時だけ）
  if (hp < 0.999) {
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(x + 3, y + s - 6, s - 6, 4);
    ctx.fillStyle = hp > 0.5 ? '#6fdc6f' : hp > 0.25 ? '#ffc94a' : '#ff5a4a';
    ctx.fillRect(x + 3, y + s - 6, (s - 6) * Math.max(0, hp), 4);
  }
  ctx.restore();
}

/** 閉じた部屋の屋根（見下ろし）: 茅葺きの斜線を半透明で。k（0〜1）で出てくる */
export function drawRoof(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, k = 1): void {
  ctx.save();
  ctx.globalAlpha = 0.55 * k;
  ctx.fillStyle = '#c9a25a';
  ctx.fillRect(x + 2, y + 2, s - 4, s - 4);
  ctx.strokeStyle = '#8a6a2a';
  ctx.lineWidth = 1.2;
  for (let d = -s; d < s; d += 6) {
    ctx.beginPath();
    ctx.moveTo(x + 2 + Math.max(0, d), y + 2 + Math.max(0, -d));
    ctx.lineTo(x + s - 2 + Math.min(0, d), y + s - 2 + Math.min(0, -d));
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 嵐の予告の矢印（風の来る縁に並べる）: dir は風が来る向き（0 北〜3 西）。矢印は風下へ向く。k（0〜1）の点滅、active なら太く赤い
 */
const DXW = [0, 1, 0, -1];
const DYW = [-1, 0, 1, 0];
export function drawWindArrow(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, dir: number, k: number, active: boolean): void {
  ctx.save();
  ctx.translate(cx, cy);
  // 風下（風が向かう向き）へ矢印を向ける
  ctx.rotate(Math.atan2(-DYW[dir], -DXW[dir]) - Math.PI / 2);
  ctx.globalAlpha = 0.35 + 0.65 * k;
  ctx.fillStyle = active ? '#ff6a4a' : '#ffd84a';
  ctx.strokeStyle = '#1a1a1a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, s * 0.5);
  ctx.lineTo(-s * 0.32, -s * 0.05);
  ctx.lineTo(-s * 0.12, -s * 0.05);
  ctx.lineTo(-s * 0.12, -s * 0.5);
  ctx.lineTo(s * 0.12, -s * 0.5);
  ctx.lineTo(s * 0.12, -s * 0.05);
  ctx.lineTo(s * 0.32, -s * 0.05);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** 材料のアイコン（HUD・凡例）: 'wood' 丸太 / 'stone' 石 / 'crystal' 結晶 */
export function drawMatIcon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, id: 'wood' | 'stone' | 'crystal'): void {
  ctx.save();
  if (id === 'wood') {
    ctx.fillStyle = '#8a5a2a';
    ctx.fillRect(x + s * 0.1, y + s * 0.3, s * 0.8, s * 0.4);
    ctx.fillStyle = '#e0c08a';
    ctx.beginPath();
    ctx.ellipse(x + s * 0.88, y + s * 0.5, s * 0.1, s * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#4a2a10';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + s * 0.1, y + s * 0.3, s * 0.8, s * 0.4);
  } else if (id === 'stone') {
    ctx.fillStyle = '#9a9ca0';
    ctx.strokeStyle = '#3a3c40';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + s * 0.1, y + s * 0.8);
    ctx.lineTo(x + s * 0.2, y + s * 0.3);
    ctx.lineTo(x + s * 0.6, y + s * 0.15);
    ctx.lineTo(x + s * 0.9, y + s * 0.5);
    ctx.lineTo(x + s * 0.75, y + s * 0.85);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.fillStyle = '#b070e0';
    ctx.strokeStyle = '#3a1e57';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + s * 0.5, y + s * 0.05);
    ctx.lineTo(x + s * 0.8, y + s * 0.45);
    ctx.lineTo(x + s * 0.5, y + s * 0.95);
    ctx.lineTo(x + s * 0.2, y + s * 0.45);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 行き先への矢印（頭の上に浮かべる）: angle の向きへ、ふわっと上下しながら脈打つ。
 * dist（マス）が遠いほど大きく速く脈打つ＝急げ。056 v3 で迎えの船への道しるべに足した
 */
export function drawGuideArrow(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, size: number, t: number, color = '#9ad8ff', dist = 0): void {
  const urg = Math.min(1, dist / 20);
  const pulse = 0.5 + 0.5 * Math.sin(t / (220 - urg * 120));
  const s = size * (0.85 + 0.25 * urg + 0.1 * pulse);
  const bob = Math.sin(t / 300) * 3;
  ctx.save();
  ctx.translate(x, y + bob);
  ctx.rotate(angle);
  ctx.shadowColor = color;
  ctx.shadowBlur = 8 + 8 * pulse;
  ctx.fillStyle = color;
  ctx.strokeStyle = 'rgba(10,20,40,0.85)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(s * 0.6, 0);
  ctx.lineTo(-s * 0.2, -s * 0.42);
  ctx.lineTo(-s * 0.05, 0);
  ctx.lineTo(-s * 0.2, s * 0.42);
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.stroke();
  ctx.restore();
}

// ───────────── 2026-12-15（057-mining-lastbreath）: 横から見た海中の岩場 ─────────────

/** 鉱石の色（1 銅・2 銀・3 金・4 宝石） */
export const ORE_COLOR: Record<number, string> = { 1: '#d9824a', 2: '#dfe6f0', 3: '#ffd34a', 4: '#5ef0ff', 5: '#d07aff' };

/**
 * 岩の上に鉱石の粒を重ねる（層の地の色はそのまま）。ore 1 銅（丸い粒）・2 銀（細い筋）・3 金（大きな塊）・4 宝石（光る結晶）。
 * 深い物ほど大きく光る（t でゆっくり瞬く）
 */
export function oreOverlay(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, ore: number, t = 0): void {
  const col = ORE_COLOR[ore] ?? '#fff';
  ctx.save();
  if (ore >= 3) {
    const g = ctx.createRadialGradient(x + s / 2, y + s / 2, 1, x + s / 2, y + s / 2, s * 0.6);
    g.addColorStop(0, ore === 5 ? 'rgba(208,122,255,0.5)' : ore === 4 ? 'rgba(94,240,255,0.45)' : 'rgba(255,211,74,0.35)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, s, s);
  }
  const n = ore === 1 ? 5 : ore === 2 ? 3 : ore === 3 || ore === 5 ? 3 : 2;
  for (let i = 0; i < n; i++) {
    const cx = x + s * (0.2 + 0.6 * hash01(tx, ty, i + 30));
    const cy = y + s * (0.2 + 0.6 * hash01(tx, ty, i + 40));
    const r = s * (ore === 1 ? 0.08 : ore === 2 ? 0.1 : ore === 3 ? 0.15 : 0.2) * (0.8 + 0.4 * hash01(tx, ty, i + 50));
    ctx.fillStyle = col;
    ctx.strokeStyle = shade(col, -0.55);
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (ore === 1) ctx.arc(cx, cy, r, 0, Math.PI * 2);
    else if (ore === 2) {
      ctx.moveTo(cx - r * 1.6, cy + r * 0.5);
      ctx.lineTo(cx + r * 1.4, cy - r * 0.7);
      ctx.lineTo(cx + r * 1.6, cy - r * 0.1);
      ctx.lineTo(cx - r * 1.3, cy + r * 1.0);
      ctx.closePath();
    } else if (ore === 3) {
      ctx.moveTo(cx - r, cy);
      ctx.lineTo(cx - r * 0.4, cy - r * 0.9);
      ctx.lineTo(cx + r * 0.8, cy - r * 0.6);
      ctx.lineTo(cx + r, cy + r * 0.4);
      ctx.lineTo(cx, cy + r * 0.9);
      ctx.closePath();
    } else {
      ctx.moveTo(cx, cy - r * 1.3);
      ctx.lineTo(cx + r * 0.7, cy);
      ctx.lineTo(cx, cy + r * 1.1);
      ctx.lineTo(cx - r * 0.7, cy);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
    // きらめき
    const tw = 0.5 + 0.5 * Math.sin(t / 300 + hash01(tx, ty, i) * 6.28);
    ctx.fillStyle = `rgba(255,255,255,${(ore >= 3 ? 0.5 : 0.3) + 0.5 * tw})`;
    ctx.fillRect(cx - 1, cy - r * 0.5, 2, 2);
  }
  ctx.restore();
}

/** 叩いた岩のひび（k 0〜1、崩れる手前ほど深く広い） */
export function drawCracks(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, k: number, tx: number, ty: number): void {
  if (k <= 0) return;
  ctx.save();
  ctx.strokeStyle = `rgba(0,0,0,${0.5 + 0.4 * k})`;
  ctx.lineWidth = 1 + k * 1.5;
  const n = 1 + Math.round(k * 4);
  for (let i = 0; i < n; i++) {
    const a = hash01(tx, ty, i + 90) * Math.PI * 2;
    let px = x + s / 2;
    let py = y + s / 2;
    ctx.beginPath();
    ctx.moveTo(px, py);
    for (let j = 0; j < 3; j++) {
      const aa = a + (hash01(tx, ty, i * 7 + j) - 0.5) * 1.2;
      px += Math.cos(aa) * s * 0.16 * (0.5 + k);
      py += Math.sin(aa) * s * 0.16 * (0.5 + k);
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();
  ctx.lineWidth = 1;
}

/** 水面の小舟（cx 中心、waterY 水面の画面 y、s 1マス）。t でゆっくり揺れる。船尾にウインチと潜水旗 */
export function drawBoat(ctx: CanvasRenderingContext2D, cx: number, waterY: number, s: number, t = 0): void {
  const rock = Math.sin(t / 700) * 0.04;
  const bob = Math.sin(t / 520) * 2;
  ctx.save();
  ctx.translate(cx, waterY + bob);
  ctx.rotate(rock);
  const w = s * 3.2;
  // 船体
  ctx.fillStyle = '#b8452f';
  ctx.strokeStyle = '#3a1810';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-w / 2, -s * 0.45);
  ctx.lineTo(w / 2, -s * 0.45);
  ctx.lineTo(w / 2 - s * 0.45, s * 0.2);
  ctx.lineTo(-w / 2 + s * 0.3, s * 0.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#f0e2c0';
  ctx.fillRect(-w / 2 + 2, -s * 0.45, w - 4, s * 0.1);
  // 小屋
  ctx.fillStyle = '#e9e3d2';
  ctx.fillRect(-s * 0.9, -s * 1.15, s * 1.1, s * 0.7);
  ctx.strokeRect(-s * 0.9, -s * 1.15, s * 1.1, s * 0.7);
  ctx.fillStyle = '#6ac0e8';
  ctx.fillRect(-s * 0.75, -s * 1.02, s * 0.35, s * 0.28);
  // ウインチの柱と潜水旗（赤に白い斜線）
  ctx.strokeStyle = '#333';
  ctx.beginPath();
  ctx.moveTo(s * 0.9, -s * 0.45);
  ctx.lineTo(s * 0.9, -s * 1.7);
  ctx.stroke();
  ctx.fillStyle = '#d8282a';
  ctx.fillRect(s * 0.9, -s * 1.7, s * 0.6, s * 0.42);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(s * 0.9, -s * 1.7);
  ctx.lineTo(s * 1.5, -s * 1.28);
  ctx.stroke();
  ctx.restore();
  ctx.lineWidth = 1;
}

/** 背中のボンベ（酸素の残り k 0〜1 を帯で）。face で背中の側に描く */
export function drawDiverTank(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, face: number, k: number): void {
  ctx.save();
  const w = s * 0.2;
  const h = s * 0.5;
  ctx.fillStyle = '#e8e8e8';
  ctx.strokeStyle = '#222';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.rect(cx - w / 2, cy - h / 2, w, h);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = k < 0.25 ? '#ff4a3a' : k < 0.5 ? '#ffb040' : '#4fd0ff';
  ctx.fillRect(cx - w / 2 + 1.5, cy + h / 2 - 1.5 - (h - 3) * Math.max(0, Math.min(1, k)), w - 3, (h - 3) * Math.max(0, Math.min(1, k)));
  ctx.fillStyle = '#555';
  ctx.fillRect(cx - w * 0.25, cy - h / 2 - 3, w * 0.5, 3);
  void face;
  ctx.restore();
  ctx.lineWidth = 1;
}

/**
 * 崩れ落ちてきた岩（落石の瓦礫）を地の上に重ねる（057 v2）。角ばった石が積み重なり、隙間が暗い。
 * 地（tileRock など）を描いた後に呼ぶ。
 */
export function drawRubble(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number): void {
  ctx.save();
  ctx.fillStyle = 'rgba(10,8,6,0.45)';
  ctx.fillRect(x, y, s, s);
  for (let k = 0; k < 5; k++) {
    const r = s * (0.16 + 0.1 * hash01(tx, ty, k + 40));
    const cx = x + s * (0.2 + 0.6 * hash01(tx, ty, k + 50));
    const cy = y + s * (0.25 + 0.6 * hash01(tx, ty, k + 60));
    const g = 0.45 + 0.3 * hash01(tx, ty, k + 70);
    ctx.fillStyle = `rgb(${Math.round(150 * g + 40)},${Math.round(130 * g + 35)},${Math.round(110 * g + 30)})`;
    ctx.beginPath();
    for (let a = 0; a < 5; a++) {
      const ang = (a / 5) * Math.PI * 2 + hash01(tx, ty, k * 7 + a) * 0.8;
      const rr = r * (0.75 + 0.35 * hash01(tx, ty, k * 11 + a));
      if (a === 0) ctx.moveTo(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr);
      else ctx.lineTo(cx + Math.cos(ang) * rr, cy + Math.sin(ang) * rr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(cx - r * 0.4, cy - r * 0.5, r * 0.5, Math.max(1, r * 0.2));
  }
  ctx.restore();
}

/**
 * 落石の前触れ（057 v2）: 水のマスに点線の枠・上からこぼれる砂粒・残り秒。
 * k=崩れるまでの残りの割合（1→0）、late=自分が通る前に崩れる（赤）／抜けられる（黄）。
 */
export function drawFallWarn(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, k: number, late: boolean, t: number, label = '', dim = false): void {
  ctx.save();
  // 自分の帰り道の外の前触れは薄く（画面が忙しくならないように、2026-12-16 057 v3）
  if (dim) {
    ctx.globalAlpha = 0.35;
    label = '';
  }
  const col = late ? '255,80,60' : '255,210,80';
  const pulse = 0.55 + 0.45 * Math.sin(t / (k < 0.35 ? 70 : 150));
  ctx.fillStyle = `rgba(${col},${0.12 + 0.18 * (1 - k)})`;
  ctx.fillRect(x, y, s, s);
  ctx.setLineDash([5, 4]);
  ctx.lineDashOffset = -t / 60;
  ctx.strokeStyle = `rgba(${col},${0.6 + 0.4 * pulse})`;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(x + 2, y + 2, s - 4, s - 4);
  ctx.setLineDash([]);
  // こぼれる砂粒（上の縁から）
  ctx.fillStyle = 'rgba(225,200,150,0.9)';
  for (let i = 0; i < 6; i++) {
    const ph = ((t / (380 + i * 37) + i * 0.17) % 1 + 1) % 1;
    const gx = x + s * (0.2 + 0.6 * ((i * 0.37) % 1)) + Math.sin(t / 200 + i) * 1.5;
    ctx.fillRect(gx, y + ph * s, 2, 2 + (1 - k) * 2);
  }
  if (label) {
    ctx.font = `bold ${Math.round(s * 0.38)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
    ctx.strokeText(label, x + s / 2, y + s / 2);
    ctx.fillStyle = `rgb(${col})`;
    ctx.fillText(label, x + s / 2, y + s / 2);
  }
  ctx.restore();
}

/**
 * 岩礁の上の小屋（横から見た、058）。壁は面ごとに内→外へ重ねた板（西・東は縦の板、屋根は横の板）で、枚数がそのまま見える。
 * hut.W/E/R は内→外の HP（最後が一番外）。wind は今の風上の面（'' なし）、warn は予告の面（点線の赤）、veer は回る先（黄色の点滅）。
 * flash は面ごとの白い光（直した・重ねた）。breach の面は穴が開いて中の灯りが漏れる
 */
export interface ReefHutLook {
  wind?: string;
  warn?: string;
  veer?: string;
  flash?: Record<string, number>;
  t?: number;
  lamp?: boolean;
  /** 板が石積みになる（漆喰の段） */
  mortar?: number;
}
export function drawReefHut(
  ctx: CanvasRenderingContext2D,
  cx: number,
  waterY: number,
  s: number,
  hut: { W: number[]; E: number[]; R: number[]; maxHp: number },
  look: ReefHutLook = {},
): { left: number; right: number; top: number; ground: number } {
  const t = look.t ?? 0;
  ctx.save();
  // 岩礁
  const ground = waterY - s * 0.28;
  ctx.fillStyle = '#4a3a2c';
  ctx.beginPath();
  ctx.moveTo(cx - s * 3.2, waterY + s * 0.45);
  ctx.quadraticCurveTo(cx - s * 2.6, ground - s * 0.05, cx - s * 1.6, ground);
  ctx.lineTo(cx + s * 1.6, ground);
  ctx.quadraticCurveTo(cx + s * 2.6, ground - s * 0.05, cx + s * 3.2, waterY + s * 0.45);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(cx - s * 1.6, ground, s * 3.2, 3);
  for (let k = 0; k < 7; k++) {
    ctx.fillStyle = k % 2 ? '#5d4a38' : '#3a2d22';
    const xx = cx - s * 2.4 + k * s * 0.75 + hash01(k, 3) * 6;
    ctx.beginPath();
    ctx.arc(xx, waterY + s * 0.12 + hash01(k, 9) * 6, s * 0.18 + hash01(k, 5) * 4, 0, Math.PI * 2);
    ctx.fill();
  }
  // 母屋
  const cw = s * 2.0;
  const ch = s * 1.45;
  const L = cx - cw / 2;
  const Rr = cx + cw / 2;
  const top = ground - ch;
  ctx.fillStyle = '#6b4a2a';
  ctx.fillRect(L, top, cw, ch);
  ctx.strokeStyle = '#3a2614';
  ctx.lineWidth = 1.5;
  for (let r = 1; r < 5; r++) {
    ctx.beginPath();
    ctx.moveTo(L, top + (r * ch) / 5);
    ctx.lineTo(Rr, top + (r * ch) / 5);
    ctx.stroke();
  }
  // 戸口（潜り口）と窓の灯り
  ctx.fillStyle = '#1a120a';
  ctx.fillRect(cx - s * 0.28, ground - s * 0.9, s * 0.56, s * 0.9);
  const lampK = look.lamp === false ? 0.2 : 0.75 + 0.25 * Math.sin(t / 300);
  ctx.fillStyle = `rgba(255,200,110,${lampK})`;
  ctx.fillRect(L + s * 0.18, top + s * 0.3, s * 0.38, s * 0.32);
  ctx.fillRect(Rr - s * 0.56, top + s * 0.3, s * 0.38, s * 0.32);
  ctx.strokeStyle = '#2a1a0a';
  ctx.strokeRect(L + s * 0.18, top + s * 0.3, s * 0.38, s * 0.32);
  ctx.strokeRect(Rr - s * 0.56, top + s * 0.3, s * 0.38, s * 0.32);
  const lw = s * 0.22;
  const rh = s * 0.16;
  const stone = (look.mortar ?? 0) > 0;
  const plank = (x: number, y: number, w: number, h: number, hp: number, vertical: boolean, key: string, k: number) => {
    const frac = Math.max(0, Math.min(1, hp / hut.maxHp));
    ctx.fillStyle = stone ? (k % 2 ? '#8a8d95' : '#7b7e86') : k % 2 ? '#a7743f' : '#94653a';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = stone ? '#4a4c52' : '#4b2f16';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    // 木目か石の継ぎ目
    ctx.strokeStyle = stone ? 'rgba(40,40,45,0.6)' : 'rgba(60,35,15,0.5)';
    ctx.beginPath();
    if (vertical) for (let yy = y + h / 4; yy < y + h; yy += h / 4) (ctx.moveTo(x + 1, yy), ctx.lineTo(x + w - 1, yy));
    else for (let xx = x + w / 6; xx < x + w; xx += w / 6) (ctx.moveTo(xx, y + 1), ctx.lineTo(xx, y + h - 1));
    ctx.stroke();
    // 割れ目
    const cracks = frac > 0.75 ? 0 : frac > 0.5 ? 1 : frac > 0.25 ? 2 : 4;
    ctx.strokeStyle = 'rgba(15,8,3,0.9)';
    ctx.lineWidth = 1.4;
    for (let c = 0; c < cracks; c++) {
      let px = x + w * (0.2 + hash01(k, c, 11) * 0.6);
      let py = y + h * (0.15 + hash01(c, k, 12) * 0.7);
      ctx.beginPath();
      ctx.moveTo(px, py);
      for (let j = 0; j < 2; j++) {
        px += (hash01(k + j, c, 13) - 0.5) * w * 0.8;
        py += (hash01(c + j, k, 14) - 0.5) * h * 0.5;
        ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    const fl = look.flash?.[key] ?? 0;
    if (fl > 0 && k === -1) {
      ctx.fillStyle = `rgba(255,255,255,${0.7 * fl})`;
      ctx.fillRect(x, y, w, h);
    }
  };
  // 西（左）・東（右）の壁: 内→外へ
  const wl = hut.W.length;
  const el = hut.E.length;
  hut.W.forEach((hp, i) => plank(L - (i + 1) * lw, top, lw, ch, hp, true, 'W', i === wl - 1 ? -1 : i));
  hut.E.forEach((hp, i) => plank(Rr + i * lw, top, lw, ch, hp, true, 'E', i === el - 1 ? -1 : i));
  // 屋根: 母屋＋両側の壁の幅にかけて、下→上へ
  const rl = L - wl * lw;
  const rr = Rr + el * lw;
  hut.R.forEach((hp, i) => plank(rl - 3, top - (i + 1) * rh, rr - rl + 6, rh, hp, false, 'R', i === hut.R.length - 1 ? -1 : i));
  const roofTop = top - hut.R.length * rh;
  // 面の光（重ねた・直した）
  for (const [f, k] of Object.entries(look.flash ?? {})) {
    if (k <= 0) continue;
    ctx.fillStyle = `rgba(255,255,220,${0.55 * k})`;
    if (f === 'W' && wl) ctx.fillRect(L - wl * lw, top, lw, ch);
    if (f === 'E' && el) ctx.fillRect(Rr + (el - 1) * lw, top, lw, ch);
    if (f === 'R' && hut.R.length) ctx.fillRect(rl - 3, roofTop, rr - rl + 6, rh);
  }
  // 破られた面: 穴（灯りが漏れる）
  const hole = (f: string) => {
    ctx.fillStyle = `rgba(255,190,100,${0.5 + 0.3 * Math.sin(t / 80)})`;
    if (f === 'W') ctx.fillRect(L - 4, top + ch * 0.2, 6, ch * 0.6);
    if (f === 'E') ctx.fillRect(Rr - 2, top + ch * 0.2, 6, ch * 0.6);
    if (f === 'R') ctx.fillRect(L + cw * 0.2, top - 3, cw * 0.6, 6);
  };
  if (!wl) hole('W');
  if (!el) hole('E');
  if (!hut.R.length) hole('R');
  // 予告の面（点線の赤）・今の風上（実線の赤）・回る先（黄色の点滅）
  const edge = (f: string, col: string, dash: boolean, width: number) => {
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = width;
    if (dash) ctx.setLineDash([6, 4]);
    ctx.lineDashOffset = -t / 40;
    ctx.beginPath();
    if (f === 'W') (ctx.moveTo(L - wl * lw - 4, top - 2), ctx.lineTo(L - wl * lw - 4, ground));
    if (f === 'E') (ctx.moveTo(Rr + el * lw + 4, top - 2), ctx.lineTo(Rr + el * lw + 4, ground));
    if (f === 'R') (ctx.moveTo(rl - 4, roofTop - 4), ctx.lineTo(rr + 4, roofTop - 4));
    ctx.stroke();
    ctx.restore();
  };
  if (look.warn && look.warn !== look.wind) {
    edge(look.warn, 'rgba(0,0,0,0.6)', false, 6);
    edge(look.warn, '#ff5a4a', true, 3.5);
  }
  if (look.wind) {
    edge(look.wind, 'rgba(0,0,0,0.6)', false, 7);
    edge(look.wind, `rgba(255,70,50,${0.75 + 0.25 * Math.sin(t / 90)})`, false, 4);
  }
  if (look.veer) {
    const k = 0.5 + 0.5 * Math.sin(t / 110);
    // 2026-12-17（058 v0.2.0）: 屋根は横に細長く目立たないので太く、上に下向きの矢印を3つ
    const wide = look.veer === 'R' ? 3 : 0;
    edge(look.veer, 'rgba(0,0,0,0.5)', false, 6 + wide);
    edge(look.veer, `rgba(255,220,60,${0.5 + 0.5 * k})`, true, 4 + wide);
    if (look.veer === 'R') {
      ctx.fillStyle = `rgba(255,220,60,${0.6 + 0.4 * k})`;
      const bob = Math.sin(t / 120) * 3;
      for (const fx of [0.2, 0.5, 0.8]) {
        const ax = rl + (rr - rl) * fx;
        const ay = roofTop - 14 - s * 0.2 + bob;
        ctx.beginPath();
        ctx.moveTo(ax - 6, ay - 7);
        ctx.lineTo(ax + 6, ay - 7);
        ctx.lineTo(ax, ay + 2);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  // 風見（屋根の上）
  const vx = cx;
  const vy = roofTop - s * 0.1;
  ctx.strokeStyle = '#2a2a2a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(vx, vy);
  ctx.lineTo(vx, vy - s * 0.55);
  ctx.stroke();
  // 2026-12-17（058 v0.2.0）: 回る前触れの間は、回る先を指して揺れる（くるくる回すだけだと先が読めない）
  const vang = (f: string) => (f === 'E' ? Math.PI : f === 'W' ? 0 : Math.PI / 2);
  const ang = look.veer ? vang(look.veer) + Math.sin(t / 60) * 0.35 : look.wind === 'E' ? Math.PI : look.wind === 'W' ? 0 : look.wind === 'R' ? Math.PI / 2 : Math.sin(t / 900) * 0.4;
  ctx.save();
  ctx.translate(vx, vy - s * 0.5);
  if (look.veer === 'R') ctx.rotate(Math.PI / 2 + Math.sin(t / 60) * 0.35);
  else ctx.scale(Math.cos(ang) >= 0 ? 1 : -1, 1);
  ctx.fillStyle = look.veer ? '#ffd84a' : '#d0d4da';
  ctx.beginPath();
  ctx.moveTo(s * 0.32, 0);
  ctx.lineTo(-s * 0.1, -s * 0.12);
  ctx.lineTo(-s * 0.1, s * 0.12);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(-s * 0.32, -2, s * 0.24, 4);
  ctx.restore();
  ctx.restore();
  return { left: L - wl * lw, right: Rr + el * lw, top: roofTop, ground };
}

/** 嵐の雨・雹（横から）。from は風上 'W' | 'E' | 'R'、k（0〜1）の強さ。描くたびに t で流れる */
export function drawStormRain(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, from: string, k: number, t: number): void {
  if (k <= 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  const n = Math.floor(30 + 90 * k);
  const slant = from === 'W' ? 0.9 : from === 'E' ? -0.9 : 0.08;
  if (from === 'R') {
    // 雹: 白い粒が真上から
    ctx.fillStyle = `rgba(235,245,255,${0.5 + 0.4 * k})`;
    for (let i = 0; i < n; i++) {
      const px = x + ((hash01(i, 1) * w + t * 0.02 * (i % 3)) % w);
      const py = y + ((hash01(i, 2) * h + t * (0.45 + 0.2 * hash01(i, 3))) % h);
      ctx.beginPath();
      ctx.arc(px, py, 1.6 + hash01(i, 4) * 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.strokeStyle = `rgba(190,215,240,${0.35 + 0.4 * k})`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const sp = 0.5 + 0.3 * hash01(i, 5);
      const py = y + ((hash01(i, 2) * h + t * sp) % h);
      const px = x + ((((hash01(i, 1) * w + t * sp * slant) % w) + w) % w);
      ctx.moveTo(px, py);
      ctx.lineTo(px + slant * 14, py + 16);
    }
    ctx.stroke();
  }
  ctx.restore();
}

// ───────── 059-combat-doorboon で足した絵（2026-12-18 サイクル65 final で templates へ戻した）─────────
// 呪い師（浮かぶローブと紫の玉）・門番（角の兜と大剣、怒りで赤）・棘の床（下がる／予告で赤く光る／上がる）・強い部屋の髑髏


/** 呪い師: 浮かぶローブと手の上の紫の玉（055/056 には無い新しい敵の絵） */
export function drawCaster(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t: number, flash: number, cast: number): void {
  const u = s / 10;
  const bob = Math.sin(t / 260) * u * 0.6;
  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.fillStyle = flash > 0 ? '#fff' : '#3c2f6e';
  ctx.strokeStyle = '#120a24';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, -u * 4.6);
  ctx.quadraticCurveTo(u * 3.2, -u * 2, u * 3.4, u * 3.6);
  ctx.lineTo(u * 1.4, u * 2.8);
  ctx.lineTo(0, u * 3.8);
  ctx.lineTo(-u * 1.4, u * 2.8);
  ctx.lineTo(-u * 3.4, u * 3.6);
  ctx.quadraticCurveTo(-u * 3.2, -u * 2, 0, -u * 4.6);
  ctx.fill();
  ctx.stroke();
  // 顔の闇と目
  ctx.fillStyle = '#0c0818';
  ctx.beginPath();
  ctx.ellipse(0, -u * 2.2, u * 1.4, u * 1.1, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e0a0ff';
  ctx.fillRect(-u * 0.8, -u * 2.4, u * 0.5, u * 0.4);
  ctx.fillRect(u * 0.3, -u * 2.4, u * 0.5, u * 0.4);
  // 玉
  const g = ctx.createRadialGradient(u * 3, -u * 0.6, 1, u * 3, -u * 0.6, u * (1.6 + cast * 1.2));
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.4, '#c88aff');
  g.addColorStop(1, 'rgba(160,80,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(u * 3, -u * 0.6, u * (1.6 + cast * 1.2), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 門番: 大きな鎧の怪物（角の兜・大剣・肩の棘）。rage で赤く光る */
export function drawBoss(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, t: number, flash: number, windup: number, rage: boolean, face: number): void {
  const u = s / 10;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(face, 1);
  ctx.rotate(-windup * 0.15);
  if (rage) {
    ctx.fillStyle = `rgba(255,60,40,${0.18 + 0.08 * Math.sin(t / 120)})`;
    ctx.beginPath();
    ctx.arc(0, 0, u * 6, 0, Math.PI * 2);
    ctx.fill();
  }
  const body = flash > 0 ? '#fff' : '#5a2424';
  ctx.fillStyle = body;
  ctx.strokeStyle = '#1a0808';
  ctx.lineWidth = 2;
  // 胴
  ctx.beginPath();
  ctx.moveTo(-u * 3, -u * 2);
  ctx.lineTo(u * 3, -u * 2);
  ctx.lineTo(u * 2.4, u * 3);
  ctx.lineTo(-u * 2.4, u * 3);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 肩の棘
  ctx.fillStyle = flash > 0 ? '#fff' : '#3a1414';
  for (const sx of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(sx * u * 2.4, -u * 2.2);
    ctx.lineTo(sx * u * 4.4, -u * 3.6);
    ctx.lineTo(sx * u * 3.6, -u * 1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  // 兜と角
  ctx.fillStyle = flash > 0 ? '#fff' : '#2a2a30';
  ctx.beginPath();
  ctx.arc(0, -u * 3.2, u * 1.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#d8d0b8';
  for (const sx of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(sx * u * 1.2, -u * 4.2);
    ctx.quadraticCurveTo(sx * u * 3, -u * 5.4, sx * u * 2.6, -u * 6.4);
    ctx.lineTo(sx * u * 0.6, -u * 4.6);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = rage ? '#ff3a2a' : '#ffb04a';
  ctx.fillRect(-u * 0.9, -u * 3.4, u * 0.6, u * 0.4);
  ctx.fillRect(u * 0.3, -u * 3.4, u * 0.6, u * 0.4);
  // 大剣
  ctx.save();
  ctx.translate(u * 2.8, -u * 0.2);
  ctx.rotate(0.5 - windup * 1.4);
  ctx.fillStyle = '#c8ccd4';
  ctx.fillRect(-u * 0.4, -u * 6, u * 0.8, u * 6);
  ctx.fillStyle = '#6a4a2a';
  ctx.fillRect(-u * 1.1, -u * 0.2, u * 2.2, u * 0.5);
  ctx.restore();
  // 足
  ctx.fillStyle = flash > 0 ? '#fff' : '#2a1010';
  ctx.fillRect(-u * 1.8, u * 3, u * 1.2, u * 1.6);
  ctx.fillRect(u * 0.6, u * 3, u * 1.2, u * 1.6);
  ctx.restore();
}

/** 棘の床: 下がっている時は穴の並び、予告で赤く光り先が覗く、上がると鋭い棘 */
export function drawSpikeTile(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, state: 'down' | 'warn' | 'up', k: number): void {
  ctx.save();
  ctx.fillStyle = '#3a3036';
  ctx.fillRect(x + 2, y + 2, s - 4, s - 4);
  ctx.strokeStyle = state === 'warn' ? `rgba(255,80,60,${0.5 + 0.5 * k})` : '#241c22';
  ctx.lineWidth = state === 'warn' ? 3 : 1.5;
  ctx.strokeRect(x + 3, y + 3, s - 6, s - 6);
  for (let iy = 0; iy < 3; iy++)
    for (let ix = 0; ix < 3; ix++) {
      const px = x + s * (0.22 + ix * 0.28);
      const py = y + s * (0.26 + iy * 0.28);
      if (state === 'up') {
        ctx.fillStyle = '#d8dce4';
        ctx.beginPath();
        ctx.moveTo(px - s * 0.08, py + s * 0.08);
        ctx.lineTo(px, py - s * 0.14);
        ctx.lineTo(px + s * 0.08, py + s * 0.08);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#6a6e78';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.fillStyle = state === 'warn' ? '#a04030' : '#140e12';
        ctx.beginPath();
        ctx.arc(px, py, s * 0.05, 0, Math.PI * 2);
        ctx.fill();
        if (state === 'warn') {
          ctx.fillStyle = '#c8ccd4';
          ctx.fillRect(px - 1, py - s * 0.06 * k, 2, s * 0.06 * k);
        }
      }
    }
  ctx.restore();
}

/** 強い部屋の印の髑髏 */
export function drawSkull(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.save();
  ctx.fillStyle = '#f0e8d8';
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy - r * 0.15, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillRect(cx - r * 0.55, cy + r * 0.5, r * 1.1, r * 0.55);
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.arc(cx - r * 0.38, cy - r * 0.15, r * 0.26, 0, Math.PI * 2);
  ctx.arc(cx + r * 0.38, cy - r * 0.15, r * 0.26, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ───────────── 2026-12-22（064-building-driftrim）: 海の上の筏の部品 ─────────────

/** 海: 深い青に、流れ（下向き）に沿って動く波の筋。rich（0〜1）で流れの帯を明るく、t は秒 */
export function tileSea(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, t = 0, rich = 0): void {
  ctx.fillStyle = shade('#1d5f8f', (hash01(tx, ty, 3) - 0.5) * 0.08 + rich * 0.18);
  ctx.fillRect(x, y, s, s);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, s, s);
  ctx.clip();
  ctx.strokeStyle = `rgba(190,230,255,${0.16 + rich * 0.22})`;
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 2; i++) {
    const ph = (t * 0.7 + hash01(tx, ty, i) + i * 0.5) % 1;
    const wy = y + ph * s;
    const wx = x + hash01(tx, ty, i + 9) * s * 0.5;
    ctx.beginPath();
    ctx.moveTo(wx, wy);
    ctx.quadraticCurveTo(wx + s * 0.15, wy - s * 0.08, wx + s * 0.3, wy);
    ctx.stroke();
  }
  ctx.restore();
}

/** 足場: 4 枚の板と継ぎ目と釘。flash で白く、bob で少し沈む */
export function drawRaftFloor(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, flash = 0): void {
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(x + 2, y + 4, s, s);
  const cols = ['#b07a45', '#a26e3c', '#b98450', '#9c693a'];
  const n = 4;
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = shade(cols[(i + tx + ty) % 4], (hash01(tx, ty, i) - 0.5) * 0.12);
    ctx.fillRect(x + 1, y + 1 + (i * (s - 2)) / n, s - 2, (s - 2) / n - 1);
  }
  ctx.strokeStyle = '#5b3a1c';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x + 1, y + 1, s - 2, s - 2);
  ctx.fillStyle = '#3b2a1a';
  for (const [px, py] of [
    [0.15, 0.15],
    [0.85, 0.15],
    [0.15, 0.85],
    [0.85, 0.85],
  ])
    ctx.fillRect(x + px * s - 1.5, y + py * s - 1.5, 3, 3);
  if (flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${flash * 0.6})`;
    ctx.fillRect(x, y, s, s);
  }
  ctx.lineWidth = 1;
}

/** 網: 板の枠に縄の網目と浮き（赤白の玉）。t で網が揺れる */
export function drawRaftNet(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, t = 0, flash = 0): void {
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.fillRect(x + 2, y + 4, s, s);
  ctx.fillStyle = '#8a5a2e';
  ctx.fillRect(x + 1, y + 1, s - 2, s * 0.16);
  ctx.fillRect(x + 1, y + s * 0.84 - 1, s - 2, s * 0.16);
  ctx.fillRect(x + 1, y + 1, s * 0.14, s - 2);
  ctx.fillRect(x + s * 0.86 - 1, y + 1, s * 0.14, s - 2);
  ctx.fillStyle = 'rgba(40,110,150,0.55)';
  ctx.fillRect(x + s * 0.14, y + s * 0.16, s * 0.72, s * 0.68);
  ctx.strokeStyle = '#efe2c0';
  ctx.lineWidth = 1.2;
  const w = Math.sin(t * 3 + tx + ty * 0.7) * s * 0.03;
  for (let i = 1; i < 5; i++) {
    const k = i / 5;
    ctx.beginPath();
    ctx.moveTo(x + s * 0.14, y + s * (0.16 + 0.68 * k) + w);
    ctx.lineTo(x + s * 0.86, y + s * (0.16 + 0.68 * k) - w);
    ctx.moveTo(x + s * (0.14 + 0.72 * k) + w, y + s * 0.16);
    ctx.lineTo(x + s * (0.14 + 0.72 * k) - w, y + s * 0.84);
    ctx.stroke();
  }
  for (const px of [0.2, 0.8]) {
    ctx.fillStyle = '#e8463a';
    ctx.beginPath();
    ctx.arc(x + px * s, y + s * 0.1, s * 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillRect(x + px * s - s * 0.08, y + s * 0.09, s * 0.16, s * 0.03);
  }
  ctx.strokeStyle = '#4a2f16';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x + 1, y + 1, s - 2, s - 2);
  if (flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${flash * 0.6})`;
    ctx.fillRect(x, y, s, s);
  }
  ctx.lineWidth = 1;
}

/** 厚い縁: 二重の板と四隅の杭、縄で縛った帯（サメが避ける） */
export function drawRaftWall(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, flash = 0): void {
  drawRaftFloor(ctx, x, y, s, tx, ty);
  ctx.fillStyle = '#6e4724';
  ctx.fillRect(x + s * 0.1, y + s * 0.38, s * 0.8, s * 0.24);
  ctx.strokeStyle = '#d9c79a';
  ctx.lineWidth = 2;
  for (const px of [0.3, 0.7]) {
    ctx.beginPath();
    ctx.moveTo(x + px * s - 3, y + s * 0.36);
    ctx.lineTo(x + px * s + 3, y + s * 0.64);
    ctx.stroke();
  }
  for (const [px, py] of [
    [0.12, 0.12],
    [0.88, 0.12],
    [0.12, 0.88],
    [0.88, 0.88],
  ]) {
    ctx.fillStyle = '#4a2f16';
    ctx.beginPath();
    ctx.arc(x + px * s, y + py * s, s * 0.11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8c6239';
    ctx.beginPath();
    ctx.arc(x + px * s - 1, y + py * s - 1, s * 0.06, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = '#3a2410';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(x + 1.5, y + 1.5, s - 3, s - 3);
  if (flash > 0) {
    ctx.fillStyle = `rgba(255,255,255,${flash * 0.6})`;
    ctx.fillRect(x, y, s, s);
  }
  ctx.lineWidth = 1;
}

/** 漂流物（中心 cx,cy・大きさ s）: 木の板・布の包み・樽。bob は揺れの位相（秒） */
export function drawDebris(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, kind: 'wood' | 'cloth' | 'barrel', bob = 0, glow = 0): void {
  ctx.save();
  ctx.translate(cx, cy + Math.sin(bob * 2.4) * s * 0.04);
  // 水の輪
  ctx.strokeStyle = 'rgba(220,240,255,0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(0, s * 0.12, s * 0.42, s * 0.16, 0, 0, Math.PI * 2);
  ctx.stroke();
  if (glow > 0) {
    ctx.fillStyle = `rgba(255,240,140,${0.35 * glow})`;
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  if (kind === 'wood') {
    ctx.rotate(-0.35 + Math.sin(bob) * 0.08);
    ctx.fillStyle = '#b5814c';
    ctx.fillRect(-s * 0.36, -s * 0.1, s * 0.72, s * 0.2);
    ctx.fillStyle = '#8f5f31';
    ctx.fillRect(-s * 0.36, -s * 0.02, s * 0.72, s * 0.03);
    ctx.strokeStyle = '#4e3118';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-s * 0.36, -s * 0.1, s * 0.72, s * 0.2);
  } else if (kind === 'cloth') {
    ctx.rotate(Math.sin(bob * 0.8) * 0.1);
    ctx.fillStyle = '#e9e1cf';
    ctx.beginPath();
    ctx.moveTo(-s * 0.3, -s * 0.14);
    ctx.quadraticCurveTo(0, -s * 0.28, s * 0.3, -s * 0.12);
    ctx.lineTo(s * 0.26, s * 0.16);
    ctx.quadraticCurveTo(0, s * 0.24, -s * 0.28, s * 0.14);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#8d8270';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.strokeStyle = '#c44';
    ctx.beginPath();
    ctx.moveTo(-s * 0.05, -s * 0.2);
    ctx.lineTo(0, s * 0.2);
    ctx.stroke();
  } else {
    ctx.fillStyle = '#9a6235';
    ctx.beginPath();
    ctx.ellipse(0, 0, s * 0.27, s * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3b2a1a';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.strokeStyle = '#9aa3ad';
    ctx.lineWidth = 2.5;
    for (const k of [-0.18, 0.18]) {
      ctx.beginPath();
      ctx.moveTo(-s * 0.25, k * s);
      ctx.lineTo(s * 0.25, k * s);
      ctx.stroke();
    }
    ctx.fillStyle = '#ffd34a';
    ctx.font = `bold ${Math.round(s * 0.26)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, 0);
  }
  ctx.restore();
  ctx.lineWidth = 1;
}

/** サメのヒレ（水面から出た三角と、後ろの白い航跡）。ang は進む向き、k=0〜1 で赤く（うろつく・近い） */
export function drawSharkFin(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, ang: number, k = 0, t = 0): void {
  ctx.save();
  ctx.translate(cx, cy);
  const dx = Math.cos(ang);
  const dy = Math.sin(ang);
  ctx.strokeStyle = 'rgba(235,248,255,0.7)';
  ctx.lineWidth = 2;
  for (let i = 1; i <= 3; i++) {
    ctx.beginPath();
    ctx.arc(-dx * s * 0.28 * i, -dy * s * 0.28 * i, s * (0.08 + i * 0.05), ang + Math.PI - 0.9, ang + Math.PI + 0.9);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(10,30,50,0.35)';
  ctx.beginPath();
  ctx.ellipse(0, s * 0.08, s * 0.5, s * 0.16, ang, 0, Math.PI * 2);
  ctx.fill();
  const side = dx >= 0 ? 1 : -1;
  ctx.fillStyle = k > 0 ? `rgb(${70 + 140 * k},${78 - 30 * k},${90 - 40 * k})` : '#4a5663';
  ctx.strokeStyle = '#1c232b';
  ctx.lineWidth = 2;
  const wob = Math.sin(t * 6) * s * 0.02;
  ctx.beginPath();
  ctx.moveTo(-side * s * 0.22, s * 0.05);
  ctx.quadraticCurveTo(-side * s * 0.05, -s * 0.2, side * s * 0.1 + wob, -s * 0.42);
  ctx.quadraticCurveTo(side * s * 0.08, -s * 0.12, side * s * 0.2, s * 0.05);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  ctx.lineWidth = 1;
}

/**
 * 噛みついているサメ（cx,cy は筏の縁の水の側、ang は筏へ向く向き）。jaw=0〜1 で口が開く、flash で白く（突かれた）
 */
export function drawShark(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, ang: number, jaw = 0, flash = 0): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(ang);
  // 体（後ろへ伸びる）
  ctx.fillStyle = 'rgba(10,30,50,0.3)';
  ctx.beginPath();
  ctx.ellipse(-s * 0.55, s * 0.08, s * 0.85, s * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
  const body = flash > 0 ? '#e6edf3' : '#5d6b78';
  ctx.fillStyle = body;
  ctx.strokeStyle = '#1c232b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(s * 0.35, 0);
  ctx.quadraticCurveTo(s * 0.1, -s * 0.34, -s * 0.6, -s * 0.22);
  ctx.lineTo(-s * 1.2, -s * 0.36);
  ctx.lineTo(-s * 1.05, 0);
  ctx.lineTo(-s * 1.2, s * 0.36);
  ctx.lineTo(-s * 0.6, s * 0.22);
  ctx.quadraticCurveTo(s * 0.1, s * 0.34, s * 0.35, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 腹の白
  ctx.fillStyle = flash > 0 ? '#fff' : '#d9e1e8';
  ctx.beginPath();
  ctx.ellipse(-s * 0.15, s * 0.12, s * 0.38, s * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();
  // 背びれ
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-s * 0.2, -s * 0.05);
  ctx.lineTo(-s * 0.55, -s * 0.05);
  ctx.lineTo(-s * 0.48, -s * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 口
  const o = jaw * s * 0.16;
  ctx.fillStyle = '#7a1d22';
  ctx.beginPath();
  ctx.moveTo(s * 0.36, 0);
  ctx.lineTo(s * 0.06, -o - s * 0.03);
  ctx.lineTo(s * 0.06, o + s * 0.03);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#fff';
  for (let i = 0; i < 3; i++) {
    const px = s * (0.1 + i * 0.08);
    ctx.beginPath();
    ctx.moveTo(px, -o - s * 0.02);
    ctx.lineTo(px + s * 0.03, -o + s * 0.04);
    ctx.lineTo(px + s * 0.06, -o - s * 0.02);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(px, o + s * 0.02);
    ctx.lineTo(px + s * 0.03, o - s * 0.04);
    ctx.lineTo(px + s * 0.06, o + s * 0.02);
    ctx.fill();
  }
  // 目
  ctx.fillStyle = '#111';
  ctx.beginPath();
  ctx.arc(s * 0.08, -s * 0.12, s * 0.035, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 1;
}

/** フックの縄（x0,y0 → x1,y1、たるみ sag）と先の鉤 */
export function drawHookLine(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, sag = 8): void {
  ctx.save();
  ctx.strokeStyle = '#e8dcb5';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 + sag, x1, y1);
  ctx.stroke();
  ctx.strokeStyle = '#c9d2db';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x1, y1 - 3, 4, 0.2, Math.PI * 1.2);
  ctx.stroke();
  ctx.restore();
  ctx.lineWidth = 1;
}

// ─────────────── 2026-12-23（065 v0.1.0）: 暗い洞窟の部品 ───────────────

/**
 * 洞窟の照明（065）: 三脚の上の丸いランプ。fuel（0〜1）で灯りの強さと下の燃料の棒。虫が焼けるほど減る。
 * x,y はマスの左上
 */
export function drawCaveLamp(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, fuel: number, t = 0, flash = 0): void {
  const cx = x + s / 2;
  const foot = y + s * 0.95;
  const top = y + s * 0.3;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#3b3f4a';
  ctx.lineWidth = Math.max(2, s * 0.07);
  ctx.beginPath();
  ctx.moveTo(cx, top + s * 0.12);
  ctx.lineTo(cx - s * 0.26, foot);
  ctx.moveTo(cx, top + s * 0.12);
  ctx.lineTo(cx + s * 0.26, foot);
  ctx.moveTo(cx, top + s * 0.12);
  ctx.lineTo(cx, foot);
  ctx.stroke();
  const k = Math.max(0, Math.min(1, fuel));
  const fl = 0.85 + 0.15 * Math.sin(t / 90 + x);
  const glow = ctx.createRadialGradient(cx, top, 1, cx, top, s * 0.75);
  glow.addColorStop(0, `rgba(255,230,140,${0.75 * k * fl})`);
  glow.addColorStop(1, 'rgba(255,200,90,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(cx - s, top - s, s * 2, s * 2);
  ctx.fillStyle = '#2b2e36';
  ctx.fillRect(cx - s * 0.17, top - s * 0.05, s * 0.34, s * 0.16);
  ctx.fillStyle = flash > 0 ? '#ffffff' : `rgb(${200 + 55 * k},${170 + 70 * k},${80 + 60 * k})`;
  ctx.beginPath();
  ctx.arc(cx, top - s * 0.06, s * 0.15, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // 燃料の棒
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(x + s * 0.12, y + s * 0.04, s * 0.76, s * 0.09);
  ctx.fillStyle = k > 0.5 ? '#ffd34a' : k > 0.25 ? '#ff9a3a' : '#ff4a3a';
  ctx.fillRect(x + s * 0.12, y + s * 0.04, s * 0.76 * k, s * 0.09);
  ctx.restore();
}

/** うなり鉱（065）: 岩に埋まった赤紫の脈。脈打つ輪（音の波）で「掘ると呼ぶ」を見せる */
export function tileHowl(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, t = 0): void {
  tileRock(ctx, x, y, s, tx, ty, '#4a3d4f');
  const cx = x + s / 2;
  const cy = y + s / 2;
  const pu = 0.5 + 0.5 * Math.sin(t / 260 + tx);
  ctx.save();
  ctx.fillStyle = `rgba(230,60,140,${0.25 + 0.25 * pu})`;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.42, 0, Math.PI * 2);
  ctx.fill();
  for (const [ox, oy, r] of [
    [-0.18, -0.1, 0.16],
    [0.15, 0.08, 0.13],
    [-0.02, 0.2, 0.1],
  ]) {
    ctx.fillStyle = '#e0408f';
    ctx.beginPath();
    ctx.moveTo(cx + ox * s, cy + (oy - r) * s);
    ctx.lineTo(cx + (ox + r * 0.8) * s, cy + oy * s);
    ctx.lineTo(cx + ox * s, cy + (oy + r) * s);
    ctx.lineTo(cx + (ox - r * 0.8) * s, cy + oy * s);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,220,240,0.8)';
    ctx.fillRect(cx + (ox - 0.03) * s, cy + (oy - r * 0.6) * s, s * 0.05, s * 0.07);
  }
  ctx.strokeStyle = `rgba(255,120,190,${0.7 * (1 - pu)})`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, s * (0.3 + 0.25 * pu), 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** 詰めた土（065）: 縞のある固めた土。dmg（0〜1）で噛まれた跡 */
export function tileFill(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, dmg = 0): void {
  ctx.fillStyle = '#7a5a36';
  ctx.fillRect(x, y, s, s);
  ctx.fillStyle = '#5e4428';
  for (let i = 0; i < 4; i++) ctx.fillRect(x, y + (i + 0.5) * (s / 4) - 1.5, s, 3);
  ctx.strokeStyle = '#3a2a18';
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 1.5, y + 1.5, s - 3, s - 3);
  ctx.fillStyle = 'rgba(255,230,180,0.18)';
  ctx.fillRect(x + 3, y + 3, s - 6, 3);
  if (dmg > 0) {
    ctx.fillStyle = 'rgba(20,10,5,0.7)';
    const r = s * 0.12 + dmg * s * 0.25;
    ctx.beginPath();
    ctx.arc(x + s * (0.3 + hash01(tx, ty) * 0.4), y + s * 0.5, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** 巣穴（065）: 壁の暗い穴と赤い目。warn（0〜1）で赤く脈打つ */
export function tileNestHole(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, warn = 0, t = 0): void {
  ctx.fillStyle = '#2a1a22';
  ctx.fillRect(x, y, s, s);
  const cx = x + s / 2;
  const cy = y + s / 2;
  const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, s * 0.5);
  g.addColorStop(0, '#000');
  g.addColorStop(0.7, '#1a0d12');
  g.addColorStop(1, '#4a2a33');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(cx, cy, s * 0.44, s * 0.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#6b3a46';
  ctx.lineWidth = 2;
  ctx.stroke();
  const blink = Math.sin(t / 700 + x) > -0.9 ? 1 : 0;
  ctx.fillStyle = warn > 0 ? `rgba(255,${80 - 60 * warn},60,1)` : 'rgba(255,90,60,0.8)';
  if (blink) {
    ctx.beginPath();
    ctx.arc(cx - s * 0.11, cy, s * 0.05, 0, Math.PI * 2);
    ctx.arc(cx + s * 0.11, cy, s * 0.05, 0, Math.PI * 2);
    ctx.fill();
  }
  if (warn > 0) {
    const pu = 0.5 + 0.5 * Math.sin(t / 120);
    ctx.strokeStyle = `rgba(255,60,60,${0.4 + 0.5 * pu})`;
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 1, y + 1, s - 2, s - 2);
  }
}

/** 照明弾（065）: 床に刺さった赤い棒と火花 */
export function drawFlareStick(ctx: CanvasRenderingContext2D, cx: number, foot: number, s: number, k: number, t = 0): void {
  ctx.save();
  ctx.translate(cx, foot);
  ctx.rotate(0.3);
  ctx.fillStyle = '#b8202a';
  ctx.fillRect(-s * 0.05, -s * 0.36, s * 0.1, s * 0.36);
  const r = s * (0.12 + 0.06 * Math.sin(t / 40));
  const g = ctx.createRadialGradient(0, -s * 0.38, 0, 0, -s * 0.38, r * 3);
  g.addColorStop(0, `rgba(255,255,230,${k})`);
  g.addColorStop(0.4, `rgba(255,120,80,${0.8 * k})`);
  g.addColorStop(1, 'rgba(255,60,40,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, -s * 0.38, r * 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 巣の琥珀（065 v0.2.0）: 群れが去った巣穴のまわりに露出する、蜜色の塊。中に小さな影（虫の卵）が透ける */
export function tileAmber(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, t = 0): void {
  ctx.fillStyle = '#4a3220';
  ctx.fillRect(x, y, s, s);
  const k = hash01(tx, ty, 3);
  const glow = 0.5 + 0.5 * Math.sin(t / 380 + tx * 1.7 + ty);
  for (let i = 0; i < 3; i++) {
    const cx = x + s * (0.28 + 0.44 * hash01(tx, ty, 10 + i));
    const cy = y + s * (0.28 + 0.44 * hash01(tx, ty, 20 + i));
    const r = s * (0.16 + 0.1 * hash01(tx, ty, 30 + i));
    const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
    g.addColorStop(0, '#fff1b8');
    g.addColorStop(0.45, `rgba(255,${170 + 40 * glow},40,1)`);
    g.addColorStop(1, '#a8560e');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, r, r * (0.75 + 0.3 * k), k * 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(60,25,5,0.55)';
    ctx.beginPath();
    ctx.ellipse(cx + r * 0.15, cy + r * 0.1, r * 0.28, r * 0.18, 0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = `rgba(255,200,90,${0.25 + 0.35 * glow})`;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x + 1.5, y + 1.5, s - 3, s - 3);
}

/**
 * 横から見た洞窟の虫（065 v0.2.0）: 床か壁か天井に脚を付けて這う。cling = 'floor' | 'ceil' | 'left' | 'right'。
 * kind: mite（小さな甲虫）・charger（角の大きな甲虫）・lurk（闇の虫＝細長く、尾の先が光る）
 */
export function drawCaveBug(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  kind: 'mite' | 'charger' | 'lurk',
  face = 1,
  anim: { walk?: number; flash?: number; swarm?: boolean; t?: number; cling?: 'floor' | 'ceil' | 'left' | 'right'; bite?: number } = {},
): void {
  const u = size / 10;
  const ph = (anim.walk ?? 0) * Math.PI * 2;
  const cling = anim.cling ?? 'floor';
  ctx.save();
  ctx.translate(cx, cy);
  // 足場の向きへ回す（床が下）
  const rot = cling === 'ceil' ? Math.PI : cling === 'left' ? Math.PI / 2 : cling === 'right' ? -Math.PI / 2 : 0;
  ctx.rotate(rot);
  ctx.translate(0, u * 1.6);
  ctx.scale(cling === 'ceil' ? -face : face, 1);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const base = kind === 'mite' ? '#8a6a34' : kind === 'charger' ? '#6a2f2a' : '#2e3550';
  const body = anim.flash ? whiten(base, anim.flash) : base;
  const dark = shade(base, -0.6);
  const lift = Math.abs(Math.sin(ph)) * u * 0.5;
  if (anim.swarm) {
    const pl = 0.5 + 0.5 * Math.sin((anim.t ?? 0) * 7);
    ctx.fillStyle = `rgba(255,60,90,${0.18 + 0.2 * pl})`;
    ctx.beginPath();
    ctx.ellipse(0, u * 1.2, u * 4.6, u * 1.1, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // 脚（6 本、地面に向かって曲がる。歩くと交互に上がる）
  ctx.strokeStyle = dark;
  ctx.lineWidth = Math.max(1, u * (kind === 'charger' ? 0.75 : 0.55));
  const legs = kind === 'lurk' ? 4 : 3;
  for (let i = 0; i < legs; i++) {
    const x0 = (i - (legs - 1) / 2) * u * (kind === 'lurk' ? 1.6 : 1.5);
    const up = Math.max(0, Math.sin(ph + i * 2.1)) * u * 0.9;
    ctx.beginPath();
    ctx.moveTo(x0, -u * 1.0 - lift);
    ctx.lineTo(x0 + u * 0.9, -u * 1.9 - up - lift);
    ctx.lineTo(x0 + u * 1.5 + Math.sin(ph + i) * u * 0.4, u * 1.2 - up * 0.6);
    ctx.stroke();
  }
  ctx.fillStyle = body;
  ctx.strokeStyle = dark;
  ctx.lineWidth = Math.max(1, u * 0.45);
  if (kind === 'lurk') {
    // 細長い体と光る尾
    ctx.beginPath();
    ctx.ellipse(-u * 0.6, -u * 1.4 - lift, u * 3.6, u * 1.2, 0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    const gl = 0.5 + 0.5 * Math.sin((anim.t ?? 0) * 5);
    ctx.fillStyle = `rgba(150,220,255,${0.5 + 0.5 * gl})`;
    ctx.beginPath();
    ctx.arc(-u * 4.2, -u * 1.8 - lift, u * 0.7, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // 甲羅（ドーム）
    const w = kind === 'charger' ? 4.0 : 3.0;
    const h = kind === 'charger' ? 3.0 : 2.3;
    ctx.beginPath();
    ctx.ellipse(-u * 0.5, -u * 1.0 - lift, u * w, u * h, 0, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = shade(base, 0.35);
    ctx.lineWidth = Math.max(1, u * 0.35);
    ctx.beginPath();
    ctx.moveTo(-u * 0.5, -u * (1.0 + h) - lift);
    ctx.lineTo(-u * 0.5, -u * 1.0 - lift);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.beginPath();
    ctx.ellipse(-u * 1.6, -u * (1.0 + h * 0.65) - lift, u * 0.9, u * 0.45, -0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  // 頭と顎（噛む時に開く）
  const hx = kind === 'lurk' ? u * 3.2 : kind === 'charger' ? u * 3.8 : u * 2.8;
  const bite = anim.bite ?? 0;
  ctx.fillStyle = shade(base, -0.25);
  ctx.beginPath();
  ctx.arc(hx, -u * 1.3 - lift, u * (kind === 'charger' ? 1.5 : 1.1), 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#e8d8b0';
  ctx.lineWidth = Math.max(1, u * 0.45);
  ctx.beginPath();
  ctx.moveTo(hx + u * 0.8, -u * 1.7 - lift);
  ctx.lineTo(hx + u * 2.0, -u * (1.9 + bite * 0.9) - lift);
  ctx.moveTo(hx + u * 0.8, -u * 0.9 - lift);
  ctx.lineTo(hx + u * 2.0, -u * (0.7 - bite * 0.9) - lift);
  ctx.stroke();
  if (kind === 'charger') {
    ctx.strokeStyle = '#d8c8a0';
    ctx.lineWidth = Math.max(1.5, u * 0.7);
    ctx.beginPath();
    ctx.moveTo(hx, -u * 2.4 - lift);
    ctx.quadraticCurveTo(hx + u * 1.6, -u * 4.4 - lift, hx + u * 2.6, -u * 3.6 - lift);
    ctx.stroke();
  }
  // 触角
  ctx.strokeStyle = dark;
  ctx.lineWidth = Math.max(1, u * 0.3);
  ctx.beginPath();
  ctx.moveTo(hx, -u * 2.2 - lift);
  ctx.quadraticCurveTo(hx + u * 1.2, -u * (3.6 + Math.sin(ph) * 0.4) - lift, hx + u * 2.4, -u * 3.3 - lift);
  ctx.stroke();
  ctx.restore();
}

// ───────────── 2026-12-24（066-flagship-lurelight）: 見下ろしの暗い森の部品 ─────────────

/**
 * 闇の手（暗い所に居続けると地面から伸びてくる影の手）。k=0〜1 で伸びる、grab=0〜1 で指を握る。
 * 袋から一番高い物を奪って地面へ戻る。目は闇の中でも青白く光る
 */
export function drawLurkHand(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, k = 1, grab = 0, t = 0, flash = 0): void {
  const u = s / 10;
  ctx.save();
  // 地面の穴（影のたまり）
  ctx.fillStyle = 'rgba(10,6,20,0.85)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + u * 3.6, u * 4.2, u * 1.4, 0, 0, Math.PI * 2);
  ctx.fill();
  const h = u * 7 * Math.max(0.15, k);
  const sway = Math.sin(t * 3) * u * 0.8;
  // 腕
  ctx.strokeStyle = flash > 0 ? '#ddd' : '#1c1430';
  ctx.lineWidth = u * 2.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, cy + u * 3.4);
  ctx.quadraticCurveTo(cx + sway * 2, cy + u * 3.4 - h * 0.5, cx + sway, cy + u * 3.4 - h);
  ctx.stroke();
  // 指（4本、握ると縮む）
  const hx = cx + sway;
  const hy = cy + u * 3.4 - h;
  ctx.lineWidth = u * 0.9;
  for (let i = 0; i < 4; i++) {
    const a = -Math.PI / 2 + (i - 1.5) * (0.5 - grab * 0.3);
    const L = u * (2.4 - grab * 1.2);
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(hx + Math.cos(a) * L, hy + Math.sin(a) * L);
    ctx.stroke();
  }
  // 目
  ctx.fillStyle = '#9ad8ff';
  ctx.shadowColor = '#9ad8ff';
  ctx.shadowBlur = u * 2;
  ctx.beginPath();
  ctx.arc(hx - u * 0.8, hy + u * 1.6, u * 0.45, 0, Math.PI * 2);
  ctx.arc(hx + u * 0.8, hy + u * 1.6, u * 0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 角笛（呼ぶ印）。k=0〜1 で吹いた直後に音の輪が広がる */
export function drawHorn(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, k = 0, ready = true): void {
  const u = s / 10;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = ready ? '#e8d2a0' : '#7a6e5a';
  ctx.strokeStyle = '#5a4128';
  ctx.lineWidth = u * 0.7;
  ctx.beginPath();
  ctx.moveTo(-u * 4, -u * 0.6);
  ctx.quadraticCurveTo(-u * 1, -u * 3.2, u * 3.2, -u * 3.4);
  ctx.lineTo(u * 4, u * 0.6);
  ctx.quadraticCurveTo(0, -u * 0.2, -u * 4, u * 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 帯
  ctx.strokeStyle = '#8a5a2a';
  ctx.lineWidth = u * 0.9;
  ctx.beginPath();
  ctx.moveTo(-u * 1.2, -u * 1.6);
  ctx.lineTo(-u * 0.6, u * 0.2);
  ctx.stroke();
  if (k > 0) {
    ctx.strokeStyle = `rgba(255,120,90,${1 - k})`;
    ctx.lineWidth = u * 0.6;
    for (let i = 1; i <= 3; i++) {
      ctx.beginPath();
      ctx.arc(u * 4, -u * 1.4, u * (1.5 + i * 1.6 + k * 3), -0.9, 0.9);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// ───────────── 2026-12-25（067-combat-ticktide）: 島の砂浜・転送の環・重なる拾い物・唾 ─────────────

/** 砂浜: 明るい砂色に小さな粒と波打ち際の線（海と草地の間） */
export function tileSand(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number): void {
  ctx.fillStyle = shade('#d2b978', (hash01(tx, ty) - 0.5) * 0.1);
  ctx.fillRect(x, y, s, s);
  ctx.fillStyle = 'rgba(120,90,40,0.35)';
  for (let i = 0; i < 5; i++) {
    const px = x + hash01(tx, ty, i + 3) * s;
    const py = y + hash01(tx, ty, i + 9) * s;
    ctx.fillRect(px, py, 2, 2);
  }
  ctx.fillStyle = 'rgba(255,255,240,0.25)';
  ctx.fillRect(x + s * 0.1, y + s * (0.3 + hash01(tx, ty, 21) * 0.4), s * 0.5, 1.5);
}

/**
 * 転送の環: 石の台座と 6 本の立石。charge（0〜1）で立石の先が順に灯り、真ん中の光が大きくなる。
 * state: 0 待ち（ゆっくり脈打つ）・1 溜めている・2 溜め切った（金色に光る）
 */
export function drawTeleporter(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, charge: number, state: 0 | 1 | 2, t = 0): void {
  ctx.save();
  const R = s * 0.95;
  const pulse = 0.5 + 0.5 * Math.sin(t / (state === 1 ? 140 : 420));
  ctx.fillStyle = '#5b5f6b';
  ctx.strokeStyle = '#2a2c33';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx, cy, R, R * 0.62, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#7c8191';
  ctx.beginPath();
  ctx.ellipse(cx, cy - 2, R * 0.78, R * 0.46, 0, 0, Math.PI * 2);
  ctx.fill();
  const col = state === 2 ? '255,220,110' : '140,220,255';
  const g = ctx.createRadialGradient(cx, cy - 2, 2, cx, cy - 2, R * (0.4 + 0.5 * charge));
  g.addColorStop(0, `rgba(${col},${0.55 + 0.35 * pulse})`);
  g.addColorStop(1, `rgba(${col},0)`);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(cx, cy - 2, R * 0.78, R * 0.46, 0, 0, Math.PI * 2);
  ctx.fill();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
    const px = cx + Math.cos(a) * R * 0.9;
    const py = cy + Math.sin(a) * R * 0.56;
    const h = s * 0.55;
    ctx.fillStyle = '#4a4d57';
    ctx.strokeStyle = '#1f2026';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(px - s * 0.09, py);
    ctx.lineTo(px - s * 0.06, py - h);
    ctx.lineTo(px + s * 0.06, py - h - s * 0.05);
    ctx.lineTo(px + s * 0.09, py);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    const lit = state === 2 || charge * 6 > i + 0.01 || (state === 0 && pulse > 0.85 && i === Math.floor(t / 300) % 6);
    const lc = lit ? (state === 2 ? '#ffe27a' : '#9fe8ff') : '#2c2f38';
    ctx.fillStyle = lc;
    if (lit) {
      ctx.shadowColor = lc;
      ctx.shadowBlur = 10;
    }
    ctx.beginPath();
    ctx.arc(px, py - h - s * 0.02, s * 0.06, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }
  ctx.fillStyle = state === 2 ? '#ffe27a' : state === 1 ? '#bff2ff' : '#8fb8c8';
  ctx.strokeStyle = '#24323a';
  ctx.beginPath();
  ctx.moveTo(cx, cy - s * 0.55 - pulse * 3);
  ctx.lineTo(cx + s * 0.14, cy - s * 0.25);
  ctx.lineTo(cx, cy - s * 0.05);
  ctx.lineTo(cx - s * 0.14, cy - s * 0.25);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/**
 * 重なる拾い物のアイコン（一辺 s、左上 x,y）。id: powder 火薬の実・whet 研ぎ石・feather 速射の羽・bell 雷の鈴・fang 吸血の牙・
 * shell 鉄の殻・pierce 貫きの矢じり・boots 風の靴・fork 二股の弓・sand 時の砂。fork・sand（大箱の物）は紫の縁。n>1 で右下に ×n
 */
export function drawItemIcon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, id: string, n = 0): void {
  const cx = x + s / 2;
  const cy = y + s / 2;
  const u = s / 10;
  const rare = id === 'fork' || id === 'sand';
  ctx.save();
  ctx.fillStyle = rare ? '#2e1f3f' : '#1f2a33';
  ctx.strokeStyle = rare ? '#b87cff' : '#6f8796';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x + 0.5, y + 0.5, s - 1, s - 1, u * 1.6);
  ctx.fill();
  ctx.stroke();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#111';
  ctx.lineWidth = Math.max(1, u * 0.6);
  const poly = (pts: number[], fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(cx + pts[0] * u, cy + pts[1] * u);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(cx + pts[i] * u, cy + pts[i + 1] * u);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  };
  switch (id) {
    case 'powder':
      ctx.fillStyle = '#e0612c';
      ctx.beginPath();
      ctx.arc(cx, cy + u * 0.8, u * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#6b4b23';
      ctx.beginPath();
      ctx.moveTo(cx + u * 1.5, cy - u * 1.8);
      ctx.quadraticCurveTo(cx + u * 2.5, cy - u * 3.5, cx + u * 3.6, cy - u * 3.2);
      ctx.stroke();
      ctx.fillStyle = '#ffd24a';
      ctx.beginPath();
      ctx.arc(cx + u * 3.6, cy - u * 3.2, u * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.beginPath();
      ctx.arc(cx - u, cy - u * 0.4, u * 0.9, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'whet':
      poly([-4, 1.5, -2.5, -1.5, 4, -1.5, 2.5, 1.5], '#9aa4ad');
      ctx.strokeStyle = '#eef3f7';
      ctx.beginPath();
      ctx.moveTo(cx - u * 1.5, cy - u * 3.5);
      ctx.lineTo(cx + u * 2.5, cy - u * 3.5);
      ctx.stroke();
      break;
    case 'feather':
      ctx.fillStyle = '#7fd3ff';
      ctx.beginPath();
      ctx.moveTo(cx - u * 3.5, cy + u * 3.5);
      ctx.quadraticCurveTo(cx - u * 2, cy - u * 3, cx + u * 3.5, cy - u * 3.8);
      ctx.quadraticCurveTo(cx + u * 1.5, cy + u * 1.5, cx - u * 3.5, cy + u * 3.5);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#1d5d80';
      ctx.beginPath();
      ctx.moveTo(cx - u * 3.5, cy + u * 3.5);
      ctx.lineTo(cx + u * 2.2, cy - u * 2.2);
      ctx.stroke();
      break;
    case 'bell':
      ctx.fillStyle = '#f2d24a';
      ctx.beginPath();
      ctx.moveTo(cx - u * 3, cy + u * 2);
      ctx.quadraticCurveTo(cx - u * 3, cy - u * 3.5, cx, cy - u * 3.5);
      ctx.quadraticCurveTo(cx + u * 3, cy - u * 3.5, cx + u * 3, cy + u * 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#3aa0ff';
      ctx.lineWidth = Math.max(1, u * 0.7);
      ctx.beginPath();
      ctx.moveTo(cx + u * 1, cy - u * 2.5);
      ctx.lineTo(cx - u * 0.6, cy - u * 0.4);
      ctx.lineTo(cx + u * 0.8, cy - u * 0.2);
      ctx.lineTo(cx - u * 0.8, cy + u * 3.6);
      ctx.stroke();
      break;
    case 'fang':
      ctx.fillStyle = '#f4efe2';
      ctx.beginPath();
      ctx.moveTo(cx - u * 2.6, cy - u * 3);
      ctx.lineTo(cx + u * 2.6, cy - u * 3);
      ctx.quadraticCurveTo(cx + u * 1, cy + u * 1, cx, cy + u * 4);
      ctx.quadraticCurveTo(cx - u * 1, cy + u * 1, cx - u * 2.6, cy - u * 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#d0263a';
      ctx.beginPath();
      ctx.arc(cx + u * 0.2, cy + u * 3.6, u * 0.9, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'shell':
      poly([0, -4, 3.4, -2.4, 2.8, 2, 0, 4, -2.8, 2, -3.4, -2.4], '#8c98a6');
      ctx.fillStyle = '#d04a4a';
      ctx.fillRect(cx - u * 0.5, cy - u * 2, u, u * 4);
      ctx.fillRect(cx - u * 2, cy - u * 0.5, u * 4, u);
      break;
    case 'pierce':
      ctx.strokeStyle = '#d7dde3';
      ctx.lineWidth = Math.max(1, u * 0.8);
      ctx.beginPath();
      ctx.moveTo(cx - u * 4, cy + u * 4);
      ctx.lineTo(cx + u * 2, cy - u * 2);
      ctx.stroke();
      ctx.strokeStyle = '#111';
      ctx.lineWidth = Math.max(1, u * 0.5);
      poly([4, -4, 0.6, -2.8, 2.8, -0.6], '#c7ccd1');
      ctx.strokeStyle = '#ff8a5a';
      ctx.beginPath();
      ctx.arc(cx - u * 0.6, cy + u * 0.6, u * 1.6, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'boots':
      poly([-2, -4, 0.8, -4, 0.8, 1, 3.8, 2, 3.8, 3.6, -2, 3.6], '#7a5235');
      ctx.strokeStyle = '#bff2d0';
      ctx.lineWidth = Math.max(1, u * 0.6);
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(cx - u * 4.2, cy - u * 2 + i * u * 2);
        ctx.lineTo(cx - u * 2.6, cy - u * 2 + i * u * 2);
        ctx.stroke();
      }
      break;
    case 'fork':
      ctx.strokeStyle = '#a27142';
      ctx.lineWidth = Math.max(1, u * 0.9);
      ctx.beginPath();
      ctx.arc(cx - u * 2.5, cy, u * 4, -Math.PI / 2.6, Math.PI / 2.6);
      ctx.stroke();
      ctx.strokeStyle = '#e8e2cc';
      ctx.lineWidth = Math.max(1, u * 0.5);
      ctx.beginPath();
      ctx.moveTo(cx - u * 1, cy);
      ctx.lineTo(cx + u * 4, cy - u * 2.5);
      ctx.moveTo(cx - u * 1, cy);
      ctx.lineTo(cx + u * 4, cy + u * 2.5);
      ctx.stroke();
      break;
    case 'sand':
      poly([-3, -4, 3, -4, 0, 0, 3, 4, -3, 4, 0, 0], 'rgba(200,230,255,0.35)');
      ctx.fillStyle = '#e8c56a';
      ctx.beginPath();
      ctx.moveTo(cx - u * 2, cy + u * 3.6);
      ctx.lineTo(cx + u * 2, cy + u * 3.6);
      ctx.lineTo(cx, cy + u * 1.2);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(cx - u * 0.3, cy - u * 0.5, u * 0.6, u * 1.6);
      break;
  }
  if (n > 1) {
    ctx.font = `bold ${Math.round(s * 0.36)}px sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000';
    ctx.strokeText(`×${n}`, x + s - 1, y + s + 1);
    ctx.fillStyle = '#fff';
    ctx.fillText(`×${n}`, x + s - 1, y + s + 1);
  }
  ctx.restore();
}

/** 唾: 緑の泡の玉と尾（唾吐きの弾） */
export function drawSpit(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, dx: number, dy: number, t = 0): void {
  ctx.save();
  const l = Math.hypot(dx, dy) || 1;
  ctx.strokeStyle = 'rgba(140,220,80,0.45)';
  ctx.lineWidth = r * 1.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx - (dx / l) * r * 3, cy - (dy / l) * r * 3);
  ctx.stroke();
  ctx.fillStyle = '#8ee04e';
  ctx.strokeStyle = '#2d5a14';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r * (1 + 0.1 * Math.sin(t / 60)), 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.beginPath();
  ctx.arc(cx - r * 0.3, cy - r * 0.3, r * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ───────────── 2026-12-26（068-building-fumewarren）: 地中の居住区の設備・管・気体 ─────────────
// どれも (x, y) がマスの左上、s が 1 マス。設備は床に立ち、マスの少し上へはみ出して描く（1.3 マスの高さ）

/** 設備の台座（金属の床板とボルト） */
function plinth(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.fillStyle = '#3d4450';
  ctx.fillRect(x + s * 0.06, y + s * 0.86, s * 0.88, s * 0.14);
  ctx.fillStyle = '#7d8796';
  ctx.fillRect(x + s * 0.06, y + s * 0.86, s * 0.88, s * 0.03);
  ctx.fillStyle = '#20242b';
  ctx.fillRect(x + s * 0.14, y + s * 0.92, 2, 2);
  ctx.fillRect(x + s * 0.82, y + s * 0.92, 2, 2);
}

/** 酸素機: 水を分ける透明な筒（中で泡が昇る）と上の青い灯。on で泡と灯が動く */
export function drawO2Machine(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, on: boolean, t = 0): void {
  plinth(ctx, x, y, s);
  const tx = x + s * 0.22;
  const tw = s * 0.56;
  const ty = y - s * 0.28;
  const th = s * 1.14;
  ctx.fillStyle = '#2a3440';
  ctx.fillRect(tx - 3, ty - 3, tw + 6, th + 6);
  const g = ctx.createLinearGradient(tx, 0, tx + tw, 0);
  g.addColorStop(0, on ? '#2e6fa8' : '#2b3e52');
  g.addColorStop(0.5, on ? '#6cc4ff' : '#45607a');
  g.addColorStop(1, on ? '#2e6fa8' : '#2b3e52');
  ctx.fillStyle = g;
  ctx.fillRect(tx, ty, tw, th);
  // 水面
  ctx.fillStyle = 'rgba(160,220,255,0.55)';
  ctx.fillRect(tx, ty + th * 0.28, tw, 2);
  if (on) {
    ctx.fillStyle = 'rgba(230,250,255,0.9)';
    for (let k = 0; k < 5; k++) {
      const ph = (t / 900 + k * 0.21) % 1;
      const bx = tx + tw * (0.2 + 0.6 * ((k * 0.37) % 1)) + Math.sin(t / 200 + k) * 2;
      const by = ty + th - ph * th * 0.7;
      ctx.beginPath();
      ctx.arc(bx, by, 1.5 + (k % 2), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // 帯と灯
  ctx.fillStyle = '#9aa6b5';
  ctx.fillRect(tx - 3, ty + th * 0.62, tw + 6, 3);
  ctx.fillStyle = on ? `rgba(120,220,255,${0.75 + 0.25 * Math.sin(t / 250)})` : '#3a4654';
  ctx.beginPath();
  ctx.arc(x + s * 0.5, ty - 4, s * 0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e8f6ff';
  ctx.font = `bold ${Math.round(s * 0.26)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('O₂', x + s * 0.5, ty + th * 0.5);
  ctx.textAlign = 'start';
}

/** 踏み車: 木の大きな輪（人が中を歩いて回す）と横の発電の箱。spin は回った角度 */
export function drawTreadwheel(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, spin: number, manned: boolean, t = 0): void {
  plinth(ctx, x, y, s);
  const cx = x + s * 0.5;
  const cy = y + s * 0.36;
  const r = s * 0.5;
  ctx.strokeStyle = '#7a4f28';
  ctx.lineWidth = Math.max(3, s * 0.1);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = '#b07a42';
  ctx.lineWidth = Math.max(1.5, s * 0.04);
  ctx.beginPath();
  ctx.arc(cx, cy, r - s * 0.07, 0, Math.PI * 2);
  ctx.stroke();
  // 輻
  ctx.strokeStyle = '#8a5a2b';
  ctx.lineWidth = 2;
  for (let k = 0; k < 6; k++) {
    const a = spin + (k * Math.PI) / 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * (r - 3), cy + Math.sin(a) * (r - 3));
    ctx.stroke();
  }
  ctx.fillStyle = '#5a3a1e';
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.07, 0, Math.PI * 2);
  ctx.fill();
  // 支え
  ctx.strokeStyle = '#4a3220';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(x + s * 0.18, y + s * 0.88);
  ctx.moveTo(cx, cy);
  ctx.lineTo(x + s * 0.82, y + s * 0.88);
  ctx.stroke();
  // 発電の箱と稲妻
  ctx.fillStyle = '#39424e';
  ctx.fillRect(x + s * 0.78, y + s * 0.5, s * 0.22, s * 0.36);
  ctx.fillStyle = manned ? `rgba(255,220,80,${0.7 + 0.3 * Math.sin(t / 90)})` : '#5b5f45';
  ctx.beginPath();
  ctx.moveTo(x + s * 0.9, y + s * 0.54);
  ctx.lineTo(x + s * 0.83, y + s * 0.7);
  ctx.lineTo(x + s * 0.9, y + s * 0.69);
  ctx.lineTo(x + s * 0.86, y + s * 0.83);
  ctx.lineTo(x + s * 0.96, y + s * 0.64);
  ctx.lineTo(x + s * 0.9, y + s * 0.65);
  ctx.closePath();
  ctx.fill();
}

/** 菜園: 土の箱に葉（grow で育つ、tend が切れると萎れる、hot で黄ばむ）。実ると赤い実 */
export function drawPlanter(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, grow: number, tend: number, hot: boolean, t = 0): void {
  ctx.fillStyle = '#6b4a2b';
  ctx.fillRect(x + s * 0.08, y + s * 0.62, s * 0.84, s * 0.38);
  ctx.fillStyle = '#8c6236';
  ctx.fillRect(x + s * 0.08, y + s * 0.62, s * 0.84, s * 0.06);
  ctx.fillStyle = '#3b2a1a';
  ctx.fillRect(x + s * 0.12, y + s * 0.68, s * 0.76, s * 0.08);
  const droop = tend <= 0 ? 0.6 : tend < 0.3 ? 0.3 : 0;
  const leaf = hot ? '#b8b24a' : tend <= 0 ? '#6f8a4a' : '#4caf50';
  const dark = hot ? '#8a8436' : '#2e7d32';
  for (let k = 0; k < 3; k++) {
    const bx = x + s * (0.25 + k * 0.25);
    const h = s * (0.25 + 0.45 * Math.min(1, grow + 0.15)) * (1 - droop * 0.4);
    const sway = Math.sin(t / 700 + k * 1.7) * 1.5;
    ctx.strokeStyle = dark;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(bx, y + s * 0.68);
    ctx.quadraticCurveTo(bx + sway, y + s * 0.68 - h * 0.6, bx + sway * 2 + droop * 5, y + s * 0.68 - h);
    ctx.stroke();
    for (const side of [-1, 1]) {
      ctx.fillStyle = side < 0 ? leaf : dark;
      ctx.beginPath();
      ctx.ellipse(bx + side * s * 0.08 + sway, y + s * 0.68 - h * (0.55 + 0.1 * side) + droop * 4, s * 0.09, s * 0.045, side * (0.6 + droop), 0, Math.PI * 2);
      ctx.fill();
    }
    if (grow > 0.75 && !hot) {
      ctx.fillStyle = '#e53935';
      ctx.beginPath();
      ctx.arc(bx + sway * 2, y + s * 0.68 - h - 1, s * 0.055, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** 冷却器: 水の箱に霜のついた羽根（on で回り、白い冷気） */
export function drawCooler(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, on: boolean, t = 0): void {
  plinth(ctx, x, y, s);
  ctx.fillStyle = '#2f5d73';
  ctx.fillRect(x + s * 0.14, y + s * 0.12, s * 0.72, s * 0.74);
  ctx.fillStyle = '#9fd8ef';
  ctx.fillRect(x + s * 0.14, y + s * 0.12, s * 0.72, s * 0.05);
  const cx = x + s * 0.5;
  const cy = y + s * 0.47;
  ctx.fillStyle = '#16323f';
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.27, 0, Math.PI * 2);
  ctx.fill();
  const a0 = on ? t / 120 : 0.3;
  ctx.fillStyle = on ? '#dff6ff' : '#7aa3b5';
  for (let k = 0; k < 4; k++) {
    const a = a0 + (k * Math.PI) / 2;
    ctx.beginPath();
    ctx.ellipse(cx + Math.cos(a) * s * 0.12, cy + Math.sin(a) * s * 0.12, s * 0.12, s * 0.05, a, 0, Math.PI * 2);
    ctx.fill();
  }
  // 霜
  ctx.strokeStyle = 'rgba(230,250,255,0.85)';
  ctx.lineWidth = 1;
  for (const [fx, fy] of [
    [0.2, 0.2],
    [0.8, 0.22],
    [0.22, 0.78],
    [0.78, 0.76],
  ]) {
    const px = x + s * fx;
    const py = y + s * fy;
    ctx.beginPath();
    ctx.moveTo(px - 3, py);
    ctx.lineTo(px + 3, py);
    ctx.moveTo(px, py - 3);
    ctx.lineTo(px, py + 3);
    ctx.stroke();
  }
}

/** 浄水器: 砂の層の見える濾過の筒（上が茶色い汚水・下が澄んだ水）と、熱を出す赤い放熱板 */
export function drawPurifier(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, on: boolean, heat: number, t = 0): void {
  plinth(ctx, x, y, s);
  const tx = x + s * 0.12;
  const tw = s * 0.5;
  const ty = y - s * 0.12;
  const th = s * 0.98;
  ctx.fillStyle = '#2a3038';
  ctx.fillRect(tx - 2, ty - 2, tw + 4, th + 4);
  ctx.fillStyle = '#7a6a3a';
  ctx.fillRect(tx, ty, tw, th * 0.35);
  ctx.fillStyle = '#d8c58a';
  ctx.fillRect(tx, ty + th * 0.35, tw, th * 0.2);
  ctx.fillStyle = on ? '#4aa8ff' : '#36597a';
  ctx.fillRect(tx, ty + th * 0.55, tw, th * 0.45);
  if (on) {
    ctx.fillStyle = 'rgba(200,235,255,0.9)';
    const ph = (t / 600) % 1;
    ctx.fillRect(tx + tw * 0.45, ty + th * (0.35 + ph * 0.6), 2, 4);
  }
  // 放熱板（熱いほど赤く光る）
  const k = Math.max(0, Math.min(1, heat));
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = `rgb(${110 + 145 * k},${70 + 30 * k},${60})`;
    ctx.fillRect(x + s * 0.68, ty + th * (0.12 + i * 0.2), s * 0.24, th * 0.11);
  }
}

/** 吸い取り機: 床に据えた吸気口と CO2 を溜める緑の玉 */
export function drawScrubber(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, on: boolean, t = 0): void {
  plinth(ctx, x, y, s);
  ctx.fillStyle = '#44505a';
  ctx.fillRect(x + s * 0.1, y + s * 0.42, s * 0.8, s * 0.44);
  // 吸気口の格子
  ctx.fillStyle = '#1d2329';
  for (let i = 0; i < 4; i++) ctx.fillRect(x + s * (0.16 + i * 0.18), y + s * 0.52, s * 0.1, s * 0.26);
  // 玉
  const g = ctx.createRadialGradient(x + s * 0.45, y + s * 0.18, 2, x + s * 0.5, y + s * 0.25, s * 0.26);
  g.addColorStop(0, on ? '#d9f59a' : '#8a9a6a');
  g.addColorStop(1, on ? '#5f8a2a' : '#46553a');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x + s * 0.5, y + s * 0.24, s * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#2a3320';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  if (on) {
    // 吸い込む渦
    ctx.strokeStyle = 'rgba(190,230,120,0.6)';
    const a = t / 300;
    ctx.beginPath();
    ctx.arc(x + s * 0.5, y + s * 0.64, s * 0.3, a, a + 1.6);
    ctx.stroke();
  }
}

/** 湧き水: 岩の割れ目から水が落ちて溜まる池（level で深さの印と湯気） */
export function drawSpring(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, level: number, t = 0): void {
  ctx.fillStyle = '#25313d';
  ctx.beginPath();
  ctx.ellipse(x + s * 0.5, y + s * 0.82, s * 0.48, s * 0.2, 0, 0, Math.PI * 2);
  ctx.fill();
  const g = ctx.createLinearGradient(0, y + s * 0.65, 0, y + s);
  g.addColorStop(0, '#5ab8ff');
  g.addColorStop(1, '#1f5f9a');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(x + s * 0.5, y + s * 0.82, s * 0.42, s * 0.15, 0, 0, Math.PI * 2);
  ctx.fill();
  // 波紋
  ctx.strokeStyle = 'rgba(220,245,255,0.7)';
  ctx.lineWidth = 1;
  const ph = (t / 900) % 1;
  ctx.beginPath();
  ctx.ellipse(x + s * 0.5, y + s * 0.82, s * 0.1 + ph * s * 0.3, (s * 0.1 + ph * s * 0.3) * 0.35, 0, 0, Math.PI * 2);
  ctx.globalAlpha = 1 - ph;
  ctx.stroke();
  ctx.globalAlpha = 1;
  // 落ちる水
  ctx.fillStyle = 'rgba(150,215,255,0.85)';
  ctx.fillRect(x + s * 0.47, y + s * 0.05, 3, s * 0.72);
  // 深さの印（掘り下げた段）
  for (let i = 0; i < level; i++) {
    ctx.fillStyle = '#ffb347';
    ctx.fillRect(x + s * 0.08 + i * 6, y + s * 0.08, 4, 4);
  }
  if (level > 0) {
    ctx.fillStyle = `rgba(255,255,255,${0.15 + 0.05 * level})`;
    for (let k = 0; k < level; k++) {
      const ph2 = (t / 1400 + k * 0.33) % 1;
      ctx.beginPath();
      ctx.arc(x + s * (0.35 + 0.15 * k), y + s * 0.7 - ph2 * s * 0.6, 3 + ph2 * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/**
 * 管の 1 マス: 上下左右のつながり（links）へ太い管を伸ばし、中を水の粒が流れる（flow が進む）。
 * wet=true で青（湧き水とつながって水がある）、false で灰（つながっていない）。dirty で茶色の筋（汚水も流れる）
 */
export function drawPipeCell(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, links: [boolean, boolean, boolean, boolean], wet: boolean, dirty: boolean, flow = 0): void {
  const cx = x + s / 2;
  const cy = y + s / 2;
  const w = Math.max(4, s * 0.18);
  const dirs: [number, number][] = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];
  const any = links.some(Boolean);
  ctx.lineCap = 'butt';
  for (const pass of [0, 1]) {
    ctx.strokeStyle = pass === 0 ? '#1a1f26' : wet ? '#3d8fd6' : '#6e7884';
    ctx.lineWidth = pass === 0 ? w + 3 : w;
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      if (!links[k]) continue;
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + dirs[k][0] * s * 0.5, cy + dirs[k][1] * s * 0.5);
    }
    if (!any) {
      ctx.moveTo(cx - s * 0.2, cy);
      ctx.lineTo(cx + s * 0.2, cy);
    }
    ctx.stroke();
  }
  // 継ぎ手
  ctx.fillStyle = wet ? '#77b9ee' : '#8d96a0';
  ctx.fillRect(cx - w * 0.6, cy - w * 0.6, w * 1.2, w * 1.2);
  if (dirty && wet) {
    ctx.fillStyle = 'rgba(150,110,50,0.8)';
    ctx.fillRect(cx - w * 0.25, cy - w * 0.25, w * 0.5, w * 0.5);
  }
  if (wet) {
    ctx.fillStyle = 'rgba(230,248,255,0.9)';
    for (let k = 0; k < 4; k++) {
      if (!links[k]) continue;
      const ph = (flow + k * 0.25) % 1;
      ctx.fillRect(cx + dirs[k][0] * s * 0.5 * ph - 1.5, cy + dirs[k][1] * s * 0.5 * ph - 1.5, 3, 3);
    }
  }
  ctx.lineCap = 'round';
}

/** 建設中の足場（k は 0〜1 の進み）と完成の輪郭（点線） */
export function drawScaffold(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, k: number): void {
  ctx.save();
  ctx.setLineDash([4, 3]);
  ctx.strokeStyle = 'rgba(255,220,140,0.8)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x + s * 0.1, y - s * 0.2, s * 0.8, s * 1.15);
  ctx.setLineDash([]);
  ctx.strokeStyle = '#c8913f';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + s * 0.15, y + s);
  ctx.lineTo(x + s * 0.15, y);
  ctx.moveTo(x + s * 0.85, y + s);
  ctx.lineTo(x + s * 0.85, y);
  ctx.moveTo(x + s * 0.15, y + s * 0.5);
  ctx.lineTo(x + s * 0.85, y + s * 0.5);
  ctx.moveTo(x + s * 0.15, y + s);
  ctx.lineTo(x + s * 0.85, y + s * 0.5);
  ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(x + s * 0.1, y + s * 0.02, s * 0.8, 5);
  ctx.fillStyle = '#ffd166';
  ctx.fillRect(x + s * 0.1, y + s * 0.02, s * 0.8 * Math.max(0, Math.min(1, k)), 5);
  ctx.restore();
}

/** 詰まりの札: 丸の中に 1 文字（水・電・熱・圧・汚・人・管）。点滅は呼ぶ側で alpha を変える */
export function drawStatusBadge(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, text: string, color: string): void {
  ctx.fillStyle = color;
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = `bold ${Math.round(r * 1.25)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + 1);
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}

/** 地上への出入り口（天井の丸い蓋と梯子の先） */
export function drawHatch(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, open = 0): void {
  ctx.fillStyle = '#4b535e';
  ctx.fillRect(x + s * 0.1, y, s * 0.8, s * 0.2);
  ctx.fillStyle = '#9aa4b0';
  ctx.fillRect(x + s * 0.1, y, s * 0.8, s * 0.05);
  ctx.fillStyle = `rgba(255,240,190,${0.25 + 0.5 * open})`;
  ctx.beginPath();
  ctx.moveTo(x + s * 0.2, y + s * 0.2);
  ctx.lineTo(x + s * 0.8, y + s * 0.2);
  ctx.lineTo(x + s * 0.95, y + s * 0.9);
  ctx.lineTo(x + s * 0.05, y + s * 0.9);
  ctx.closePath();
  ctx.fill();
}

/** 換気口（v0.3.0 で描き直し）: 太い灰色の筒が天井へ抜け、下は横に傾いた灰色のよろい戸（羽根）。冷却器（丸い青い扇）と形も色も違う */
export function drawVent(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, on: boolean, t = 0): void {
  plinth(ctx, x, y, s);
  // 天井へ伸びる太い筒（マスの上へはみ出す＝地上へつながっている印）
  const g = ctx.createLinearGradient(x + s * 0.2, 0, x + s * 0.8, 0);
  g.addColorStop(0, '#59616a');
  g.addColorStop(0.5, '#a3abb3');
  g.addColorStop(1, '#474e56');
  ctx.fillStyle = g;
  ctx.fillRect(x + s * 0.22, y - s * 0.6, s * 0.56, s * 0.8);
  ctx.fillStyle = '#3a4047';
  for (let i = 0; i < 3; i++) ctx.fillRect(x + s * 0.19, y - s * 0.55 + i * s * 0.26, s * 0.62, s * 0.05);
  // よろい戸の枠
  ctx.fillStyle = '#2e3338';
  ctx.fillRect(x + s * 0.1, y + s * 0.18, s * 0.8, s * 0.66);
  ctx.strokeStyle = '#8a9099';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x + s * 0.1, y + s * 0.18, s * 0.8, s * 0.66);
  // 灰色の羽根（動いている時は少し開いたり閉じたりする）
  const tilt = on ? 0.55 + 0.2 * Math.sin(t / 260) : 0.15;
  for (let k = 0; k < 4; k++) {
    const yy = y + s * (0.27 + k * 0.15);
    ctx.fillStyle = k % 2 ? '#9ca3ab' : '#b4bac1';
    ctx.beginPath();
    ctx.moveTo(x + s * 0.14, yy);
    ctx.lineTo(x + s * 0.86, yy);
    ctx.lineTo(x + s * 0.86, yy + s * 0.1 * (1 - tilt) + 1);
    ctx.lineTo(x + s * 0.14, yy + s * 0.1 * (1 - tilt) + 1);
    ctx.closePath();
    ctx.fill();
  }
  if (on) {
    // 筒を昇る空気の渦（緑がかった CO2 が出ていく）
    for (let k = 0; k < 3; k++) {
      const p = ((t / 700 + k / 3) % 1 + 1) % 1;
      ctx.fillStyle = `rgba(170,200,120,${0.55 * (1 - p)})`;
      ctx.beginPath();
      ctx.arc(x + s * (0.5 + 0.1 * Math.sin(p * 6 + k)), y + s * 0.15 - p * s * 0.8, s * (0.07 + 0.07 * p), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** 設備の上の小さな札（冷却器の「−12℃」「汚水がいっぱい 34秒」など）。cx は中心、y は札の下端 */
export function drawBuildingTag(ctx: CanvasRenderingContext2D, cx: number, y: number, lines: [string, string][]): void {
  ctx.save();
  ctx.font = 'bold 10px sans-serif';
  const w = Math.max(...lines.map(([t]) => ctx.measureText(t).width)) + 8;
  const h = lines.length * 12 + 3;
  const x = Math.round(cx - w / 2);
  const top = Math.round(y - h);
  ctx.fillStyle = 'rgba(10,16,24,0.82)';
  ctx.fillRect(x, top, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, top + 0.5, w - 1, h - 1);
  ctx.textAlign = 'center';
  lines.forEach(([t, c], i) => {
    ctx.fillStyle = c;
    ctx.fillText(t, cx, top + 11 + i * 12);
  });
  ctx.restore();
}

/** 仕事の割り振りの線: 住民から設備へ流れる点線（t で点が流れる）。strong で太く（優先度を変えた直後など） */
export function drawAssignLine(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, color: string, t = 0, strong = false): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.globalAlpha = strong ? 0.95 : 0.45;
  ctx.lineWidth = strong ? 2.5 : 1.3;
  ctx.setLineDash([5, 5]);
  ctx.lineDashOffset = -((t / 40) % 10);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  // 段が違う時は縦にゆるく曲げる
  const mx = (x0 + x1) / 2;
  ctx.quadraticCurveTo(mx, Math.min(y0, y1) - 10, x1, y1);
  ctx.stroke();
  ctx.restore();
}

/** 設備に来ている人数の丸（「2人」）。n=0 で灰色 */
export function drawWorkerCount(ctx: CanvasRenderingContext2D, x: number, y: number, n: number, color: string): void {
  ctx.save();
  ctx.fillStyle = n > 0 ? color : 'rgba(90,90,90,0.8)';
  ctx.beginPath();
  ctx.arc(x, y, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.6)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 10px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${n}`, x, y + 3.5);
  ctx.restore();
}

// ───────────── 2026-12-27（069-mining-ringhew）: 同心円の岩盤・炉の拠点・出張所・道具の段・打数の札 ─────────────

/** 輪ごとの岩の色（1 土・2 粘土・3 石・4 硬岩・5 黒岩） */
export const RING_ROCK: Record<number, string> = { 1: '#7a5634', 2: '#9a5a3e', 3: '#6e7277', 4: '#3e4a66', 5: '#2b2236' };
/** 輪ごとの床（掘った跡）の色 */
export const RING_FLOOR: Record<number, string> = { 0: '#2b2722', 1: '#2a2018', 2: '#2c1c16', 3: '#22252a', 4: '#1a1f2c', 5: '#1b1522' };

/**
 * 輪の岩（真上から）: 1 土は粒の多い柔らかい塊、2 粘土は横縞、3 石は石積み、4 硬岩は角ばった面と青い筋、5 黒岩は黒い面に紫の筋 2 本と光る粒。
 * dmg（0〜1）でひびを重ねる
 */
export function tileRingRock(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, ring: number, dmg = 0): void {
  const base = RING_ROCK[ring] ?? '#666';
  if (ring === 1) {
    tileDirt(ctx, x, y, s, tx, ty);
  } else if (ring === 2) {
    ctx.fillStyle = base;
    ctx.fillRect(x, y, s, s);
    ctx.strokeStyle = shade(base, -0.35);
    ctx.lineWidth = 1.5;
    for (let i = 1; i < 4; i++) {
      const yy = y + (s * i) / 4 + (hash01(tx, ty, i) - 0.5) * 3;
      ctx.beginPath();
      ctx.moveTo(x, yy);
      ctx.quadraticCurveTo(x + s / 2, yy + (hash01(tx, ty, i + 5) - 0.5) * 5, x + s, yy);
      ctx.stroke();
    }
    ctx.fillStyle = shade(base, 0.25);
    ctx.fillRect(x, y, s, 1.5);
    ctx.fillStyle = shade(base, -0.5);
    ctx.fillRect(x, y + s - 1.5, s, 1.5);
  } else if (ring === 3) {
    tileRock(ctx, x, y, s, tx, ty, base);
  } else {
    ctx.fillStyle = base;
    ctx.fillRect(x, y, s, s);
    // 角ばった面（三角の明暗）
    const mx = x + s * (0.3 + 0.4 * hash01(tx, ty, 3));
    const my = y + s * (0.3 + 0.4 * hash01(tx, ty, 4));
    ctx.fillStyle = shade(base, 0.22);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + s, y);
    ctx.lineTo(mx, my);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = shade(base, -0.3);
    ctx.beginPath();
    ctx.moveTo(x, y + s);
    ctx.lineTo(x + s, y + s);
    ctx.lineTo(mx, my);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = ring === 5 ? 'rgba(200,120,255,0.55)' : 'rgba(120,170,255,0.45)';
    ctx.lineWidth = ring === 5 ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(x + s * hash01(tx, ty, 8), y);
    ctx.lineTo(mx, my);
    ctx.lineTo(x + s, y + s * hash01(tx, ty, 9));
    ctx.stroke();
    if (ring === 5) {
      // 黒岩: ガラスのような黒い面に、紫の二本目の筋と鋲のような粒（刃を弾く硬さ）
      ctx.beginPath();
      ctx.moveTo(x, y + s * hash01(tx, ty, 10));
      ctx.lineTo(mx, my);
      ctx.lineTo(x + s * hash01(tx, ty, 11), y + s);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      for (let i = 0; i < 3; i++) ctx.fillRect(x + s * (0.15 + 0.7 * hash01(tx, ty, 20 + i)), y + s * (0.15 + 0.7 * hash01(tx, ty, 25 + i)), 2, 2);
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.strokeRect(x + 0.5, y + 0.5, s - 1, s - 1);
  }
  if (dmg > 0) drawCracks(ctx, x, y, s, dmg, tx, ty);
}

/** 掘った跡の床（輪の色。外ほど青く暗い）。小石の粒 */
export function tileRingFloor(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tx: number, ty: number, ring: number): void {
  const base = RING_FLOOR[ring] ?? '#222';
  ctx.fillStyle = base;
  ctx.fillRect(x, y, s, s);
  ctx.fillStyle = shade(base, 0.35);
  for (let i = 0; i < 4; i++) {
    const px = x + hash01(tx, ty, i) * (s - 3);
    const py = y + hash01(tx, ty, i + 9) * (s - 3);
    ctx.fillRect(px, py, 2, 2);
  }
}

/** 真ん中の拠点: 3×3 の石の台に炉（火の口と金床）と預け箱。tier（0〜4）で炉の火の色が変わる。cx,cy は中心、s は1マス */
export function drawRingCore(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, tier: number, t = 0, pulse = 0): void {
  ctx.save();
  const w = s * 3;
  ctx.fillStyle = '#4d4a46';
  ctx.strokeStyle = '#1b1a19';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(cx - w / 2 + 2, cy - w / 2 + 2, w - 4, w - 4, s * 0.3);
  ctx.fill();
  ctx.stroke();
  // 敷石
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 3; i++) {
    ctx.beginPath();
    ctx.moveTo(cx - w / 2 + 4, cy - w / 2 + (w * i) / 3);
    ctx.lineTo(cx + w / 2 - 4, cy - w / 2 + (w * i) / 3);
    ctx.stroke();
  }
  // 炉（上）: 石の円と火の口
  const fire = ['#ff9a3c', '#ffb347', '#ffd84a', '#9ae6ff', '#e0a0ff'][Math.max(0, Math.min(4, tier))];
  const fy = cy - s * 0.55;
  ctx.fillStyle = '#6a625a';
  ctx.beginPath();
  ctx.arc(cx, fy, s * 0.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#2a2622';
  ctx.lineWidth = 2;
  ctx.stroke();
  const fl = 0.8 + 0.2 * Math.sin(t / 90) + pulse * 0.6;
  const g = ctx.createRadialGradient(cx, fy, 1, cx, fy, s * 0.55 * fl);
  g.addColorStop(0, '#fff6d0');
  g.addColorStop(0.45, fire);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, fy, s * 0.55, 0, Math.PI * 2);
  ctx.fill();
  // 金床（左下）
  ctx.fillStyle = '#9aa3ad';
  ctx.strokeStyle = '#2b2f35';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - s * 1.05, cy + s * 0.45);
  ctx.lineTo(cx - s * 0.25, cy + s * 0.45);
  ctx.lineTo(cx - s * 0.4, cy + s * 0.65);
  ctx.lineTo(cx - s * 0.55, cy + s * 0.65);
  ctx.lineTo(cx - s * 0.55, cy + s * 0.95);
  ctx.lineTo(cx - s * 0.8, cy + s * 0.95);
  ctx.lineTo(cx - s * 0.8, cy + s * 0.65);
  ctx.lineTo(cx - s * 1.05, cy + s * 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // 預け箱（右下）
  ctx.fillStyle = '#8a5a2b';
  ctx.strokeStyle = '#3a2410';
  ctx.beginPath();
  ctx.rect(cx + s * 0.2, cy + s * 0.35, s * 0.85, s * 0.6);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffd34a';
  ctx.beginPath();
  ctx.arc(cx + s * 0.62, cy + s * 0.43, s * 0.13, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 出張所: 木の箱と小さな旗とランタン（真上から）。got（0〜1）で箱に鉱石が盛られる */
export function drawOutpost(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, t = 0, got = 0, flash = 0): void {
  ctx.save();
  const cx = x + s / 2;
  const cy = y + s / 2;
  drawShadow(ctx, cx, cy + s * 0.38, s * 0.8, 0.4);
  ctx.fillStyle = flash > 0 ? '#ffe9b0' : '#9a6a36';
  ctx.strokeStyle = '#3a2410';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.rect(x + s * 0.14, y + s * 0.3, s * 0.72, s * 0.55);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = 'rgba(58,36,16,0.6)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x + s * 0.14, y + s * 0.57);
  ctx.lineTo(x + s * 0.86, y + s * 0.57);
  ctx.stroke();
  if (got > 0) {
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = ['#ffd34a', '#5ef0ff', '#dfe6f0'][i];
      ctx.beginPath();
      ctx.arc(x + s * (0.3 + 0.2 * i), y + s * 0.3, s * 0.08 * Math.min(1, got * 3), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // 旗の棒と旗（なびく）
  ctx.strokeStyle = '#2a2a2a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + s * 0.8, y + s * 0.32);
  ctx.lineTo(x + s * 0.8, y - s * 0.15);
  ctx.stroke();
  const wv = Math.sin(t / 160) * s * 0.05;
  ctx.fillStyle = '#e25b4a';
  ctx.beginPath();
  ctx.moveTo(x + s * 0.8, y - s * 0.15);
  ctx.lineTo(x + s * 0.4, y - s * 0.05 + wv);
  ctx.lineTo(x + s * 0.8, y + s * 0.07);
  ctx.closePath();
  ctx.fill();
  // ランタン
  ctx.fillStyle = '#ffdc7a';
  ctx.beginPath();
  ctx.arc(x + s * 0.22, y + s * 0.22, s * 0.09, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** 道具の段の印（つるはしの頭の色: 0 木・1 銅・2 鉄・3 金・4 青い刃） */
export const TIER_COLOR = ['#a07850', '#d9824a', '#c9d2dc', '#ffd34a', '#7ae8ff'];
export function drawPickIcon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, tier: number): void {
  ctx.save();
  ctx.strokeStyle = '#6b4a2f';
  ctx.lineWidth = Math.max(2, s * 0.12);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + s * 0.25, y + s * 0.85);
  ctx.lineTo(x + s * 0.7, y + s * 0.3);
  ctx.stroke();
  ctx.strokeStyle = TIER_COLOR[Math.max(0, Math.min(4, tier))];
  ctx.lineWidth = Math.max(3, s * 0.16);
  ctx.beginPath();
  ctx.arc(x + s * 0.62, y + s * 0.42, s * 0.36, -Math.PI * 0.95, -Math.PI * 0.05);
  ctx.stroke();
  ctx.restore();
}

/**
 * 打数の札: 壁の上に「あと n 打」。少ないほど緑、多いほど赤。big で大きく。
 * sub（2026-12-28）を渡すと札の下に小さな字（例「鍛えれば 40」「段4から」）を添える。
 */
export function drawHitTag(ctx: CanvasRenderingContext2D, cx: number, cy: number, n: number, big = false, sub?: { text: string; color: string } | null): void {
  const col = n <= 2 ? '#3fbf6a' : n <= 5 ? '#d8a531' : n <= 12 ? '#d8642f' : '#b8323a';
  drawStatusBadge(ctx, cx, cy, big ? 12 : 9, String(n), col);
  if (sub) {
    ctx.save();
    ctx.font = `bold ${big ? 11 : 10}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(sub.text).width + 8;
    const yy = cy + (big ? 19 : 15);
    ctx.fillStyle = 'rgba(8,8,12,0.85)';
    ctx.fillRect(cx - tw / 2, yy - 7, tw, 14);
    ctx.fillStyle = sub.color;
    ctx.fillText(sub.text, cx, yy + 0.5);
    ctx.restore();
  }
}

/** 輪の境目の名前の札（2026-12-28）: 円の上に「第4の輪 硬岩 ¥50」を色つきの縁で */
export function drawRingLabel(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string): void {
  ctx.save();
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(text).width + 12;
  ctx.fillStyle = 'rgba(8,8,12,0.78)';
  ctx.fillRect(x - tw / 2, y - 9, tw, 18);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x - tw / 2, y - 9, tw, 18);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

// ───────────── 2026-12-28（070-flagship-swarmhew）: 晶・岩盤の割れ目・掘り進む虫・爆ぜ ─────────────

/** 拾い物の id（070 の 0 火薬の実・1 研ぎ石・2 吸い牙）→ drawItemIcon の id と晶の光の色 */
export const GEO_ITEM = ['powder', 'whet', 'fang'];
export const GEO_GLOW = ['#ff8a3c', '#b8d4ff', '#ff5a7a'];

/**
 * 晶（070）: 岩の上に青白い結晶の房、真ん中の泡に中身の拾い物が透けて見える（割る前に中身が分かる）。
 * item は GEO_ITEM の番号、dmg（0〜1）でひびが増える。t はきらめきの時刻（秒）
 */
export function drawGeode(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, item: number, t = 0, dmg = 0): void {
  const cx = x + s / 2;
  const cy = y + s / 2;
  const u = s / 10;
  const glow = GEO_GLOW[item] ?? '#9ad8ff';
  const pulse = 0.5 + 0.5 * Math.sin(t * 3 + x * 0.07 + y * 0.05);
  ctx.save();
  // 結晶の房（6 本の柱、外向き）
  ctx.lineJoin = 'round';
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + 0.4;
    const L = u * (4.4 + (k % 2) * 0.9);
    const bx = cx + Math.cos(a) * u * 1.6;
    const by = cy + Math.sin(a) * u * 1.6;
    const tx = cx + Math.cos(a) * L;
    const ty = cy + Math.sin(a) * L;
    const nx = -Math.sin(a) * u * 1.1;
    const ny = Math.cos(a) * u * 1.1;
    ctx.fillStyle = k % 2 ? '#8fd8ff' : '#c8f0ff';
    ctx.strokeStyle = '#2a5a78';
    ctx.lineWidth = Math.max(1, u * 0.4);
    ctx.beginPath();
    ctx.moveTo(bx + nx, by + ny);
    ctx.lineTo(tx, ty);
    ctx.lineTo(bx - nx, by - ny);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  // 中身の泡（拾い物の色で光る）
  ctx.shadowColor = glow;
  ctx.shadowBlur = 6 + 8 * pulse;
  ctx.fillStyle = 'rgba(16,24,36,0.92)';
  ctx.beginPath();
  ctx.arc(cx, cy, u * 2.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = glow;
  ctx.lineWidth = Math.max(1.2, u * 0.5);
  ctx.stroke();
  ctx.restore();
  // 中身のアイコン（縁なしで小さく）
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, u * 2.7, 0, Math.PI * 2);
  ctx.clip();
  drawItemIcon(ctx, cx - u * 3.2, cy - u * 3.2, u * 6.4, GEO_ITEM[item] ?? 'powder');
  ctx.restore();
  // ひび
  if (dmg > 0.05) {
    ctx.save();
    ctx.strokeStyle = `rgba(255,255,255,${0.4 + 0.5 * dmg})`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    const n = 1 + Math.floor(dmg * 4);
    for (let k = 0; k < n; k++) {
      const a = k * 2.1 + 0.3;
      ctx.moveTo(cx + Math.cos(a) * u, cy + Math.sin(a) * u);
      ctx.lineTo(cx + Math.cos(a + 0.3) * u * 3.4, cy + Math.sin(a + 0.3) * u * 3.4);
    }
    ctx.stroke();
    ctx.restore();
  }
  // きらめき
  if (pulse > 0.85) {
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = (pulse - 0.85) / 0.15;
    const sx = cx + u * 2.8;
    const sy = cy - u * 3;
    ctx.beginPath();
    ctx.moveTo(sx, sy - u * 1.4);
    ctx.lineTo(sx + u * 0.4, sy);
    ctx.lineTo(sx, sy + u * 1.4);
    ctx.lineTo(sx - u * 0.4, sy);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

/**
 * 岩盤の割れ目（070）: 黒い岩盤に紫の稲妻形の裂け目。warn（0〜1）で赤く脈打ち、次の波が出る割れ目だと分かる。
 * open（0〜1）は虫が出た直後の開き具合
 */
export function drawBedrockCrack(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, warn = 0, t = 0, open = 0): void {
  ctx.fillStyle = '#0f0f14';
  ctx.fillRect(x, y, s, s);
  const cx = x + s / 2;
  const cy = y + s / 2;
  const u = s / 10;
  const pulse = 0.5 + 0.5 * Math.sin(t / 160);
  const col = warn > 0 ? `rgba(255,${Math.round(90 - 60 * warn * pulse)},${Math.round(120 - 80 * warn * pulse)},1)` : '#a070ff';
  ctx.save();
  ctx.shadowColor = col;
  ctx.shadowBlur = 6 + 10 * (warn * pulse + open);
  ctx.strokeStyle = col;
  ctx.lineWidth = u * (1.6 + open * 1.2);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - u * 1, cy - u * 4.4);
  ctx.lineTo(cx + u * 1.2, cy - u * 1.6);
  ctx.lineTo(cx - u * 1.4, cy + u * 0.6);
  ctx.lineTo(cx + u * 0.8, cy + u * 4.4);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#05030a';
  ctx.lineWidth = u * 0.6;
  ctx.stroke();
  // 赤い目（予告の間）
  if (warn > 0) {
    ctx.fillStyle = `rgba(255,60,60,${0.5 + 0.5 * pulse})`;
    for (const dy of [-1.8, 1.4]) {
      ctx.beginPath();
      ctx.arc(cx + u * 0.2, cy + dy * u, u * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** 壁の中を掘り進む虫の土の盛り上がり（070）: 岩のマスの上に土の山とひび、k は位相（0〜1） */
export function drawBurrowMound(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, k = 0): void {
  const u = s / 10;
  ctx.save();
  ctx.fillStyle = 'rgba(60,40,24,0.85)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + u, u * 3.6, u * 2.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#7a5a36';
  for (let q = 0; q < 4; q++) {
    const a = q * 1.7 + k * 6;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * u * 2.4, cy + u * 0.6 + Math.sin(a) * u * 1.2, u * 0.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** 爆ぜの輪（070）: 火薬の実の爆ぜ。k は 0→1 の経過、r は半径（px） */
export function drawBlastRing(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, k: number): void {
  if (k < 0 || k >= 1) return;
  ctx.save();
  const rr = r * (0.35 + 0.65 * Math.sqrt(k));
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rr);
  g.addColorStop(0, `rgba(255,240,180,${0.75 * (1 - k)})`);
  g.addColorStop(0.55, `rgba(255,140,50,${0.55 * (1 - k)})`);
  g.addColorStop(1, 'rgba(255,80,20,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, rr, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = `rgba(255,200,90,${0.9 * (1 - k)})`;
  ctx.lineWidth = 2 + 3 * (1 - k);
  ctx.beginPath();
  ctx.arc(cx, cy, rr, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// ───────────── 2026-12-29（071-building-terravale）: 谷を緑にする設備（横から見た地表に立つ） ─────────────
// どれも (cx = 置き場の中心, foot = 地面の y, s = 置き場の幅) で描く。t は時刻（ms）、on は動いているか（0〜1）

/** 型の札（右上の小さな数字の盾）。型が上がるほど色が金→紫に */
export function drawTierBadge(ctx: CanvasRenderingContext2D, cx: number, cy: number, tier: number): void {
  const cols = ['#8a96a8', '#7fbf6a', '#4fa3e0', '#e0b040', '#e07a40', '#d04a8a', '#9a5ae0', '#5ae0d0', '#ffffff'];
  const c = cols[Math.min(cols.length - 1, tier - 1)];
  ctx.save();
  ctx.fillStyle = '#111a';
  ctx.beginPath();
  ctx.moveTo(cx - 8, cy - 8);
  ctx.lineTo(cx + 8, cy - 8);
  ctx.lineTo(cx + 8, cy + 3);
  ctx.lineTo(cx, cy + 9);
  ctx.lineTo(cx - 8, cy + 3);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = c;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = c;
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(tier), cx, cy - 1);
  ctx.restore();
}

function footing(ctx: CanvasRenderingContext2D, cx: number, foot: number, s: number, col = '#4b4f58'): void {
  ctx.fillStyle = shade(col, -0.25);
  ctx.fillRect(cx - s * 0.42, foot - 5, s * 0.84, 6);
  ctx.fillStyle = col;
  ctx.fillRect(cx - s * 0.38, foot - 8, s * 0.76, 4);
}

/** 発熱器: 赤い炉。窓の火が揺れ、上に陽炎 */
export function drawHeater(ctx: CanvasRenderingContext2D, cx: number, foot: number, s: number, tier: number, on: number, t = 0): void {
  const h = s * (0.78 + Math.min(tier, 8) * 0.04);
  footing(ctx, cx, foot, s);
  const w = s * 0.62;
  const x = cx - w / 2;
  const y = foot - 8 - h * 0.7;
  ctx.fillStyle = '#7a2e22';
  ctx.fillRect(x, y, w, h * 0.7);
  ctx.fillStyle = '#9c3d2c';
  ctx.fillRect(x + 2, y + 2, w - 4, 6);
  // 煙突
  ctx.fillStyle = '#5a5f68';
  ctx.fillRect(cx + w * 0.12, y - h * 0.28, w * 0.22, h * 0.3);
  // 火の窓
  const fl = 0.6 + 0.4 * Math.sin(t / 90 + cx) * on;
  const g = ctx.createRadialGradient(cx - w * 0.1, y + h * 0.42, 1, cx - w * 0.1, y + h * 0.42, w * 0.32);
  g.addColorStop(0, on > 0 ? `rgba(255,240,150,${0.9 * fl})` : '#333');
  g.addColorStop(1, on > 0 ? 'rgba(255,90,20,0.9)' : '#222');
  ctx.fillStyle = g;
  ctx.fillRect(x + w * 0.15, y + h * 0.25, w * 0.45, h * 0.3);
  ctx.strokeStyle = '#2a120c';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, w, h * 0.7);
  if (on > 0) {
    // 陽炎
    ctx.strokeStyle = `rgba(255,170,90,${0.35 * on})`;
    ctx.lineWidth = 2;
    for (let k = 0; k < 2; k++) {
      ctx.beginPath();
      const bx = cx + w * 0.23 + (k - 0.5) * 6;
      for (let j = 0; j <= 6; j++) {
        const yy = y - h * 0.3 - j * 4;
        const xx = bx + Math.sin(t / 160 + j + k * 2) * 3;
        if (j === 0) ctx.moveTo(xx, yy);
        else ctx.lineTo(xx, yy);
      }
      ctx.stroke();
    }
  }
}

/** 空気塔: 細い白い塔に青い輪。上から泡（空気） */
export function drawAirTower(ctx: CanvasRenderingContext2D, cx: number, foot: number, s: number, tier: number, on: number, t = 0): void {
  const h = s * (1.05 + Math.min(tier, 8) * 0.06);
  footing(ctx, cx, foot, s);
  const w = s * 0.26;
  ctx.fillStyle = '#d8e2ea';
  ctx.beginPath();
  ctx.moveTo(cx - w * 0.9, foot - 8);
  ctx.lineTo(cx - w * 0.5, foot - 8 - h);
  ctx.lineTo(cx + w * 0.5, foot - 8 - h);
  ctx.lineTo(cx + w * 0.9, foot - 8);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#6c7a88';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  for (let k = 0; k < 3; k++) {
    const yy = foot - 8 - h * (0.3 + k * 0.25);
    ctx.fillStyle = on > 0 ? '#5ec8ff' : '#56606c';
    ctx.fillRect(cx - w * 0.8, yy - 2, w * 1.6, 4);
  }
  // 上の吹き出し口
  ctx.fillStyle = '#9fb0c0';
  ctx.beginPath();
  ctx.arc(cx, foot - 8 - h, w * 0.75, Math.PI, 0);
  ctx.fill();
  if (on > 0) {
    for (let k = 0; k < 3; k++) {
      const ph = (t / 900 + k / 3) % 1;
      ctx.globalAlpha = (1 - ph) * 0.8 * on;
      ctx.strokeStyle = '#bfeaff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx + Math.sin(ph * 6 + k) * 6, foot - 12 - h - ph * 26, 2 + ph * 3, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}

/** 氷掘り: 三脚の櫓に回るドリル、横の桶に水が溜まる */
export function drawIceDrill(ctx: CanvasRenderingContext2D, cx: number, foot: number, s: number, tier: number, on: number, t = 0): void {
  const h = s * (0.85 + Math.min(tier, 8) * 0.04);
  footing(ctx, cx, foot, s, '#45505e');
  ctx.strokeStyle = '#8a6a3a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.32, foot - 6);
  ctx.lineTo(cx, foot - 8 - h);
  ctx.lineTo(cx + s * 0.32, foot - 6);
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.2, foot - 8 - h * 0.4);
  ctx.lineTo(cx + s * 0.2, foot - 8 - h * 0.4);
  ctx.stroke();
  // ドリルの軸（回る縞）
  const spin = on > 0 ? (t / 60) % 6 : 0;
  ctx.fillStyle = '#b8c2cc';
  ctx.fillRect(cx - 3, foot - 8 - h * 0.85, 6, h * 0.85 + 6);
  ctx.fillStyle = '#5a6470';
  for (let k = 0; k < 6; k++) {
    const yy = foot - 8 - h * 0.85 + ((k * 7 + spin * 1.2) % (h * 0.85));
    ctx.fillRect(cx - 3, yy, 6, 2);
  }
  // 桶
  ctx.fillStyle = '#3a4656';
  ctx.fillRect(cx + s * 0.12, foot - 18, s * 0.3, 12);
  ctx.fillStyle = on > 0 ? '#4fb4ff' : '#2a3442';
  ctx.fillRect(cx + s * 0.14, foot - 15 + Math.sin(t / 300) * 1, s * 0.26, 7);
  // 氷のかけら
  ctx.fillStyle = '#d8f4ff';
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.36, foot - 8);
  ctx.lineTo(cx - s * 0.28, foot - 20);
  ctx.lineTo(cx - s * 0.2, foot - 8);
  ctx.fill();
}

/** 太陽板: 斜めの青い板、日が当たるときらめく */
export function drawSolar(ctx: CanvasRenderingContext2D, cx: number, foot: number, s: number, tier: number, t = 0): void {
  footing(ctx, cx, foot, s);
  ctx.fillStyle = '#6a7380';
  ctx.fillRect(cx - 2, foot - 8 - s * 0.38, 4, s * 0.38);
  const w = s * (0.7 + Math.min(tier, 8) * 0.02);
  const y = foot - 8 - s * 0.42;
  ctx.save();
  ctx.translate(cx, y);
  ctx.rotate(-0.35);
  ctx.fillStyle = '#1e3c78';
  ctx.fillRect(-w / 2, -s * 0.12, w, s * 0.24);
  ctx.strokeStyle = '#a8c4f0';
  ctx.lineWidth = 1;
  for (let k = 1; k < 4; k++) {
    ctx.beginPath();
    ctx.moveTo(-w / 2 + (w * k) / 4, -s * 0.12);
    ctx.lineTo(-w / 2 + (w * k) / 4, s * 0.12);
    ctx.stroke();
  }
  ctx.strokeRect(-w / 2, -s * 0.12, w, s * 0.24);
  const sh = ((t / 1600 + cx * 0.01) % 1) * w * 1.6 - w * 0.8;
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(sh - 3, -s * 0.12, 6, s * 0.24);
  ctx.restore();
}

/** 風車: 白い柱に 3 枚の羽が回る */
export function drawWindmill(ctx: CanvasRenderingContext2D, cx: number, foot: number, s: number, tier: number, t = 0): void {
  const h = s * (1.4 + Math.min(tier, 8) * 0.05);
  footing(ctx, cx, foot, s);
  ctx.fillStyle = '#e6ebf0';
  ctx.beginPath();
  ctx.moveTo(cx - 5, foot - 8);
  ctx.lineTo(cx - 2, foot - 8 - h);
  ctx.lineTo(cx + 2, foot - 8 - h);
  ctx.lineTo(cx + 5, foot - 8);
  ctx.fill();
  const hy = foot - 8 - h;
  const a0 = t / 260;
  ctx.fillStyle = '#f4f6f8';
  ctx.strokeStyle = '#8894a0';
  ctx.lineWidth = 1;
  for (let k = 0; k < 3; k++) {
    const a = a0 + (k * Math.PI * 2) / 3;
    ctx.save();
    ctx.translate(cx, hy);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(0, -2);
    ctx.lineTo(s * 0.55, -4);
    ctx.lineTo(s * 0.55, 2);
    ctx.lineTo(0, 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = '#c0392b';
  ctx.beginPath();
  ctx.arc(cx, hy, 3.5, 0, Math.PI * 2);
  ctx.fill();
}

/** 増幅塔: 紫の結晶の柱。両隣へ光の弧を出す（on > 0 の時） */
export function drawAmp(ctx: CanvasRenderingContext2D, cx: number, foot: number, s: number, on: number, t = 0): void {
  footing(ctx, cx, foot, s, '#3c3550');
  const h = s * 0.95;
  ctx.fillStyle = '#4a3a6a';
  ctx.fillRect(cx - s * 0.16, foot - 8 - h * 0.6, s * 0.32, h * 0.6);
  const pul = 0.6 + 0.4 * Math.sin(t / 200);
  ctx.fillStyle = on > 0 ? `rgba(200,140,255,${0.6 + 0.4 * pul})` : '#6a5a80';
  ctx.beginPath();
  ctx.moveTo(cx, foot - 8 - h * 1.05);
  ctx.lineTo(cx + s * 0.16, foot - 8 - h * 0.65);
  ctx.lineTo(cx, foot - 8 - h * 0.5);
  ctx.lineTo(cx - s * 0.16, foot - 8 - h * 0.65);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#2a1e40';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  if (on > 0) {
    ctx.strokeStyle = `rgba(210,160,255,${0.5 * pul * on})`;
    ctx.lineWidth = 2;
    for (const d of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx, foot - 8 - h * 0.8);
      ctx.quadraticCurveTo(cx + d * s * 0.5, foot - 8 - h * 1.1, cx + d * s * 0.95, foot - 8 - h * 0.55);
      ctx.stroke();
    }
  }
}

/** 大樹: grow（0〜1）で苗から大木へ。実が光る */
export function drawGrove(ctx: CanvasRenderingContext2D, cx: number, foot: number, s: number, grow: number, t = 0): void {
  const g = Math.max(0.15, grow);
  const h = s * (0.5 + 1.3 * g);
  ctx.fillStyle = '#6b4a2a';
  ctx.beginPath();
  ctx.moveTo(cx - 4 - 4 * g, foot);
  ctx.lineTo(cx - 2, foot - h * 0.6);
  ctx.lineTo(cx + 2, foot - h * 0.6);
  ctx.lineTo(cx + 4 + 4 * g, foot);
  ctx.fill();
  const sway = Math.sin(t / 700 + cx) * 2 * g;
  const r = s * (0.22 + 0.42 * g);
  const leaf = ['#2f7a3a', '#3f9a48', '#58b85a'];
  for (let k = 0; k < 3; k++) {
    ctx.fillStyle = leaf[k];
    ctx.beginPath();
    ctx.arc(cx + sway + (k - 1) * r * 0.55, foot - h * 0.62 - r * 0.5 - (k === 1 ? r * 0.35 : 0), r * (k === 1 ? 0.85 : 0.7), 0, Math.PI * 2);
    ctx.fill();
  }
  if (g > 0.6) {
    for (let k = 0; k < 4; k++) {
      ctx.fillStyle = `rgba(255,230,120,${0.6 + 0.4 * Math.sin(t / 300 + k)})`;
      ctx.beginPath();
      ctx.arc(cx + sway + Math.cos(k * 1.9) * r * 0.7, foot - h * 0.62 - r * 0.5 + Math.sin(k * 2.3) * r * 0.5, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** 核融合炉: 丸い屋根の炉。真ん中の輪が青白く脈打つ */
export function drawFusion(ctx: CanvasRenderingContext2D, cx: number, foot: number, s: number, t = 0): void {
  footing(ctx, cx, foot, s * 1.1, '#3a4250');
  const w = s * 0.9;
  ctx.fillStyle = '#9aa6b4';
  ctx.beginPath();
  ctx.moveTo(cx - w / 2, foot - 8);
  ctx.lineTo(cx - w / 2, foot - 8 - s * 0.45);
  ctx.arc(cx, foot - 8 - s * 0.45, w / 2, Math.PI, 0);
  ctx.lineTo(cx + w / 2, foot - 8);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#4a5462';
  ctx.lineWidth = 2;
  ctx.stroke();
  const p = 0.5 + 0.5 * Math.sin(t / 150);
  const g = ctx.createRadialGradient(cx, foot - 8 - s * 0.5, 2, cx, foot - 8 - s * 0.5, s * 0.3);
  g.addColorStop(0, `rgba(230,250,255,${0.8 + 0.2 * p})`);
  g.addColorStop(0.6, `rgba(90,200,255,${0.5 + 0.3 * p})`);
  g.addColorStop(1, 'rgba(40,90,200,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, foot - 8 - s * 0.5, s * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = `rgba(160,230,255,${0.7})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx, foot - 8 - s * 0.5, s * 0.22, s * 0.08, (t / 400) % Math.PI, 0, Math.PI * 2);
  ctx.stroke();
}

/** 電気の届かない印（赤い差し込みに斜線） */
export function drawNoPower(ctx: CanvasRenderingContext2D, cx: number, cy: number, t = 0): void {
  ctx.save();
  ctx.globalAlpha = 0.65 + 0.35 * Math.sin(t / 180);
  ctx.fillStyle = '#2a0d0d';
  ctx.beginPath();
  ctx.arc(cx, cy, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ff5050';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#ffd040';
  ctx.beginPath();
  ctx.moveTo(cx + 1, cy - 6);
  ctx.lineTo(cx - 4, cy + 1);
  ctx.lineTo(cx, cy + 1);
  ctx.lineTo(cx - 1, cy + 6);
  ctx.lineTo(cx + 4, cy - 1);
  ctx.lineTo(cx, cy - 1);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#ff5050';
  ctx.beginPath();
  ctx.moveTo(cx - 7, cy - 7);
  ctx.lineTo(cx + 7, cy + 7);
  ctx.stroke();
  ctx.restore();
}

/** 電線（たるんだ線）。k は電気の足り具合（0〜1、足りないと赤く） */
export function drawWire(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, k: number, t = 0): void {
  ctx.save();
  ctx.strokeStyle = k >= 0.999 ? 'rgba(255,220,90,0.55)' : `rgba(255,${Math.round(80 + 120 * k)},60,0.7)`;
  ctx.lineWidth = 1.5;
  const mx = (x0 + x1) / 2;
  const my = Math.max(y0, y1) + 10;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo(mx, my, x1, y1);
  ctx.stroke();
  // 流れる光の粒
  if (k > 0) {
    const ph = (t / 700 + x0 * 0.003) % 1;
    const u = ph;
    const px = (1 - u) * (1 - u) * x0 + 2 * (1 - u) * u * mx + u * u * x1;
    const py = (1 - u) * (1 - u) * y0 + 2 * (1 - u) * u * my + u * u * y1;
    ctx.fillStyle = 'rgba(255,240,160,0.9)';
    ctx.beginPath();
    ctx.arc(px, py, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * 届く範囲の括弧と札（071 v0.3.0「置く前に届く範囲を地面に出す」から）。
 * x0〜x1 の下向きの括弧を y に引き、真ん中に札を出す（札は画面の端で切れないように寄せる）。strong = 指が乗っている時ははっきり。
 */
export function drawRangeBracket(
  ctx: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  y: number,
  label: string,
  strong: boolean,
  screenW: number,
  color = '#ffe878',
): void {
  ctx.save();
  ctx.strokeStyle = strong ? color : 'rgba(255,232,120,0.6)';
  ctx.lineWidth = strong ? 2.5 : 1.5;
  ctx.beginPath();
  ctx.moveTo(x0, y - 6);
  ctx.lineTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.lineTo(x1, y - 6);
  ctx.stroke();
  ctx.font = strong ? 'bold 13px sans-serif' : '11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const tw = ctx.measureText(label).width + 10;
  const lx = Math.min(screenW - tw / 2 - 4, Math.max(tw / 2 + 4, (x0 + x1) / 2));
  ctx.fillStyle = 'rgba(16,12,8,0.7)';
  ctx.fillRect(lx - tw / 2, y + 2, tw, strong ? 17 : 14);
  ctx.fillStyle = strong ? color : 'rgba(255,240,180,0.85)';
  ctx.fillText(label, lx, y + (strong ? 15 : 13));
  ctx.restore();
}
// ───────────── 2026-12-30（072-combat-runevolley）: 札と部品の絵 ─────────────

/** 属性の色（火・氷・雷） */
export const RUNE_COLOR = ['#ff6a3d', '#6cc8ff', '#ffd84a'] as const;
export const RUNE_DARK = ['#7a2410', '#1d4f7a', '#7a5a0a'] as const;

/** 属性の印: 火＝揺れる炎・氷＝六つの枝の結晶・雷＝折れた稲妻（cx,cy 中心、r 半径） */
export function drawElementGlyph(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, el: number, t = 0): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (el === 0) {
    const w = Math.sin(t * 0.008) * r * 0.08;
    ctx.fillStyle = RUNE_COLOR[0];
    ctx.strokeStyle = '#3a0d04';
    ctx.lineWidth = Math.max(1.5, r * 0.12);
    ctx.beginPath();
    ctx.moveTo(0, r);
    ctx.bezierCurveTo(-r * 0.95, r * 0.8, -r * 0.8, -r * 0.1, -r * 0.15 + w, -r);
    ctx.bezierCurveTo(-r * 0.05, -r * 0.35, r * 0.35, -r * 0.5, r * 0.3 + w, -r * 0.75);
    ctx.bezierCurveTo(r * 0.95, -r * 0.1, r * 0.9, r * 0.8, 0, r);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.fillStyle = '#ffe08a';
    ctx.beginPath();
    ctx.moveTo(0, r * 0.85);
    ctx.bezierCurveTo(-r * 0.45, r * 0.7, -r * 0.35, r * 0.1, -w, -r * 0.25);
    ctx.bezierCurveTo(r * 0.35, r * 0.1, r * 0.45, r * 0.7, 0, r * 0.85);
    ctx.fill();
  } else if (el === 1) {
    ctx.strokeStyle = '#0d2c47';
    ctx.lineWidth = Math.max(2.5, r * 0.3);
    const arm = () => {
      for (let k = 0; k < 6; k++) {
        ctx.save();
        ctx.rotate((k * Math.PI) / 3 + t * 0.0004);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -r);
        ctx.moveTo(0, -r * 0.55);
        ctx.lineTo(-r * 0.28, -r * 0.8);
        ctx.moveTo(0, -r * 0.55);
        ctx.lineTo(r * 0.28, -r * 0.8);
        ctx.stroke();
        ctx.restore();
      }
    };
    arm();
    ctx.strokeStyle = RUNE_COLOR[1];
    ctx.lineWidth = Math.max(1.2, r * 0.14);
    arm();
    ctx.fillStyle = '#e8f7ff';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const j = Math.sin(t * 0.02) > 0.85 ? r * 0.06 : 0;
    ctx.translate(j, 0);
    ctx.fillStyle = RUNE_COLOR[2];
    ctx.strokeStyle = '#3d2c00';
    ctx.lineWidth = Math.max(1.5, r * 0.12);
    ctx.beginPath();
    ctx.moveTo(r * 0.25, -r);
    ctx.lineTo(-r * 0.6, r * 0.12);
    ctx.lineTo(-r * 0.05, r * 0.12);
    ctx.lineTo(-r * 0.3, r);
    ctx.lineTo(r * 0.65, -r * 0.2);
    ctx.lineTo(r * 0.1, -r * 0.2);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * 札（ルーン）: 属性の色の縁・石の板・左上と右下に大きな数字・真ん中に属性の印。
 * pick（0〜1）: 選んでいる時に光る縁、dim: 使えない時に暗く
 */
export function drawRuneCard(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, el: number, v: number, pick = 0, t = 0, dim = false): void {
  ctx.save();
  const r = Math.min(w, h) * 0.12;
  const rr = (px: number, py: number, pw: number, ph: number, rad: number) => {
    ctx.beginPath();
    ctx.moveTo(px + rad, py);
    ctx.arcTo(px + pw, py, px + pw, py + ph, rad);
    ctx.arcTo(px + pw, py + ph, px, py + ph, rad);
    ctx.arcTo(px, py + ph, px, py, rad);
    ctx.arcTo(px, py, px + pw, py, rad);
    ctx.closePath();
  };
  if (pick > 0) {
    ctx.shadowColor = RUNE_COLOR[el];
    ctx.shadowBlur = 18 * pick;
  }
  // 影
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  rr(x + 3, y + 5, w, h, r);
  ctx.fill();
  ctx.shadowBlur = 0;
  // 縁（属性の色）と石の板
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, shade(RUNE_COLOR[el], 1.1));
  g.addColorStop(1, RUNE_DARK[el]);
  ctx.fillStyle = g;
  rr(x, y, w, h, r);
  ctx.fill();
  const m = Math.max(4, w * 0.07);
  const g2 = ctx.createLinearGradient(x, y, x + w, y + h);
  g2.addColorStop(0, '#3b3f4a');
  g2.addColorStop(1, '#22252d');
  ctx.fillStyle = g2;
  rr(x + m, y + m, w - 2 * m, h - 2 * m, r * 0.6);
  ctx.fill();
  // 石の傷
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  for (let k = 0; k < 3; k++) {
    const hx = x + m + hash01(v, el, k) * (w - 2 * m);
    const hy = y + m + hash01(el, v, k + 7) * (h - 2 * m);
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(hx + 8, hy + 5);
    ctx.stroke();
  }
  drawElementGlyph(ctx, x + w / 2, y + h * 0.56, Math.min(w, h) * 0.24, el, t);
  ctx.fillStyle = '#f4f0e6';
  ctx.strokeStyle = 'rgba(0,0,0,0.8)';
  ctx.lineWidth = 3;
  ctx.font = `bold ${Math.round(h * 0.2)}px sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.strokeText(String(v), x + m + 3, y + m + 1);
  ctx.fillText(String(v), x + m + 3, y + m + 1);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.font = `bold ${Math.round(h * 0.13)}px sans-serif`;
  ctx.strokeText(String(v), x + w - m - 3, y + h - m - 1);
  ctx.fillText(String(v), x + w - m - 3, y + h - m - 1);
  if (pick > 0) {
    ctx.strokeStyle = `rgba(255,255,255,${0.5 + 0.5 * pick})`;
    ctx.lineWidth = 3;
    rr(x - 1, y - 1, w + 2, h + 2, r);
    ctx.stroke();
  }
  if (dim) {
    ctx.fillStyle = 'rgba(10,12,16,0.55)';
    rr(x, y, w, h, r);
    ctx.fill();
  }
  ctx.restore();
}

/** 部品の分類の色: 基礎の加算＝青・倍率の加算＝赤・乗算＝紫・お金＝金 */
export const PART_CAT_COLOR: Record<string, string> = { chip: '#4aa3ff', mult: '#ff5a5a', x: '#c77dff', eco: '#ffc94a' };

/**
 * 部品の絵（種類ごとに違う形）: 刻印＝石板に属性・砥石・温存の石・共鳴＝響く輪・焔の角・喰らう牙・金の秤・純の冠・連なりの鎖・
 * 一点の針・増幅の瞳・年輪・背水の印・懸賞の札。x,y 左上、s 一辺
 */
export function drawPartIcon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, kind: string, el = 0, t = 0): void {
  const cx = x + s / 2;
  const cy = y + s / 2;
  const u = s / 10;
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const ol = (c: string, w = u * 0.7) => {
    ctx.strokeStyle = c;
    ctx.lineWidth = w;
  };
  switch (kind) {
    case 'chipEl': {
      ctx.fillStyle = '#5b6170';
      ol('#1b1e25');
      ctx.beginPath();
      ctx.moveTo(cx - 3.2 * u, cy - 4 * u);
      ctx.lineTo(cx + 3.2 * u, cy - 4 * u);
      ctx.lineTo(cx + 3.8 * u, cy + 4 * u);
      ctx.lineTo(cx - 3.8 * u, cy + 4 * u);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      drawElementGlyph(ctx, cx, cy + 0.3 * u, 2.4 * u, el, t);
      break;
    }
    case 'chipFlat': {
      ctx.fillStyle = '#9aa3b2';
      ol('#2a2f38');
      ctx.beginPath();
      ctx.ellipse(cx, cy + u, 4.2 * u, 2.4 * u, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#e8eef8';
      ctx.lineWidth = u * 0.5;
      ctx.beginPath();
      ctx.moveTo(cx - 2.5 * u, cy);
      ctx.lineTo(cx + 2 * u, cy - u);
      ctx.stroke();
      // 刃
      ctx.fillStyle = '#d8e2f0';
      ol('#2a2f38', u * 0.5);
      ctx.beginPath();
      ctx.moveTo(cx + 0.5 * u, cy - 4.5 * u);
      ctx.lineTo(cx + 1.6 * u, cy - 4.5 * u);
      ctx.lineTo(cx + 0.4 * u, cy - 0.8 * u);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'discardChip': {
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = shade('#6f7d8f', 1 + k * 0.12);
        ol('#1d232c');
        ctx.beginPath();
        ctx.ellipse(cx + (k - 1) * 1.2 * u, cy + 2.6 * u - k * 2.2 * u, (3.6 - k * 0.7) * u, 1.5 * u, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      break;
    }
    case 'multEl': {
      for (let k = 3; k >= 1; k--) {
        ctx.strokeStyle = RUNE_COLOR[el as 0 | 1 | 2];
        ctx.globalAlpha = 0.35 + 0.2 * (3 - k) + 0.15 * Math.sin(t * 0.006 + k);
        ctx.lineWidth = u * 0.8;
        ctx.beginPath();
        ctx.arc(cx, cy, k * 1.4 * u, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      drawElementGlyph(ctx, cx, cy, 1.4 * u, el, t);
      break;
    }
    case 'multFlat': {
      ctx.fillStyle = '#e8d9b8';
      ol('#3a2a14');
      ctx.beginPath();
      ctx.moveTo(cx - 3 * u, cy + 4 * u);
      ctx.quadraticCurveTo(cx - 3 * u, cy - 2 * u, cx + 2.8 * u, cy - 4.5 * u);
      ctx.quadraticCurveTo(cx, cy, cx + 1.5 * u, cy + 4 * u);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ff5a3a';
      ctx.beginPath();
      ctx.arc(cx + 2.8 * u, cy - 4.5 * u, u * (0.9 + 0.3 * Math.sin(t * 0.01)), 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'growKill': {
      ctx.fillStyle = '#7a1f2a';
      ol('#2a0a0e');
      ctx.beginPath();
      ctx.arc(cx, cy, 4 * u, Math.PI * 0.1, Math.PI * 0.9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f4efe2';
      for (let k = -2; k <= 2; k++) {
        ctx.beginPath();
        ctx.moveTo(cx + k * 1.4 * u - 0.6 * u, cy + 0.6 * u);
        ctx.lineTo(cx + k * 1.4 * u + 0.6 * u, cy + 0.6 * u);
        ctx.lineTo(cx + k * 1.4 * u, cy + 2.4 * u);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = '#ffdddd';
      ctx.beginPath();
      ctx.moveTo(cx - 3 * u, cy - 1 * u);
      ctx.lineTo(cx - 1.5 * u, cy - 4.4 * u);
      ctx.lineTo(cx - 0.6 * u, cy - 0.8 * u);
      ctx.moveTo(cx + 3 * u, cy - 1 * u);
      ctx.lineTo(cx + 1.5 * u, cy - 4.4 * u);
      ctx.lineTo(cx + 0.6 * u, cy - 0.8 * u);
      ctx.fill();
      break;
    }
    case 'hoard': {
      ol('#3d2c00', u * 0.6);
      ctx.beginPath();
      ctx.moveTo(cx, cy - 4 * u);
      ctx.lineTo(cx, cy + 3.5 * u);
      ctx.moveTo(cx - 4 * u, cy - 2.5 * u);
      ctx.lineTo(cx + 4 * u, cy - 2.5 * u);
      ctx.moveTo(cx - 2.5 * u, cy + 3.8 * u);
      ctx.lineTo(cx + 2.5 * u, cy + 3.8 * u);
      ctx.stroke();
      ctx.fillStyle = '#ffc94a';
      for (const sx of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(cx + sx * 3 * u, cy - 0.3 * u, 1.4 * u, 0, Math.PI);
        ctx.fill();
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(cx - 3 * u, cy - 1.2 * u, 0.8 * u, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'xMono': {
      ctx.fillStyle = '#c77dff';
      ol('#2c0d47');
      ctx.beginPath();
      ctx.moveTo(cx - 4 * u, cy + 3 * u);
      ctx.lineTo(cx - 4 * u, cy - 2 * u);
      ctx.lineTo(cx - 2 * u, cy);
      ctx.lineTo(cx, cy - 4 * u);
      ctx.lineTo(cx + 2 * u, cy);
      ctx.lineTo(cx + 4 * u, cy - 2 * u);
      ctx.lineTo(cx + 4 * u, cy + 3 * u);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      for (let k = 0; k < 3; k++) {
        ctx.fillStyle = RUNE_COLOR[k as 0 | 1 | 2];
        ctx.beginPath();
        ctx.arc(cx + (k - 1) * 2.4 * u, cy + 1.6 * u, 0.8 * u, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'xRun': {
      ol('#2c0d47', u * 1.4);
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        ctx.ellipse(cx + (k - 1) * 2.6 * u, cy + (k - 1) * -1.2 * u, 1.8 * u, 1.1 * u, -0.4, 0, Math.PI * 2);
        ctx.stroke();
      }
      ol('#d9b3ff', u * 0.6);
      for (let k = 0; k < 3; k++) {
        ctx.beginPath();
        ctx.ellipse(cx + (k - 1) * 2.6 * u, cy + (k - 1) * -1.2 * u, 1.8 * u, 1.1 * u, -0.4, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }
    case 'xFew': {
      ctx.fillStyle = '#e6d6ff';
      ol('#2c0d47');
      ctx.beginPath();
      ctx.moveTo(cx, cy - 4.6 * u);
      ctx.lineTo(cx + 0.9 * u, cy + 2.6 * u);
      ctx.lineTo(cx - 0.9 * u, cy + 2.6 * u);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy + 3.4 * u, 1 * u, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'xFlat': {
      ctx.fillStyle = '#f4ecff';
      ol('#2c0d47');
      ctx.beginPath();
      ctx.moveTo(cx - 4.5 * u, cy);
      ctx.quadraticCurveTo(cx, cy - 4 * u, cx + 4.5 * u, cy);
      ctx.quadraticCurveTo(cx, cy + 4 * u, cx - 4.5 * u, cy);
      ctx.fill();
      ctx.stroke();
      const pr = 1 + 0.15 * Math.sin(t * 0.005);
      ctx.fillStyle = '#9b4dff';
      ctx.beginPath();
      ctx.arc(cx, cy, 1.9 * u * pr, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1a0630';
      ctx.beginPath();
      ctx.arc(cx, cy, 0.8 * u, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'growWave': {
      ctx.fillStyle = '#b07a4a';
      ol('#3a2410');
      ctx.beginPath();
      ctx.arc(cx, cy, 4.2 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ol('#6a4220', u * 0.4);
      for (let k = 1; k <= 3; k++) {
        ctx.beginPath();
        ctx.arc(cx + 0.3 * u, cy - 0.2 * u, k * 1.1 * u, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = '#c77dff';
      ctx.beginPath();
      ctx.arc(cx + 0.3 * u, cy - 0.2 * u, 0.6 * u, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'lastCast': {
      ctx.fillStyle = '#5a1030';
      ol('#1a0410');
      ctx.beginPath();
      ctx.moveTo(cx, cy - 4.5 * u);
      ctx.lineTo(cx + 4 * u, cy + 3.5 * u);
      ctx.lineTo(cx - 4 * u, cy + 3.5 * u);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffd0e0';
      ctx.font = `bold ${Math.round(4.5 * u)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', cx, cy + 0.8 * u);
      break;
    }
    case 'goldKill': {
      ctx.fillStyle = '#e8d29a';
      ol('#3d2c00');
      ctx.fillRect(cx - 3.5 * u, cy - 4.2 * u, 7 * u, 8.4 * u);
      ctx.strokeRect(cx - 3.5 * u, cy - 4.2 * u, 7 * u, 8.4 * u);
      drawSkull(ctx, cx, cy - 0.8 * u, 1.8 * u);
      ctx.fillStyle = '#b8860b';
      ctx.font = `bold ${Math.round(2.4 * u)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('¥', cx, cy + 2.6 * u);
      break;
    }
    default: {
      ctx.fillStyle = '#888';
      ctx.fillRect(x + 2 * u, y + 2 * u, 6 * u, 6 * u);
    }
  }
  ctx.restore();
}

/** 鍛えの絵（金床に属性・揃い・連の印） */
export function drawBoostIcon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, kind: string, el = 0, t = 0): void {
  const u = s / 10;
  const cx = x + s / 2;
  ctx.save();
  ctx.fillStyle = '#4a505c';
  ctx.strokeStyle = '#15181d';
  ctx.lineWidth = u * 0.6;
  ctx.beginPath();
  ctx.moveTo(x + 1 * u, y + 5.5 * u);
  ctx.lineTo(x + 9 * u, y + 5.5 * u);
  ctx.lineTo(x + 7 * u, y + 7 * u);
  ctx.lineTo(x + 6.5 * u, y + 9 * u);
  ctx.lineTo(x + 3.5 * u, y + 9 * u);
  ctx.lineTo(x + 3 * u, y + 7 * u);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  if (kind === 'el') drawElementGlyph(ctx, cx, y + 3 * u, 2.2 * u, el, t);
  else if (kind === 'same') {
    for (let k = 0; k < 3; k++) {
      ctx.fillStyle = RUNE_COLOR[0];
      ctx.strokeStyle = '#2a0a04';
      ctx.fillRect(x + (2 + k * 2.2) * u, y + 1 * u, 1.8 * u, 3.6 * u);
      ctx.strokeRect(x + (2 + k * 2.2) * u, y + 1 * u, 1.8 * u, 3.6 * u);
    }
  } else {
    ctx.fillStyle = '#e8e2d0';
    ctx.font = `bold ${Math.round(2.6 * u)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('3·4·5', cx, y + 3 * u);
  }
  ctx.restore();
}

// ───────────── 2026-12-31（073-mining-tallyshaft）: 地上の倉庫・売り場・売り値の帯・坑の札 ─────────────

/**
 * 倉庫（横から見た地上の建物、cx 中心・bottom 地面）: 板壁と屋根、正面に棚 4 段。fill 0〜1 で棚に木箱が積まれ、
 * 満ちると扉の上の札が赤く「満杯」。flash 0〜1 で預けた瞬間に光る
 */
export function drawStorehouse(ctx: CanvasRenderingContext2D, cx: number, bottom: number, s: number, fill: number, flash = 0): void {
  ctx.save();
  const w = s * 1.7;
  const h = s * 1.25;
  const x = cx - w / 2;
  const y = bottom - h;
  ctx.fillStyle = '#6b4a2b';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#3a2614';
  ctx.lineWidth = 1;
  for (let i = 1; i < 6; i++) {
    ctx.beginPath();
    ctx.moveTo(x + (w * i) / 6, y);
    ctx.lineTo(x + (w * i) / 6, bottom);
    ctx.stroke();
  }
  // 屋根
  ctx.fillStyle = '#8a3b2a';
  ctx.beginPath();
  ctx.moveTo(x - s * 0.15, y);
  ctx.lineTo(cx, y - s * 0.55);
  ctx.lineTo(x + w + s * 0.15, y);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#4a1d12';
  ctx.stroke();
  // 正面の棚（4 段、fill の分だけ木箱）
  const bx = x + s * 0.18;
  const bw = w - s * 0.36;
  const by = y + s * 0.18;
  const bh = h - s * 0.3;
  ctx.fillStyle = '#1e140c';
  ctx.fillRect(bx, by, bw, bh);
  const rows = 4;
  const cols = 5;
  const n = Math.round(Math.max(0, Math.min(1, fill)) * rows * cols);
  for (let k = 0; k < rows * cols; k++) {
    const r = rows - 1 - Math.floor(k / cols);
    const c = k % cols;
    const cw = bw / cols;
    const ch = bh / rows;
    if (k < n) {
      ctx.fillStyle = k >= rows * cols - cols && fill >= 0.999 ? '#c0603a' : '#b98a4e';
      ctx.fillRect(bx + c * cw + 1.5, by + r * ch + 1.5, cw - 3, ch - 3);
      ctx.strokeStyle = '#5a3a1a';
      ctx.strokeRect(bx + c * cw + 1.5, by + r * ch + 1.5, cw - 3, ch - 3);
    }
    if (c === 0) {
      ctx.fillStyle = '#8a6a3a';
      ctx.fillRect(bx, by + (r + 1) * ch - 1.5, bw, 2);
    }
  }
  if (flash > 0) {
    ctx.fillStyle = `rgba(255,230,120,${0.45 * flash})`;
    ctx.fillRect(x, y, w, h);
  }
  // 札
  ctx.font = `bold ${Math.round(s * 0.34)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const full = fill >= 0.999;
  ctx.fillStyle = full ? '#d23c3c' : '#2b1d10';
  ctx.fillRect(cx - s * 0.5, y - s * 0.32, s, s * 0.34);
  ctx.fillStyle = full ? '#fff' : '#ffd98a';
  ctx.fillText(full ? '満杯' : '倉庫', cx, y - s * 0.15);
  ctx.restore();
}

/**
 * 売り場（横から見た屋台、cx 中心・bottom 地面）: 縞の日よけ・台・天秤・率の札（rate 0〜1）。
 * 率が高いほど札が緑→金に。ring 0〜1 で売った瞬間に鐘が揺れる
 */
export function drawSellCounter(ctx: CanvasRenderingContext2D, cx: number, bottom: number, s: number, rate: number, ring = 0, t = 0): void {
  ctx.save();
  const w = s * 1.3;
  const x = cx - w / 2;
  // 柱
  ctx.fillStyle = '#5a3d22';
  ctx.fillRect(x + s * 0.05, bottom - s * 1.2, s * 0.1, s * 1.2);
  ctx.fillRect(x + w - s * 0.15, bottom - s * 1.2, s * 0.1, s * 1.2);
  // 日よけ（縞）
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = i % 2 ? '#f2efe6' : '#2f8f5b';
    ctx.beginPath();
    ctx.moveTo(x - s * 0.1 + (i * (w + s * 0.2)) / 6, bottom - s * 1.2);
    ctx.lineTo(x - s * 0.1 + ((i + 1) * (w + s * 0.2)) / 6, bottom - s * 1.2);
    ctx.lineTo(x - s * 0.1 + ((i + 1) * (w + s * 0.2)) / 6, bottom - s * 1.0);
    ctx.quadraticCurveTo(x - s * 0.1 + ((i + 0.5) * (w + s * 0.2)) / 6, bottom - s * 0.9, x - s * 0.1 + (i * (w + s * 0.2)) / 6, bottom - s * 1.0);
    ctx.closePath();
    ctx.fill();
  }
  // 台
  ctx.fillStyle = '#8a5a30';
  ctx.fillRect(x, bottom - s * 0.5, w, s * 0.5);
  ctx.fillStyle = '#a8743f';
  ctx.fillRect(x - s * 0.05, bottom - s * 0.55, w + s * 0.1, s * 0.1);
  // 天秤
  const sw = Math.sin(t / 300) * 0.08 + ring * Math.sin(t / 50) * 0.3;
  ctx.strokeStyle = '#d8c070';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, bottom - s * 0.55);
  ctx.lineTo(cx, bottom - s * 0.85);
  ctx.moveTo(cx - s * 0.3 * Math.cos(sw), bottom - s * 0.85 - s * 0.3 * Math.sin(sw));
  ctx.lineTo(cx + s * 0.3 * Math.cos(sw), bottom - s * 0.85 + s * 0.3 * Math.sin(sw));
  ctx.stroke();
  ctx.fillStyle = '#ffd34a';
  ctx.beginPath();
  ctx.arc(cx - s * 0.3 * Math.cos(sw), bottom - s * 0.78 - s * 0.3 * Math.sin(sw), s * 0.08, 0, Math.PI * 2);
  ctx.arc(cx + s * 0.3 * Math.cos(sw), bottom - s * 0.78 + s * 0.3 * Math.sin(sw), s * 0.08, 0, Math.PI * 2);
  ctx.fill();
  // 率の札
  const col = rate >= 0.999 ? '#ffd34a' : rate >= 0.7 ? '#b8e05a' : rate >= 0.5 ? '#7fd08a' : '#7fb8d0';
  ctx.font = `bold ${Math.round(s * 0.36)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const txt = `${Math.round(rate * 100)}%`;
  ctx.fillStyle = 'rgba(10,10,10,0.85)';
  ctx.fillRect(cx - s * 0.42, bottom - s * 0.45, s * 0.84, s * 0.36);
  ctx.fillStyle = col;
  ctx.fillText(txt, cx, bottom - s * 0.27);
  ctx.restore();
  ctx.lineWidth = 1;
}

/**
 * 売り値の帯（HUD）: 「残り 3 日 30% → 2 日 53% → 1 日 77% → 売る日 100%」の 4 つの箱。cur（1〜4）を明るく、過ぎた日は暗く
 */
/**
 * 売り値の帯。range（2027-01-01、073 v0.2.0）を渡すと最後の枠（売る日）を「相場の予報の幅」で描く:
 * 「50〜150%」の字と、幅の縦の帯（下限〜上限）。lo=hi なら当たりの 1 つの値
 */
export function drawRateStrip(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rates: number[], cur: number, t = 0, range?: [number, number]): void {
  ctx.save();
  const n = rates.length;
  const bw = w / n;
  const labels = ['残り3日', '残り2日', '残り1日', '売る日'];
  for (let i = 0; i < n; i++) {
    const bx = x + i * bw;
    const on = i + 1 === cur;
    const past = i + 1 < cur;
    const r = rates[i];
    const col = r >= 0.999 ? '#ffd34a' : r >= 0.7 ? '#b8e05a' : r >= 0.5 ? '#7fd08a' : '#7fb8d0';
    ctx.fillStyle = past ? 'rgba(40,40,46,0.9)' : on ? 'rgba(30,36,30,0.95)' : 'rgba(22,24,30,0.9)';
    ctx.fillRect(bx + 2, y, bw - 4, h);
    // 率の高さの棒
    const rg = i === n - 1 && range && range[1] - range[0] > 1e-6 ? range : null;
    ctx.fillStyle = past ? '#444' : col;
    ctx.globalAlpha = on ? 1 : 0.55;
    if (rg) {
      // 予報の幅: 下限〜上限の帯（薄い）と中心の線
      const yOf = (v: number) => y + h - 4 - (h - 8) * Math.min(1, v * 0.55);
      ctx.fillStyle = 'rgba(255,211,74,0.35)';
      ctx.fillRect(bx + 3, yOf(rg[1]), 7, yOf(rg[0]) - yOf(rg[1]));
      ctx.fillStyle = col;
      ctx.fillRect(bx + 3, yOf((rg[0] + rg[1]) / 2) - 1, 7, 2);
    } else ctx.fillRect(bx + 4, y + h - 4 - (h - 8) * r * 0.55, 5, (h - 8) * r * 0.55);
    ctx.globalAlpha = 1;
    if (on) {
      ctx.strokeStyle = col;
      ctx.lineWidth = 2 + Math.sin(t / 200);
      ctx.strokeRect(bx + 2, y, bw - 4, h);
    }
    ctx.font = `bold ${Math.round(h * 0.42)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = past ? '#777' : col;
    if (rg) {
      ctx.font = `bold ${Math.round(h * 0.34)}px sans-serif`;
      ctx.fillText(`${Math.round(rg[0] * 100)}〜${Math.round(rg[1] * 100)}%`, bx + bw / 2 + 6, y + h * 0.36);
    } else ctx.fillText(`${Math.round(r * 100)}%`, bx + bw / 2 + 5, y + h * 0.36);
    ctx.font = `${Math.round(h * 0.3)}px sans-serif`;
    ctx.fillStyle = past ? '#666' : '#c8ccd4';
    ctx.fillText(labels[i] ?? '', bx + bw / 2 + 5, y + h * 0.76);
    if (i < n - 1) {
      ctx.fillStyle = '#8a8f9a';
      ctx.fillText('›', bx + bw, y + h * 0.4);
    }
  }
  ctx.restore();
  ctx.lineWidth = 1;
}

/** 坑の口の札（櫓の上）: 「深い坑 ★★☆ 深さ 28」と主な鉱石の色の丸。best で金の縁 */
export function drawShaftSign(ctx: CanvasRenderingContext2D, cx: number, y: number, name: string, rich: number, sub: string, gem: string, best = false, scale = 1): void {
  ctx.save();
  // scale（2027-01-01、073 v0.2.0）: 札ごと大きく（スマホで読める字に）。y は札の中心のまま
  if (scale !== 1) {
    ctx.translate(cx, y);
    ctx.scale(scale, scale);
    ctx.translate(-cx, -y);
  }
  ctx.font = 'bold 13px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const stars = '★'.repeat(rich) + '☆'.repeat(Math.max(0, 3 - rich));
  const l1 = `${name} ${stars}`;
  const tw = Math.max(ctx.measureText(l1).width, ctx.measureText(sub).width) + 26;
  ctx.fillStyle = 'rgba(12,12,18,0.86)';
  ctx.fillRect(cx - tw / 2, y - 17, tw, 34);
  ctx.strokeStyle = best ? '#ffd34a' : '#8a8f9a';
  ctx.lineWidth = best ? 2.5 : 1.5;
  ctx.strokeRect(cx - tw / 2, y - 17, tw, 34);
  ctx.fillStyle = gem;
  ctx.beginPath();
  ctx.arc(cx - tw / 2 + 10, y - 7, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = rich >= 3 ? '#ffd34a' : rich === 2 ? '#e8e8e8' : '#a0a0a8';
  ctx.fillText(l1, cx + 6, y - 7);
  ctx.font = '11px sans-serif';
  ctx.fillStyle = '#c8ccd4';
  ctx.fillText(sub, cx + 6, y + 8);
  ctx.restore();
  ctx.lineWidth = 1;
}

/**
 * 2027-01-01（073 v0.3.0）: 幅つきの予報の棒と「ここより上なら届く」の線。domain の中に予報の幅 lo〜hi を塗り、
 * need（届くのに要る値）に縦の線を引く。need ≤ lo なら安全の緑、幅の中なら黄（届かない見込み＝(need−lo)/(hi−lo)）、hi より上なら赤。
 * mark（今日の値など）を渡すと小さな▲。戻り値は届かない見込み（0〜1）
 */
export function drawRangeBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  lo: number,
  hi: number,
  need: number,
  domain: [number, number] = [0.4, 1.6],
  mark?: { v: number; label: string },
): number {
  const [d0, d1] = domain;
  const X = (v: number) => x + ((Math.max(d0, Math.min(d1, v)) - d0) / (d1 - d0)) * w;
  const miss = need <= lo ? 0 : need >= hi ? 1 : (need - lo) / Math.max(1e-6, hi - lo);
  const col = miss <= 0 ? '#5fd27a' : miss >= 1 ? '#ff6b6b' : '#ffd34a';
  ctx.save();
  ctx.fillStyle = '#24212b';
  ctx.fillRect(x, y, w, h);
  // 予報の幅: 届く側（need より上）は安全の色、届かない側は赤み
  const a = X(lo);
  const b = X(hi);
  const n = X(need);
  ctx.fillStyle = 'rgba(255,107,107,0.55)';
  ctx.fillRect(a, y, Math.max(0, Math.min(b, n) - a), h);
  ctx.fillStyle = 'rgba(95,210,122,0.75)';
  ctx.fillRect(Math.max(a, n), y, Math.max(0, b - Math.max(a, n)), h);
  ctx.strokeStyle = '#ffd34a';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(a, y, b - a, h);
  ctx.strokeStyle = '#6a6470';
  ctx.lineWidth = 1;
  ctx.strokeRect(x, y, w, h);
  // 届く相場の線
  if (need > d0 && need < d1) {
    ctx.strokeStyle = col;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(n, y - 4);
    ctx.lineTo(n, y + h + 4);
    ctx.stroke();
  }
  if (mark) {
    const m = X(mark.v);
    ctx.fillStyle = '#9ad8ff';
    ctx.beginPath();
    ctx.moveTo(m, y + h + 1);
    ctx.lineTo(m - 5, y + h + 8);
    ctx.lineTo(m + 5, y + h + 8);
    ctx.closePath();
    ctx.fill();
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(mark.label, m, y + h + 9);
  }
  ctx.restore();
  return miss;
}
