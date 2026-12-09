import type { Action } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝8方向に歩く（同時押しで斜め）。攻撃は自動。レベルアップ中は 1〜6 で選ぶ・X で見送り。
 * 10tps の間に押して離した短いタップも次の tick で1回効かせる。
 * タッチ（移植時に src/render/ に足す）: 画面のどこでも指を置いた所が仮想スティックの中心（ドラッグで歩く、離すと止まる＝近い敵を向く）、
 * レベルアップのカードはタップで選ぶ（main.ts のクリックと同じ）
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private queued: string[] = [];

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (!e.repeat && ['1', '2', '3', '4', '5', '6', 'x'].includes(k)) this.queued.push(k);
      this.pressed.add(k);
      this.tapped.add(k);
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.pressed.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.pressed.clear());
  }

  /** クリック・タップで選んだカード（main.ts から） */
  pushPick(index: number): void {
    this.queued.push(index < 0 ? 'x' : String(index + 1));
  }

  poll(choosing: boolean): Action {
    const down = (ks: string[]) => ks.some((k) => this.pressed.has(k) || this.tapped.has(k));
    let a: Action = { type: 'wait' };
    if (choosing) {
      const one = this.queued.shift();
      if (one) a = { type: 'pick', index: one === 'x' ? -1 : Number(one) - 1 };
    } else {
      this.queued = [];
      const dx = (down(['d', 'arrowright']) ? 1 : 0) - (down(['a', 'arrowleft']) ? 1 : 0);
      const dy = (down(['s', 'arrowdown']) ? 1 : 0) - (down(['w', 'arrowup']) ? 1 : 0);
      if (dx || dy) a = { type: 'move', dx: dx as -1 | 0 | 1, dy: dy as -1 | 0 | 1 };
    }
    this.tapped.clear();
    return a;
  }
}
