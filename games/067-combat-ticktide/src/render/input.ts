import type { Action, GameState } from '../core/types';

/**
 * キーボード・マウスの入力を 1 tick 分のアクションに変える。
 * WASD＝歩く。矢印キー＝その向きへ撃つ（押している間、斜めも）。マウスの左ボタン＝押している間、カーソルの向きへ撃つ。
 * Space・Shift＝転がる（歩いている向き、止まっていれば撃つ向きの反対へ。0.4 秒無敵・1.5 秒に 1 回）。E＝近くの箱を開ける／転送の環を起動する。
 * 10tps の間に押して離した短いタップ（転がる・E）も次の tick で 1 回効かせる。
 * タッチ（移植時に src/render/ に足す）: 左下の仮想スティックで歩く、右下の仮想スティックを倒した向きへ撃ち続ける（離すと止まる）、
 * 右スティックの上に「転がる」の大きな丸ボタン、箱・環の近くに来るとその上に「開ける ¥n」「起動」のボタンが出る。
 */
export class Input {
  private pressed = new Set<string>();
  private edge = new Set<string>();
  mouseAim: number | null = null;

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (!e.repeat && (k === ' ' || k === 'shift' || k === 'e')) this.edge.add(k === 'shift' ? ' ' : k);
      this.pressed.add(k);
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.pressed.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.pressed.clear());
  }

  push(k: 'dash' | 'use'): void {
    this.edge.add(k === 'dash' ? ' ' : 'e');
  }

  poll(s: GameState): Action {
    void s;
    const d = (k: string) => this.pressed.has(k);
    const mx = (d('d') ? 1 : 0) - (d('a') ? 1 : 0);
    const my = (d('s') ? 1 : 0) - (d('w') ? 1 : 0);
    const ax = (d('arrowright') ? 1 : 0) - (d('arrowleft') ? 1 : 0);
    const ay = (d('arrowdown') ? 1 : 0) - (d('arrowup') ? 1 : 0);
    let aim: number | null = null;
    if (ax || ay) aim = Math.atan2(ay, ax);
    else if (this.mouseAim !== null) aim = this.mouseAim;
    const a: Action = { type: 'play', mx, my, aim, dash: this.edge.has(' '), use: this.edge.has('e') };
    this.edge.clear();
    return a;
  }
}
