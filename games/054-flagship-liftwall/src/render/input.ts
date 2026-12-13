import { dijkstra } from '../core/plan';
import { DIR_NAMES, DX, DY, type Action, type DirName, type GameState } from '../core/types';

/**
 * キーボード入力を1tick分のアクションに変換する。
 * WASD/矢印＝歩く（土・石に向けて押し続けると掘る。地上から下へ掘ると堀）。
 * Space＝その場に合う物を置く（地上＝壁、堀の底＝油壺、坑道＝ドリル）、F＝壁、J＝油壺、
 * B＝敷きながら歩く（地下＝ベルト、地上＝壁を並べる＝範囲の作業）、X＝足元の物を片付ける（全額返る）、
 * U＝巻き上げ機、I＝ベルト、O＝ドリルの刃、K＝壁、L＝油 の強化。1・2・3＝レベルアップのカード。
 * G（または地上の小窓を押す）＝地上の拠点の前まで自動で戻る（v0.3.0、歩くキーで止まる）。
 * 10tps の間に押して離した短いタップも次の tick で1回効かせる（1回押しの操作は列に積む）。
 * タッチ（移植時に src/render/ に足す）: 指を置いた所が中心の仮想スティックで歩く／掘る、右下の大ボタン「置く」（その場に合う物）
 * と「敷く」、小ボタン「片付け」「強化」の列。カードは指で押す
 */
export class Input {
  private pressed = new Set<string>();
  private tapped = new Set<string>();
  private queued: Action[] = [];
  layOn = false;
  /** 今の state（Space の置く物を決める） */
  state: GameState | null = null;
  /** v0.3.0: 地上へ自動で戻る途中（小窓を押した・G） */
  homing = false;

  constructor() {
    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (!e.repeat) {
        if (k === ' ') this.queued.push(this.placeHere());
        if (k === 'f') this.queued.push({ type: 'place', kind: 'wall' });
        if (k === 'j') this.queued.push({ type: 'place', kind: 'jar' });
        if (k === 'b') this.queued.push({ type: 'lay', on: !this.layOn });
        if (k === 'x') this.queued.push({ type: 'remove' });
        if (k === 'u') this.queued.push({ type: 'upgrade', what: 'lift' });
        if (k === 'i') this.queued.push({ type: 'upgrade', what: 'belt' });
        if (k === 'o') this.queued.push({ type: 'upgrade', what: 'drill' });
        if (k === 'k') this.queued.push({ type: 'upgrade', what: 'wall' });
        if (k === 'l') this.queued.push({ type: 'upgrade', what: 'oil' });
        if (k === 'g') this.homing = true;
        if (k === '1' || k === '2' || k === '3') this.queued.push({ type: 'pick', i: Number(k) - 1 });
      }
      this.pressed.add(k);
      this.tapped.add(k);
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.pressed.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.pressed.clear());
  }

  /** その場に合う物: 地上＝壁、堀の底＝油壺、坑道＝ドリル */
  private placeHere(): Action {
    const s = this.state;
    if (!s) return { type: 'place', kind: 'drill' };
    const p = s.player;
    if (p.y === 0) return { type: 'place', kind: 'wall' };
    if (p.y <= 2 && Math.abs(p.x - s.shaftX) > 1) {
      const below = s.tiles[(p.y + 1) * s.W + p.x];
      if (p.y === 2 || (below !== 1 && below !== 6)) return { type: 'place', kind: 'jar' };
    }
    return { type: 'place', kind: 'drill' };
  }

  poll(): Action {
    const one = this.queued.shift();
    if (one) {
      if (one.type === 'lay') this.layOn = one.on;
      return one;
    }
    const down = (ks: string[]) => ks.some((k) => this.pressed.has(k) || this.tapped.has(k));
    let dir: DirName | null = null;
    const anyDir = down(['w', 'arrowup', 's', 'arrowdown', 'a', 'arrowleft', 'd', 'arrowright']);
    if (this.homing && anyDir) this.homing = false;
    if (this.homing && this.state && !this.state.choices.length) {
      this.tapped.clear();
      const step = this.homeStep(this.state);
      if (step) return { type: 'move', dir: step };
      this.homing = false;
    }
    if (down(['w', 'arrowup'])) dir = 'up';
    else if (down(['s', 'arrowdown'])) dir = 'down';
    else if (down(['a', 'arrowleft'])) dir = 'left';
    else if (down(['d', 'arrowright'])) dir = 'right';
    this.tapped.clear();
    return dir ? { type: 'move', dir } : { type: 'wait' };
  }

  /** 地上の拠点の脇（縦坑の上の地面）までの次の1歩（着いたら null） */
  private homeStep(s: GameState): DirName | null {
    const p = s.player;
    if (p.y === 0) return null;
    const here = p.y * s.W + p.x;
    const goal = s.shaftX;
    const { dist, prev } = dijkstra(s, here);
    if (dist[goal] >= 1e9) return null;
    let c = goal;
    while (prev[c] !== here && prev[c] !== -1) c = prev[c];
    if (prev[c] === -1) return null;
    const dx = (c % s.W) - p.x;
    const dy = Math.floor(c / s.W) - p.y;
    for (let d = 0; d < 4; d++) if (DX[d] === dx && DY[d] === dy) return DIR_NAMES[d];
    return null;
  }
}
