import type { Action, UpgradeId } from '../core/types';

const BUY_KEYS: Record<string, UpgradeId> = {
  '1': 'drill',
  '2': 'hp',
  '3': 'brace',
  '4': 'capacity',
  '5': 'winch',
  '6': 'basket',
  '7': 'scaffold',
  '8': 'wedge',
};

/**
 * キーボード入力を1ティック分のアクションに変換する。
 * 操作: WASD/矢印=移動・採掘、1〜8=ショップ購入（地上のみ）、Space/B=送り籠（地下のみ）、H=巻き上げ（地下のみ）、P=足場を据える（地下のみ）
 * 035 v0.2.0: Shiftを押しながらの移動・巻き上げは「走る」（固めた坑道の上なら1tickで2マス）
 * 046: T=樋を据える（雨の帯の坑道、深さ5以上）。2026-12-02 操作感: 次の tick までに押して離した移動キーも1回は効かせる
 * タッチ移植時は src/render/ にタッチ用の同等クラスを足す（仕様書「タッチ操作の想定」参照）
 */
export class Input {
  private pressed = new Set<string>();
  private queued: string[] = [];
  private tapped = new Set<string>();

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (k in BUY_KEYS || k === ' ' || k === 'b' || k === 'h' || k === 'p' || k === 't') {
        this.queued.push(k);
        e.preventDefault();
      }
      this.pressed.add(k);
      this.tapped.add(k);
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.pressed.delete(e.key.toLowerCase()));
  }

  poll(): Action {
    const a = this.pollInner();
    this.tapped.clear();
    return a;
  }
  private pollInner(): Action {
    const single = this.queued.shift();
    if (single) {
      if (BUY_KEYS[single]) return { type: 'buy', item: BUY_KEYS[single] };
      if (single === 'h') return { type: 'hoist', dash: this.pressed.has('shift') };
      if (single === 'p') return { type: 'place' };
      if (single === 't') return { type: 'trough' };
      return { type: 'send' };
    }
    const dash = this.pressed.has('shift');
    const on = (k: string) => this.pressed.has(k) || this.tapped.has(k);
    if (on('w') || on('arrowup')) return { type: 'move', dir: 'up', dash };
    if (on('s') || on('arrowdown')) return { type: 'move', dir: 'down', dash };
    if (on('a') || on('arrowleft')) return { type: 'move', dir: 'left', dash };
    if (on('d') || on('arrowright')) return { type: 'move', dir: 'right', dash };
    return { type: 'wait' };
  }
}
