import type { Action, GameState } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝8方向に歩く（銃は自動）。1〜4＝その枠の支援を前（向いている方の4.5マス先）へ投げる、Shift＋1〜4＝足元へ。
 * 枠をクリックしてから地面をクリック＝そこへ投げる（main.ts）。10tps の間に押して離した短いタップも次の tick で1回効かせる。
 * タッチ（移植時に src/render/ に足す）: 左下の仮想スティックで歩く、右下の4つの枠ボタンを押すと前へ投げる。
 * 枠ボタンを長押し→地図をなぞって離すと、その場所へ投げる（ビーコンを投げる手つき）
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private queued: Action[] = [];
  private callKeys: { slot: number; feet: boolean }[] = [];

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      const code = e.code;
      const digit = code.startsWith('Digit') ? Number(code.slice(5)) : NaN;
      if (!e.repeat && digit >= 1 && digit <= 4) this.callKeys.push({ slot: digit - 1, feet: e.shiftKey });
      this.pressed.add(k);
      this.tapped.add(k);
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.pressed.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.pressed.clear());
  }

  /** クリック・タップ・持ち込みの決定で作ったアクション（main.ts から） */
  push(a: Action): void {
    this.queued.push(a);
  }

  poll(s: GameState): Action {
    const down = (ks: string[]) => ks.some((k) => this.pressed.has(k) || this.tapped.has(k));
    let a: Action = { type: 'wait' };
    const q = this.queued.shift();
    const ck = this.callKeys.shift();
    if (q) a = q;
    else if (ck && s.phase === 'mission') {
      const p = s.player;
      const d = ck.feet ? 0.2 : 4.5;
      a = { type: 'call', slot: ck.slot, x: p.x + p.fx * d, y: p.y + p.fy * d };
    } else {
      const dx = (down(['d', 'arrowright']) ? 1 : 0) - (down(['a', 'arrowleft']) ? 1 : 0);
      const dy = (down(['s', 'arrowdown']) ? 1 : 0) - (down(['w', 'arrowup']) ? 1 : 0);
      if (dx || dy) a = { type: 'move', dx: dx as -1 | 0 | 1, dy: dy as -1 | 0 | 1 };
    }
    this.tapped.clear();
    return a;
  }
}
