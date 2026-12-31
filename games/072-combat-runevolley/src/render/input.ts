import type { Action, GameState } from '../core/types';

/**
 * キーボード・マウスの入力を 1 tick 分のアクションに変える（押した物は列に積み、次の tick から 1 つずつ効かせる＝短いタップを落とさない）。
 * 戦い: 1〜8 = 札を選ぶ／外す、Enter・Space = 撃つ、X = 捨てる、←→ = 狙う敵を変える。
 * 店: 1〜3 = 部品を買う、4 = 鍛えを買う、F = 引き直す、Enter = 次の波へ、Shift+Q〜T = その枠の部品を売る。
 * いつでも: Q W E R T = その枠の部品を 1 つ左へ（左から順に効く）。v0.3.0: , . = 選んでいる部品を左へ／右へ。
 */
export class Input {
  private q: Action[] = [];
  private state: GameState | null = null;
  /** 選んでいる部品の枠（描画が白い枠を出す） */
  selPart = -1;

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      const s = this.state;
      if (!s) return;
      const slotKey = 'qwert'.indexOf(k);
      // v0.3.0: 選んでいる部品を , で左へ・. で右へ（戦いでも店でも）
      if ((k === ',' || k === '.') && s.phase !== 'over' && this.selPart >= 0) {
        if (k === ',' && this.selPart >= 1) this.moveLeft(this.selPart);
        else if (k === '.' && this.selPart < s.parts.length - 1) {
          this.q.push({ type: 'moveRight', i: this.selPart });
          this.selPart++;
        }
        e.preventDefault();
        return;
      }
      if (s.phase === 'battle') {
        if (k.length === 1 && k >= '1' && k <= '8') this.q.push({ type: 'toggle', i: Number(k) - 1 });
        else if (k === 'enter' || k === ' ') this.q.push({ type: 'cast' });
        else if (k === 'x') this.q.push({ type: 'discard' });
        else if (k === 'arrowleft' || k === 'arrowright') this.aimStep(k === 'arrowleft' ? -1 : 1);
        else if (slotKey >= 0) this.moveLeft(slotKey);
        else return;
      } else if (s.phase === 'shop') {
        if (k >= '1' && k <= '5' && k.length === 1) this.q.push({ type: 'buy', i: Number(k) - 1 });
        else if (k === 'b') this.q.push({ type: 'boost' });
        else if (k === 'f') this.q.push({ type: 'reroll' });
        else if (k === 'enter') this.q.push({ type: 'leave' });
        else if (slotKey >= 0 && e.shiftKey) this.q.push({ type: 'sell', i: slotKey });
        else if (slotKey >= 0) this.moveLeft(slotKey);
        else return;
      } else return;
      e.preventDefault();
    });
  }

  setState(s: GameState): void {
    this.state = s;
  }

  push(a: Action): void {
    this.q.push(a);
  }

  moveLeft(i: number): void {
    this.q.push({ type: 'moveLeft', i });
    this.selPart = Math.max(0, i - 1);
  }

  private aimStep(d: number): void {
    const s = this.state!;
    const n = s.enemies.length;
    for (let k = 1; k <= n; k++) {
      const i = (s.aim + d * k + n * 5) % n;
      if (s.enemies[i].hp > 0) {
        this.q.push({ type: 'aim', i });
        return;
      }
    }
  }

  poll(): Action {
    return this.q.shift() ?? { type: 'wait' };
  }
}
