import type { Action, GameState } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * 074: 1〜4＝北・東・南・西の割れ目に罠を 1 つ（どこからでも、昼だけ。値段は朝 ¥6・昼 ¥8・夕 ¥9）。
 * WASD/矢印＝歩く・掘る・叩く（壁や虫に向かって押すと 1 打、押しっぱなしで打ち続ける）。F＝拠点の隣で鍛える。B＝拠点の隣で火薬の実を練る（v0.2.0）。O＝足元に出張所。Q＝ここで終える。
 * 10tps の間に押して離した短いタップも次の tick で1回効かせる。
 * タッチ（移植時に src/render/ に足す）: 左下の十字で歩く・掘る（押しっぱなしで打ち続ける）。右下に大きな「鍛える」（拠点の隣で光る）と
 * 「出張所」（置ける所で光る）。盤面のマスをタップするとそのマスへ向かう（隣なら 1 歩か 1 打）
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private edge: string[] = [];
  private queued: Action[] = [];

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (!e.repeat && ['f', 'o', 'q', 'b', '1', '2', '3', '4'].includes(k)) this.edge.push(k);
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
    const ed = this.edge.shift();
    if (ed === 'f') return { type: 'forge' };
    if (ed === 'o') return { type: 'outpost' };
    if (ed === 'b') return { type: 'brew' };
    if (ed === 'q') return { type: 'finish' };
    if (ed && '1234'.includes(ed)) return { type: 'trap', dir: Number(ed) - 1 };
    if (s.player.cd > 0) return { type: 'wait' }; // 待ちの間は短いタップを捨てない
    const q = this.queued.shift();
    if (q) return q;
    this.tapped.clear();
    if (dx || dy) return { type: 'move', dx, dy: dx ? 0 : dy };
    return { type: 'wait' };
  }
}
