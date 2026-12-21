import { H, W, type Action } from '../core/types';
import { TOOLS, type Renderer } from './renderer';

/**
 * キーボード → 1tick 分のアクション。10tps の間に押して離したキーも次の tick で1回効かせる（押した瞬間を貯める）。
 * 矢印/WASD＝カーソル、1〜5＝置く物（ベルト・ドリル・倉庫・砲台・手）、R＝ベルトの向きを回す、Space/Enter＝置く・掘る・崩す、
 * Z/X＝銅/鉄を10積む、U＝コア強化、V＝今の便を延期（1回だけ）、F＝踏み壊された線をまとめて直す、Del/Backspace＝撤去（全額返る）、Esc＝手を止める。
 * マウス: マスをクリックで今の道具、ベルトはドラッグで線（なぞった向きに自動で向く）、右クリックで撤去。
 * タッチ（移植時に src/render/ に足す）: マスをタップ＝そこに置く、ベルトは指でなぞる、鉱脈の札をタップ＝そこを手で掘る、
 * ロケットのカードの「積む」をタップ、長押し＝撤去。盤はピンチで拡大。
 */
export class Input {
  private queued: Action[] = [];
  /** そのマスが岩か（main が game から渡す） */
  isRock: (x: number, y: number) => boolean = () => false;
  constructor(private r: Renderer) {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      const c = r.cursor;
      r.cursorT = performance.now();
      const mv = (dx: number, dy: number) => {
        c.x = Math.max(0, Math.min(W - 1, c.x + dx));
        c.y = Math.max(0, Math.min(H - 1, c.y + dy));
      };
      if (k === 'arrowleft' || k === 'a') mv(-1, 0);
      else if (k === 'arrowright' || k === 'd') mv(1, 0);
      else if (k === 'arrowup' || k === 'w') mv(0, -1);
      else if (k === 'arrowdown' || k === 's') mv(0, 1);
      else if (e.code.startsWith('Digit')) {
        const i = Number(e.code.slice(5)) - 1;
        if (i >= 0 && i < TOOLS.length) r.tool = TOOLS[i];
      } else if (k === 'r') r.dir = (r.dir + 1) % 4;
      else if (k === ' ' || k === 'enter') this.apply();
      else if (k === 'z') this.queued.push({ type: 'load', ore: 'cu' });
      else if (k === 'x') this.queued.push({ type: 'load', ore: 'fe' });
      else if (k === 'u') this.queued.push({ type: 'upgrade' });
      else if (k === 'v') this.queued.push({ type: 'delay' });
      else if (k === 'f') this.queued.push({ type: 'fix' });
      else if (k === 'escape') this.queued.push({ type: 'stop' });
      else if (k === 'delete' || k === 'backspace') this.queued.push({ type: 'remove', x: c.x, y: c.y });
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    });
  }

  /** 今の道具をカーソルの所で使う（手: 岩なら崩す、鉱石なら掘る） */
  apply(): void {
    const c = this.r.cursor;
    const rock = this.isRock(c.x, c.y);
    if (this.r.tool === 'hand') this.queued.push(rock ? { type: 'dig', x: c.x, y: c.y } : { type: 'mine', x: c.x, y: c.y });
    else this.queued.push({ type: 'build', kind: this.r.tool, x: c.x, y: c.y, dir: this.r.dir });
  }

  push(a: Action): void {
    this.queued.push(a);
  }

  poll(): Action {
    return this.queued.shift() ?? { type: 'wait' };
  }
}
