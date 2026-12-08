import type { Action, Dir } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝歩く（向きも変わる）、J（または Space）＝掘る、K（または E）＝積む／直す／埋め戻す、1＝トゲ、2＝樽、3＝油壺（堀の上、v0.3.0）。
 * 作業は向いているマス（足元の前の1マス）にする。J/K を押したまま歩くと、離れたマスに掘る／積む（1列まとめて）。Shift＋矢印で向きだけ変える。
 * 10tps の間に押して離した短いタップも次の tick で1回効かせる。
 * タッチ（移植時に src/render/ に足す）: 左下の仮想スティック＝歩く、隣のマスをタップ＝そのマスを向く、
 * 右下の大ボタン「掘る」「積む」と小ボタン「トゲ」「樽」「油壺」（使えない時は灰色で理由を出す）。大ボタンを押したままスティックを倒すと1列
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private queued: string[] = [];
  private shift = false;
  onPress: ((k: string) => void) | null = null;

  constructor() {
    window.addEventListener('keydown', (e) => {
      this.shift = e.shiftKey;
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if ([' ', 'j', 'k', 'e', '1', '2', '3'].includes(k)) {
        this.queued.push(k);
        e.preventDefault();
        this.onPress?.(k);
      }
      this.pressed.add(k);
      this.tapped.add(k);
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => {
      this.shift = e.shiftKey;
      this.pressed.delete(e.key.toLowerCase());
    });
  }

  /** 掘る／積むのキーを押したままか（範囲の作業の影の列を出すため、v0.3.0） */
  heldWork(): 'dig' | 'build' | null {
    const h = (ks: string[]) => ks.some((k) => this.pressed.has(k));
    return h(['j', ' ']) ? 'dig' : h(['k', 'e']) ? 'build' : null;
  }

  poll(): Action {
    const down = (k: string) => this.pressed.has(k) || this.tapped.has(k);
    const a = this.inner(down);
    this.tapped.clear();
    return a;
  }

  private inner(down: (k: string) => boolean): Action {
    const one = this.queued.shift();
    if (one === ' ' || one === 'j') return { type: 'dig' };
    if (one === 'k' || one === 'e') return { type: 'build' };
    if (one === '1') return { type: 'trap', kind: 'spike' };
    if (one === '2') return { type: 'trap', kind: 'barrel' };
    if (one === '3') return { type: 'trap', kind: 'oil' };
    const dirs: [string[], Dir][] = [
      [['w', 'arrowup'], 'up'],
      [['s', 'arrowdown'], 'down'],
      [['a', 'arrowleft'], 'left'],
      [['d', 'arrowright'], 'right'],
    ];
    // 掘る／積むのキーを押したまま歩く＝離れたマスに作業（範囲の作業、v0.2.0）
    const held = (ks: string[]) => ks.some((k) => this.pressed.has(k));
    const work = held(['j', ' ']) ? 'dig' : held(['k', 'e']) ? 'build' : undefined;
    for (const [ks, d] of dirs) if (ks.some(down)) return this.shift ? { type: 'face', dir: d } : work ? { type: 'move', dir: d, work } : { type: 'move', dir: d };
    return { type: 'wait' };
  }
}
