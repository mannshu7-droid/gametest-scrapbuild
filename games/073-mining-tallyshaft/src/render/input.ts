import type { Action, GameState } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝歩く・掘る（岩に向かって押すと 1 打、押しっぱなしで打ち続ける）。
 * 1〜4＝売り場の前（または売る日）で銅・銀・金・宝石を 1 つ売る／店では品を買う。R＝袋の残りが棚に入るまで安い物を売って空ける。T＝ノルマまで売る。G＝全部売る。
 * Enter／スペース＝地上で今日を終える・売る日を締める・店を出る。
 * 10tps の間に押して離した短いタップも次の tick で1回効かせる。
 * タッチ（移植時に src/render/ に足す）: 左下の十字で歩く・掘る（押しっぱなしで打ち続ける）。売り場の前・売る日は右下に
 * 4 つの鉱石のボタン（数と今の売り値）と「袋の分を空ける」「ノルマまで売る」。店はカードをタップで買う。盤面のマスをタップでその向きへ 1 歩か 1 打
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private edge: string[] = [];
  private queued: Action[] = [];

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (!e.repeat && ['1', '2', '3', '4', '5', 'r', 't', 'g', 'enter', ' '].includes(k)) this.edge.push(k);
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
    const ed = this.edge.shift();
    if (ed) {
      if (ed === 'enter' || ed === ' ') return { type: 'done' };
      if (ed === 't') return { type: 'sellTo' };
      if (ed === 'r') return { type: 'sellRoom' };
      if (ed === 'g') return { type: 'sellAll' };
      const n = Number(ed);
      if (s.phase === 'shop') return { type: 'buy', i: n - 1 };
      if (n >= 1 && n <= 4) return { type: 'sell', kind: n };
    }
    const q = this.queued.shift();
    if (q) return q;
    if (s.phase !== 'mine') return { type: 'wait' };
    const down = (ks: string[]) => ks.some((k) => this.pressed.has(k) || this.tapped.has(k));
    const dx = (down(['d', 'arrowright']) ? 1 : 0) - (down(['a', 'arrowleft']) ? 1 : 0);
    const dy = (down(['s', 'arrowdown']) ? 1 : 0) - (down(['w', 'arrowup']) ? 1 : 0);
    if (s.player.cd > 0) return { type: 'wait' }; // 待ちの間は短いタップを捨てない
    this.tapped.clear();
    if (dx || dy) return { type: 'move', dx, dy: dx ? 0 : dy };
    return { type: 'wait' };
  }
}
