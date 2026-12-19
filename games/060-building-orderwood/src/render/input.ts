import { GS, H, W, type Action } from '../core/types';
import { TOOLS, roadLine, type Renderer } from './renderer';

/**
 * キーボード → 1tick 分のアクション。10tps の間に押して離したキーも次の tick で1回効かせる（押した瞬間を貯める）。
 * 矢印/WASD＝カーソル、1〜9＝置く物（9 は倉庫）、0＝区画を開く、Space/Enter＝置く・開く（道は2点: 始点で1回・終点で1回、Esc で取り消し）、Z/X＝注文 1/2 を届ける、F＝直す、P＝止める/動かす、Del/Backspace＝壊す。
 * タッチ（移植時に src/render/ に足す）: 盤のマスをタップ＝そこへカーソル＋置く（同じマスを2回で確定）、下の道具のボタンをタップで持ち替え、
 * 注文のカードをタップで届ける、霧の区画をタップで開く、建物を長押しで「止める/直す/壊す」の小窓。盤はピンチで拡大。
 */
export class Input {
  private queued: Action[] = [];
  /** 道を置けるマスか（main が game から渡す。下書きから置けないマスを外す） */
  canRoad: (x: number, y: number) => boolean = () => true;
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
        const n = Number(e.code.slice(5));
        const i = n === 0 ? 9 : n - 1;
        if (i < TOOLS.length) {
          r.tool = TOOLS[i];
          r.roadAnchor = null;
        }
      } else if (k === ' ' || k === 'enter') this.apply();
      else if (k === 'z') this.queued.push({ type: 'deliver', slot: 0 });
      else if (k === 'x') this.queued.push({ type: 'deliver', slot: 1 });
      else if (k === 'f') this.queued.push({ type: 'repair', x: c.x, y: c.y });
      else if (k === 'p') this.queued.push({ type: 'pause', x: c.x, y: c.y });
      else if (k === 'escape') r.roadAnchor = null;
      else if (k === 'delete' || k === 'backspace') this.queued.push({ type: 'demolish', x: c.x, y: c.y });
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    });
  }

  /** 今の道具をカーソルの所で使う */
  apply(): void {
    const c = this.r.cursor;
    if (this.r.tool === 'open') this.queued.push({ type: 'open', gx: Math.floor(c.x / GS), gy: Math.floor(c.y / GS) });
    else if (this.r.tool === 'road') {
      // 道は2点で引く: 1回目で始点、2回目で始点→ここまで（横→縦）を1マスずつ順に置く
      const a = this.r.roadAnchor;
      if (!a) this.r.roadAnchor = { x: c.x, y: c.y };
      else {
        for (const q of roadLine(a, c)) if (this.canRoad(q.x, q.y)) this.queued.push({ type: 'build', kind: 'road', x: q.x, y: q.y });
        this.r.roadAnchor = null;
      }
    } else this.queued.push({ type: 'build', kind: this.r.tool, x: c.x, y: c.y });
  }

  push(a: Action): void {
    this.queued.push(a);
  }

  poll(): Action {
    return this.queued.shift() ?? { type: 'wait' };
  }
}
