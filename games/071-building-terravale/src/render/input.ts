import { KINDS, type Action, type GameState, type Kind } from '../core/types';

/**
 * キーボード・マウスの入力を 1 tick 分のアクションに変える（押した物は列に積み、次の tick から 1 つずつ効かせる＝短いタップを落とさない）。
 * ←→・A/D = 作業者を歩かせる、1〜8 = 作業者のいる置き場に建てる（同じ種類なら型上げ、別の種類なら同じ型で入れ替え）、U = 今の物の型上げ、B = 今の物の種類をまとめて型上げ、X = 外す。
 * マウス・タッチ: 谷の置き場をタップ = そこまで歩く、下の帯のボタンをタップ = 建てる（歩いている途中なら着いてから建てる）。
 */
export class Input {
  private q: Action[] = [];
  /** 歩いている途中に押した「建てる」は、着いてから効かせる */
  private pending: Kind | null = null;
  private state: GameState | null = null;

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (k === 'arrowleft' || k === 'a') this.q.push({ type: 'move', dir: 'left' });
      else if (k === 'arrowright' || k === 'd') this.q.push({ type: 'move', dir: 'right' });
      else if (k.length === 1 && k >= '1' && k <= '8') this.build(KINDS[Number(k) - 1]);
      else if (k === 'u') this.upgrade();
      else if (k === 'x') this.q.push({ type: 'scrap' });
      else if (k === 'b') this.bulk();
      else return;
      e.preventDefault();
    });
  }

  setState(s: GameState): void {
    this.state = s;
  }

  goto(slot: number): void {
    this.q.push({ type: 'goto', slot });
  }

  build(kind: Kind): void {
    const s = this.state;
    if (s && (s.builder.target !== s.builder.x || s.builder.busy > 0)) this.pending = kind;
    else this.q.push({ type: 'build', kind });
  }

  upgrade(): void {
    const s = this.state;
    const b = s?.slots[s.builder.x].b;
    if (b) this.build(b.kind);
  }

  /** B = 今の置き場の種類をまとめて型上げ（歩かない） */
  bulk(): void {
    const s = this.state;
    const b = s?.slots[s.builder.x].b;
    if (b) this.q.push({ type: 'bulk', kind: b.kind });
  }

  poll(): Action {
    const s = this.state;
    if (this.pending && s && s.builder.target === s.builder.x && s.builder.busy === 0) {
      const k = this.pending;
      this.pending = null;
      return { type: 'build', kind: k };
    }
    return this.q.shift() ?? { type: 'wait' };
  }
}
