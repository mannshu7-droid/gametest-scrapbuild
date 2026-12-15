import { T, DX, DY, type Action, type Dir, type GameState } from '../core/types';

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
 * 袋の欄の鉱石をタップでその1つを捨てる。船の上は強化のカードをタップ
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
    // cd 中は押しっぱなしのキーを残す（短いタップだけ消す）
    if (a.type !== 'wait' || p.cd <= 0) this.tapped.clear();
    return a;
  }
}
