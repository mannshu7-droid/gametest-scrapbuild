import type { Action, Dir } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝歩く、Space（または J）＝薙ぎ払い、F（または E）＝立っている門に柵を1枚足す。
 * 10tps の間に押して離した短いタップも次の tick で1回効かせる。
 * タッチ（移植時に src/render/ に足す）: 左下の仮想スティック＝歩く、右下の大ボタン＝斬る、門のそばで光る「柵」ボタン＝柵を足す
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private queued: string[] = [];
  /** 押した瞬間に絵を反応させる（斬るの振り） */
  onPress: ((k: string) => void) | null = null;

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if ([' ', 'j', 'f', 'e'].includes(k)) {
        this.queued.push(k);
        e.preventDefault();
        this.onPress?.(k);
      }
      this.pressed.add(k);
      this.tapped.add(k);
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.pressed.delete(e.key.toLowerCase()));
  }

  poll(): Action {
    const down = (k: string) => this.pressed.has(k) || this.tapped.has(k);
    const a = this.inner(down);
    this.tapped.clear();
    return a;
  }

  private inner(down: (k: string) => boolean): Action {
    const one = this.queued.shift();
    if (one === ' ' || one === 'j') return { type: 'attack' };
    if (one === 'f' || one === 'e') return { type: 'build' };
    // 押しっぱなしの斬る
    if (down(' ') || down('j')) return { type: 'attack' };
    const dirs: [string[], Dir][] = [
      [['w', 'arrowup'], 'up'],
      [['s', 'arrowdown'], 'down'],
      [['a', 'arrowleft'], 'left'],
      [['d', 'arrowright'], 'right'],
    ];
    for (const [ks, d] of dirs) if (ks.some(down)) return { type: 'move', dir: d };
    return { type: 'wait' };
  }
}
