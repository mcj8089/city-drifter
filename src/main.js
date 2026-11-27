// src/main.js — 启动编排
// 顺序：视口 → 主题/词条 → 域名锁 → 模型池与场景（真实百分比）→ 音频/SDK → 游戏 → 输入/UI 绑定
import { GAME } from "config/game.config.js";
import { LEVELS } from "config/levels.js";
import { applyTheme } from "art/theme.js";
import { enforceDomainLock } from "core/domainlock.js";
import { applyStatic, t } from "core/i18n.js";
import { loadImage } from "core/assets.js";
import { createViewport } from "core/viewport.js";
import { GameAudio } from "core/audio.js";
import { Ads } from "core/ads.js";
import { Assist } from "core/assist.js";
import { UI } from "ui/ui.js";
import { Game } from "game/main.js";
import { Input, isTouchDevice } from "game/input.js";
import { poolFromManifest } from "../lib/polyfork.js";
import { MODELS } from "../assets/models/manifest.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 视口：逻辑坐标 1280×720 只用于 HUD 排版，3D 场景按真实像素渲染 */
let viewport = null;

function fitStage() {
  viewport = createViewport(GAME.design, {
    fit: GAME.design.fit,
    safe: GAME.design.safe,
    maxPixelRatio: GAME.design.maxPixelRatio
  });
  return viewport;
}

/** 开屏/菜单的氛围底图：缺图不算错误（3D 场景本身就是背景），只是少一层氛围 */
async function useBackground() {
  const url = `${GAME.images.dir}${(GAME.images.backgrounds || [])[0] || ""}`;
  if (!(GAME.images.backgrounds || []).length) return null;
  const r = await loadImage(url);
  if (!r.ok) return null;
  const bootBg = document.getElementById("boot-bg");
  if (bootBg) bootBg.style.backgroundImage = `url("${url}")`;
  const backdrop = document.getElementById("backdrop");
  if (backdrop) backdrop.style.setProperty("--bg-image", `url("${url}")`);
  return r.img;
}

async function boot() {
  fitStage();
  applyTheme(GAME.theme);
  applyStatic(document);

  const ui = new UI();
  ui.setBoot(0.01, "boot.tip");
  ui.setTitle(t("brand.name"));
  ui.setMuted(false);

  // 域名锁：非白名单域名加载完成后 3 秒跳站，期间给可见提示（不阻断初始化）
  enforceDomainLock(() => ui.toast(t("toast.redirect"), 3200));

  const started = performance.now();
  const touch = isTouchDevice();

  // ---------------- 模型池：开屏百分比的前 55% 由真实 GLB 进度驱动 ----------------
  const pool = poolFromManifest(MODELS, { base: "assets/models/", concurrency: 4 });
  pool.onProgress(({ ratio }) => ui.setBoot(0.02 + ratio * 0.5));

  const audio = new GameAudio(GAME.audio).build();
  const ads = new Ads(GAME.ads);
  const sdkReady = ads.init().catch(() => false);

  const game = new Game({
    container: document.getElementById("game-root"),
    ui, audio, ads, pool,
    theme: GAME.theme,
    viewport,
    isTouch: touch
  });
  viewport.onChange(() => game.resize());

  // 场景搭建（街道 → 主角车 → 烟尘帧）也计入百分比，进度条不停在 55% 干等
  await game.build((p) => ui.setBoot(0.55 + Math.max(0, Math.min(1, p)) * 0.4));
  await useBackground();
  ui.setBoot(1);

  // ---------------- 输入 ----------------
  const input = new Input(document.getElementById("stage"), {
    onPause: () => game.togglePause(),
    onFirstAction: () => audio.unlock(),
    onSwitch: () => { if (game.state === "play" && game.level && game.level.switchable) game.switchVehicle(); },
    onCamera: () => { if (game.state === "play") game.cycleCamera(); },
    onHorn: () => game.honk()
  });
  game.input = input;
  if (touch) {
    ui.setTouch(true);
    input.bindPad(document.getElementById("pad-left"), "left");
    input.bindPad(document.getElementById("pad-right"), "right");
    input.bindPad(document.getElementById("pad-gas"), "gas");
    input.bindPad(document.getElementById("pad-brake"), "brake");
    // 喇叭 / 换车 / 视角：触屏三连键（Lv5 夜间关喇叭是核心机制，触屏必须有入口）
    const padHorn = document.getElementById("pad-horn");
    if (padHorn) padHorn.addEventListener("pointerdown", (e) => { e.preventDefault(); game.honk(); });
    const padSwitch = document.getElementById("pad-switch");
    if (padSwitch) padSwitch.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (game.state === "play" && game.level && game.level.switchable) game.switchVehicle();
    });
    const padCam = document.getElementById("pad-cam");
    if (padCam) padCam.addEventListener("pointerdown", (e) => { e.preventDefault(); if (game.state === "play") game.cycleCamera(); });
  }

  // 音频解锁：**不摘监听**。BGM 被拦截时每次交互都重试，直到真正起播。
  const unlock = () => audio.unlock();
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);

  // 广告期间暂停 + 静音，结束恢复（恢复后不自动继续跑，玩家点 Resume）
  ads.onStart(() => {
    audio.suspend();
    if (game.state === "play") { game.pause(); game._resumeAfterAd = true; }
  });
  ads.onEnd(() => {
    audio.restore();
    if (game._resumeAfterAd) { game._resumeAfterAd = false; game.resume(); }
  });

  // ---------------- UI → 游戏 ----------------
  const toMenu = () => {
    audio.play("click");
    ui.hideAll();
    ui.showHud(false);
    ui.keybar(false);
    ui.hint(false);
    game.state = "menu";
    ui.showMenu(true);
    syncShop();
  };
  const syncShop = () => {
    ui.setShop({
      coins: game.coins,
      price: GAME.ads.shop.liveryPrice,
      owned: game.saved.liveries,
      current: game.livery,
      items: GAME.liveries
    });
  };

  ui.on("play", () => { audio.play("click"); game.startRun(); });
  ui.on("retry", () => { audio.play("click"); game.startRun(); });
  ui.on("resume", () => { audio.play("click"); game.resume(); });
  ui.on("pause", () => {
    if (game.state === "play" || game.state === "pause") { audio.play("click"); game.togglePause(); }
  });
  ui.on("home", toMenu);
  ui.on("next", () => {
    audio.play("click");
    if (game.levelIndex >= LEVELS.length - 1) { toMenu(); return; }
    game.nextLevel();
  });
  ui.on("revive", () => { audio.play("click"); game.revive(); });
  ui.on("double", () => { audio.play("click"); game.doubleCoins(); });
  ui.on("assist", () => { audio.play("click"); game.assistAction(); });
  ui.on("shop", () => { audio.play("click"); syncShop(); ui.showShop(true); });
  ui.on("shopclose", () => { audio.play("click"); ui.showShop(false); });
  ui.on("buy", (key) => {
    const wasOwned = game.saved.liveries.includes(key);
    if (game.buyLivery(key)) {
      audio.play(wasOwned ? "click" : "win");
      syncShop();
      ui.setHud({ coins: game.coins });
    }
  });
  ui.on("sound", () => {
    const muted = audio.toggleMute();
    ui.setMuted(muted);
    ui.toast(t(muted ? "toast.audioOff" : "toast.audioOn"), 1200);
    if (!muted) audio.play("click");
  });

  ui.setMuted(audio.muted);
  ui.setAssist(new Assist(GAME.ads.assists).snapshot());  // 首屏次数按配置显示，不写死 DOM

  // 切后台：暂停（回来点 Resume），避免开着窗口跑完计时
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && game.state === "play") {
      game.pause();
      audio.suspend?.();
    } else if (!document.hidden) {
      audio.restore?.();
    }
  });

  // ---------------- 主循环 ----------------
  // requestAnimationFrame 在两种情况下会停摆：后台标签页节流、以及部分虚拟机/软渲染
  // 环境下合成器不再派发 BeginFrame（实测同一场景 0~70fps 乱跳）。
  // 停摆期间游戏状态会完全冻结（时间不走、车不动），所以加一个看门狗：
  // 220ms 没有新帧就自己推一帧，保证"世界永远在动"，也让自动化测试可跑。
  const perf = { frames: 0, renderMs: [], startedAt: performance.now() };
  let last = performance.now();
  let lastTick = last;
  let rafId = 0;

  const tick = (now) => {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    lastTick = now;
    // frozen：玩法时钟交给 debug.advance() 显式推进（自动化专用）。
    // 渲染与帧计数照常，只是不再用墙钟改玩法状态 —— 否则控制循环每步之间
    // 还会被插入几十毫秒的真实帧，转向量对不上，机器人会画龙撞楼。
    if (!game.frozen) game.update(dt);
    const t0 = performance.now();
    game.render();
    perf.renderMs.push(performance.now() - t0);
    if (perf.renderMs.length > 90) perf.renderMs.shift();
    perf.frames += 1;
    // 只保留一条 rAF 链：看门狗也会调 tick，不取消就会出现两条链双倍推进
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
  setInterval(() => {
    if (performance.now() - lastTick > 220) tick(performance.now());
  }, 110);

  // 开屏至少 900ms：进度条 0→100 要能被看见，不能闪一下就没了
  await sleep(Math.max(0, 900 - (performance.now() - started)));
  ui.bootDone();
  await sdkReady;
  if (!ads.ready) console.info("[boot] pipysdk 未就绪，广告入口自动隐藏");
  ui.showHud(false);
  ui.showMenu(true);
  syncShop();

  // 调试与冒烟契约：tools/smoke.cjs 只认这一份接口
  const median = (a) => {
    if (!a.length) return 0;
    const s = [...a].sort((x, y) => x - y);
    return s[Math.floor(s.length / 2)];
  };
  window.PipyGame = {
    api: 1,
    game, ui, audio, ads, input, pool, viewport,
    debug: {
      start: () => { game.startRun(); return game.state; },
      snapshot: () => game.snapshot(),
      pause: () => { game.pause(); return game.state; },
      resume: () => { game.resume(); return game.state; },
      // 性能口径：用"游戏自己推进了多少帧 + 单帧渲染耗时中位数"，
      // 不用 rAF 的 fps（软渲染/节流环境下可被抢占总线，读数是假的）
      stats: () => ({
        frames: perf.frames,
        sinceStartMs: Math.round(performance.now() - perf.startedAt),
        renderMedianMs: Math.round(median(perf.renderMs) * 10) / 10,
        state: game.state
      }),
      /**
       * 确定性步进（给自动化用）：按 60Hz 推进 game.update，不依赖墙钟。
       *
       * 为什么必须有：headless + SwiftShader 的吞吐在 3~27fps 之间随机跳，
       * 靠"按住键等 900ms"来验证驾驶，结果取决于宿主机负载而不是代码。
       * 这个口只替换时钟——输入仍然来自真实按键（input 状态由键盘事件写入），
       * 物理、判定、结算全部走同一条 update 链路。
       */
      advance: (ms = 200) => {
        const dt = 1 / 60;
        let left = Math.min(3000, Math.max(0, Number(ms) || 0)) / 1000;
        while (left > 0) {
          game.update(Math.min(dt, left));
          left -= dt;
        }
        return game.snapshot();
      },
      /**
       * 冻结/解冻玩法时钟（自动化专用）。
       * 冻结后 requestAnimationFrame 仍然渲染、仍然计帧，但不再用墙钟推进玩法，
       * 玩法时间只由 advance(ms) 给 —— 让"每步转向多少"不取决于宿主机多快。
       */
      freeze: (v = true) => { game.frozen = !!v; return game.frozen; }
    }
  };
}

boot().catch((err) => {
  console.error("[boot] 启动失败", err);
  const tip = document.getElementById("boot-tip");
  if (tip) tip.textContent = "Load failed";
});
