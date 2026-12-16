import { T, DX, DY, FACES, type Action, type Dir, type Face, type GameState } from '../core/types';

/** 袋の中で「値段÷重さ」が一番低い物の番号（捨てるボタン用） */
export function cheapestSlot(s: GameState): number {
  let best = -1;
  let bd = Infinity;
  s.player.bag.forEach((b, i) => {
    const d = b.v / b.w;
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝泳ぐ（岩に向かうとそのまま掘る＝ぶつかって叩く）、Space/E＝向いている岩を叩く、X＝袋の一番安い物（値段÷重さ）を捨てる。
 * 10tps の間に押して離した短いタップも次の tick で1回効かせる。
 * タッチ（移植時に src/render/ に足す）: 左下の仮想スティックで泳ぐ（岩にぶつかると掘る）、右下の大ボタン「捨てる（一番安い物）」、
 * 袋の欄の鉱石をタップでその1つを捨てる。
 * 小屋の中（058）: ←/A 西に重ねる・→/D 東に重ねる・↑/W 屋根に重ねる・R 直す（風上、無ければ一番傷んだ面）・↓/S 潜る。
 * タッチは下の5つの大ボタン（西・屋根・東・直す・潜る）と、小屋の面を直接タップ。野営は強化のカードをタップ
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private order: string[] = [];
  private queued: Action[] = [];

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      this.pressed.add(k);
      this.tapped.add(k);
      this.order = this.order.filter((q) => q !== k);
      this.order.push(k);
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.pressed.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.pressed.clear());
  }

  push(a: Action): void {
    this.queued.push(a);
  }

  poll(s: GameState): Action {
    const on = (k: string) => this.pressed.has(k) || this.tapped.has(k);
    const q = this.queued.shift();
    let a: Action = { type: 'wait' };
    const p = s.player;
    if (q) a = q;
    else if (p.cd > 0) a = { type: 'wait' };
    else if (s.phase === 'base') a = this.baseAction(s, on);
    else if (this.tapped.has('x')) {
      const i = cheapestSlot(s);
      if (i >= 0) a = { type: 'drop', slot: i };
    } else if (on(' ') || on('e')) a = { type: 'dig', dir: p.face };
    else {
      const keys: [string[], Dir][] = [
        [['w', 'arrowup'], 0],
        [['d', 'arrowright'], 1],
        [['s', 'arrowdown'], 2],
        [['a', 'arrowleft'], 3],
      ];
      let dir: Dir | -1 = -1;
      for (let i = this.order.length - 1; i >= 0 && dir < 0; i--) {
        const k = this.order[i];
        if (!on(k)) continue;
        for (const [ks, d] of keys) if (ks.includes(k)) dir = d;
      }
      if (dir !== -1) {
        const dd: Dir = dir;
        const nx = p.x + DX[dd];
        const ny = p.y + DY[dd];
        const kind = nx >= 0 && ny >= 0 && nx < s.W && ny < s.H ? s.tiles[ny * s.W + nx] : T.BEDROCK;
        a = kind !== T.WATER && kind !== T.BEDROCK ? { type: 'dig', dir: dd } : { type: 'move', dir: dd };
      }
    }
    // cd 中は押しっぱなしのキーを残す（短いタップだけ消す）。小屋の中は押しっぱなしで重ね続けない（タップ1回＝1枚）
    if (s.phase === 'base' && a.type !== 'wait') for (const k of ['a', 'd', 'w', 'arrowleft', 'arrowright', 'arrowup', 'r']) this.pressed.delete(k);
    if (a.type !== 'wait' || p.cd <= 0) this.tapped.clear();
    return a;
  }

  private baseAction(s: GameState, on: (k: string) => boolean): Action {
    if (on('a') || on('arrowleft')) return { type: 'build', face: 'W' };
    if (on('d') || on('arrowright')) return { type: 'build', face: 'E' };
    if (on('w') || on('arrowup')) return { type: 'build', face: 'R' };
    if (on('r')) return { type: 'repair', face: repairFace(s) };
    if (on('s') || on('arrowdown')) return { type: 'move', dir: 2 };
    return { type: 'wait' };
  }
}

/** 直す面: 嵐の風上（回る前触れが出ていれば回る先も見て傷んだ方）、無ければ一番傷んだ面 */
export function repairFace(s: GameState): Face {
  const h = s.hut;
  const dmg = (f: Face) => (h[f].length ? h.maxHp - h[f][h[f].length - 1] : -1);
  if (s.storm.phase === 'storm' && s.storm.dir) {
    const f = s.storm.dir as Face;
    const v = s.storm.veerWarned && !s.storm.veered ? (s.storm.veerTo as Face) : null;
    if (v && dmg(v) > dmg(f)) return v;
    return f;
  }
  let best: Face = 'W';
  for (const f of FACES) if (dmg(f) > dmg(best)) best = f;
  return best;
}
