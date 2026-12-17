import type { Action, GameState } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝8方向に歩く。J・Space＝斬る（向いている方、マウスがあればマウスの方）。K・Shift＝ダッシュ（歩いている方）。
 * L・E＝投げ。1〜3＝3択を取る。10tps の間に押して離した短いタップも次の tick で1回効かせる（斬り・ダッシュは押した瞬間を貯める）。
 * タッチ（移植時に src/render/ に足す）: 左下の仮想スティックで歩く、右下に「斬る（大）・ダッシュ・投げ」の3つのボタン。
 * 3択はカードをタップ、扉は扉をタップすると自動で歩いて入る。斬る・投げは一番近い敵へ向きを合わせる（スティックを倒していればその向き）
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private queued: Action[] = [];
  private edge: ('attack' | 'dash' | 'cast')[] = [];
  aim: { x: number; y: number } | null = null;

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (!e.repeat) {
        if (k === 'j' || k === ' ') this.edge.push('attack');
        if (k === 'k' || k === 'shift') this.edge.push('dash');
        if (k === 'l' || k === 'e') this.edge.push('cast');
        const d = e.code.startsWith('Digit') ? Number(e.code.slice(5)) : NaN;
        if (d >= 1 && d <= 3) this.queued.push({ type: 'pick', i: d - 1 });
      }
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
    let a: Action = { type: 'wait' };
    const q = this.queued.shift();
    const ed = this.edge.shift();
    const p = s.player;
    const aimDir = () => (this.aim ? { x: this.aim.x - p.x, y: this.aim.y - p.y } : dx || dy ? { x: dx, y: dy } : { x: p.fx, y: p.fy });
    if (q) a = q;
    else if (ed === 'attack') {
      const d = aimDir();
      a = { type: 'attack', dx: d.x, dy: d.y };
    } else if (ed === 'dash') a = { type: 'dash', dx: dx || dy ? dx : p.fx, dy: dx || dy ? dy : p.fy };
    else if (ed === 'cast') {
      const d = aimDir();
      a = { type: 'cast', dx: d.x, dy: d.y };
    } else if (dx || dy) a = { type: 'move', dx, dy };
    this.tapped.clear();
    return a;
  }
}
