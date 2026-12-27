import { H, W, type Action, type GameState, type Kind } from '../core/types';
import type { UiState, Overlay } from './renderer';

/**
 * キーボード・マウスの入力を 1 tick 分のアクションに変える（1 tick に 1 つ。押した物は列に積んで次の tick から順に効かせる）。
 * 矢印キー・WASD＝カーソルを動かす（マウスを乗せても動く）。1〜6＝置く設備、7＝管、8＝換気口、X＝外す。Space・クリック＝カーソルのマスに置く／外す
 * （管はドラッグで続けて引ける）。+／−＝カーソルの設備の優先度、0＝止める／戻す。Y／N＝入りたい人を受け入れる／断る。G＝湧き水を掘り下げる。Tab＝重ね表示（酸素・CO2・温度）。
 * タッチ（移植時に src/render/ に足す）: 下の帯の道具をタップして選び、盤面のマスをタップで置く・指でなぞって管を引く。設備を長押しで優先度の輪（0〜9）。
 * 入りたい人のカードに大きな「受け入れる／断る」。重ね表示は右上のボタン。
 */
export class Input {
  private q: Action[] = [];
  constructor(private ui: UiState) {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      const u = this.ui;
      const mv = (dx: number, dy: number) => {
        u.cx = Math.max(1, Math.min(W - 2, u.cx + dx));
        u.cy = Math.max(1, Math.min(H - 2, u.cy + dy));
      };
      if (k === 'arrowleft' || k === 'a') mv(-1, 0);
      else if (k === 'arrowright' || k === 'd') mv(1, 0);
      else if (k === 'arrowup' || k === 'w') mv(0, -1);
      else if (k === 'arrowdown' || k === 's') mv(0, 1);
      else if ('123456'.includes(k) && k.length === 1) u.tool = (['o2', 'gen', 'farm', 'cool', 'puri', 'scrub'] as Kind[])[Number(k) - 1];
      else if (k === '7') u.tool = 'pipe';
      else if (k === '8') u.tool = 'vent';
      else if (k === 'x') u.tool = 'remove';
      else if (k === ' ' || k === 'enter') this.place();
      else if (k === '+' || k === '=' || k === ';') this.prioDelta(1);
      else if (k === '-') this.prioDelta(-1);
      else if (k === '0') this.prioToggle();
      else if (k === 'y') this.q.push({ type: 'accept' });
      else if (k === 'n') this.q.push({ type: 'decline' });
      else if (k === 'g') this.q.push({ type: 'deepen' });
      else if (k === 'tab') {
        const order: Overlay[] = ['mix', 'o2', 'co2', 'heat'];
        u.overlay = order[(order.indexOf(u.overlay) + 1) % order.length];
      } else return;
      e.preventDefault();
    });
  }

  private state: GameState | null = null;
  setState(s: GameState): void {
    this.state = s;
  }

  place(): void {
    const u = this.ui;
    if (u.tool === 'pipe') this.q.push({ type: 'pipe', x: u.cx, y: u.cy });
    else if (u.tool === 'remove') this.q.push({ type: 'remove', x: u.cx, y: u.cy });
    else if (u.tool !== 'spring') this.q.push({ type: 'build', kind: u.tool, x: u.cx, y: u.cy });
  }

  private prioDelta(d: number): void {
    const b = this.state?.buildings.find((q) => q.x === this.ui.cx && q.y === this.ui.cy);
    if (b) this.q.push({ type: 'prio', x: b.x, y: b.y, p: b.prio + d });
  }

  private prioToggle(): void {
    const b = this.state?.buildings.find((q) => q.x === this.ui.cx && q.y === this.ui.cy);
    if (b) this.q.push({ type: 'prio', x: b.x, y: b.y, p: b.prio === 0 ? 5 : 0 });
  }

  poll(): Action {
    return this.q.shift() ?? { type: 'wait' };
  }
}
