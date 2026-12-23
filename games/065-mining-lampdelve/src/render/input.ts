import type { Action, GameState } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝歩く・掘る（壁に向かって押すと掘る、虫がいれば叩く）。L＝足元に照明。F＝向いている隣を土で塞ぐ。
 * Space＝照明弾。G＝足元に掘り機（隣に硬い結晶がある時）。
 * 押しっぱなしで掘り続ける。10tps の間に押して離した短いタップも次の tick で1回効かせる。
 * タッチ（移植時に src/render/ に足す）: 左下の十字で歩く・掘る（押しっぱなしで掘り続ける）、右下に大きな「照明」「照明弾」、
 * その上に「塞ぐ」（向いている隣）と「掘り機」（結晶の隣にいる時だけ光る）。盤面のマスを長押しでそのマスへ向かう（移植時）
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private edge: string[] = [];
  private queued: Action[] = [];
  dir = { dx: 1, dy: 0 };

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (!e.repeat && ['l', 'f', 'g', ' '].includes(k)) this.edge.push(k);
      this.pressed.add(k);
      this.tapped.add(k);
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.pressed.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.pressed.clear());
  }

  push(a: Action): void {
    this.queued.push(a);
  }

  poll(s: GameState): Action {
    const down = (ks: string[]) => ks.some((k) => this.pressed.has(k) || this.tapped.has(k));
    const dx = (down(['d', 'arrowright']) ? 1 : 0) - (down(['a', 'arrowleft']) ? 1 : 0);
    const dy = (down(['s', 'arrowdown']) ? 1 : 0) - (down(['w', 'arrowup']) ? 1 : 0);
    if (dx || dy) this.dir = dx ? { dx, dy: 0 } : { dx: 0, dy };
    let a: Action = { type: 'wait' };
    const q = this.queued.shift();
    const ed = q ? '' : this.edge.shift();
    if (q) a = q;
    else if (ed === 'l') a = { type: 'lamp' };
    else if (ed === 'f') a = { type: 'fill', dx: this.dir.dx, dy: this.dir.dy };
    else if (ed === 'g') a = { type: 'drill' };
    else if (ed === ' ') a = { type: 'flare' };
    else if ((dx || dy) && s.player.cd <= 0) a = { type: 'move', dx, dy: dx ? 0 : dy };
    else if ((dx || dy) && s.player.cd > 0) {
      // 待ちの間は短いタップを捨てない
      return a;
    }
    this.tapped.clear();
    return a;
  }
}
