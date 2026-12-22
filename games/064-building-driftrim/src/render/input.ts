import type { Action, GameState } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝筏の上を歩く（最後に押した向きが「前」）。F＝フック（半径 3.5 の一番近い漂流物、要る物を優先）。
 * B＝前の海に足場（木 3）。N＝足元を網に（布 2＋木 1）。V＝足元を厚い縁に（木 2＋布 2）。R＝足元か隣の一番傷んだマスを直す。
 * Space＝銛で突く（噛んでいるサメを追い払う／うろつくサメを縁へ呼ぶ）。クリック: 漂流物＝フック、隣の海＝足場、隣の足場＝直す。
 * 10tps の間に押して離した短いタップも次の tick で1回効かせる。
 * タッチ（移植時に src/render/ に足す）: 左下の十字で歩く、漂流物をタップでフック、隣の海をタップで足場、足場を長押しで「網・厚い縁・直す」の輪のメニュー、
 * 右下に大きな「突く」。サメが噛んでいる間は「突く」が赤く光る
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private edge: string[] = [];
  private queued: Action[] = [];
  dir = { dx: 0, dy: -1 };

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (!e.repeat && ['f', 'b', 'n', 'v', 'r', ' '].includes(k)) this.edge.push(k);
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
    if (dx || dy) this.dir = dx ? { dx, dy: 0 } : { dx: 0, dy };
    const p = s.player;
    let a: Action = { type: 'wait' };
    const q = this.queued.shift();
    const ed = q ? '' : this.edge.shift();
    if (q) a = q;
    else if (ed === 'f') a = { type: 'hook', id: bestHook(s) };
    else if (ed === 'b') a = { type: 'build', kind: 'floor', x: p.x + this.dir.dx, y: p.y + this.dir.dy };
    else if (ed === 'n') a = { type: 'build', kind: 'net', x: p.x, y: p.y };
    else if (ed === 'v') a = { type: 'build', kind: 'wall', x: p.x, y: p.y };
    else if (ed === 'r') {
      const hurt = s.tiles.filter((t) => t.hp < t.maxHp && Math.max(Math.abs(t.x - p.x), Math.abs(t.y - p.y)) <= 1).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp);
      if (hurt[0]) a = { type: 'repair', x: hurt[0].x, y: hurt[0].y };
    } else if (ed === ' ') a = { type: 'strike' };
    else if (dx || dy) a = { type: 'move', dx, dy: dx ? 0 : dy };
    this.tapped.clear();
    return a;
  }
}

/** 半径の中で、満杯でない物のうち一番近い漂流物 */
export function bestHook(s: GameState): number | undefined {
  const p = s.player;
  let best: number | undefined;
  let bd = 1e9;
  for (const d of s.debris) {
    if (d.state === 'hooked') continue;
    const full = (d.kind === 'wood' && s.wood >= s.woodCap) || (d.kind === 'cloth' && s.cloth >= s.clothCap);
    const dist = Math.hypot(d.x - p.x, d.y - p.y) + (full ? 10 : 0);
    if (dist < bd) {
      bd = dist;
      best = d.id;
    }
  }
  return best;
}
