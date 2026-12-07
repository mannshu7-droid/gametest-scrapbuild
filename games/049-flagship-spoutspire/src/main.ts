import { Game, TUNE, PRESET_045, PRESET_047V2, PRESET_047, PRESET_049V1, PRESET_049V2, PRESET_043, PRESET_026, PRESET_028, PRESET_030, PRESET_032, PRESET_034, PRESET_V1, PRESET_038, PRESET_039, PRESET_041, type Resource } from './core/game';
import { Renderer } from './render/renderer';
import { Input } from './render/input';
import { createAIP } from './aip';
import { startLoop } from './render/juice';

const TICK_MS = 100; // 10 tps

const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new Renderer(canvas);
const input = new Input();

const params = new URLSearchParams(location.search);
// 026新規: ?resource=fuel で024と同じ燃料版（対照群）を遊べる。既定は揺れ版
const resource: Resource = params.get('resource') === 'fuel' ? 'fuel' : 'tremor';
input.resource = resource;
// 028新規: ?preset=026 で026-tremorspire v0.3.0と同じ救助（朝まで手当て＋その日の稼ぎの半分）の対照群を遊べる
if (params.get('preset') === '026') Object.assign(TUNE, PRESET_026);
// 030新規: ?preset=028 で028-haulward v0.3.0と同じ規則（割れ目なし）
else if (params.get('preset') === '028') Object.assign(TUNE, PRESET_028);
// 032新規: ?preset=030 で030-ventward v0.3.0と同じ規則（支柱なし・歩いても回廊で下がる）
else if (params.get('preset') === '030') Object.assign(TUNE, PRESET_030);
// 034新規: ?preset=032 で032-propvent v0.3.0と同じ規則（余熱・揺れの盾なし、無傷の帰還あり）
else if (params.get('preset') === '032') Object.assign(TUNE, PRESET_032);
// 036新規: ?preset=034 で034-glowvent v0.3.0と同じ規則（固め・走るなし）
else if (params.get('preset') === '034') Object.assign(TUNE, PRESET_034);
// 039 2回目: ?preset=038 で038-tellvent v0.3.0と同じ回復と救助（HPを残して帰る規則a/b/cを無効）
else if (params.get('preset') === '038') Object.assign(TUNE, PRESET_038);
// 041新規: ?preset=039 で039-hpvent v0.3.0と同じ規則（(a)(b)あり・地盤は全部土・梁は敵を止めない・荒らしなし）
else if (params.get('preset') === '039') Object.assign(TUNE, PRESET_039);
// 043新規: ?preset=041 で041-braidvent v0.3.0と同じ規則（帯なし・梁の組の上限なし・塔を叩かない）
else if (params.get('preset') === '041') Object.assign(TUNE, PRESET_041);
// 045新規: ?preset=043 で043-shiftvent v0.3.0と同じ規則（雨なし）。?weather=hidden で雨が見えない（対照）、?weather=none で雨なし
else if (params.get('preset') === '043') Object.assign(TUNE, PRESET_043);
// 047新規: ?preset=045 で045-rainvent v0.3.0と同じ規則（樋なし・雨の道あり）
else if (params.get('preset') === '045') Object.assign(TUNE, PRESET_045);
// 047 3回目: ?preset=047v2 で047 v0.2.0と同じ規則（雨の確率 0.75）
else if (params.get('preset') === '047v2') Object.assign(TUNE, PRESET_047V2);
// 049新規: ?preset=047 で047-troughvent v0.3.0と同じ規則（遠征の樋・雨が見える）
else if (params.get('preset') === '047') Object.assign(TUNE, PRESET_047);
else if (params.get('preset') === '049v1') Object.assign(TUNE, PRESET_049V1);
else if (params.get('preset') === '049v2') Object.assign(TUNE, PRESET_049V2);
else if (params.get('preset') === 'v1') Object.assign(TUNE, PRESET_V1);
// 038新規: ?tune=windupScale=0 のように調整値を上書き（windupScale=0 で036 v0.3.0と同じ＝予兆なし）
for (const kv of (params.get('tune') ?? '').split(',').filter(Boolean)) {
  const [k, v] = kv.split('=');
  if (k in TUNE) (TUNE as Record<string, number>)[k] = Number(v);
}
if (params.get('weather') === 'none') TUNE.weather = 0;
else if (params.get('weather') === 'hidden') TUNE.weather = 2;
// 049: ?weather=rain で確かな予報（047 と同じ）、?weather=odds で確率つき（既定）
else if (params.get('weather') === 'rain') TUNE.weather = 1;
else if (params.get('weather') === 'odds') TUNE.weather = 3;
let game = new Game(Number(params.get('seed') ?? 1), resource);
let aiControlled = false;

window.__AIP__ = createAIP({
  getGame: () => game,
  setGame: (g) => (game = g),
  render: () => renderer.draw(game.getState(), input.selectedLot),
  setAiControlled: (on) => (aiControlled = on),
});

// R キーでリスタート（同じシード）
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() === 'r' && game.over) {
    game = new Game(game.seed, game.resource);
  }
});

// 2026-12-02: ロジックは 10tps のまま、描画は毎フレーム（補間・粒子・揺れ・明かり）。AIP が操っている間はロジックを進めない
startLoop({
  tickMs: TICK_MS,
  paused: () => aiControlled || game.over,
  step: () => {
    const a = input.poll();
    // 047: 樋を据えられない時は理由を頭の上に出す
    if (a.type === 'trough') {
      const why = game.getState().troughWhyNot;
      if (why) renderer.troughRefused(why);
    }
    game.step(a);
  },
  draw: (_dt, now) => renderer.draw(game.getState(), input.selectedLot, now),
});
