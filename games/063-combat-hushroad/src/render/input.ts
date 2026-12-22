import type { Action, GameState } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝歩く（左右で向きも変わる）。J＝左へ撃つ・L＝右へ撃つ（押している間。歩くキーと一緒なら撃ちながら半分の速さで歩く＝下がりながら撃てる）。
 * Space＝今の向きへ撃つ。K＝押し返し。I＝鳴り玉を投げる（今の向き）。
 * E＝物置を探す（押している間）。H＝キットで手当て。R＝弾込め。10tps の間に押して離した短いタップも次の tick で1回効かせる。
 * タッチ（移植時に src/render/ に足す）: 左下の仮想スティックで歩く、右下に「撃つ（大・押している間）・押し返し・鳴り玉」、
 * 物置の扉の前に来ると「探す」の大きなボタンが出る（押している間）。HP の横のキットの印をタップで手当て。撃つ向きはスティックの左右
 * （離していれば今の向き）。v0.2.0: 撃つボタンは左右 2 つ（◀撃つ・撃つ▶）に分け、スティックと同時に押すと撃ちながら下がれる
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private edge: Action['type'][] = [];

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (!e.repeat) {
        if (k === 'k') this.edge.push('shove');
        if (k === 'i') this.edge.push('throw');
        if (k === 'h') this.edge.push('heal');
        if (k === 'r') this.edge.push('reload');
      }
      this.pressed.add(k);
      this.tapped.add(k);
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.pressed.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.pressed.clear());
  }

  push(t: Action['type']): void {
    this.edge.push(t);
  }

  poll(s: GameState): Action {
    const down = (ks: string[]) => ks.some((k) => this.pressed.has(k) || this.tapped.has(k));
    const dx = (down(['d', 'arrowright']) ? 1 : 0) - (down(['a', 'arrowleft']) ? 1 : 0);
    const dy = (down(['s', 'arrowdown']) ? 1 : 0) - (down(['w', 'arrowup']) ? 1 : 0);
    let a: Action = { type: 'wait' };
    const ed = this.edge.shift();
    if (ed === 'shove' || ed === 'throw') a = { type: ed, face: s.player.face };
    else if (ed === 'heal' || ed === 'reload') a = { type: ed };
    else if (down(['j'])) a = { type: 'fire', face: -1, dx, dy };
    else if (down(['l'])) a = { type: 'fire', face: 1, dx, dy };
    else if (down([' '])) a = { type: 'fire', face: s.player.face, dx, dy };
    else if (down(['e'])) a = { type: 'search' };
    else if (dx || dy) a = { type: 'move', dx, dy };
    else if (s.player.healT > 0) a = { type: 'heal' };
    this.tapped.clear();
    return a;
  }
}
