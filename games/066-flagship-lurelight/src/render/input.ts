import type { Action, GameState } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝歩く（向いた先が鉱石・琥珀なら掘る、怪物なら叩く）。L＝足元に灯。G＝足元に採り機（隣に硬い結晶）。H＝角笛（群れを呼ぶ）。
 * 押しっぱなしで掘り続ける。10tps の間に押して離した短いタップも次の tick で1回効かせる。
 * タッチ（移植時に src/render/ に足す）: 左下の十字で歩く・掘る・叩く、右下に大きな「角笛」（今呼ぶと n 体・琥珀 ¥k の字つき）、
 * その上に「灯」「採り機」（結晶の隣にいる時だけ光る）。盤面のマスをタップでそのマスへ向かう（移植時）
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private edge: string[] = [];
  private queued: Action[] = [];

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (!e.repeat && ['l', 'g', 'h'].includes(k)) this.edge.push(k);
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
    const q = this.queued.shift();
    const ed = q ? '' : this.edge.shift();
    let a: Action = { type: 'wait' };
    if (q) a = q;
    else if (ed === 'l') a = { type: 'lamp' };
    else if (ed === 'g') a = { type: 'harv' };
    else if (ed === 'h') a = { type: 'horn' };
    else if ((dx || dy) && s.player.cd <= 0) a = { type: 'move', dx, dy: dx ? 0 : dy };
    else if (dx || dy) return a; // 待ちの間は短いタップを捨てない
    this.tapped.clear();
    return a;
  }
}
