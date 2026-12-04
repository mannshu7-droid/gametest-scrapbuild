import { LOT_QUEUE_SIZE } from '../core/game';
import type { Action, Dir, ShopItemId } from '../core/types';

const BUY_KEYS: Record<string, ShopItemId> = {
  '1': 'offense',
  '2': 'mobility',
  '3': 'vitality',
  '4': 'drill',
  '5': 'brace',
  '6': 'digspeed',
  '7': 'lantern',
  '8': 'hazardresist',
  '9': 'capacity',
  '0': 'teleport',
  q: 'basedefense',
  e: 'scanner',
  c: 'charge',
  v: 'appraisal',
  // 028新規: 防具（被ダメージ×0.88/Lv）
  f: 'armor',
};

/**
 * キーボード入力を1ティック分のアクションに変換する。
 * 操作: WASD/矢印=移動（未採掘タイルは掘削）、**Shift＋移動=走る（036新規。固めた坑道から固めた坑道へ1tickに2マス）**、
 * Space=攻撃、R=直近の向きへdash（036でShiftから移した）、
 * 1〜0=ショップ購入（拠点滞在中のみ意味を持つ）、Q=拠点防衛投資購入（015新規、同じく拠点滞在中のみ）、
 * E=探査ドリル購入（018新規、フォグの先を見通す）、C=共鳴チャージ購入（018新規、満タン時に巻き込み採掘）、
 * B=直近の向きへバリケード設置、P=直近の向きへ拠点防衛タレット設置（016新規、拠点圏内のみ）、
 * O=前線拠点を建設、T=テレポート帰還、
 * V=鑑定購入（020新規、建材ロットの品質が見える精度を上げる）、Z/X=使用する建材ロットの選択を前/次へ
 * （020新規、鑑定Lv1以上のときだけ選択が有効。Lv0ではロットの中身が見えないため常に先頭を消費する）、
 * H長押し=向いている方向のタレットを1段積み増す（024新規）、G長押し=向いている方向のタレットから隣の塔へ梁を架ける（024新規）、
 * K長押し=今いるマスに支柱を建てる（032新規）、U長押し=向いている方向の塔の梁の組を外す（043 2回目）。何も押さない＝休む（回廊・塔のレーンで揺れが下がり、帰還の宣言になる）
 */
export class Input {
  private pressed = new Set<string>();
  /** 2026-12-02 操作感: 次の tick までに押して離したキーも1回は効かせる（10tps の間の短いタップを落とさない） */
  private tapped = new Set<string>();
  private queued: string[] = [];
  private facing: Dir = 'right';
  /** 次のバリケード/タレット設置で使う建材ロットのindex（020新規） */
  selectedLot = 0;
  /** 026新規: 遠征の制約（5キーの割り当てに使う） */
  resource: 'tremor' | 'fuel' = 'tremor';

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === 'z') this.selectedLot = (this.selectedLot + LOT_QUEUE_SIZE - 1) % LOT_QUEUE_SIZE;
      if (k === 'x') this.selectedLot = (this.selectedLot + 1) % LOT_QUEUE_SIZE;
      if ([' ', 'r', 'k', 'b', 'o', 't', 'q', 'p', 'e', 'c', 'v', 'y', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].includes(k)) {
        this.queued.push(k);
        e.preventDefault();
      }
      this.pressed.add(k);
      this.tapped.add(k);
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.pressed.delete(e.key.toLowerCase()));
  }

  /** このティックで実行するアクションを返す */
  poll(): Action {
    const held = this.pressed;
    const down = (k: string) => held.has(k) || this.tapped.has(k);
    const act = this.pollInner(down);
    this.tapped.clear();
    return act;
  }
  private pollInner(down: (k: string) => boolean): Action {
    const single = this.queued.shift();
    if (single === ' ') return { type: 'attack' };
    if (single === 'r') return { type: 'dash', dir: this.facing };
    if (single === 'b') return { type: 'build', target: 'barricade', dir: this.facing, lotIndex: this.selectedLot };
    if (single === 'p') return { type: 'build', target: 'turret', dir: this.facing, lotIndex: this.selectedLot };
    if (single === 'o') return { type: 'build', target: 'outpost' };
    if (single === 't') return { type: 'teleport' };
    // 047: Y＝今いるマスに樋を据える
    if (single === 'y') return { type: 'trough' };
    // 026: 5キーは揺れ版では支保、燃料版では燃料タンク
    if (single === '5' && this.resource === 'fuel') return { type: 'buy', item: 'fuel' };
    if (single && BUY_KEYS[single]) return { type: 'buy', item: BUY_KEYS[single] };

    // 024新規: H長押し=向いている方向のタレットを積み増す、G長押し=向いている方向のタレットから梁を架ける
    // （作業は毎tickアクションを送り続ける必要があるため、単発キューではなく押下状態で判定する）
    if (down('h')) return { type: 'raise', dir: this.facing };
    if (down('g')) return { type: 'beam', dir: this.facing };
    // 043 2回目（v1軽微#8）: U長押し=向いている方向の塔に架かる梁の組を外す（足場は残り、柵だけが外れる）
    if (down('u')) return { type: 'unbeam', dir: this.facing };
    // 032新規: K長押し=今いるマスに支柱を建てる（毎tick送り続ける作業）
    if (down('k')) return { type: 'prop' };
    // 036新規: Shiftを押しながら移動すると走る（効くかどうかはcoreが決める: 固めた坑道の上で揺れが上限未満の時だけ）
    const run = down('shift');
    if (down('w') || down('arrowup')) {
      this.facing = 'up';
      return { type: 'move', dir: 'up', run };
    }
    if (down('s') || down('arrowdown')) {
      this.facing = 'down';
      return { type: 'move', dir: 'down', run };
    }
    if (down('a') || down('arrowleft')) {
      this.facing = 'left';
      return { type: 'move', dir: 'left', run };
    }
    if (down('d') || down('arrowright')) {
      this.facing = 'right';
      return { type: 'move', dir: 'right', run };
    }
    return { type: 'wait' };
  }
}
