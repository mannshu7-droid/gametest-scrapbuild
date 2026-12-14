import { T, DX, DY, type Action, type Dir, type GameState } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝歩く（木・岩・結晶に向かって歩くとそのまま作業＝ぶつかって取る）、Space/E＝向いているマスで作業、
 * B＝木の壁を前に建てる、V＝石の壁を前に建てる、R＝前の壁を直す、X＝前の壁を壊す。
 * 10tps の間に押して離した短いタップも次の tick で1回効かせる。
 * タッチ（移植時に src/render/ に足す）: 左下の仮想スティックで歩く（ぶつかると作業）、右下の大ボタン「木の壁」「石の壁」「直す」と小ボタン「壊す」。
 * 地面のマスを長押し→なぞると、その線に沿って壁を続けて置く（材料があるだけ）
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
    const face = p.face;
    if (q) a = q;
    else if (on('b')) a = { type: 'build', dir: face, mat: 1 };
    else if (on('v')) a = { type: 'build', dir: face, mat: 2 };
    else if (on('r')) a = { type: 'repair', dir: face };
    else if (on('x')) a = { type: 'dismantle', dir: face };
    else if (on(' ') || on('e')) a = { type: 'work', dir: face };
    else {
      const keys: [string[], Dir][] = [
        [['w', 'arrowup'], 0],
        [['d', 'arrowright'], 1],
        [['s', 'arrowdown'], 2],
        [['a', 'arrowleft'], 3],
      ];
      // 最後に押したキーを優先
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
        const kind = nx >= 0 && ny >= 0 && nx < s.W && ny < s.H ? s.kind[ny * s.W + nx] : -1;
        a = kind === T.TREE || kind === T.ROCK || kind === T.CRYSTAL ? { type: 'work', dir: dd } : { type: 'move', dir: dd };
      }
    }
    this.tapped.clear();
    return a;
  }
}
