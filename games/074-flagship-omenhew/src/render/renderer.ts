import type { GameEvents, GameState } from '../core/types';
import { DIR4, ITEM_NAME, MAX_RING, RING_NAME, TUNE, hitsFor, oreYen, shellsOf, skillNeed, wallHp } from '../core/game';
import type { Forecast, NightLog } from '../core/types';
import {
  ORE_COLOR,
  RING_ROCK,
  TIER_COLOR,
  drawHitTag,
  drawLegend,
  drawOutpost,
  drawPickIcon,
  drawPlayer,
  drawRingCore,
  drawRingLabel,
  drawShadow,
  drawGeode,
  drawBedrockCrack,
  drawBurrowMound,
  drawBlastRing,
  drawCaveBug,
  drawItemIcon,
  drawGuideArrow,
  drawSpike,
  GEO_ITEM,
  GEO_GLOW,
  oreOverlay,
  tileRingFloor,
  tileRingRock,
  type LegendItem,
} from './sprites';
import { BannerQueue, Flash, Floaters, Interp, Light, Particles, RollReveal, Shake, SmoothValue, easeOutBack, hereMarker } from './juice';

const STAGE_NAME = ['朝', '昼', '夕'];
const STAGE_COLOR = ['#9ad8ff', '#ffd34a', '#ff9a5a'];

const S = 32;
const VIEW_W = 25;
const VIEW_H = 17;
const HUD_H = 128;
const LEG_H = 58;
/** 輪の番号 → 鉱石の絵（oreOverlay の 1 銅・2 銀・3 金・4 宝石） */
const ORE_OF_RING = [0, 1, 2, 3, 4, 5];

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private interp = new Interp(170);
  private camX = new SmoothValue(8);
  private camY = new SmoothValue(8);
  private parts = new Particles(700);
  private floats = new Floaters();
  private shake = new Shake();
  private flash = new Flash();
  private light = new Light(0.5);
  private banners = new BannerQueue();
  private lastSwing = -1e9;
  private lastHurt = -1e9;
  private forgePulse = -1e9;
  private now = 0;
  private cam = { x: 0, y: 0 };
  /** 打数が減った知らせ（強調の残り時間） */
  private hitsDrop = -1e9;
  /** F・O が効かなかった時の短い字（HUD の横） */
  private denied: { text: string; at: number } | null = null;
  /** v0.3.0: 段 4 を鍛えた瞬間（見えている黒岩の札を一斉に「弾く → n」へ） */
  private armorBreak = -1e9;
  private armorFrom = 0;
  private armorFromOre = 0;
  /** ゲームの時刻（ms、tick×100）。帯の古さはこれで測る（早送りの後に古い帯が出ない） */
  private gameMs = 0;
  /** 最後に掘った鉱石の輪（「今の輪」。割の札はこれと比べる） */
  private lastOreRing = 0;
  /** 070: 虫の補間（歩き 3 tick） */
  private bugInterp = new Interp(280);
  /** 070: 爆ぜの輪（ワールドの px・半径 px・出た時刻） */
  private blasts: { x: number; y: number; r: number; t0: number }[] = [];
  /** 070: 割れ目が開いた時刻（波が出た割れ目） */
  private crackOpen = new Map<number, number>();
  /** v0.2.0: 噛んだ虫（叩く向きの印を 0.9 秒出す） */
  private biters = new Map<string, { x: number; y: number; at: number }>();
  /** 070: 大きな連鎖の数字（盤面の真ん中に大きく） */
  private chainPop: { n: number; yen: number; at: number } | null = null;
  /** 074: 夕暮れの発表の溜め（向きごと・合計）、発表した予報、夜明けの戦績のカード、狭まった瞬間 */
  private rolls = [new RollReveal(), new RollReveal(), new RollReveal(), new RollReveal(), new RollReveal()];
  private duskFc: { fc: Forecast; counts: number[]; total: number; night: number; at: number; traps: number[] } | null = null;
  private dawnCard: { log: NightLog & { fled: number }; at: number; bursts: number[] } | null = null;
  /** v0.3.0: 今の夜に向きごとに穴が爆ぜた回数（夜明けの戦績のカードへ） */
  private nightBursts = [0, 0, 0, 0];
  private stageAt = -1e9;
  private trapPulse = [-1e9, -1e9, -1e9, -1e9];
  /** v0.2.0: 穴が爆ぜた（向きごと、画面の外なら縁を光らせる） */
  private pitFlash: { at: number; n: number; yen: number }[] = [0, 1, 2, 3].map(() => ({ at: -1e9, n: 0, yen: 0 }));

  constructor(private canvas: HTMLCanvasElement) {
    canvas.width = VIEW_W * S;
    canvas.height = VIEW_H * S + HUD_H + LEG_H;
    this.ctx = canvas.getContext('2d')!;
  }

  reset(): void {
    this.lastOreRing = 0;
    this.blasts = [];
    this.crackOpen.clear();
    this.biters.clear();
    this.chainPop = null;
    this.duskFc = null;
    this.dawnCard = null;
    this.nightBursts = [0, 0, 0, 0];
    for (const r of this.rolls) r.cancel();
    this.parts.clear();
    this.floats.clear();
    this.banners.clear();
    this.camX.v = null;
    this.camY.v = null;
  }

  /** 画面の px → ワールドのマス */
  toWorld(px: number, py: number): { x: number; y: number } {
    return { x: (px + this.cam.x) / S - 0.5, y: (py - HUD_H + this.cam.y) / S - 0.5 };
  }

  private push_(text: string, color: string, key: string, now: number, urgent = false): void {
    if (urgent) this.banners.pushUrgent(text, color, key, now, this.gameMs);
    else this.banners.push(text, color, key, now, this.gameMs);
  }

  /** 1 tick の出来事を演出にする */
  consume(s: GameState, ev: GameEvents): void {
    const now = this.now || performance.now();
    this.gameMs = s.tick * 100;
    for (const h of ev.hits) {
      if (h.ore && h.broke) this.lastOreRing = h.ring;
      const wx = h.x * S + S / 2;
      const wy = h.y * S + S / 2;
      this.lastSwing = now;
      this.flash.hit(`t${h.x},${h.y}`, now, 110);
      const col = RING_ROCK[h.ring] ?? '#777';
      if (h.broke) {
        this.parts.emit(wx, wy, { count: h.ore ? 22 : 14, colors: [col, '#cbb79a', '#3a3029'], speed: [60, 190], life: [0.35, 0.8], size: [2, 5], drag: 3 });
        this.parts.emit(wx, wy, { count: 6, colors: ['rgba(200,180,150,0.5)'], shape: 'smoke', speed: [10, 40], life: [0.5, 1], size: [8, 14] });
        this.shake.add(h.ore ? 0.22 : 0.1 + h.ring * 0.03);
        if (h.ore) {
          const gem = ORE_COLOR[ORE_OF_RING[h.ring]] ?? '#fff';
          this.parts.emit(wx, wy, { count: 14, colors: [gem, '#ffffff'], shape: 'spark', speed: [80, 220], life: [0.3, 0.7], size: [2, 4] });
          this.floats.add(wx, wy - 10, `+${RING_NAME[h.ring]}の鉱石 ¥${oreYen(h.ring)}`, gem, 14, 1.1);
        }
      } else {
        this.parts.emit(wx - (h.x - s.player.x) * 10, wy - (h.y - s.player.y) * 10, { count: 5, colors: [col, '#d8c8a8'], speed: [40, 120], life: [0.2, 0.45], size: [2, 3], drag: 4 });
        this.floats.addMerge(wx, wy - 14, `あと${h.left}`, h.left <= 2 ? '#7dff9a' : '#ffd08a', 12, 0.5, 30);
      }
    }
    for (const d of ev.deposits) {
      const wx = d.x * S + S / 2;
      const wy = d.y * S + S / 2;
      this.floats.add(wx, wy - 22, `+¥${d.yen}`, '#ffe066', 22, 1.4);
      this.parts.emit(wx, wy, { count: 10 + d.n * 3, colors: ['#ffd34a', '#fff1a0'], shape: 'circle', speed: [60, 160], life: [0.5, 0.9], size: [2, 4], gravity: 240, angle: -Math.PI / 2, spread: 1.6 });
      this.shake.add(Math.min(0.35, 0.08 + d.yen / 900));
      if (d.outpost) this.flash.hit('out' + d.x + ',' + d.y, now, 200);
    }
    if (ev.skillUp) {
      const b = ev.skillUp.hitsBefore;
      const a = ev.skillUp.hitsAfter;
      let msg = `腕前 Lv${ev.skillUp.skill}`;
      for (let r = 4; r >= 1; r--)
        if (a[r] < b[r]) {
          msg += `　${RING_NAME[r]}の壁 ${b[r]}打→${a[r]}打`;
          this.hitsDrop = now;
          break;
        }
      this.push_(msg, '#7dff9a', 'skill', now);
      this.floats.add(s.player.x * S + S / 2, s.player.y * S - 18, `腕前 Lv${ev.skillUp.skill}`, '#7dff9a', 16, 1.2);
    }
    if (ev.forged) {
      const f = ev.forged;
      const changes: string[] = [];
      for (let r = 1; r <= MAX_RING; r++) if (f.hitsAfter[r] < f.hitsBefore[r]) changes.push(`${RING_NAME[r]} ${f.hitsBefore[r]}→${f.hitsAfter[r]}`);
      this.push_(`道具を鍛えた 段${f.tier}（−¥${f.cost}）　${changes.slice(-2).join('　')}打`, TIER_COLOR[f.tier], 'forge' + f.tier, now);
      this.shake.add(0.5);
      this.forgePulse = now;
      if (f.tier === 4) {
        this.armorBreak = now;
        this.armorFrom = f.hitsBefore[5];
        this.armorFromOre = hitsFor(5, true, 3, s.player.skill);
      }
      this.hitsDrop = now;
      this.parts.emit(s.cx * S + S / 2, (s.cy - 0.55) * S + S / 2, { count: 40, colors: [TIER_COLOR[f.tier], '#fff6d0', '#ff9a3c'], shape: 'spark', speed: [90, 280], life: [0.4, 1], size: [2, 4] });
    }
    if (ev.placed) {
      this.push_(`出張所を置いた（−¥${ev.placed.cost}）　ここで預けられる`, '#ffb070', 'out' + ev.placed.x, now);
      this.parts.emit(ev.placed.x * S + S / 2, ev.placed.y * S + S / 2, { count: 26, colors: ['#9a6a36', '#e25b4a', '#ffdc7a'], speed: [60, 180], life: [0.4, 0.8], size: [2, 4], drag: 3 });
      this.shake.add(0.25);
    }
    if (ev.enteredRing) this.push_(`第${ev.enteredRing}の輪「${RING_NAME[ev.enteredRing]}」へ　鉱石 ¥${oreYen(ev.enteredRing)}`, '#9ad8ff', 'ring' + ev.enteredRing, now);
    if (ev.bagFull) this.floats.addMerge(s.player.x * S + S / 2, s.player.y * S - 24, '袋がいっぱい！', '#ffb070', 13, 0.9, 50);
    if (ev.lowStamina) {
      this.push_('帰り分の体力ぎりぎり！ 今すぐ帰る', '#ff6b6b', 'low', now);
      this.lastHurt = now;
    }
    if (ev.denied) {
      const d = ev.denied;
      const what = d.what === 'forge' ? '鍛える' : d.what === 'brew' ? '火薬を練る' : d.what === 'trap' ? '罠' : '出張所';
      const why =
        d.why === 'night'
          ? '夜の間は建てられない'
          : d.why === 'far'
            ? '拠点（炉）の隣で'
            : d.why === 'money'
              ? `¥${d.need} 足りない`
              : d.why === 'max'
                ? d.what === 'trap'
                  ? 'もう夜は来ない'
                  : 'もう上がない'
                : d.why === 'near'
                  ? `拠点から ${TUNE.outMinDist} マス以上で`
                  : '出張所どうしは 3 マス離す';
      this.denied = { text: `${what}: ${why}`, at: now };
      this.floats.addMerge(s.player.x * S + S / 2, s.player.y * S - 26, why, '#ff9a8a', 13, 1, 60);
    }
    if (ev.ringDone) {
      const next = Math.min(MAX_RING, ev.ringDone + 1);
      this.push_(`「${RING_NAME[ev.ringDone]}」の鉱石を掘り尽くした → 次は第${next}の輪「${RING_NAME[next]}」（¥${oreYen(next)}）`, '#ffcf6a', 'done' + ev.ringDone, now);
    }
    // ── 070: 群れ ──
    if (ev.hordeWarn) {
      const dirs = ev.hordeWarn.cracks.map((k) => s.cracks[k]?.dir ?? '?').join('・');
      // v0.3.0: 帯は短く（流れる字にしない）。向きは HUD・縁の矢印、火薬 0 の案内は HUD と炉の上の札
      void dirs;
      const pw = s.items[0] ? `火薬 ×${s.items[0]}` : '火薬 0';
      // v0.3.0: 続く夜では「群れの予告！」と「発表」を 1 本の帯「第 n 夜 発表」にまとめる（下の ev.dusk で出す）
      if (!s.chain) this.push_(`群れの予告！ ${Math.round(ev.hordeWarn.inTicks / 10)} 秒後 ${ev.hordeWarn.n} 体　${pw}`, '#ff6b6b', 'hwarn', now, true);
      this.shake.add(0.4);
    }
    if (ev.wave) {
      const dirs = ev.wave.cracks.map((k) => s.cracks[k]?.dir ?? '?').join('・');
      const sh = shellsOf(ev.wave.k - 1);
      this.push_(`第${ev.wave.k}波 ${ev.wave.n} 体${sh ? `（甲殻 ${sh}・爆ぜが効きにくい）` : ''}　${dirs} から`, '#ff8a6a', 'wave', now, true);
      for (const k of ev.wave.cracks) {
        this.crackOpen.set(k, now);
        const c = s.cracks[k];
        if (c) this.parts.emit(c.x * S + S / 2, c.y * S + S / 2, { count: 18, colors: ['#a070ff', '#ff6b6b', '#2a1a22'], speed: [40, 150], life: [0.4, 0.9], size: [2, 4], drag: 3 });
      }
    }
    for (const h of ev.bugHits) {
      const wx = h.x * S + S / 2;
      const wy = h.y * S + S / 2;
      this.lastSwing = now;
      this.flash.hit(`bc${h.x},${h.y}`, now, 140);
      this.parts.emit(wx, wy, { count: 6, colors: ['#fff6c0', '#c8f07a'], shape: 'spark', speed: [60, 160], life: [0.15, 0.35], size: [2, 3] });
      this.floats.addSum(wx, wy - 12, 'bh' + h.x + ',' + h.y, h.dmg, '#ffffff', 12, 0.5, 30, (v) => `${v.toFixed(0)}`);
      if (h.crack) {
        // v0.3.0: 殻割り（甲殻の殻が割れて爆ぜが効くようになる）
        this.parts.emit(wx, wy, { count: 16, colors: ['#8a6a4a', '#d9b98a', '#3a2a1a'], speed: [70, 200], life: [0.3, 0.7], size: [2, 4], drag: 2 });
        this.floats.addMerge(wx, wy - 30, '殻割り！ 爆ぜが効く', '#ffd9a0', 13, 1, 60);
        this.shake.add(0.25);
      }
    }
    for (const b of ev.blasts) {
      const wx = b.x * S + S / 2;
      const wy = b.y * S + S / 2;
      this.blasts.push({ x: wx, y: wy, r: b.r * S, t0: now });
      if (this.blasts.length > 60) this.blasts.shift();
      this.parts.emit(wx, wy, { count: 8, colors: ['#ffd24a', '#ff7a2a', '#fff1c0'], shape: 'spark', speed: [80, 240], life: [0.25, 0.55], size: [2, 4] });
    }
    if (ev.kills.length) {
      let yen = 0;
      for (const k of ev.kills) {
        yen += k.yen;
        const wx = k.x * S + S / 2;
        const wy = k.y * S + S / 2;
        this.parts.emit(wx, wy, { count: k.kind ? 18 : 8, colors: ['#a07a3c', '#5a3a1c', '#d8c070'], speed: [40, 160], life: [0.3, 0.7], size: [2, 4], drag: 3 });
        this.floats.addSum(wx, wy - 18, 'kill', k.yen, '#ffe066', 13, 0.8, 90, (v) => `+¥${Math.round(v)}`);
      }
      const n = ev.kills.length;
      this.shake.add(Math.min(0.6, 0.04 * n));
      if (n >= 10) {
        this.chainPop = { n, yen, at: now };
        this.push_(`${n} 体まとめて溶けた！ +¥${yen}`, '#ffb040', 'chain', now);
      }
    }
    for (const b of ev.biters) this.biters.set(`${b.x},${b.y}`, { x: b.x, y: b.y, at: now });
    if (ev.bitten > 0) {
      this.lastHurt = now;
      this.shake.add(0.12);
      this.floats.addSum(s.player.x * S + S / 2, s.player.y * S - 8, 'bite', -ev.bitten, '#ff6b6b', 13, 0.7, 40, (v) => `体力${Math.round(v)}`);
    }
    if (ev.healed > 0) this.floats.addSum(s.player.x * S + S / 2 + 14, s.player.y * S - 20, 'heal', ev.healed, '#7dff9a', 12, 0.8, 40, (v) => `+${v.toFixed(1)}`);
    if (ev.item) {
      const it = ev.item;
      const extra = it.id === 0 ? `　爆ぜ 半径 ${s.blastR.toFixed(1)}・強さ ${s.blastDmg.toFixed(0)}` : it.id === 1 ? `　1 打 ×${(1 + TUNE.whetK * it.n).toFixed(2)}` : `　倒すたび 噛まれた体力を +${(TUNE.fangK * it.n).toFixed(1)}`;
      this.push_(`${it.brewed ? `炉で練った（−¥${it.brewed}）` : '晶から'}「${ITEM_NAME[it.id]}」×${it.n}${extra}`, GEO_GLOW[it.id], 'item' + it.id, now);
      this.parts.emit(it.x * S + S / 2, it.y * S + S / 2, { count: 30, colors: [GEO_GLOW[it.id], '#c8f0ff', '#ffffff'], shape: 'spark', speed: [80, 260], life: [0.4, 1], size: [2, 4] });
      this.shake.add(0.3);
    }
    // ── 074: 予報・罠・夜 ──
    if (ev.stage) {
      this.stageAt = now;
      const st = ev.stage.stage;
      this.push_(`予報が狭まった（${STAGE_NAME[st]}）　${s.pit ? '穴' : '罠'} 1 つ ¥${s.trapPrices[st]}${st === 2 ? '＝今が最後、向きは確か' : ''}`, STAGE_COLOR[st], 'stage', now);
    }
    if (ev.trapBuilt) {
      const t = ev.trapBuilt;
      this.trapPulse[t.d] = now;
      this.floats.addMerge(s.player.x * S + S / 2, s.player.y * S - 30, s.pit ? `穴 ${DIR4[t.d]} → ${t.cap / TUNE.trapCap} つ（${t.cost ? `−¥${t.cost}` : '無料'}）` : `罠 ${DIR4[t.d]} → ${t.cap} 体（−¥${t.cost}）`, '#8ae0ff', 13, 1, 40);
      const c = s.cracks.find((q) => q.d4 === t.d);
      if (c) this.parts.emit(c.x * S + S / 2, c.y * S + S / 2, { count: 14, colors: ['#8a6a4a', '#c9a46a', '#8ae0ff'], speed: [40, 140], life: [0.3, 0.7], size: [2, 4], drag: 3 });
    }
    for (const t of ev.trapped) {
      const wx = t.x * S + S / 2;
      const wy = t.y * S + S / 2;
      this.trapPulse[t.d] = now;
      this.parts.emit(wx, wy, { count: t.kind ? 20 : 10, colors: ['#8ae0ff', '#c9a46a', '#3a2a1a'], speed: [50, 170], life: [0.3, 0.7], size: [2, 4], drag: 3 });
      if (s.pit) this.floats.addMerge(wx, wy - 26, `穴 ${s.held[t.d]}/${TUNE.trapCap}`, '#8ae0ff', 13, 0.9, 40);
      else this.floats.addSum(wx, wy - 26, 'trap' + t.d, 1, '#8ae0ff', 13, 0.9, 120, (v) => `罠 ${Math.round(v)} 体`);
    }
    // v0.2.0: 穴がいっぱい＝穴ごと爆ぜる（割れ目で大きな火柱、画面の外なら縁が光る）
    let pitN = 0;
    let pitYen = 0;
    for (const b of ev.pitBurst) {
      const wx = b.x * S + S / 2;
      const wy = b.y * S + S / 2;
      const pf = this.pitFlash[b.d];
      if (now - pf.at > 400) {
        pf.n = 0;
        pf.yen = 0;
      }
      pf.at = now;
      this.nightBursts[b.d] += b.n / TUNE.trapCap;
      pf.n += b.n;
      pf.yen += b.yen;
      pitN += b.n;
      pitYen += b.yen;
      this.parts.emit(wx, wy, { count: 46, colors: ['#8ae0ff', '#ffb040', '#ffe066', '#ffffff', '#3a2a1a'], shape: 'spark', speed: [120, 380], life: [0.4, 1.1], size: [2, 5], drag: 2 });
      this.parts.emit(wx, wy, { count: 18, colors: ['#6a5a4a', '#8a7a6a'], speed: [30, 110], life: [0.6, 1.3], size: [4, 8], drag: 2.5 });
      this.floats.addMerge(wx, wy - 40, `穴が爆ぜた ${pf.n} 体 +¥${pf.yen}`, '#ffe066', 16, 1.2, 60);
    }
    if (pitN) {
      this.shake.add(Math.min(0.6, 0.2 + pitN * 0.03));
      this.push_(`穴が爆ぜた！ ${pitN} 体 +¥${pitYen}`, '#8ae0ff', 'pit', now);
    }
    if (ev.dusk) {
      const d = ev.dusk;
      this.duskFc = { fc: d.fc, counts: d.counts, total: d.total, night: d.night, at: now, traps: d.traps };
      d.counts.forEach((v, i) => this.rolls[i].start(v, now, d.fc.dirs[i].lo, d.fc.dirs[i].hi, 900));
      this.rolls[4].start(d.total, now, d.fc.total.lo, d.fc.total.hi, 900);
      const main = d.counts.indexOf(Math.max(...d.counts));
      const pits = s.pit ? `　穴 ${d.traps.reduce((a, c) => a + c, 0) / TUNE.trapCap} つ` : '';
      if (s.chain) {
        const sec = ev.hordeWarn ? `${Math.round(ev.hordeWarn.inTicks / 10)} 秒後　` : '';
        const pw = s.items[0] ? `火薬 ×${s.items[0]}` : '火薬 0';
        this.push_(`第${d.night}夜 発表　${sec}${d.total} 体・いちばん多いのは ${DIR4[main]}（${d.counts[main]}）${pits}　${pw}`, '#ff6b6b', 'dusk', now, true);
      } else this.push_(`夕暮れ 第${d.night}夜 ${d.total} 体　いちばん多いのは ${DIR4[main]}（${d.counts[main]}）${pits}`, '#ff6b6b', 'dusk', now, true);
      this.shake.add(0.45);
    }
    if (ev.dawn) {
      this.dawnCard = { log: ev.dawn, at: now, bursts: this.nightBursts.map((v) => Math.round(v)) };
      this.nightBursts = [0, 0, 0, 0];
      const l = ev.dawn;
      // v0.2.0: 戦績はカード（盤面の右下）だけ。帯と二重にしない
      void l;
      if (!ev.dusk) this.duskFc = null;
    }
    if (ev.ended) {
      const m = s.metrics;
      this.push_(`終わり　点 ¥${Math.round(m.score)}` + (ev.ended.lost ? `（袋の ¥${ev.ended.lost} は失った）` : ''), '#ffe066', 'end', now);
    }
  }

  draw(s: GameState, now: number, dt: number): void {
    this.now = now;
    const ctx = this.ctx;
    const W = this.canvas.width;
    this.parts.update(dt);
    this.floats.update(dt);
    this.shake.update(dt);
    const p = s.player;
    const pi = this.interp.get('p', p.x, p.y, now);
    const tx = this.camX.update(pi.x * S + S / 2 - (VIEW_W * S) / 2, dt);
    const ty = this.camY.update(pi.y * S + S / 2 - (VIEW_H * S) / 2, dt);
    const sh = this.shake.offset(now, 8);
    this.cam = { x: tx, y: ty };
    ctx.fillStyle = '#0b0a09';
    ctx.fillRect(0, 0, W, this.canvas.height);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, HUD_H, W, VIEW_H * S);
    ctx.clip();
    ctx.translate(-tx + sh.x, HUD_H - ty + sh.y);
    const x0 = Math.max(0, Math.floor(tx / S) - 1);
    const y0 = Math.max(0, Math.floor(ty / S) - 1);
    const x1 = Math.min(s.w - 1, x0 + VIEW_W + 2);
    const y1 = Math.min(s.h - 1, y0 + VIEW_H + 2);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const i = y * s.w + x;
        const c = s.cell[i];
        const r = s.ring[i];
        const X = x * S;
        const Y = y * S;
        if (c === 0 || c === 4) tileRingFloor(ctx, X, Y, S, x, y, Math.min(5, r));
        else if (c === 6) {
          const k = s.cracks.findIndex((q) => q.x === x && q.y === y);
          const soon = s.hordeWarnTick > 0 && s.nextWaveCracks.includes(k) ? Math.max(0, 1 - (s.nextWaveTick - s.tick) / 80) : 0;
          const op = Math.max(0, 1 - (now - (this.crackOpen.get(k) ?? -1e9)) / 700);
          drawBedrockCrack(ctx, X, Y, S, soon, now, op);
        } else if (c === 5) {
          const max = TUNE.geoHp * wallHp(r);
          tileRingRock(ctx, X, Y, S, x, y, r, 0);
          drawGeode(ctx, X, Y, S, s.geode[i], now / 1000, max > 0 ? 1 - s.hp[i] / max : 0);
          const fl = this.flash.level(`t${x},${y}`, now, 110);
          if (fl > 0) {
            ctx.fillStyle = `rgba(255,255,255,${0.45 * fl})`;
            ctx.fillRect(X, Y, S, S);
          }
        } else if (c === 3) {
          ctx.fillStyle = '#0f0f14';
          ctx.fillRect(X, Y, S, S);
          ctx.fillStyle = '#1c1c26';
          ctx.fillRect(X + 3, Y + 3, S - 6, S - 6);
        } else {
          const max = (c === 2 ? TUNE.oreHp : 1) * wallHp(r);
          const dmg = max > 0 ? 1 - s.hp[i] / max : 0;
          tileRingRock(ctx, X, Y, S, x, y, r, dmg);
          if (c === 2) oreOverlay(ctx, X, Y, S, x, y, ORE_OF_RING[r], now / 1000);
          const fl = this.flash.level(`t${x},${y}`, now, 110);
          if (fl > 0) {
            ctx.fillStyle = `rgba(255,255,255,${0.45 * fl})`;
            ctx.fillRect(X, Y, S, S);
          }
        }
      }
    // 074: 割れ目の罠（杭の穴）。向きごとに、割れ目の内側のマスに杭と「罠 n 体」
    const freeLeft = this.freeLeft(s);
    if (s.nights > 0) {
      for (let d = 0; d < 4; d++) {
        const own = s.cracks.filter((c) => c.d4 === d);
        for (const c of own) {
          if (c.x < x0 - 1 || c.x > x1 + 1 || c.y < y0 - 1 || c.y > y1 + 1) continue;
          const X = c.x * S;
          const Y = c.y * S;
          const pulse = Math.max(0, 1 - (now - this.trapPulse[d]) / 500);
          if (s.traps[d] > 0) {
            drawSpike(ctx, X, Y, S, false, s.pit ? Math.min(1, s.held[d] / TUNE.trapCap + 0.25) : Math.min(1, s.traps[d] / (TUNE.trapCap * 3)), now / 1000);
            if (pulse > 0) {
              ctx.fillStyle = `rgba(138,224,255,${0.5 * pulse})`;
              ctx.fillRect(X, Y, S, S);
            }
          }
          const lab = s.pit
            ? s.traps[d] > 0
              ? `${DIR4[d]} 穴 ${s.held[d]}/${TUNE.trapCap}（残り ${Math.ceil(s.traps[d] / TUNE.trapCap)} つ）`
              : `${DIR4[d]} 穴なし`
            : s.traps[d] > 0
              ? `${DIR4[d]} 罠 ${s.traps[d]} 体`
              : `${DIR4[d]} 罠なし`;
          const freeing = freeLeft > 0 && s.held[d] > 0;
          drawRingLabel(ctx, X + S / 2, Y - S * 0.35, freeing ? `${DIR4[d]} 穴 ${s.held[d]} 体が出てくる ${Math.ceil(freeLeft / 10)}` : lab, freeing ? '#ff9a6a' : s.traps[d] > 0 ? '#8ae0ff' : '#888');
          // v0.3.0: 次の夜の穴（今の夜の後に据わる）は上に薄く「次の夜 +n」
          if (s.pit && s.chain && s.night > 0 && s.trapsNext[d] > 0) {
            ctx.save();
            ctx.globalAlpha = 0.6;
            drawRingLabel(ctx, X + S / 2, Y - S * 1.0, `次の夜 +${s.trapsNext[d] / TUNE.trapCap}`, '#b8e8ff');
            ctx.restore();
          }
        }
      }
    }
    // 輪の境目（v0.2.0: 太い二重の円と、上下左右に「第n の輪 名前 ¥」の札。次の輪の色で描く）
    ctx.save();
    const rs = [TUNE.r1, TUNE.r2, TUNE.r3, TUNE.r4];
    const rc = ['#d0a060', '#e08a6a', '#b8c0cc', '#8aa8ff', '#c98aff'];
    const ccx = s.cx * S + S / 2;
    const ccy = s.cy * S + S / 2;
    for (let k = 0; k < rs.length; k++) {
      const next = k + 2;
      if (next > MAX_RING || rs[k] >= (next === 5 ? TUNE.r5 : 99)) continue;
      const R = rs[k] * S - S * 0.5;
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.lineWidth = 6;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(ccx, ccy, R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = rc[k + 1] + 'cc';
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 6]);
      ctx.beginPath();
      ctx.arc(ccx, ccy, R, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    for (let k = 0; k < rs.length; k++) {
      const next = k + 2;
      if (next > MAX_RING || rs[k] >= (next === 5 ? TUNE.r5 : 99)) continue;
      const R = rs[k] * S - S * 0.5;
      const lab = `第${next}の輪 ${RING_NAME[next]} ¥${oreYen(next)}` + (next === 5 ? '（段4から）' : '');
      // v0.3.0: 隣り合う輪の札が左右の端で重ならないよう、1 つおきに 45° ずらす（上下左右 ↔ 斜め 4 つ）
      const off = k % 2 ? Math.PI / 4 : 0;
      for (let q = 0; q < 4; q++) {
        const ang = off + (q * Math.PI) / 2;
        drawRingLabel(ctx, ccx + Math.cos(ang) * R, ccy + Math.sin(ang) * R, lab, rc[k + 1]);
      }
    }
    // 拠点・出張所
    drawRingCore(ctx, s.cx * S + S / 2, s.cy * S + S / 2, S, p.tier, now, Math.max(0, 1 - (now - this.forgePulse) / 600));
    if (!s.items[0] && s.hordeAt && !s.over) {
      // v0.3.0: 火薬 0 の案内を炉の上の札に（帯には出さない）
      const t = s.nextBrewCost ? `火薬 0 → 隣で B ¥${s.nextBrewCost}` : '火薬 0 → 晶を割る';
      const blink = 0.75 + 0.25 * Math.sin(now / 160);
      ctx.save();
      ctx.globalAlpha = blink;
      drawRingLabel(ctx, s.cx * S + S / 2, s.cy * S - S * 1.15, t, '#ff8a6a');
      ctx.restore();
    }
    for (const o of s.outposts) drawOutpost(ctx, o.x * S, o.y * S, S, now, Math.min(1, o.got / 300), this.flash.level('out' + o.x + ',' + o.y, now, 200));
    // v0.3.0: 段 4 を鍛えた瞬間、見えている黒岩（床に面した壁・鉱石）の札を一斉に「弾く → n」へ光らせる（1.8 秒）
    const ab = (now - this.armorBreak) / 1800;
    if (ab >= 0 && ab < 1) {
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const i = y * s.w + x;
          const c = s.cell[i];
          if ((c !== 1 && c !== 2) || s.ring[i] !== 5) continue;
          let open = false;
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const j = (y + dy) * s.w + x + dx;
            if (j >= 0 && j < s.cell.length && s.cell[j] === 0) open = true;
          }
          if (!open) continue;
          // 内から外へ波のように（拠点からの距離で少し遅らせる）
          const dly = Math.min(0.35, (Math.sqrt((x - s.cx) ** 2 + (y - s.cy) ** 2) - TUNE.r4) * 0.04);
          const k = (ab - dly) / (1 - dly);
          if (k < 0) continue;
          const X = x * S + S / 2;
          const Y = y * S + S / 2;
          const a = k > 0.8 ? (1 - k) / 0.2 : 1;
          ctx.save();
          ctx.globalAlpha = Math.max(0, a);
          if (k < 0.3) {
            ctx.fillStyle = `rgba(217,160,255,${0.5 * (1 - k / 0.3)})`;
            ctx.fillRect(X - S / 2, Y - S / 2, S, S);
            drawHitTag(ctx, X, Y, c === 2 ? this.armorFromOre : this.armorFrom, false, { text: '弾く', color: '#d9a0ff' });
          } else {
            const pop = k < 0.4 ? easeOutBack((k - 0.3) / 0.1) : 1;
            ctx.fillStyle = `rgba(255,255,255,${0.35 * Math.max(0, 1 - (k - 0.3) / 0.3)})`;
            ctx.fillRect(X - S / 2, Y - S / 2, S, S);
            ctx.translate(X, Y);
            ctx.scale(pop, pop);
            drawHitTag(ctx, 0, 0, c === 2 ? s.hitsOre[5] : s.hitsWall[5], true, { text: '効く！', color: '#7dff9a' });
          }
          ctx.restore();
        }
    }
    // 隣の壁の打数の札
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = p.x + dx;
      const ny = p.y + dy;
      if (nx < 0 || ny < 0 || nx >= s.w || ny >= s.h) continue;
      const i = ny * s.w + nx;
      const c = s.cell[i];
      if (c !== 1 && c !== 2 && c !== 5) continue;
      if (s.bugs.some((b) => b.x === nx && b.y === ny)) continue;
      const hard = c === 2 || c === 5;
      const full = hard ? hitsFor(s.ring[i], true, p.tier, p.skill, s.items[1]) : s.hitsWall[s.ring[i]];
      const max = (c === 2 ? TUNE.oreHp : c === 5 ? TUNE.geoHp : 1) * wallHp(s.ring[i]);
      const left = Math.max(1, Math.round((full * s.hp[i]) / max));
      const facing = p.face.dx === dx && p.face.dy === dy;
      // v0.2.0: 鍛えれば何打になるかを札の下に（黒岩は「段4から」）。打数が半分以下になる時だけ
      const nextFull = hard ? s.hitsOreNext[s.ring[i]] : s.hitsWallNext[s.ring[i]];
      const nextLeft = Math.max(1, Math.round((nextFull * s.hp[i]) / max));
      let sub: { text: string; color: string } | null = null;
      if (s.ring[i] === 5 && p.tier < 4) sub = { text: '弾く 段4から', color: '#d9a0ff' };
      else if (p.tier < 4 && left >= 6 && nextLeft * 2 <= left) sub = { text: `鍛えれば ${nextLeft}`, color: '#ffd34a' };
      drawHitTag(ctx, nx * S + S / 2, ny * S + S / 2, left, facing, facing ? sub : null);
    }
    // 070: 虫（壁の中は土の盛り上がりと半透明の体、甲殻は HP の棒）
    const keys: number[] = [];
    // v0.3.0: 穴に溜まった虫は 1 マスに重ねず、小さく 3×2 に並べる（何体溜まったかが数えられる）
    const heldSlot = new Map<string, number>();
    for (const b of s.bugs) {
      keys.push(b.id);
      if (b.x < x0 - 1 || b.x > x1 + 1 || b.y < y0 - 1 || b.y > y1 + 1) continue;
      const bi = this.bugInterp.get(b.id, b.x, b.y, now);
      let X = bi.x * S + S / 2;
      let Y = bi.y * S + S / 2;
      let size = b.kind ? S * 1.6 : S * 1.25;
      if (b.held !== undefined) {
        const hk = `${b.x},${b.y}`;
        const i = heldSlot.get(hk) ?? 0;
        heldSlot.set(hk, i + 1);
        X = b.x * S + S / 2 + ((i % 3) - 1) * S * 0.32;
        Y = b.y * S + S / 2 + ((Math.floor(i / 3) % 2) - 0.5) * S * 0.36;
        size *= 0.5;
        const fl = this.flash.level(`bc${b.x},${b.y}`, now, 140);
        ctx.save();
        ctx.strokeStyle = 'rgba(138,224,255,0.8)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(X, Y + size * 0.2, size * 0.42, size * 0.24, 0, 0, Math.PI * 2);
        ctx.stroke();
        drawCaveBug(ctx, X, Y, size, b.kind ? 'charger' : 'mite', i % 2 ? 1 : -1, { walk: 0, flash: fl, t: now + b.id * 97, bite: 0 });
        ctx.restore();
        continue;
      }
      const fl = this.flash.level(`bc${b.x},${b.y}`, now, 140);
      const near = Math.abs(b.x - p.x) + Math.abs(b.y - p.y) <= 1;
      if (b.burrow) drawBurrowMound(ctx, X, Y, S, (now / 400 + b.id * 0.13) % 1);
      // 危ない物の印: 足元の赤い輪（暗い岩の上でも虫が見える）
      ctx.save();
      ctx.strokeStyle = `rgba(255,70,70,${near ? 0.9 : 0.55})`;
      ctx.lineWidth = near ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.ellipse(X, Y + S * 0.18, S * (b.kind ? 0.46 : 0.36), S * (b.kind ? 0.26 : 0.2), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      ctx.save();
      if (b.burrow) ctx.globalAlpha = 0.55;
      else drawShadow(ctx, X, Y + size * 0.4, size * 0.6);
      drawCaveBug(ctx, X, Y, size, b.kind ? 'charger' : 'mite', b.x < p.x ? 1 : -1, { walk: bi.walk, flash: fl, t: now, bite: near ? 0.5 + 0.5 * Math.sin(now / 80 + b.id) : 0 });
      ctx.restore();
      if (b.kind || b.hp < b.maxHp) {
        const k = Math.max(0, b.hp / b.maxHp);
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(X - S * 0.35, Y - size * 0.62, S * 0.7, 4);
        ctx.fillStyle = k > 0.5 ? '#9be05a' : '#ff8a4a';
        ctx.fillRect(X - S * 0.35, Y - size * 0.62, S * 0.7 * k, 4);
        if (b.kind) {
          // v0.3.0: 甲殻の殻の印（爆ぜで減りにくい理由を盤面で）。手で割ると割れた殻＋爆ぜの効きが上がる
          const by = Y - size * 0.62 + 2;
          const sx = X - S * 0.35 - 6;
          ctx.save();
          ctx.fillStyle = b.cracked ? '#6a5040' : '#c9a46a';
          ctx.strokeStyle = '#2a1a0a';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(sx, by, 4.5, Math.PI, 0);
          ctx.lineTo(sx + 4.5, by + 2);
          ctx.lineTo(sx - 4.5, by + 2);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          if (b.cracked) {
            ctx.strokeStyle = '#ffd9a0';
            ctx.beginPath();
            ctx.moveTo(sx - 1, by - 4);
            ctx.lineTo(sx + 1, by - 1);
            ctx.lineTo(sx - 1, by + 2);
            ctx.stroke();
          }
          const pct = Math.round((b.cracked ? TUNE.shellCrack : TUNE.shellBlast) * 100);
          ctx.font = 'bold 9px sans-serif';
          ctx.textAlign = 'center';
          const lt = b.cracked ? `割れ 爆ぜ${pct}%` : `殻 爆ぜ${pct}%`;
          // 字の下に暗い札（虫が重なっても読める）
          const tw = ctx.measureText(lt).width + 6;
          ctx.fillStyle = 'rgba(20,12,6,0.85)';
          ctx.fillRect(X - tw / 2, by - 14, tw, 12);
          ctx.strokeStyle = b.cracked ? '#ffd9a0' : '#c9a46a';
          ctx.lineWidth = 1;
          ctx.strokeRect(X - tw / 2 + 0.5, by - 13.5, tw - 1, 11);
          ctx.fillStyle = b.cracked ? '#ffd9a0' : '#e8c890';
          ctx.fillText(lt, X, by - 5);
          ctx.restore();
        }
      }
    }
    if (s.tick % 20 === 0) this.bugInterp.keep(keys);
    // 爆ぜの輪
    this.blasts = this.blasts.filter((b) => now - b.t0 < 380);
    for (const b of this.blasts) drawBlastRing(ctx, b.x, b.y, b.r, (now - b.t0) / 380);
    // 自分
    const swingK = Math.max(0, 1 - (now - this.lastSwing) / 260);
    const face = p.face.dx !== 0 ? p.face.dx : pi.face;
    drawShadow(ctx, pi.x * S + S / 2, pi.y * S + S * 0.92, S * 0.6);
    drawPlayer(ctx, pi.x * S + S / 2, pi.y * S + S / 2, S * 1.05, {
      face,
      tool: 'pick',
      lamp: true,
      walk: pi.walk,
      swing: swingK > 0 ? 1 - swingK : 0,
      squash: swingK > 0.6 ? -0.08 : 0,
      idle: now,
      glow: p.bag.length >= TUNE.bag ? '#ffb070' : null,
      body: TIER_COLOR[p.tier],
    });
    // 袋の中身（頭上の小さな粒）
    for (let k = 0; k < p.bag.length; k++) {
      ctx.fillStyle = ORE_COLOR[ORE_OF_RING[p.bag[k]]] ?? '#fff';
      ctx.beginPath();
      ctx.arc(pi.x * S + S / 2 - ((p.bag.length - 1) * 5) / 2 + k * 5, pi.y * S - 6, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    // v0.2.0: 噛んでいる虫へ「叩く」向きの印（自分から虫へ赤い矢印、押す向き）
    for (const [k, b] of this.biters) {
      const age = now - b.at;
      if (age > 900 || s.over) {
        this.biters.delete(k);
        continue;
      }
      const dx = b.x - p.x;
      const dy = b.y - p.y;
      if (Math.abs(dx) + Math.abs(dy) !== 1 || !s.bugs.some((q) => q.x === b.x && q.y === b.y)) continue;
      const a = 1 - age / 900;
      const px = pi.x * S + S / 2;
      const py = pi.y * S + S / 2;
      const bob = Math.sin(now / 70) * 2;
      const hx = px + dx * (S * 0.62 + bob);
      const hy = py + dy * (S * 0.62 + bob);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = '#ff4a4a';
      ctx.strokeStyle = '#2a0808';
      ctx.lineWidth = 2;
      ctx.beginPath();
      // 矢印の先（虫の向き）
      ctx.moveTo(hx + dx * S * 0.2, hy + dy * S * 0.2);
      ctx.lineTo(hx - dy * S * 0.16, hy + dx * S * 0.16);
      ctx.lineTo(hx + dy * S * 0.16, hy - dx * S * 0.16);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      // v0.3.0: 字は矢印の先の脇（頭上の袋の粒と重ねない）。横なら矢印の下、縦なら矢印の外側の横
      const tipX = hx + dx * S * 0.2;
      const tipY = hy + dy * S * 0.2;
      const lx = tipX + (dy ? S * 0.62 : dx * 2);
      const ly = tipY + (dx ? S * 0.5 : 4);
      ctx.strokeText('叩く', lx, ly);
      ctx.fillStyle = '#ffd0d0';
      ctx.fillText('叩く', lx, ly);
      ctx.restore();
    }
    this.parts.draw(ctx, 0, 0);
    ctx.restore();

    // 地下の暗さ（自分のランプ・炉・出張所の明かりだけ抜く）
    const spots = [
      { x: pi.x * S + S / 2 - tx, y: pi.y * S + S / 2 - ty + HUD_H, r: S * 5.2, power: 1, flicker: 0.05 },
      { x: s.cx * S + S / 2 - tx, y: s.cy * S + S / 2 - ty + HUD_H, r: S * 5, power: 1, flicker: 0.08 },
      ...s.outposts.map((o) => ({ x: o.x * S + S / 2 - tx, y: o.y * S + S / 2 - ty + HUD_H, r: S * 3, power: 0.9, flicker: 0.1 })),
      ...this.blasts.slice(-12).map((b) => ({ x: b.x - tx, y: b.y - ty + HUD_H, r: b.r * 1.6 + S, power: 1, flicker: 0 })),
    ];
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, HUD_H, W, VIEW_H * S);
    ctx.clip();
    this.light.draw(ctx, 0, 0, W, this.canvas.height, 0.58, '#05060c', spots, now);
    // 数字のポップは暗さの上に（暗い所の「+¥」も読める）
    ctx.translate(-tx + sh.x, HUD_H - ty + sh.y);
    // v0.2.0: 晶は暗さの上に中身の色の光と小さな印（暗い所でも「あそこに火薬の実」と分かる）
    {
      const gx0 = Math.floor(tx / S) - 1;
      const gy0 = Math.floor(ty / S) - 1;
      for (let y = Math.max(0, gy0); y < Math.min(s.h, gy0 + VIEW_H + 3); y++)
        for (let x = Math.max(0, gx0); x < Math.min(s.w, gx0 + VIEW_W + 3); x++) {
          const i = y * s.w + x;
          if (s.cell[i] !== 5) continue;
          const gc = GEO_GLOW[s.geode[i]] ?? '#9ad8ff';
          const X = x * S + S / 2;
          const Y = y * S + S / 2;
          const pulse = 0.5 + 0.5 * Math.sin(now / 330 + x * 0.7 + y * 0.3);
          const g = ctx.createRadialGradient(X, Y, 0, X, Y, S * 0.95);
          g.addColorStop(0, gc + 'aa');
          g.addColorStop(1, gc + '00');
          ctx.globalAlpha = 0.35 + 0.3 * pulse;
          ctx.fillStyle = g;
          ctx.fillRect(X - S, Y - S, S * 2, S * 2);
          ctx.globalAlpha = 0.75 + 0.25 * pulse;
          drawItemIcon(ctx, X - S * 0.22, Y - S * 0.22, S * 0.44, GEO_ITEM[s.geode[i]] ?? 'powder');
          // 4 方向のきらめき
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.2;
          const L = S * (0.28 + 0.16 * pulse);
          ctx.beginPath();
          ctx.moveTo(X + S * 0.3, Y - S * 0.3 - L * 0.5);
          ctx.lineTo(X + S * 0.3, Y - S * 0.3 + L * 0.5);
          ctx.moveTo(X + S * 0.3 - L * 0.5, Y - S * 0.3);
          ctx.lineTo(X + S * 0.3 + L * 0.5, Y - S * 0.3);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
    }
    this.floats.draw(ctx, 0, 0);
    ctx.restore();
    this.drawEdgeArrows(s, now, tx, ty);
    this.drawPitEdges(s, now, tx, ty);
    if (this.chainPop && now - this.chainPop.at < 1300 && !s.over) {
      const k = (now - this.chainPop.at) / 1300;
      const pop = k < 0.15 ? easeOutBack(k / 0.15) : 1;
      ctx.save();
      ctx.globalAlpha = k > 0.7 ? (1 - k) / 0.3 : 1;
      ctx.translate(W / 2, HUD_H + VIEW_H * S * 0.68);
      ctx.scale(pop, pop);
      ctx.font = 'bold 44px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(40,10,0,0.85)';
      const t = `${this.chainPop.n} 体！`;
      ctx.strokeText(t, 0, 0);
      ctx.fillStyle = '#ffb040';
      ctx.fillText(t, 0, 0);
      ctx.font = 'bold 20px sans-serif';
      ctx.strokeText(`+¥${this.chainPop.yen}`, 0, 34);
      ctx.fillStyle = '#ffe066';
      ctx.fillText(`+¥${this.chainPop.yen}`, 0, 34);
      ctx.restore();
    }
    this.drawMinimap(s);
    this.drawForecast(s, now);
    this.drawDawnCard(s, now);
    this.drawFreeWarn(s, now);
    this.drawHud(s, now);
    this.drawLegend(s);
    // 帯の文字
    const bn = this.banners.get(now, 2400, 6000, s.tick * 100);
    if (bn) {
      const k = bn.k;
      const a = k < 0.15 ? easeOutBack(k / 0.15) : k > 0.8 ? (1 - k) / 0.2 : 1;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, a));
      ctx.font = 'bold 22px sans-serif';
      const txt = bn.b.text + (bn.b.n > 1 ? ` ×${bn.b.n}` : '');
      const tw = ctx.measureText(txt).width + 40;
      const by = HUD_H + 40;
      ctx.fillStyle = 'rgba(10,10,16,0.82)';
      ctx.fillRect(W / 2 - tw / 2, by - 22, tw, 44);
      ctx.strokeStyle = bn.b.color;
      ctx.lineWidth = 2;
      ctx.strokeRect(W / 2 - tw / 2, by - 22, tw, 44);
      ctx.fillStyle = bn.b.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, W / 2, by + 1);
      ctx.restore();
    }
    // 帰り分ぎりぎりの縁
    const lowK = !s.over && p.bag.length && s.homeDist >= 0 && p.stamina - s.homeCost < 25 ? 0.5 + 0.5 * Math.sin(now / 140) : Math.max(0, 1 - (now - this.lastHurt) / 800);
    if (lowK > 0) {
      ctx.save();
      ctx.strokeStyle = `rgba(255,70,70,${0.55 * lowK})`;
      ctx.lineWidth = 10;
      ctx.strokeRect(5, HUD_H + 5, W - 10, VIEW_H * S - 10);
      ctx.restore();
    }
    if (!s.over) hereMarker(ctx, pi.x * S + S / 2 - tx + sh.x, pi.y * S + S - ty + HUD_H + sh.y, S, now);
    if (s.over) {
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(0, HUD_H, W, VIEW_H * S);
      ctx.fillStyle = '#ffe066';
      ctx.font = 'bold 34px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`点 ¥${Math.round(s.metrics.score)}`, W / 2, HUD_H + VIEW_H * S * 0.42);
      ctx.font = '17px sans-serif';
      ctx.fillStyle = '#e8e8e8';
      const m = s.metrics;
      ctx.fillText(`預けた ¥${m.banked} − 使った ¥${m.spent}（炉 ¥${m.forgeSpent}・出張所 ¥${m.outpostSpent}）${m.lostBag ? `　袋で失った ¥${m.lostBag}` : ''}`, W / 2, HUD_H + VIEW_H * S * 0.42 + 34);
      ctx.fillText(`輪ごと ¥: 土 ${m.yenByRing[1]}・粘土 ${m.yenByRing[2]}・石 ${m.yenByRing[3]}・硬岩 ${m.yenByRing[4]}・黒岩 ${m.yenByRing[5]}　道具 段${m.tier}・腕前 Lv${m.skill}`, W / 2, HUD_H + VIEW_H * S * 0.42 + 60);
      ctx.fillStyle = '#ffcf9a';
      ctx.fillText(`群れの戦績: 第${m.waves}波まで・倒した ${m.kills} 体（打って ${m.killsHit}・爆ぜで ${m.killsBlast}）・1 瞬の最多 ${m.maxChain} 体・+¥${m.bounty}`, W / 2, HUD_H + VIEW_H * S * 0.42 + 86);
      ctx.fillText(`噛まれた 体力 −${m.bitten}・吸い牙で +${m.healed.toFixed(0)}　拾い物: 火薬の実 ${m.items[0]}・研ぎ石 ${m.items[1]}・吸い牙 ${m.items[2]}`, W / 2, HUD_H + VIEW_H * S * 0.42 + 110);
      ctx.fillStyle = '#8ae0ff';
      ctx.fillText(
        s.pit
          ? `穴: ${m.trapsBought} つ（−¥${m.trapSpent}、朝 ${m.buysByStage[0]}・昼 ${m.buysByStage[1]}・夕 ${m.buysByStage[2]}）・爆ぜた ${m.pitBursts} 回 ${m.pitKills} 体・溜まりきらずに出てきた ${m.pitFreed} 体`
          : `罠: ${m.trapsBought} つ（−¥${m.trapSpent}、朝 ${m.buysByStage[0]}・昼 ${m.buysByStage[1]}・夕 ${m.buysByStage[2]}）・落とした ${m.trapKills + m.trapCracks} 体・使わずに壊れた ${m.trapWaste} 体分`,
        W / 2,
        HUD_H + VIEW_H * S * 0.42 + 134,
      );
      ctx.fillStyle = '#e8e8e8';
      ctx.fillText('Enter でもう一度（次のシード）', W / 2, HUD_H + VIEW_H * S * 0.42 + 164);
      ctx.restore();
    }
  }

  /** 070: 次の波が出る割れ目が画面の外なら、縁に矢印（予告の間ずっと、8 秒前から強く） */
  private drawEdgeArrows(s: GameState, now: number, tx: number, ty: number): void {
    if (!s.hordeWarnTick || s.over) return;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const left = s.nextWaveTick - s.tick;
    const urg = left < 80 ? 20 : 4;
    for (const k of s.nextWaveCracks) {
      const c = s.cracks[k];
      if (!c) continue;
      const sx = c.x * S + S / 2 - tx;
      const sy = c.y * S + S / 2 - ty;
      if (sx > 0 && sx < W && sy > 0 && sy < VIEW_H * S) continue;
      const cx = W / 2;
      const cy = (VIEW_H * S) / 2;
      const a = Math.atan2(sy - cy, sx - cx);
      const m = 26;
      const kx = Math.cos(a) > 0 ? (W - m - cx) / Math.cos(a) : (m - cx) / Math.cos(a);
      const ky = Math.sin(a) > 0 ? (VIEW_H * S - m - cy) / Math.sin(a) : (m - cy) / Math.sin(a);
      const d = Math.min(Math.abs(kx), Math.abs(ky));
      const ax = cx + Math.cos(a) * d;
      const ay = HUD_H + cy + Math.sin(a) * d;
      drawGuideArrow(ctx, ax, ay, a, 26, now, left < 80 ? '#ff5a5a' : '#ff9a8a', urg);
      ctx.save();
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffd0d0';
      ctx.fillText(`${c.dir}の割れ目`, ax - Math.cos(a) * 30, ay - Math.sin(a) * 22);
      ctx.restore();
    }
  }

  /** v0.2.0: 画面の外の割れ目で穴が爆ぜたら、その向きの縁を 1.4 秒光らせて「北の穴 12 体 +¥96」 */
  private drawPitEdges(s: GameState, now: number, tx: number, ty: number): void {
    if (s.over) return;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = VIEW_H * S;
    for (let d = 0; d < 4; d++) {
      const pf = this.pitFlash[d];
      const k = (now - pf.at) / 1400;
      if (k < 0 || k >= 1) continue;
      const own = s.cracks.filter((c) => c.d4 === d);
      const vis = own.some((c) => {
        const sx = c.x * S + S / 2 - tx;
        const sy = c.y * S + S / 2 - ty;
        return sx > 0 && sx < W && sy > 0 && sy < H;
      });
      if (vis) continue;
      const a = (1 - k) * (0.55 + 0.45 * Math.sin(k * 24));
      ctx.save();
      const g = 34;
      const grad =
        d === 0 ? ctx.createLinearGradient(0, HUD_H, 0, HUD_H + g) : d === 2 ? ctx.createLinearGradient(0, HUD_H + H, 0, HUD_H + H - g) : d === 1 ? ctx.createLinearGradient(W, 0, W - g, 0) : ctx.createLinearGradient(0, 0, g, 0);
      grad.addColorStop(0, `rgba(138,224,255,${0.85 * a})`);
      grad.addColorStop(1, 'rgba(138,224,255,0)');
      ctx.fillStyle = grad;
      if (d === 0) ctx.fillRect(0, HUD_H, W, g);
      else if (d === 2) ctx.fillRect(0, HUD_H + H - g, W, g);
      else if (d === 1) ctx.fillRect(W - g, HUD_H, g, H);
      else ctx.fillRect(0, HUD_H, g, H);
      ctx.font = 'bold 15px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(0,10,20,0.85)';
      ctx.globalAlpha = Math.min(1, (1 - k) * 2);
      const t = `${DIR4[d]}の穴が爆ぜた ${pf.n} 体 +¥${pf.yen}`;
      const px = d === 1 ? W - 110 : d === 3 ? 110 : W / 2;
      const py = d === 0 ? HUD_H + 22 : d === 2 ? HUD_H + H - 22 : HUD_H + H / 2;
      ctx.strokeText(t, px, py);
      ctx.fillStyle = '#c8f4ff';
      ctx.fillText(t, px, py);
      ctx.restore();
    }
  }

  private drawMinimap(s: GameState): void {
    const ctx = this.ctx;
    const k = 2.4;
    const mw = s.w * k;
    // v0.3.0: 段 4 を鍛えた直後は、地図の黒岩の輪が緑に光る（盤面に黒岩が見えていない拠点でも「効く」が分かる）
    const ab0 = (this.now - this.armorBreak) / 2400;
    const ab = ab0 >= 0 && ab0 < 1 ? (1 - ab0) * (0.6 + 0.4 * Math.sin(ab0 * 30)) : 0;
    const X = this.canvas.width - mw - 8;
    const Y = HUD_H + 8;
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = '#000';
    ctx.fillRect(X - 3, Y - 3, mw + 6, mw + 6);
    for (let y = 0; y < s.h; y++)
      for (let x = 0; x < s.w; x++) {
        const i = y * s.w + x;
        const c = s.cell[i];
        if (c === 3) continue;
        ctx.fillStyle = c === 0 ? '#d8c7a0' : c === 4 ? '#ff9a3c' : c === 2 ? ORE_COLOR[ORE_OF_RING[s.ring[i]]] : RING_ROCK[s.ring[i]];
        ctx.fillRect(X + x * k, Y + y * k, k, k);
        if (ab > 0 && s.ring[i] === 5 && c !== 0) {
          ctx.fillStyle = `rgba(125,255,154,${0.8 * ab})`;
          ctx.fillRect(X + x * k, Y + y * k, k, k);
        }
      }
    for (const o of s.outposts) {
      ctx.fillStyle = '#e25b4a';
      ctx.fillRect(X + o.x * k - 1.5, Y + o.y * k - 1.5, k + 3, k + 3);
    }
    for (let i = 0; i < s.cell.length; i++)
      if (s.cell[i] === 5) {
        ctx.fillStyle = GEO_GLOW[s.geode[i]] ?? '#9ad8ff';
        ctx.fillRect(X + (i % s.w) * k - 1, Y + Math.floor(i / s.w) * k - 1, k + 2, k + 2);
      }
    s.cracks.forEach((c, q) => {
      const soon = s.hordeWarnTick > 0 && s.nextWaveCracks.includes(q);
      ctx.fillStyle = soon && Math.sin(this.now / 150) > 0 ? '#ff4040' : '#a070ff';
      ctx.fillRect(X + c.x * k - 2, Y + c.y * k - 2, k + 4, k + 4);
    });
    ctx.fillStyle = '#ff5a5a';
    for (const b of s.bugs) ctx.fillRect(X + b.x * k, Y + b.y * k, k, k);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(X + s.player.x * k + k / 2, Y + s.player.y * k + k / 2, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawHud(s: GameState, now: number): void {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const p = s.player;
    const m = s.metrics;
    ctx.fillStyle = '#15130f';
    ctx.fillRect(0, 0, W, HUD_H);
    ctx.font = 'bold 16px sans-serif';
    ctx.textBaseline = 'middle';
    // 体力の棒と帰り分
    const bw = 260;
    ctx.fillStyle = '#333';
    ctx.fillRect(10, 8, bw, 16);
    const k = p.stamina / TUNE.stamina;
    ctx.fillStyle = k > 0.3 ? '#5fd17a' : k > 0.12 ? '#e0b040' : '#e05050';
    ctx.fillRect(10, 8, bw * k, 16);
    if (s.homeDist > 0) {
      ctx.fillStyle = 'rgba(255,80,80,0.75)';
      ctx.fillRect(10, 8, Math.min(bw, (bw * s.homeCost) / TUNE.stamina), 16);
    }
    if (s.hordeAt > 0) {
      // 群れが来る体力の線（半分）
      const hx = 10 + (bw * s.hordeAt) / TUNE.stamina;
      ctx.fillStyle = s.hordeWarnTick ? '#ff5a5a' : '#ffb0b0';
      ctx.fillRect(hx - 1, 4, 3, 24);
    }
    ctx.fillStyle = '#fff';
    ctx.fillText(`体力 ${Math.floor(p.stamina)}　帰り ${Math.max(0, Math.ceil(s.homeCost))}（${Math.max(0, s.homeDist)}歩×${s.stepCost.toFixed(2)}）`, 16, 17);
    // 点と袋
    ctx.fillStyle = '#ffe066';
    const free = m.banked - m.spent - m.stolen;
    ctx.fillText(`手持ち ¥${free}（預けた ¥${m.banked}）`, 330, 17);
    const bagYen = p.bag.reduce((a, r) => a + oreYen(r), 0);
    ctx.fillStyle = '#ffd0a0';
    ctx.fillText(`袋 ${p.bag.length}/${TUNE.bag} ¥${bagYen}　重さ 1歩 ${s.stepCost.toFixed(2)}`, 560, 17);
    // 2 行目: 道具・腕前
    drawPickIcon(ctx, 8, 30, 22, p.tier);
    ctx.fillStyle = TIER_COLOR[p.tier];
    ctx.fillText(`段${p.tier}`, 34, 42);
    const need0 = skillNeed(p.skill);
    const need1 = skillNeed(p.skill + 1);
    const sk = p.skill >= TUNE.skillMax ? 1 : (p.xp - need0) / (need1 - need0);
    ctx.fillStyle = '#333';
    ctx.fillRect(80, 35, 120, 12);
    ctx.fillStyle = '#7dff9a';
    ctx.fillRect(80, 35, 120 * sk, 12);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(`腕前 Lv${p.skill}`, 84, 42);
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = s.nextForgeCost && free >= s.nextForgeCost ? '#ffd34a' : '#999';
    ctx.fillText(s.nextForgeCost ? `F 鍛える ¥${s.nextForgeCost}` : '最高段', 212, 42);
    ctx.fillStyle = s.nextOutpostCost && free >= s.nextOutpostCost ? '#ffb070' : '#999';
    ctx.fillText(s.nextOutpostCost ? `O 出張所 ¥${s.nextOutpostCost}（${s.outposts.length}/${TUNE.outMax}）` : '出張所 3/3', 340, 42);
    ctx.fillStyle = '#bbb';
    ctx.font = '13px sans-serif';
    if (this.denied && now - this.denied.at < 1800) {
      // 効かなかった理由は「歩・打」の場所に 1.8 秒だけ出す
      ctx.fillStyle = `rgba(255,140,120,${1 - (now - this.denied.at) / 1800})`;
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(this.denied.text, 560, 42);
    } else ctx.fillText(`歩 ${m.steps}・打 ${m.hits}`, 560, 42);
    // 3 行目: 打数の表（輪ごとの壁/鉱石・値段・残りの鉱石。減った直後は光る）
    // 4 行目（v0.2.0）: 次の段に鍛えたら何打になるか
    const glow = Math.max(0, 1 - (now - this.hitsDrop) / 1500);
    ctx.font = 'bold 13px sans-serif';
    let x = 10;
    ctx.fillStyle = '#ccc';
    ctx.fillText('壁/鉱石', x, 64);
    ctx.fillText(p.tier < 4 ? `段${p.tier + 1}/割` : '割', x, 86);
    x += 62;
    // v0.3.0: 割（体力 100 あたりの ¥）が一番良い輪に ★。今掘っている輪より外が良くなったら「→ 外へ」
    let best = 0;
    for (let r = 1; r <= MAX_RING; r++) if (s.rate[r] > (s.rate[best] ?? 0)) best = r;
    const hereRing = this.lastOreRing;
    for (let r = 1; r <= MAX_RING; r++) {
      if (r === 5 && TUNE.r5 <= TUNE.r4) continue;
      const left = s.oreLeft[r];
      const txt = `${RING_NAME[r]} ${s.hitsWall[r]}/${s.hitsOre[r]}・¥${oreYen(r)}`;
      ctx.fillStyle = RING_ROCK[r];
      ctx.fillRect(x, 57, 12, 12);
      ctx.strokeStyle = '#888';
      ctx.strokeRect(x + 0.5, 57.5, 11, 11);
      ctx.fillStyle = glow > 0 ? `rgb(${125 + 130 * glow},255,${154 - 50 * glow})` : '#e8e8e8';
      ctx.fillText(txt, x + 16, 64);
      const tw = ctx.measureText(txt).width;
      ctx.fillStyle = left === 0 ? '#ff8a6a' : '#999';
      ctx.font = '11px sans-serif';
      ctx.fillText(left === 0 ? '尽きた' : `残${left}`, x + 20 + tw, 64);
      let rx = x + 16;
      if (p.tier < 4) {
        const a = s.hitsWallNext[r];
        const b = s.hitsOreNext[r];
        const better = b < s.hitsOre[r];
        ctx.font = 'bold 12px sans-serif';
        ctx.fillStyle = better ? '#ffd34a' : '#777';
        const t = `→${a}/${b}`;
        ctx.fillText(t, rx, 86);
        rx += ctx.measureText(t).width + 6;
      }
      const rate = Math.round(s.rate[r]);
      ctx.font = r === best ? 'bold 13px sans-serif' : '12px sans-serif';
      ctx.fillStyle = rate === 0 ? '#666' : r === best ? '#ffe066' : '#9fb0c0';
      ctx.fillText(`${r === best ? '★' : ''}割${rate}`, rx, 86);
      ctx.font = 'bold 13px sans-serif';
      x += r === 4 ? 140 : r === 3 ? 140 : 132;
    }
    // 5 行目（070）: 重ねた拾い物と群れ
    {
      let ix = 10;
      const iy = 114;
      ctx.font = 'bold 14px sans-serif';
      for (let id = 0; id < 3; id++) {
        const n = s.items[id];
        ctx.globalAlpha = n ? 1 : 0.35;
        drawItemIcon(ctx, ix, iy - 10, 20, GEO_ITEM[id], n);
        ctx.globalAlpha = 1;
        ctx.fillStyle = n ? GEO_GLOW[id] : '#777';
        const t = id === 0 ? (n ? `×${n} 爆ぜ 半径${s.blastR.toFixed(1)}・強さ${s.blastDmg.toFixed(0)}` : '火薬の実 0') : id === 1 ? `×${n} 打 ×${(1 + TUNE.whetK * n).toFixed(2)}` : `×${n} 倒すと+${(TUNE.fangK * n).toFixed(1)}`;
        ctx.fillText(t, ix + 24, iy);
        ix += 24 + ctx.measureText(t).width + 14;
      }
      if (!s.items[0] && s.hordeAt && !s.over) {
        // v0.2.0: 火薬 0 の案内（群れの前に晶か炉で）
        const blink = 0.6 + 0.4 * Math.sin(now / 160);
        ctx.fillStyle = `rgba(255,120,90,${blink})`;
        const gt = s.nextBrewCost ? `火薬 0！ 晶を割るか炉の隣で B（¥${s.nextBrewCost}）` : '火薬 0！ 晶を割る';
        ctx.fillText(gt, ix, iy);
        ix += ctx.measureText(gt).width + 14;
      }
      ctx.fillStyle = '#ffb0b0';
      let ht: string;
      if (s.nights > 0) {
        const last = s.day >= s.nights && s.nightPhase > 0;
        if (s.chain && s.nightPhase > 0) {
          const sec = Math.max(0, Math.ceil((s.nextWaveTick - s.tick) / 10));
          const nx = s.day <= s.nights ? `　第${s.day}夜の穴 ¥${s.trapPrice}（${STAGE_NAME[s.stage]}）` : '';
          ht = `第${s.night}夜${s.night >= s.nights ? '（明けない）' : ''}・第${s.wave}波・虫 ${s.bugs.length}　次の波 ${sec}秒${nx}`;
        } else if (s.chain && s.duskAt > 0) ht = `群れ（第1夜）まで 体力あと ${Math.max(0, Math.ceil(p.stamina - s.duskAt))}（${STAGE_NAME[s.stage]}・穴 ${s.trapFreeLeft ? '1 つ無料' : `¥${s.trapPrice}`}）`;
        else if (s.nightPhase === 0 && s.duskAt > 0) ht = `第${s.day}夜まで 体力あと ${Math.max(0, Math.ceil(p.stamina - s.duskAt))}（${STAGE_NAME[s.stage]}・罠 ¥${s.trapPrice}）`;
        else if (s.nightPhase === 1) ht = `夕暮れ 第${s.night}夜　最初の波まで ${Math.max(0, Math.ceil((s.nextWaveTick - s.tick) / 10))}秒`;
        else {
          const sec = Math.max(0, Math.ceil((s.nextWaveTick - s.tick) / 10));
          ht = `第${s.night}夜${last ? '（明けない）' : ''}・第${s.wave}波・虫 ${s.bugs.length}　次の波 ${sec}秒　虫へ1打 ${s.bugDmg.toFixed(0)}`;
        }
      } else if (!s.hordeAt) ht = '群れ なし';
      else if (!s.hordeWarnTick) ht = `群れまで 体力あと ${Math.max(0, Math.ceil(p.stamina - s.hordeAt))}（半分で予告）`;
      else {
        const sec = Math.max(0, Math.ceil((s.nextWaveTick - s.tick) / 10));
        const dirs = s.nextWaveCracks.map((k) => s.cracks[k]?.dir ?? '?').join('・');
        const shl = s.nextWaveShells ? `・甲殻${s.nextWaveShells}` : '';
        ht = `${s.wave ? `第${s.wave}波・虫 ${s.bugs.length}` : '予告'}　次 ${sec}秒 ${s.nextWaveN}体${shl}（${dirs}）　虫へ1打 ${s.bugDmg.toFixed(0)}`;
        ctx.fillStyle = sec <= 3 ? '#ff6b6b' : '#ffb0b0';
      }
      ctx.fillText(ht, Math.max(ix, 470), iy);
    }
    if (hereRing >= 1 && best > hereRing && !s.over && s.rate[best] > s.rate[hereRing] * 1.15) {
      // 盤面の左下の札（HUD の列・帯の文字とは重ねない）
      const t = `★ 外の「${RING_NAME[best]}」の方が割が良い（割${Math.round(s.rate[best])} ＞ 今の「${RING_NAME[hereRing]}」${Math.round(s.rate[hereRing])}）`;
      ctx.font = 'bold 13px sans-serif';
      const tw = ctx.measureText(t).width + 14;
      const ty = HUD_H + VIEW_H * S - 30;
      ctx.fillStyle = 'rgba(10,10,16,0.8)';
      ctx.fillRect(6, ty, tw, 22);
      ctx.strokeStyle = `rgba(255,224,102,${0.6 + 0.4 * Math.sin(now / 200)})`;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(6.5, ty + 0.5, tw - 1, 21);
      ctx.fillStyle = '#ffe066';
      ctx.fillText(t, 13, ty + 11);
    }
  }

  /**
   * 074: 次の夜の予報のカード（盤面の左下）。向きごとに幅の棒（当たりは必ず中）と、今の罠が止める数の線（足りる＝緑・幅の中＝黄「溢れる見込み n%」・足りない＝赤）。
   * 夕暮れには発表の溜め（幅の中を数字が回って止まる）
   */
  private drawForecast(s: GameState, now: number): void {
    if (s.nights <= 0 || s.over) return;
    const dusk = this.duskFc && ((s.nightPhase > 0 && !s.chain) || now - this.duskFc.at < 2600) ? this.duskFc : null;
    const fc = dusk ? dusk.fc : s.fc;
    if (!fc) return;
    const ctx = this.ctx;
    const w = s.pit ? 356 : 300;
    const rowH = 22;
    const h = 40 + rowH * 4 + 6;
    const X = 8;
    const Y = HUD_H + VIEW_H * S - h - 40;
    ctx.save();
    ctx.fillStyle = 'rgba(12,12,20,0.86)';
    ctx.fillRect(X, Y, w, h);
    const sc = STAGE_COLOR[fc.stage];
    const flash = Math.max(0, 1 - (now - this.stageAt) / 900);
    ctx.strokeStyle = dusk ? '#ff6b6b' : sc;
    ctx.lineWidth = 1.5 + 2 * flash;
    ctx.strokeRect(X + 0.5, Y + 0.5, w - 1, h - 1);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = dusk ? '#ff8a8a' : sc;
    const tot = dusk ? `${Math.round(this.rolls[4].value(now, dusk.total))} 体` : `${fc.total.lo}〜${fc.total.hi} 体`;
    // v0.3.0: 続く夜の間に出る予報は「次の夜」の分。今の夜の穴と混ぜないよう題に「第 n 夜の穴（今の夜の後）」
    const nextOf = s.chain && s.night > 0 && fc.night > s.night;
    ctx.fillText(
      dusk ? `第${dusk.night}夜 発表　${tot}` : nextOf ? `第${fc.night}夜の穴（今の夜の後）${STAGE_NAME[fc.stage]}　${tot}` : `第${fc.night}夜の予報（${STAGE_NAME[fc.stage]}）　${tot}`,
      X + 8,
      Y + 12,
    );
    ctx.font = '11px sans-serif';
    ctx.fillStyle = '#bbb';
    const priceT = s.pit
      ? `穴 1 つ＝${TUNE.trapCap} 体で爆ぜる（¥×${TUNE.trapYen}）　朝 ¥${s.trapPrices[0]}・昼 ¥${s.trapPrices[1]}・夕 ¥${s.trapPrices[2]}　1〜4`
      : `罠 1 つ＝${TUNE.trapCap} 体　朝 ¥${s.trapPrices[0]}・昼 ¥${s.trapPrices[1]}・夕 ¥${s.trapPrices[2]}　1〜4 キーで建てる`;
    ctx.fillText(dusk ? (s.pit ? '穴の線（水色）と当たり' : '罠が止める線（水色）と当たり') : priceT, X + 8, Y + 29);
    const mine = s.chain ? s.trapsNext : s.traps;
    let maxV = 4;
    for (const r of fc.dirs) maxV = Math.max(maxV, r.hi);
    for (let d = 0; d < 4; d++) maxV = Math.max(maxV, mine[d] + 1, dusk ? dusk.counts[d] : 0);
    const bx = X + 44;
    const bw = w - 44 - (s.pit ? 118 : 78);
    const Xv = (v: number) => bx + (Math.min(maxV, v) / maxV) * bw;
    for (let d = 0; d < 4; d++) {
      const yy = Y + 40 + d * rowH;
      const r = fc.dirs[d];
      const cap = dusk ? dusk.traps[d] : mine[d];
      ctx.font = 'bold 13px sans-serif';
      ctx.fillStyle = '#e8e8e8';
      ctx.fillText(DIR4[d], X + 10, yy + 8);
      ctx.fillStyle = '#24212b';
      ctx.fillRect(bx, yy + 2, bw, 12);
      // 幅: 罠が止める分（cap 以下）は水色、溢れる分は赤み
      const a = Xv(r.lo);
      const b = Xv(r.hi);
      const c = Xv(cap);
      ctx.fillStyle = 'rgba(95,210,122,0.7)';
      ctx.fillRect(a, yy + 2, Math.max(0, Math.min(b, c) - a), 12);
      ctx.fillStyle = 'rgba(255,107,107,0.6)';
      ctx.fillRect(Math.max(a, c), yy + 2, Math.max(0, b - Math.max(a, c)), 12);
      ctx.strokeStyle = '#ffd34a';
      ctx.lineWidth = 1;
      ctx.strokeRect(a, yy + 2.5, Math.max(1, b - a), 11);
      // 罠の線
      ctx.fillStyle = '#8ae0ff';
      ctx.fillRect(c - 1.5, yy - 1, 3, 18);
      let tag: string;
      let col: string;
      if (dusk) {
        const v = Math.round(this.rolls[d].value(now, dusk.counts[d]));
        const land = this.rolls[d].landed(now);
        const mx = Xv(v);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(mx, yy + 8, 4 + 3 * land, 0, Math.PI * 2);
        ctx.fill();
        tag = `${v} 体`;
        col = this.rolls[d].active(now) ? '#ffffff' : v <= cap ? '#5fd27a' : '#ff9a8a';
        if (s.pit && !this.rolls[d].active(now)) {
          const k = Math.min(Math.floor(v / TUNE.trapCap), cap / TUNE.trapCap);
          tag = `${v} 体 ${k}回`;
          col = cap > v ? '#ffd34a' : '#5fd27a';
        }
      } else if (s.pit) {
        // v0.2.0: 穴の線＝最後の穴がいっぱいになる見込み（緑 必ず爆ぜる・黄 n%・赤 溜まりきらない）。穴なしは灰色で「あと n つ入る」
        const pits = cap / TUNE.trapCap;
        const room = Math.floor(r.lo / TUNE.trapCap) - pits;
        const p = cap <= 0 ? -1 : cap <= r.lo ? 1 : cap > r.hi ? 0 : (r.hi - cap + 1) / Math.max(1, r.hi - r.lo + 1);
        tag = cap <= 0 ? (room > 0 ? `あと${room}つ` : '—') : p >= 1 ? (room > 0 ? `必ず+${room}` : `必ず`) : p <= 0 ? `余る` : `爆ぜ${Math.round(p * 100)}%`;
        col = cap <= 0 ? '#999' : p >= 1 ? '#5fd27a' : p <= 0 ? '#ff6b6b' : '#ffd34a';
        ctx.font = '10px sans-serif';
        ctx.fillStyle = '#aaa';
        ctx.textAlign = 'center';
        ctx.fillText(`${r.lo}〜${r.hi}`, (a + b) / 2, yy + 20);
        ctx.textAlign = 'left';
      } else {
        const miss = cap >= r.hi ? 0 : cap < r.lo ? 1 : (r.hi - cap) / Math.max(1, r.hi - r.lo);
        tag = miss <= 0 ? `足りる` : miss >= 1 ? `足りない` : `溢れ ${Math.round(miss * 100)}%`;
        col = miss <= 0 ? '#5fd27a' : miss >= 1 ? '#ff6b6b' : '#ffd34a';
        ctx.font = '10px sans-serif';
        ctx.fillStyle = '#aaa';
        ctx.textAlign = 'center';
        ctx.fillText(`${r.lo}〜${r.hi}`, (a + b) / 2, yy + 20);
        ctx.textAlign = 'left';
      }
      ctx.font = 'bold 12px sans-serif';
      ctx.fillStyle = col;
      ctx.fillText(tag, bx + bw + 6, yy + 8);
      ctx.font = '10px sans-serif';
      ctx.fillStyle = '#8ae0ff';
      ctx.fillText(s.pit ? `穴 ${cap / TUNE.trapCap}` : `罠${cap}`, bx + bw + (s.pit ? 84 : 52), yy + 8);
    }
    ctx.restore();
  }

  /** 074: 夜明けの戦績のカード（3 秒） */
  private drawDawnCard(s: GameState, now: number): void {
    if (!this.dawnCard || s.over) return;
    const k = (now - this.dawnCard.at) / 3200;
    if (k >= 1) return;
    const l = this.dawnCard.log;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const pop = k < 0.12 ? easeOutBack(k / 0.12) : 1;
    ctx.save();
    ctx.globalAlpha = k > 0.8 ? (1 - k) / 0.2 : 1;
    // v0.2.0: 盤面の真ん中にかぶせず、右下（予報のカードの反対側）に小さく
    const w = 360;
    const h = s.pit ? 144 : 100;
    ctx.translate(W - w / 2 - 8, HUD_H + VIEW_H * S - h / 2 - 40);
    ctx.scale(pop * 0.9, pop * 0.9);
    ctx.fillStyle = 'rgba(14,12,8,0.9)';
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.strokeStyle = '#ffe066';
    ctx.lineWidth = 2;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillStyle = '#ffe066';
    ctx.fillText(s.chain ? `第${l.night}夜の戦績` : `夜明け　第${l.night}夜の戦績`, 0, -h / 2 + 20);
    const tot = Math.max(1, l.trap + l.hand + l.blast);
    const parts: [string, number, string][] = [
      [s.pit ? '穴' : '罠', l.trap, '#8ae0ff'],
      ['手', l.hand, '#ffffff'],
      ['爆ぜ', l.blast, '#ffb040'],
    ];
    let x = -w / 2 + 16;
    const bw = w - 32;
    for (const [, n, c] of parts) {
      const ww = (bw * n) / tot;
      ctx.fillStyle = c;
      ctx.fillRect(x, -8, ww, 16);
      x += ww;
    }
    ctx.font = 'bold 14px sans-serif';
    ctx.fillStyle = '#e8e8e8';
    ctx.fillText(parts.map(([t, n]) => `${t} ${n}`).join('　') + `　残った虫 ${s.bugs.length}`, 0, 20);
    ctx.fillStyle = '#ffcf9a';
    ctx.fillText(
      s.pit
        ? `+¥${l.yen}　噛まれた −${l.bitten}　空いたまま壊れた穴 ${Math.ceil(l.trapLeft.reduce((a, c) => a + c, 0) / TUNE.trapCap)} つ`
        : `+¥${l.yen}　噛まれた −${l.bitten}　罠の残り ${l.trapLeft.reduce((a, c) => a + c, 0)} 体分${TUNE.trapCarry ? '（持ち越す）' : '（壊れた）'}`,
      0,
      42,
    );
    if (s.pit) {
      // v0.3.0: 向きごとの穴の回数（爆ぜた／据えた）。どの向きに置いた穴が働いたかを次の夜の買い方へ
      const bs = this.dawnCard.bursts;
      const had = l.trapsHad ?? [0, 0, 0, 0];
      ctx.font = 'bold 12px sans-serif';
      ctx.fillStyle = '#8ae0ff';
      ctx.fillText(
        '穴が爆ぜた: ' + [0, 1, 2, 3].map((d) => `${DIR4[d]} ${had[d] > 0 ? `${bs[d]}/${had[d] / TUNE.trapCap}` : bs[d] ? `${bs[d]}` : '—'}`).join('・'),
        0,
        60,
      );
    }
    ctx.restore();
  }

  /** v0.3.0: 夜が替わるまでの tick（続く夜で、穴に虫が溜まっている時だけ。3 秒より前は 0） */
  private freeLeft(s: GameState): number {
    if (!s.pit || !s.chain || s.night <= 0 || s.over) return 0;
    if (s.held.reduce((a, c) => a + c, 0) <= 0) return 0;
    const left = s.fcCloseTick - s.tick;
    return left > 0 && left <= 30 ? left : 0;
  }

  /** v0.3.0: 夜が替わる 3 秒前に「溜まりきらない穴の虫が出てくる」の札（壊すと消える物を先に出す） */
  private drawFreeWarn(s: GameState, now: number): void {
    const left = this.freeLeft(s);
    if (!left) return;
    const ctx = this.ctx;
    const W = this.canvas.width;
    const n = s.held.reduce((a, c) => a + c, 0);
    const dirs = [0, 1, 2, 3].filter((d) => s.held[d] > 0).map((d) => `${DIR4[d]} ${s.held[d]}`).join('・');
    const last = s.night >= s.nights;
    const t1 = `あと ${Math.ceil(left / 10)} 秒で${last ? '穴が閉じる' : '夜が替わる'}`;
    const t2 = `溜まりきらない穴の虫 ${n} 体が出てくる（${dirs}）`;
    const pulse = 0.5 + 0.5 * Math.sin(now / 120);
    ctx.save();
    ctx.font = 'bold 15px sans-serif';
    const tw = Math.max(ctx.measureText(t1).width, ctx.measureText(t2).width) + 28;
    const X = W / 2 - tw / 2;
    // 帯の文字（上）と重ねない: 帯の下
    const Y = HUD_H + 84;
    ctx.fillStyle = 'rgba(30,12,8,0.88)';
    ctx.fillRect(X, Y, tw, 46);
    ctx.strokeStyle = `rgba(255,154,106,${0.6 + 0.4 * pulse})`;
    ctx.lineWidth = 2;
    ctx.strokeRect(X + 0.5, Y + 0.5, tw - 1, 45);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffcf9a';
    ctx.fillText(t1, W / 2, Y + 14);
    ctx.fillStyle = '#ff9a6a';
    ctx.fillText(t2, W / 2, Y + 33);
    ctx.restore();
  }

  private drawLegend(_s: GameState): void {
    const ctx = this.ctx;
    const y = HUD_H + VIEW_H * S + 6;
    const items: LegendItem[] = [
      { label: '自分', draw: (c, x, yy, s) => drawPlayer(c, x + s / 2, yy + s / 2, s, { tool: 'pick', lamp: true }) },
      { label: '拠点（炉・預け場）', draw: (c, x, yy, s) => drawRingCore(c, x + s / 2, yy + s / 2, s / 3, 0) },
      { label: '出張所', draw: (c, x, yy, s) => drawOutpost(c, x, yy + 2, s - 2) },
      { label: '土', draw: (c, x, yy, s) => tileRingRock(c, x, yy, s, 1, 1, 1) },
      { label: '粘土', draw: (c, x, yy, s) => tileRingRock(c, x, yy, s, 2, 1, 2) },
      { label: '石', draw: (c, x, yy, s) => tileRingRock(c, x, yy, s, 3, 1, 3) },
      { label: '硬岩', draw: (c, x, yy, s) => tileRingRock(c, x, yy, s, 4, 1, 4) },
      { label: '黒岩（段4から）', draw: (c, x, yy, s) => tileRingRock(c, x, yy, s, 5, 1, 5) },
      {
        label: '鉱石（外ほど高い）',
        draw: (c, x, yy, s) => {
          tileRingRock(c, x, yy, s, 5, 1, 3);
          oreOverlay(c, x, yy, s, 5, 1, 3, 0);
        },
      },
      { label: '晶（中身が見える）', draw: (c, x, yy, s) => drawGeode(c, x, yy, s, 0, 0) },
      { label: '割れ目（群れの出口）', draw: (c, x, yy, s) => drawBedrockCrack(c, x, yy, s, 0, 0) },
      { label: '小虫', draw: (c, x, yy, s) => drawCaveBug(c, x + s / 2, yy + s / 2, s * 0.9, 'mite', 1) },
      { label: '甲殻', draw: (c, x, yy, s) => drawCaveBug(c, x + s / 2, yy + s / 2, s, 'charger', 1) },
      { label: '穴（いっぱいで爆ぜる）', draw: (c, x, yy, s) => drawSpike(c, x, yy, s, false, 1, 0) },
      { label: '打数の札', draw: (c, x, yy, s) => drawHitTag(c, x + s / 2, yy + s / 2, 3) },
    ];
    drawLegend(ctx, 8, y, 20, items, this.canvas.width - 16);
  }
}
