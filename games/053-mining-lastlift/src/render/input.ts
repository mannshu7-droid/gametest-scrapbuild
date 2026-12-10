import type { Action, DirName } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝歩く（土・石に向けて押し続けると掘る、鉱石に向けると手で掘る）。
 * Space＝ドリルを置く、B＝ベルトを敷きながら歩く（入/切）、X＝足元の機械を片付ける（全額返る）、U＝巻き上げ機の強化。
 * 10tps の間に押して離した短いタップも次の tick で1回効かせる（1回押しの操作は列に積む）。
 * タッチ（移植時に src/render/ に足す）: 指を置いた所が中心の仮想スティックで歩く／掘る、右下の大ボタン「ドリル」「ベルト」、小ボタン「片付け」「巻き上げ強化」。
 * ベルトは「敷く」を入れたまま指で道をなぞる（なぞった順に向きがつく）
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private queued: Action[] = [];
  /** 今の lay の状態（main.ts が state から入れる） */
  layOn = false;

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (!e.repeat) {
        if (k === ' ') this.queued.push({ type: 'place', kind: 'drill' });
        if (k === 'b') this.queued.push({ type: 'lay', on: !this.layOn });
        if (k === 'x') this.queued.push({ type: 'remove' });
        if (k === 'u') this.queued.push({ type: 'upgrade', what: 'lift' });
        if (k === 'i') this.queued.push({ type: 'upgrade', what: 'belt' });
        if (k === 'o') this.queued.push({ type: 'upgrade', what: 'drill' });
      }
      this.pressed.add(k);
      this.tapped.add(k);
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.pressed.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.pressed.clear());
  }

  poll(): Action {
    const one = this.queued.shift();
    if (one) {
      if (one.type === 'lay') this.layOn = one.on;
      return one;
    }
    const down = (ks: string[]) => ks.some((k) => this.pressed.has(k) || this.tapped.has(k));
    let dir: DirName | null = null;
    if (down(['w', 'arrowup'])) dir = 'up';
    else if (down(['s', 'arrowdown'])) dir = 'down';
    else if (down(['a', 'arrowleft'])) dir = 'left';
    else if (down(['d', 'arrowright'])) dir = 'right';
    this.tapped.clear();
    return dir ? { type: 'move', dir } : { type: 'wait' };
  }
}
