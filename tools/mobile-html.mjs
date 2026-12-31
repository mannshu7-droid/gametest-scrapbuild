// スマホからブラウザで動作確認できる単一ページを作る（4回目 FINAL REVIEW で Artifact として公開する用）。
// ゲーム本体（src/core・src/render）は変えず、外付けのオーバーレイで次の2つを足す:
//   1. 観戦: 検証ボット（headless/simulate.ts の Bot）を __AIP__ 経由で動かし、速度を変えて眺める
//   2. 操作: 画面のボタンからキー入力（KeyboardEvent）を合成して、タッチで遊ぶ（移植時の本番のタッチ入力ではない）
// ボタンの割り当ては games/<NNN>/mobile.json（無ければ移動・攻撃だけ）。
// 使い方: node tools/mobile-html.mjs games/036-flagship-trodvent
//   → mobile/<NNN>.html（Artifact の公開用。doctype/html/head/body を持たない断片。リポジトリにコミットする）
import { execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const gameDir = resolve(process.argv[2] ?? '.');
const name = basename(gameDir);
const repoRoot = resolve(gameDir, '..', '..');
const out = mkdtempSync(join(tmpdir(), 'mobile-html-'));
execSync(`npx vite build --base ./ --outDir "${out}" --emptyOutDir`, { cwd: gameDir, stdio: 'ignore' });
const builtHtml = readFileSync(join(out, 'index.html'), 'utf-8');
const js = readdirSync(join(out, 'assets')).find((f) => f.endsWith('.js'));
const gameCode = readFileSync(join(out, 'assets', js), 'utf-8');

let botCode = '';
if (existsSync(join(gameDir, 'headless', 'simulate.ts'))) {
  const botOut = join(out, 'bot.js');
  execSync(
    `npx esbuild headless/simulate.ts --bundle --format=iife --global-name=__BOTLIB__ --platform=browser --external:node:fs --outfile="${botOut}"`,
    { cwd: gameDir, stdio: 'ignore' },
  );
  botCode = readFileSync(botOut, 'utf-8');
}
rmSync(out, { recursive: true, force: true });

const pkg = JSON.parse(readFileSync(join(gameDir, 'package.json'), 'utf-8'));
const title = (builtHtml.match(/<title>([^<]*)<\/title>/) ?? [, name])[1];
const cfgPath = join(gameDir, 'mobile.json');
const cfg = existsSync(cfgPath) ? JSON.parse(readFileSync(cfgPath, 'utf-8')) : {};
const config = {
  name,
  title,
  version: pkg.version ?? '',
  strategies: cfg.strategies ?? ['p01', 'p02'],
  maxTicks: cfg.maxTicks ?? 20000,
  // { label, key, hold?: true（押している間だけ）, toggle?: true（押すたびに入/切）,
  //   when?: 'state を s で読む式'（偽の間はボタンを暗く。2026-12-06 049: 樋は据えられる時だけ明るく）, text?: '式'（ボタンの字を state から作る。¥など）,
  //   show?: '式'（2026-12-17 058: 偽の間はボタンを隠す。潜っている間と小屋の中でボタンの組が入れ替わるゲームで、下のパッドが画面の半分を埋めないように） }
  actions: cfg.actions ?? [{ label: '攻撃', key: ' ' }],
  shop: cfg.shop ?? [],
  help: cfg.help ?? '',
  // 048: 盤面の外に大きな字で出す行（state を s として読む JS の式の配列）。スマホでは盤面の中の HUD の小さな字が読めないため
  hud: cfg.hud ?? [],
  // 052: true なら十字の代わりに仮想スティック（指を置いてドラッグ、8方向に量子化して矢印キーの組を押す）
  stick: cfg.stick === true,
  // 067: 十字・スティックが押すキー（既定は矢印）。矢印で撃つゲーム（双子スティック）では {"up":"w","left":"a","down":"s","right":"d"} で歩きを WASD にし、
  // 撃つのは盤面に指を置いた向き（ゲーム本体の pointer 入力）にする
  // 067: true なら盤面に指を置いて撃つゲーム（ゲーム本体の pointer 入力）。盤面の上のタッチでページがスクロールしないようにする
  boardTouch: cfg.boardTouch === true,
  padKeys: { up: 'ArrowUp', left: 'ArrowLeft', down: 'ArrowDown', right: 'ArrowRight', ...(cfg.padKeys ?? {}) },
  // 060: true ならパッドを縦に積み（十字の下に全幅のボタン）、ボタンを3列の格子に並べる。置く物が多い建築のゲームで、ボタンが1列に縦に伸びないように
  wide: cfg.wide === true,
  hasBot: botCode.length > 0,
  // 055: true なら Bot をシードつきで作る（new Bot(cfg, seed)）。ヘッドレスの runOne と同じ作り方のゲームだけ
  botSeed: cfg.botSeed === true,
  // 061: true なら Bot が Game の影を読む型（new Bot(persona, seed, game)）。ページの中で __BOTLIB__.Game(seed) の影を作り、
  // ボットが選んだ行動を影にも流す（決定論なので __AIP__ の盤と同じに進む）
  botShadow: cfg.botShadow === true,
  // 065: リセットの前に評価する式（st＝選んだ戦略の名前、B＝__BOTLIB__、mode＝'watch'|'play'）。
  // ボットの型ごとにラン前の設定（危険度など）が違うゲームで、ページの盤をヘッドレスの runOne と同じ設定で始めるため
  preReset: typeof cfg.preReset === 'string' ? cfg.preReset : '',
  // 070（見た目の持ち越し (1)、054〜069 で 8 回指摘）: 縦画面では盤面を上に固定（sticky、高さは画面の半分まで）し、
  // 「自分で操作」の間は十字とボタンを画面の下に固定する。既定で入。false で昔の並び（盤面・HUD・パッドが縦に流れる）
  portrait: cfg.portrait !== false,
  // 072: 観戦の速さの選択肢と最初の速さ。札のゲームはボットの 1 手が 1 tick で、×1 でも 1 ラン 7〜9 秒で終わるので ×0.25 を足す
  speeds: Array.isArray(cfg.speeds) && cfg.speeds.length ? cfg.speeds : [1, 4, 16],
  speed0: typeof cfg.speed0 === 'number' ? cfg.speed0 : 4,
};
// </script> がコードの中に出ると壊れるので逃がす
const safe = (s) => s.replace(/<\/script/gi, '<\\/script');

// 056: Artifact の検索用の説明（mobile.json の search があればそれ、無ければ定型文）
const search = (cfg.search ?? `${title} のスマホ確認ページ。小さなゲームのプロトタイプを、検証ボットの観戦（×1〜×16）か、画面のスティックとボタンのタッチ操作で遊べる。盤面の絵と大きな字の HUD つき。`).replace(/"/g, '&quot;');
const page = `<title>${title}</title>
<meta name="claude:search" content="${search}">
<meta name="claude:viewport-fit-sides" content="cover">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<style>
[hidden] { display: none !important; }
/* 1画面のアプリ: 上に盤面（横幅いっぱい）、下に観戦／操作の切り替えパネル。ゲーム画面に合わせて暗い1色の世界にする */
:root {
  --ground: #0e1116; --panel: #171c24; --line: #2a3340; --ink: #e3e7ee; --muted: #8b96a8;
  --accent: #5fc4d6; --warn: #e0a84a;
  --mono: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  --sans: system-ui, -apple-system, "Hiragino Sans", "Noto Sans JP", sans-serif;
  color-scheme: dark;
}
html, body { height: 100%; }
body { background: var(--ground); color: var(--ink); font-family: var(--sans); -webkit-tap-highlight-color: transparent;
  padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); padding-block: 8px;
  box-sizing: border-box; display: flex; flex-direction: column; gap: 8px; overflow-x: hidden; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.bar h1 { font-size: 15px; margin: 0; letter-spacing: .02em; }
.ver { color: var(--muted); font: 12px var(--mono); }
#stage { width: 100%; max-width: 960px; align-self: center; }
#game { display: block; width: 100%; height: auto; image-rendering: pixelated; border: 1px solid var(--line); border-radius: 4px; background: #000; }
.status { font: 12px var(--mono); color: var(--muted); font-variant-numeric: tabular-nums; min-height: 1.4em; }
.status b { color: var(--ink); font-weight: 600; }
.hud { font: 600 16px/1.5 var(--sans); color: var(--ink); font-variant-numeric: tabular-nums; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 6px 10px; }
.hud div { min-height: 1.5em; overflow-wrap: anywhere; }
.acts button.off { opacity: 0.4; filter: grayscale(0.8); }
.acts button.on { border-color: #6fb6ff; box-shadow: 0 0 0 2px rgba(111,182,255,0.45); }
.tabs { display: flex; gap: 0; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; width: fit-content; }
.tabs button { border: 0; border-radius: 0; background: transparent; }
.tabs button[aria-pressed="true"] { background: var(--accent); color: #062026; }
button, select, input { font: 14px var(--sans); color: var(--ink); background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 8px 12px; min-height: 40px; }
button:focus-visible, select:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
button[aria-pressed="true"] { border-color: var(--accent); color: var(--accent); }
input[type=number] { width: 6.5em; font-family: var(--mono); }
.panel { display: flex; flex-direction: column; gap: 10px; }
.pad { display: grid; grid-template-columns: auto 1fr; gap: 12px; align-items: center; touch-action: none; user-select: none; -webkit-user-select: none; }
.dpad { display: grid; grid-template-columns: repeat(3, 56px); grid-template-rows: repeat(3, 56px); gap: 4px; }
.dpad button { padding: 0; font-size: 20px; min-height: 0; }
.dpad .c { visibility: hidden; }
.stick { width: 132px; height: 132px; border-radius: 50%; border: 2px solid var(--line); background: radial-gradient(circle, var(--panel) 0 55%, transparent 56%); position: relative; touch-action: none; }
.stick .knob { position: absolute; left: 41px; top: 41px; width: 50px; height: 50px; border-radius: 50%; background: var(--accent); opacity: .85; transition: transform 60ms ease-out; pointer-events: none; }
.stick.on .knob { transition: none; }
/* 052: スティック型は操作パッドを画面の下に固定する（縦画面で盤面とスティックを同時に見る） */
.pad.float { position: fixed; left: 0; right: 0; bottom: 0; z-index: 10; padding: 8px 16px calc(8px + env(safe-area-inset-bottom)); background: rgb(10, 14, 20); border-top: 1px solid var(--line); }
.pad.float .stick { width: 120px; height: 120px; }
.pad.float .stick .knob { left: 35px; top: 35px; }
.pad.float .acts button { min-height: 36px; padding: 6px 10px; }
body.padspace { padding-bottom: 180px; }
/* 070: 縦画面（portrait）— 盤面を上に固定、操作の間はパッドを下に固定（十字が最初の画面の外に出ない） */
body.portrait #stage { position: sticky; top: 0; z-index: 5; background: var(--ground); padding-bottom: 4px; }
body.portrait #game { width: auto; max-width: 100%; max-height: 48vh; margin: 0 auto; }
body.portrait.playing .pad { position: fixed; left: 0; right: 0; bottom: 0; z-index: 10; padding: 8px 12px calc(8px + env(safe-area-inset-bottom)); background: rgb(10, 14, 20); border-top: 1px solid var(--line); grid-template-columns: auto 1fr; }
body.portrait.playing .pad .dpad { grid-template-columns: repeat(3, 52px); grid-template-rows: repeat(3, 52px); }
body.portrait.playing .pad .acts button { min-height: 40px; padding: 6px 8px; font-size: 13px; }
body.portrait .hud { font-size: 14px; }
.acts { display: flex; flex-wrap: wrap; gap: 6px; align-content: center; }
.acts button { min-width: 64px; }
.pad.wide { grid-template-columns: 1fr; }
.pad.wide .dpad { justify-self: center; }
.pad.wide .acts { display: grid; grid-template-columns: repeat(3, 1fr); }
.pad.wide .acts button { min-width: 0; padding: 8px 4px; font-size: 14px; }
.shop { display: flex; flex-wrap: wrap; gap: 6px; }
.shop button { padding: 6px 10px; min-height: 36px; font-size: 13px; }
.down { background: var(--accent) !important; color: #062026 !important; }
.help { color: var(--muted); font-size: 12px; line-height: 1.6; max-width: 65ch; }
.note { color: var(--warn); font-size: 12px; }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
</style>
<div class="bar"><h1>${title}</h1><span class="ver">v${config.version}</span></div>
<div id="stage"><canvas id="game"></canvas></div>
<div class="hud" id="hud" hidden></div>
<div class="status" id="status">読み込み中…</div>
<div class="bar">
  <div class="tabs" role="group" aria-label="モード">
    <button id="tabWatch" aria-pressed="true">ボット観戦</button>
    <button id="tabPlay" aria-pressed="false">自分で操作</button>
  </div>
  <label class="ver" for="seed">シード</label><input id="seed" type="number" min="1" value="501">
  <button id="reset">最初から</button>
</div>
<section class="panel" id="watch">
  <div class="bar">
    <label class="ver" for="strategy">戦略</label><select id="strategy"></select>
    <button id="playpause">▶ 再生</button>
    <span class="ver">速度</span>
    <span class="bar" id="speeds"></span>
  </div>
  <p class="help">検証ボットが遊ぶ様子を見ます。p01＝野望型、p02＝あき型のペルソナを真似たボットです。同じシードと戦略なら毎回同じ展開になります（ヘッドレスの simulate と一致）。</p>
</section>
<section class="panel" id="play" hidden>
  <div class="pad">
    <div class="dpad" id="dpad">
      <span class="c"></span><button data-key="ArrowUp" aria-label="上">▲</button><span class="c"></span>
      <button data-key="ArrowLeft" aria-label="左">◀</button><span class="c"></span><button data-key="ArrowRight" aria-label="右">▶</button>
      <span class="c"></span><button data-key="ArrowDown" aria-label="下">▼</button><span class="c"></span>
    </div>
    <div class="stick" id="stick" hidden aria-label="仮想スティック"><div class="knob" id="knob"></div></div>
    <div class="acts" id="acts"></div>
  </div>
  <div class="shop" id="shop"></div>
  <p class="help" id="help"></p>
  <p class="note">タッチ操作は動作確認用の仮のボタンです（キーボードがあればそのままキーでも遊べます）。</p>
</section>
<script type="module">
${safe(gameCode)}
</script>
<script>
${safe(botCode)}
</script>
<script>
(() => {
  const CFG = ${JSON.stringify(config)};
  const $ = (id) => document.getElementById(id);
  // 055: 数字キーは code（Digit1 など）も付ける（e.code で数字を読むゲームがある）
  const key = (type, k) => window.dispatchEvent(new KeyboardEvent(type, { key: k, code: /^[0-9]$/.test(k) ? 'Digit' + k : k === ' ' ? 'Space' : k === 'Enter' ? 'Enter' : '', bubbles: true }));
  let mode = 'watch', running = false, speed = CFG.speed0, bot = null, last = 0, acc = 0, state = null, realRate = 0;

  function aip() { return window.__AIP__; }
  const preResetFn = CFG.preReset ? (() => { try { return new Function('st', 'B', 'mode', 'return (' + CFG.preReset + ');'); } catch { return null; } })() : null;
  const hudFns = CFG.hud.map((e) => { try { return new Function('s', 'return (' + e + ');'); } catch { return () => ''; } });
  const actFns = CFG.actions.map((a) => {
    const mk = (e) => { if (!e) return null; try { return new Function('s', 'return (' + e + ');'); } catch { return null; } };
    return { when: mk(a.when), text: mk(a.text), show: mk(a.show) };
  });
  const actBtns = [];
  function acts(s) {
    actBtns.forEach((b, i) => {
      const f = actFns[i];
      if (!f) return;
      if (f.show) { let v = true; try { v = !!f.show(s); } catch { v = true; } if (b.hidden === v) b.hidden = !v; }
      if (f.when) { let on = false; try { on = !!f.when(s); } catch { on = false; } b.classList.toggle('off', !on); b.classList.toggle('on', on); }
      if (f.text) { let t = CFG.actions[i].label; try { t = String(f.text(s) ?? t); } catch { /* 字はそのまま */ } if (b.textContent !== t) b.textContent = t; }
    });
  }
  function hud(s) {
    if (!hudFns.length) return;
    const box = $('hud');
    box.hidden = false;
    while (box.children.length < hudFns.length) box.appendChild(document.createElement('div'));
    hudFns.forEach((f, i) => { let t = ''; try { t = String(f(s) ?? ''); } catch { t = ''; } if (box.children[i].textContent !== t) box.children[i].textContent = t; });
  }
  function status(s) {
    if (!s) return;
    hud(s);
    acts(s);
    const m = s.metrics || {}, p = s.player || {};
    const parts = ['tick <b>' + s.tick + '</b>'];
    if (m.score !== undefined) parts.push('score <b>' + Math.round(m.score) + '</b>');
    if (p.hp !== undefined) parts.push('HP <b>' + Math.round(p.hp) + '</b>');
    if (m.moneyEarned !== undefined) parts.push('稼ぎ <b>' + Math.round(m.moneyEarned) + '</b>');
    if (m.rescues !== undefined) parts.push('救助 <b>' + m.rescues + '</b>');
    if (mode === 'watch' && running) parts.push('実速 ×' + realRate.toFixed(1));
    if (s.over) parts.push('<b>終了</b>');
    else if (mode === 'watch' && s.tick >= CFG.maxTicks) parts.push('<b>' + CFG.maxTicks + 'tickで終了</b>');
    $('status').innerHTML = parts.join('　');
  }
  function seed() { return Math.max(1, Number($('seed').value) || 1); }
  function reset() {
    if (preResetFn) { try { preResetFn($('strategy').value, CFG.hasBot ? __BOTLIB__ : null, mode); } catch {} }
    state = aip().reset(seed());
    // Bot の作り方はゲームで違う: 名前を渡す型（036など）と、PERSONAS／STRATEGIES の要素を渡す型（027〜037の戦闘・046 の採掘など）
    // 046: PERSONAS に無い戦略（banker・prep など）は STRATEGIES の設定（BotConfig）から探す
    // 050: STRATEGIES が名前→設定のオブジェクト（配列でない）のゲームもある。その時は名前の文字列で Bot を作る
    const asList = (v) => (Array.isArray(v) ? v : []);
    const pool = CFG.hasBot ? [...asList(__BOTLIB__.PERSONAS), ...asList(__BOTLIB__.STRATEGIES)] : [];
    const per = pool.find((p) => p && typeof p === 'object' && p.name === $('strategy').value) ?? null;
    // 055: botSeed=true のゲームは Bot の第2引数にシードを渡す（random の型がヘッドレスと同じ持ち込みを引く。054 final の残り#8）
    if (CFG.hasBot && CFG.botShadow) {
      const g = new __BOTLIB__.Game(seed());
      const b = new __BOTLIB__.Bot(per ?? $('strategy').value, seed(), g);
      bot = { decide: () => { const a = (b.decide ? b.decide(g.peek()) : b.act(g.peek())); g.step(a); return a; } };
    } else bot = CFG.hasBot ? (CFG.botSeed ? new __BOTLIB__.Bot(per ?? $('strategy').value, seed()) : new __BOTLIB__.Bot(per ?? $('strategy').value)) : null;
    status(state);
  }
  function setRunning(on) { running = on && !!bot; $('playpause').textContent = running ? '⏸ 一時停止' : '▶ 再生'; last = performance.now(); acc = 0; }
  function frame(now) {
    if (mode === 'watch' && running && state) {
      acc += Math.min(250, now - last) / 100 * speed;
      const t0 = performance.now();
      // 049: 1フレームの step は 7ms まで（×16 でも描画の 60fps を保つ。追いつけない分は捨て、実際の速さを出す）
      let n = 0;
      while (acc >= 1 && !state.over && state.tick < CFG.maxTicks && performance.now() - t0 < 7) { state = aip().step(bot.decide ? bot.decide(state) : bot.act(state)); acc -= 1; n++; } // 069: Bot が act(s) の型にも
      realRate = realRate * 0.95 + (n / Math.max(1, now - last) * 100) * 0.05;
      if (acc > Math.max(2, 2 * speed)) acc = 0; // 端末が遅い時は追いつこうとしない
      if (state.over || state.tick >= CFG.maxTicks) setRunning(false);
      status(state);
    } else if (mode === 'play') {
      status(aip().getState());
    }
    last = now;
    requestAnimationFrame(frame);
  }
  function setMode(m) {
    mode = m;
    $('tabWatch').setAttribute('aria-pressed', String(m === 'watch'));
    $('tabPlay').setAttribute('aria-pressed', String(m === 'play'));
    $('watch').hidden = m !== 'watch';
    $('play').hidden = m !== 'play';
    document.body.classList.toggle('padspace', m === 'play' && CFG.stick);
    if (m === 'watch') { aip().takeControl(); } else { setRunning(false); aip().release(); }
    layout();
  }
  // 070: 縦画面の並び（盤面を上・パッドを下）。画面の向きが変わるたびに引き直す
  function layout() {
    const on = CFG.portrait && window.innerHeight > window.innerWidth;
    document.body.classList.toggle('portrait', on);
    document.body.classList.toggle('playing', on && mode === 'play');
    const pad = $('dpad').parentElement;
    document.body.style.paddingBottom = on && mode === 'play' && !CFG.stick ? (pad.offsetHeight + 12) + 'px' : '';
  }
  window.addEventListener('resize', () => layout());
  function holdButton(btn, k) {
    const down = (e) => { e.preventDefault(); if (btn.classList.contains('off')) return; btn.classList.add('down'); key('keydown', k); };
    const up = (e) => { e.preventDefault(); if (!btn.classList.contains('down')) return; btn.classList.remove('down'); key('keyup', k); };
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('pointerleave', up);
  }
  function tapButton(btn, k) {
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); if (btn.classList.contains('off')) return; key('keydown', k); setTimeout(() => key('keyup', k), 120); });
  }
  function toggleButton(btn, k) {
    btn.setAttribute('aria-pressed', 'false');
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const on = btn.getAttribute('aria-pressed') !== 'true';
      btn.setAttribute('aria-pressed', String(on));
      key(on ? 'keydown' : 'keyup', k);
    });
  }
  // 仮想スティック: 中心から 14px 以上離れたら 8方向に量子化し、必要な矢印キーだけ押し続ける（離すと全部離す）
  function setupStick() {
    $('dpad').hidden = true;
    $('dpad').parentElement.classList.add('float');
    const el = $('stick'), knob = $('knob');
    el.hidden = false;
    const held = new Set();
    const R = 40;
    const set = (want) => {
      for (const k of [...held]) if (!want.has(k)) { held.delete(k); key('keyup', k); }
      for (const k of want) if (!held.has(k)) { held.add(k); key('keydown', k); }
    };
    const move = (e) => {
      const r = el.getBoundingClientRect();
      let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy);
      if (d > R) { dx = (dx / d) * R; dy = (dy / d) * R; }
      knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
      const want = new Set();
      if (d >= 14) {
        const oct = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
        const ux = Math.round(Math.cos(oct * Math.PI / 4)), uy = Math.round(Math.sin(oct * Math.PI / 4));
        if (ux > 0) want.add(CFG.padKeys.right); if (ux < 0) want.add(CFG.padKeys.left);
        if (uy > 0) want.add(CFG.padKeys.down); if (uy < 0) want.add(CFG.padKeys.up);
      }
      set(want);
    };
    const end = (e) => { e.preventDefault(); el.classList.remove('on'); knob.style.transform = ''; set(new Set()); };
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add('on'); move(e); });
    el.addEventListener('pointermove', (e) => { if (el.classList.contains('on')) { e.preventDefault(); move(e); } });
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }
  function build() {
    for (const s of CFG.strategies) { const o = document.createElement('option'); o.value = o.textContent = s; $('strategy').appendChild(o); }
    for (const v of CFG.speeds) {
      const b = document.createElement('button'); b.textContent = '×' + v; b.setAttribute('aria-pressed', String(v === speed));
      b.onclick = () => { speed = v; for (const x of $('speeds').children) x.setAttribute('aria-pressed', String(x === b)); };
      $('speeds').appendChild(b);
    }
    const PK = { ArrowUp: CFG.padKeys.up, ArrowLeft: CFG.padKeys.left, ArrowDown: CFG.padKeys.down, ArrowRight: CFG.padKeys.right };
    for (const b of $('dpad').querySelectorAll('button')) holdButton(b, PK[b.dataset.key] ?? b.dataset.key);
    if (CFG.wide) $('dpad').parentElement.classList.add('wide');
    if (CFG.stick) setupStick();
    if (CFG.boardTouch) { $('game').style.touchAction = 'none'; $('game').addEventListener('contextmenu', (e) => e.preventDefault()); }
    for (const a of CFG.actions) {
      const b = document.createElement('button'); b.textContent = a.label; $('acts').appendChild(b); actBtns.push(b);
      (a.toggle ? toggleButton : a.hold ? holdButton : tapButton)(b, a.key);
    }
    for (const a of CFG.shop) { const b = document.createElement('button'); b.textContent = a.label; $('shop').appendChild(b); tapButton(b, a.key); }
    $('help').textContent = CFG.help;
    if (!CFG.hasBot) { $('tabWatch').disabled = true; }
    $('playpause').onclick = () => setRunning(!running);
    $('reset').onclick = () => { reset(); if (mode === 'watch') setRunning(false); };
    $('strategy').onchange = () => { reset(); setRunning(false); };
    $('tabWatch').onclick = () => setMode('watch');
    $('tabPlay').onclick = () => { setMode('play'); reset(); };
  }
  function start() {
    if (!window.__AIP__) return setTimeout(start, 30);
    build();
    setMode(CFG.hasBot ? 'watch' : 'play');
    reset();
    requestAnimationFrame((t) => { last = t; requestAnimationFrame(frame); });
  }
  start();
})();
</script>
`;
const destDir = join(repoRoot, 'mobile');
mkdirSync(destDir, { recursive: true });
const dest = join(destDir, `${name}.html`);
writeFileSync(dest, page);
console.log(dest, `${(page.length / 1024).toFixed(0)}KB`);
