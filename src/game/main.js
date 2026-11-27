// src/game/main.js — City Drifter 玩法主体：任务制关卡层套在自由驾驶手感上
//
// 保留的骨架职责（换玩法时不要删）：
//   1) startRun / startLevel / pause / resume / gameOver / clearLevel / revive 生命周期
//   2) 机制注册表 MECHANIC_HOOKS —— 每个 newMechanic 必须有真实实现入口
//   3) 广告节点：newRun / revive / doubleCoins / assist / levelCleared + 插屏
//   4) 引导推进：首次输入 → 下一步 → 完成第一个任务后自动退出
import * as THREE from "three";
import { GAME } from "config/game.config.js";
import { LEVELS } from "config/levels.js";
import { t } from "core/i18n.js";
import { Assist } from "core/assist.js";
import { World, CITY_CONST } from "art/world.js";
import { CarRig } from "art/car.js";
import { Traffic } from "game/traffic.js";
import { CarPhysics, resolveAABB } from "game/physics.js";
import { palette } from "art/theme.js";

// 出生点：主街北口十字路口，车头朝南（正对城心）。开局与主菜单背景共用这一处。
const LEVEL_SPAWN = { x: 28, z: -28, yaw: 0 };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const dist2 = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

// ---------------------------------------------------------------- 机制注册表
// 关卡表的 newMechanic / reuse 必须在这里有真实实现，否则静态校验判「换皮关卡」。
// hook 只负责「打开某种行为」，数值仍然写在 levels.js。
const MECHANIC_HOOKS = {
  // 信标（reach）：金色塔柱，开进环即点亮
  reach(g) { g.mech.beacons = true; },
  beacons(g) { g.mech.beacons = true; },
  // 载客送达（haul / patience）：上车环 → 乘客上车倒耐心 → 下车环收车费
  haul(g) { g.mech.haul = true; },
  patience(g) { g.mech.haul = true; },
  // 测速门（speedzone）：门内最高速 ≥ 阈值才算有效通过
  speedzone(g) { g.mech.speedzone = true; },
  // 精准停靠（park / busstop）：整车进框、低速停稳 0.8 秒
  park(g) { g.mech.park = true; },
  busstop(g) { g.mech.park = true; },
  // 喇叭让道（horn_yield）：喇叭逼前方车流横移让缝
  horn_yield(g) { g.mech.horn = true; }
};

function applyMechanics(game, level) {
  game.mech = {
    beacons: false, haul: false, speedzone: false, park: false, horn: false,
    redLight: false, showArrow: true
  };
  const list = [...(level.reuse || []), level.newMechanic].filter(Boolean);
  for (const name of list) {
    const hook = MECHANIC_HOOKS[name];
    if (hook) hook(game, level);
  }
  // 红绿灯由关卡 trafficLights 开关（闯红灯扣时）
  game.mech.redLight = !!level.trafficLights;
  return game.mech;
}

function mulberry32(a) {
  return function rng() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function texFromImage(img) {
  const tex = new THREE.Texture(img);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

export class Game {
  constructor({ container, ui, audio, ads, input, pool, theme, viewport, isTouch = false }) {
    this.container = container;
    this.ui = ui;
    this.audio = audio;
    this.ads = ads;
    this.input = input;
    this.pool = pool;
    this.theme = theme;
    this.viewport = viewport;
    this.isTouch = !!isTouch;

    this.reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.state = "menu";              // menu | play | pause | over | clear
    this.levelIndex = 0;
    this.saved = this.loadSave();
    this.best = this.saved.best;
    this.coins = this.saved.coins;
    this.livery = this.saved.livery || "gold";
    this.score = 0;
    this.time = 0;
    this.mech = applyMechanics(this, LEVELS[0]);
    this.assist = new Assist(GAME.ads.assists);
    this.vehicleKey = "sports";
    this.car = new CarPhysics(this.vehicleCfg("sports"));
    this.route = [];
    this.stopIndex = 0;
    this.delivered = 0;
    this.timeLeft = 0;
    this.integrity = 1;
    this.maxLives = 5;
    this.driftTime = 0;
    this.longestDrift = 0;
    this.redCd = 0;
    this.lastBonus = 0;
    this.reason = "cold";
    this.cameraMode = "chase";
    this.guide = { stage: 0, done: true };
    this._hudAcc = 0;
    this._lightPhase = 0;
    this._eggAcc = 0;
    this.frozen = false;

    this.world = new World({ container, theme, pool });
    this.rig = new CarRig({ pool, scene: this.world.scene, palette: palette(theme) });
    this.traffic = new Traffic({ pool, scene: this.world.scene, city: this.world });
    this.world.resize(window.innerWidth, window.innerHeight,
      Math.min(window.devicePixelRatio || 1, GAME.design.maxPixelRatio));
  }

  // ---------------------------------------------------------------- 存档
  loadSave() {
    const out = { best: 0, level: 0, coins: 0, liveries: ["gold"], livery: "gold", longest: 0 };
    try {
      const raw = localStorage.getItem(GAME.saveKey);
      if (raw) {
        const v = JSON.parse(raw);
        out.best = Number(v.best) || 0;
        out.level = Math.max(0, Math.min(LEVELS.length - 1, Number(v.level) || 0));
        out.coins = Math.max(0, Number(v.coins) || 0);
        out.liveries = Array.isArray(v.liveries) && v.liveries.length ? v.liveries : ["gold"];
        out.livery = typeof v.livery === "string" ? v.livery : "gold";
        out.longest = Number(v.longest) || 0;
      }
    } catch (_) { /* 隐私模式/坏档：按新档处理 */ }
    return out;
  }

  save() {
    this.saved = {
      best: this.best, level: this.levelIndex, coins: this.coins,
      liveries: this.saved.liveries, livery: this.livery,
      longest: Math.max(this.saved.longest || 0, Math.round(this.longestDrift * 10) / 10)
    };
    try { localStorage.setItem(GAME.saveKey, JSON.stringify(this.saved)); } catch (_) { /* 配额满静默降级 */ }
  }

  // ---------------------------------------------------------------- 载具
  vehicleCfg(key) {
    const def = GAME.vehicles[key] || GAME.vehicles.sports;
    return { ...GAME.car, ...(def.mods || {}) };
  }

  vehicleRadius(key) {
    const def = GAME.vehicles[key] || GAME.vehicles.sports;
    return def.radius || 1.5;
  }

  /** 换车（复刻原作 CarSwitch）：位置保留，物理参数整体换档 */
  switchVehicle(key) {
    const order = ["sports", "taxi", "bus"];
    const next = key || order[(order.indexOf(this.vehicleKey) + 1) % order.length];
    if (!GAME.vehicles[next] || next === this.vehicleKey) return;
    this.vehicleKey = next;
    const x = this.car.x, z = this.car.z, yaw = this.car.yaw;
    this.car = new CarPhysics(this.vehicleCfg(next));
    this.car.reset(x, z, yaw);
    this.carRadius = this.vehicleRadius(next);
    this.rig.setVehicle(next);
    this.audio.play("shift");
    if (!this.rigSilent) this.ui.toast(t("toast.switched", { car: t(GAME.vehicles[next].nameKey) }), 1600);
    this.pushHud();
  }

  cycleCamera() {
    const modes = GAME.camera.modes;
    const i = modes.indexOf(this.cameraMode);
    this.cameraMode = modes[(i + 1) % modes.length];
    this.audio.play("click");
  }

  honk() {
    if (this.state !== "play") return;
    this.audio.play("horn");
    if (!this.mech.horn) return;
    const hit = this.traffic.horn(this.car.x, this.car.z, this.car.yaw);
    if (hit) {
      this.ui.toast(t("toast.horn"), 1200);
      if (hit.honks === 3 && this.level.egg && this.level.egg.type === "horn") {
        this.triggerEgg("horn");
      }
    }
  }

  // ---------------------------------------------------------------- 建场
  async build(onProgress) {
    await this.world.buildStatic();
    this.world.camera.fov = GAME.camera.fov;
    this.world.camera.updateProjectionMatrix();
    if (onProgress) onProgress(0.55);
    await this.rig.build({ livery: this.liveryColor() });
    if (onProgress) onProgress(0.75);
    const frames = await this.loadFxFrames();
    this.rig.setFxFrames(frames);
    this.rigSilent = true;
    this.rig.setVehicle("sports");
    this.rigSilent = false;
    this.carRadius = this.vehicleRadius("sports");
    if (onProgress) onProgress(0.92);
    const home = LEVEL_SPAWN;
    this.car.reset(home.x, home.z, home.yaw);
    this.rig.sync(this.car, 0.016, { night: false });
    this.world.followCamera(
      { x: this.car.x, z: this.car.z, yaw: this.car.yaw },
      1e3, GAME.camera, { yaw: 0, pitch: 0 }, this.cameraMode
    );
    this.world.setRouteTarget(null);
    if (onProgress) onProgress(1);
  }

  /** 漂移烟尘的 6 帧贴图（程序化生成的烟团） */
  async loadFxFrames() {
    const out = [];
    for (let i = 1; i <= 6; i += 1) {
      const src = `${GAME.frames.dir}fx/driftpuff_${String(i).padStart(2, "0")}.${GAME.frames.ext}`;
      const img = await new Promise((resolve) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => resolve(null);
        el.src = src;
      });
      if (!img) return [];
      out.push(texFromImage(img));
    }
    return out;
  }

  liveryColor() {
    const it = (GAME.liveries || []).find((l) => l.key === this.livery);
    return (it && it.color) || "#e8b34a";
  }

  get level() { return LEVELS[this.levelIndex] || LEVELS[0]; }

  // ---------------------------------------------------------------- 生命周期
  startRun() {
    this.score = 0;
    this.revived = false;
    this.levelIndex = clamp(this.saved.level || 0, 0, LEVELS.length - 1);
    this.assist.reset();
    this.ui.setAssist(this.assist.snapshot());
    this.ads.newRun();
    this.ui.hideAll();
    this.ui.showHud(true);
    this.startLevel(this.levelIndex);
  }

  startLevel(index) {
    const lv = LEVELS[index];
    if (!lv) return;
    this.levelIndex = index;
    this.levelStartAt = performance.now();
    this.delivered = 0;
    this.stopIndex = 0;
    this.maxLives = lv.lives || 5;
    this.integrity = 1;
    this.timeLeft = lv.timeLimit || 0;
    this.driftTime = 0;
    this.longestDrift = 0;
    this.redCd = 0;
    this._lightPhase = 0;
    this._eggAcc = 0;
    this.eggDone = false;
    this.crashes = 0;
    this.perfectRow = 0;
    this.fareState = "pickup";
    this.patience = 0;
    this.gateArmed = null;
    this._slowToastCd = 0;

    applyMechanics(this, lv);
    // 本关载具（Lv1 可切车，默认跑车）
    this.vehicleKey = GAME.vehicles[lv.vehicle] ? lv.vehicle : "sports";
    this.car = new CarPhysics(this.vehicleCfg(this.vehicleKey));
    this.carRadius = this.vehicleRadius(this.vehicleKey);

    this.world.applyLevel(lv, { rng: mulberry32(lv.routeSeed + 7) });
    this.traffic.clear();
    this.traffic.spawn(lv, this.world).catch(() => {});
    this.traffic.despawnPolice();

    const spawn = LEVEL_SPAWN;
    this.car.reset(spawn.x, spawn.z, spawn.yaw);
    this.rigSilent = true;
    this.rig.setVehicle(this.vehicleKey);
    this.rigSilent = false;
    this.route = this.makeRoute(lv, spawn);
    this.world.showRouteItems(this.route.filter((it) => it.kind === "beacon" || it.kind === "gate" || it.kind === "stop"));
    this.world.setRouteTarget(this.route[0] || null);

    this.state = "play";
    this.ui.showHud(true);
    this.ui.setAssist(this.assist.snapshot());
    this.pushHud();
    this.ui.banner(`${t("banner.level", { n: lv.id })} · ${t(lv.titleKey)}`, 2600);

    this.guide = { stage: 0, done: !lv.tutorial };
    this.ui.hint(false);
    this.ui.keybar(!this.isTouch);
    this.ui.toast(lv.tutorial ? t("guide.goal", { n: lv.goal }) : t(lv.hintKey), 4600);
    if (lv.tutorial) {
      this.guide.stage = 1;
      this.input.used = false;
      if (this.isTouch) this.ui.hint(true, t("guide.gas"), { x: 640, y: 560 });
    }
  }

  /** 任务路线：按机制组合挑点位，串成一条要绕城的流 */
  makeRoute(lv, spawn) {
    const rng = mulberry32(lv.routeSeed);
    const anchors = (this.world.stopAnchors || []).slice();
    const goal = Math.max(1, lv.goal || 1);
    if (!anchors.length) return [];

    const pickAnchor = (avoid, minD = 55) => {
      let best = null;
      let bestScore = -1;
      for (const a of anchors) {
        if (avoid.includes(a)) continue;
        const d = Math.min(...avoid.map((c) => dist2(a.x, a.z, c.x, c.z)));
        if (d < minD) continue;
        const score = d + rng() * 40;
        if (score > bestScore) { bestScore = score; best = a; }
      }
      if (!best) best = anchors[Math.floor(rng() * anchors.length)];
      return best;
    };

    const items = [];
    if (this.mech.speedzone && !this.mech.haul && !this.mech.beacons) {
      // Lv3：goal 道测速门（放在街区中段的直道上）
      const gates = this.gateSpots(lv, rng, goal);
      items.push(...gates);
    } else if (this.mech.park && !this.mech.beacons) {
      // Lv4：goal 个巴士站框
      for (let k = 0; k < goal; k += 1) {
        const a = pickAnchor(items);
        items.push({ x: a.x, z: a.z, kind: "stop" });
      }
    } else if (this.mech.haul && !this.mech.beacons && !this.mech.speedzone) {
      // Lv2/Lv5：goal 单 → 上车环 + 下车环交替
      for (let k = 0; k < goal; k += 1) {
        const p = pickAnchor(items);
        items.push({ x: p.x, z: p.z, kind: "pickup" });
        const d = pickAnchor([...items, p], 70);
        items.push({ x: d.x, z: d.z, kind: "dropoff" });
      }
    } else if (lv.id === LEVELS.length) {
      // Lv6 全城连段：信标×4 + 测速门×2 + 站框×2，按 seed 打乱顺序
      const pool = [];
      for (let k = 0; k < 4; k += 1) pool.push({ x: 0, z: 0, kind: "beacon" });
      const gates = this.gateSpots(lv, rng, 2);
      pool.push(...gates);
      for (let k = 0; k < 2; k += 1) pool.push({ x: 0, z: 0, kind: "stop" });
      for (const it of pool) {
        if (it.kind === "beacon" || it.kind === "stop") {
          const a = pickAnchor(items);
          it.x = a.x; it.z = a.z;
        }
        items.push(it);
      }
    } else {
      // 默认：信标（Lv1）
      for (let k = 0; k < goal; k += 1) {
        const a = pickAnchor(items, k === 0 ? 40 : 55);
        items.push({ x: a.x, z: a.z, kind: "beacon" });
      }
    }
    return items;
  }

  /** 测速门点位：竖/横直道的街区中段（保证有助跑距离） */
  gateSpots(lv, rng, count) {
    const { cols, rows, pitch } = CITY_CONST;
    const out = [];
    const used = [];
    let guard = 0;
    while (out.length < count && guard < 40) {
      guard += 1;
      const vertical = rng() < 0.5;
      let x, z, yaw;
      if (vertical) {
        const i = Math.floor(rng() * (cols + 1));
        const j = Math.floor(rng() * rows);
        x = i * pitch - pitch / 2;
        z = j * pitch;
        yaw = 0;
      } else {
        const j = Math.floor(rng() * (rows + 1));
        const i = Math.floor(rng() * cols);
        z = j * pitch - pitch / 2;
        x = i * pitch;
        yaw = Math.PI / 2;
      }
      if (used.some((u) => dist2(u.x, u.z, x, z) < 90)) continue;
      used.push({ x, z });
      out.push({ x, z, kind: "gate", yaw });
    }
    return out;
  }

  pause() {
    if (this.state !== "play") return;
    this.state = "pause";
    this.ui.keybar(false);
    this.ui.showPause(true);
  }

  resume() {
    if (this.state !== "pause") return;
    this.state = "play";
    this.ui.showPause(false);
    this.ui.keybar(!this.isTouch);
  }

  togglePause() {
    if (this.state === "play") this.pause();
    else if (this.state === "pause") this.resume();
  }

  // ---------------------------------------------------------------- 主循环
  update(dt) {
    this.time += dt;
    this.input.update(dt);

    // NaN 自愈：车体任一核心量被污染就放回出生点（相机侧另有防线）
    if (!Number.isFinite(this.car.x) || !Number.isFinite(this.car.z) || !Number.isFinite(this.car.yaw)
      || !Number.isFinite(this.car.vx) || !Number.isFinite(this.car.vz)) {
      this.car.reset(LEVEL_SPAWN.x, LEVEL_SPAWN.z, LEVEL_SPAWN.yaw);
    }

    if (this.state === "play") this.stepPlay(dt);
    else {
      this.traffic.update(dt, this.car, this.world);
      this.world.pulseStop(this.time);
    }

    this.rig.sync(this.car, dt, { night: !!this.level.night });
    this.world.followCamera(
      { x: this.car.x, z: this.car.z, yaw: this.car.yaw },
      dt, GAME.camera, { yaw: this.input.orbit, pitch: 0 }, this.cameraMode
    );

    this._hudAcc += dt;
    if (this.state === "play" && this._hudAcc > 0.08) {
      this._hudAcc = 0;
      this.pushHud();
    }
    this.syncEngineAudio();
  }

  stepPlay(dt) {
    const lv = this.level;
    const surface = lv.grip || 1;

    if (this.input.consumeReset()) this.respawn();

    this.car.brakeLight = this.input.brake > 0;
    this.car.update(dt, {
      throttle: this.input.throttle,
      brake: this.input.brake,
      steer: this.input.steer,
      handbrake: this.input.handbrake
    }, surface);

    this.resolveCollisions();
    if (this.state !== "play") return;

    // 计时关：全局倒计时
    if (lv.timeLimit) {
      this.timeLeft = Math.max(0, this.timeLeft - dt);
      if (this.timeLeft <= 0) { this.gameOver("cold"); return; }
    }

    // 乘客耐心（haul 关）：上车后开始倒计时，归零跳表失败
    if (this.mech.haul && this.fareState === "dropoff") {
      this.patience = Math.max(0, this.patience - dt);
      if (this.patience <= 0) { this.gameOver("meter"); return; }
    }

    // 漂移统计 + Lv1 喷泉彩蛋
    if (this.car.drifting) {
      this.driftTime += dt;
      this.longestDrift = Math.max(this.longestDrift, this.driftTime);
    } else {
      this.driftTime = 0;
    }
    this._eggCheck(dt);

    this.checkLight(dt);
    this.traffic.update(dt, this.car, this.world);
    this.world.pulseStop(this.time);
    this.checkRoute(dt);
    if (this.state !== "play") return;
    this.advanceGuide();
  }

  /** 卡住自救：放回最近路口 */
  respawn() {
    const p = this.nearestIntersection(this.car.x, this.car.z);
    this.car.reset(p.x, p.z, p.yaw);
    this.ui.toast(t("guide.green"), 900);
  }

  nearestIntersection(x, z) {
    const { pitch, cols, rows } = CITY_CONST;
    let best = { x: 28, z: -28, yaw: 0 };
    let bestD = Infinity;
    for (let i = 0; i <= cols; i += 1) {
      for (let j = 0; j <= rows; j += 1) {
        const rx = i * pitch - pitch / 2;
        const rz = j * pitch - pitch / 2;
        const d = dist2(x, z, rx, rz);
        if (d < bestD) { bestD = d; best = { x: rx, z: rz, yaw: 0 }; }
      }
    }
    return best;
  }

  /** 碰撞：建筑 / 路边车 / 街道边界 / 车流 —— 先推出再算撞击 */
  resolveCollisions() {
    const car = this.car;
    const R = this.carRadius || 1.5;
    let crashed = 0;
    for (const box of this.world.colliders) {
      const hit = resolveAABB(car.x, car.z, R, box);
      if (!hit) continue;
      car.x += hit.nx * hit.push;
      car.z += hit.nz * hit.push;
      const impact = car.bounce(hit.nx, hit.nz);
      if (impact > 0.2) crashed = Math.max(crashed, impact);
    }
    const t = this.traffic.hitTest(car.x, car.z, R);
    if (t) {
      car.x += t.nx * 1.0;
      car.z += t.nz * 1.0;
      const impact = car.bounce(t.nx, t.nz);
      if (impact > 0.15) crashed = Math.max(crashed, impact);
    }
    const b = this.world.bounds;
    let nx = 0;
    let nz = 0;
    if (car.x < b.x0 + 2) { car.x = b.x0 + 2; nx = 1; }
    if (car.x > b.x1 - 2) { car.x = b.x1 - 2; nx = -1; }
    if (car.z < b.z0 + 2) { car.z = b.z0 + 2; nz = 1; }
    if (car.z > b.z1 - 2) { car.z = b.z1 - 2; nz = -1; }
    if (nx || nz) {
      const impact = car.bounce(nx, nz);
      if (impact > 0.2) crashed = Math.max(crashed, impact);
    }

    if (crashed > 0.25 && car.crashCd > GAME.car.crashCooldown - 0.02) this.onCrash(crashed);
  }

  onCrash(impact) {
    this.crashes += 1;
    // 车损条：撞击越狠扣越多（0.10~0.34 完整度）；归零报废
    this.integrity = Math.max(0, this.integrity - (0.10 + impact * 0.24));
    this.audio.play("crash");
    this.ui.shake && this.ui.shake(0.45);
    if (this.integrity <= 0) { this.gameOver("wrecked"); return; }
    if (this.level.timeLimit && this.timeLeft <= 0) this.gameOver("cold");
  }

  /** 红绿灯：闯灯扣时（wanted 不再叫巡逻车，改为纯扣时） */
  checkLight(dt) {
    if (!this.mech.redLight) return;
    this._lightPhase = (this._lightPhase + dt) % 20;
    this.redCd = Math.max(0, this.redCd - dt);
    const { pitch } = CITY_CONST;
    const near = (v) => Math.round((v + pitch / 2) / pitch) * pitch - pitch / 2;
    const ix = near(this.car.x);
    const iz = near(this.car.z);
    const inside = Math.abs(this.car.x - ix) < 10 && Math.abs(this.car.z - iz) < 10;
    if (!inside) { this.redCd = 0; return; }
    const phase = this._lightPhase;
    const nsGreen = phase < 8;
    const ewGreen = phase >= 10 && phase < 18;
    const alongZ = Math.abs(this.car.vz) >= Math.abs(this.car.vx);
    const green = alongZ ? nsGreen : ewGreen;
    const speed = Math.hypot(this.car.vx, this.car.vz);
    if (!green && speed > 5 && this.redCd <= 0) {
      this.redCd = 1.6;
      if (this.level.timeLimit) this.timeLeft = Math.max(0, this.timeLeft - 3.5);
      this.audio.play("lowheat");
      this.ui.toast(t("guide.red"), 1200);
    }
  }

  /** 任务判定：按当前目标的 kind 分派（信标/测速门/上下客/站框） */
  checkRoute(dt) {
    const it = this.route[this.stopIndex];
    if (!it) return;
    const d = dist2(this.car.x, this.car.z, it.x, it.z);
    const speed = Math.hypot(this.car.vx, this.car.vz);
    const lv = this.level;
    this._slowToastCd = Math.max(0, this._slowToastCd - dt);

    if (it.kind === "beacon") {
      if (d < GAME.city.beaconRadius) this.completeStep(it);
      return;
    }
    if (it.kind === "gate") {
      const need = (lv.zoneKmh || 90) / 3.6;
      if (d < GAME.city.gateRadius) {
        if (!this.gateArmed || this.gateArmed.it !== it) {
          this.gateArmed = { it, max: speed };
        }
        this.gateArmed.max = Math.max(this.gateArmed.max, speed);
      } else if (this.gateArmed && this.gateArmed.it === it && d > GAME.city.gateRadius + 3) {
        if (this.gateArmed.max >= need) {
          // Lv3 彩蛋：≥130km/h 穿门（全城限速牌翻绿）
          if (lv.egg && lv.egg.type === "over" && this.gateArmed.max >= 130 / 3.6) {
            this.triggerEgg("over");
          }
          this.completeStep(it);
        } else if (this._slowToastCd <= 0) {
          this._slowToastCd = 4;
          this.ui.toast(t("toast.slowdown"), 1600);
        }
        this.gateArmed = null;
      }
      return;
    }
    if (it.kind === "pickup" || it.kind === "dropoff") {
      if (d < GAME.city.pickupRadius && speed <= GAME.city.pickupSlowSpeed) {
        if (it.kind === "pickup") {
          this.fareState = "dropoff";
          this.patience = this.level.id === 5 ? GAME.heat.patienceLv5 : GAME.heat.patienceLv2;
          this.audio.play("click");
          this.ui.toast(t("toast.board"), 1600);
          this.stopIndex += 1;
          this.world.setRouteTarget(this.route[this.stopIndex] || null);
          this.pushHud();
        } else {
          // 送达：车费按剩余耐心打折
          const ratio = clamp(this.patience / (this.level.id === 5 ? GAME.heat.patienceLv5 : GAME.heat.patienceLv2), 0, 1);
          const fare = Math.round(12 + ratio * 28);
          this.coins += fare;
          this.score += 100;
          this.delivered += 1;
          this.fareState = "pickup";
          this.audio.play("deliver");
          this.ui.banner(t("banner.bonus", { n: fare }), 1100);
          // Lv2 彩蛋：零剐蹭送满
          if (this.delivered >= lv.goal && this.crashes === 0 && lv.egg && lv.egg.type === "nodamage") {
            this.coins += fare * 2;
            this.triggerEgg("nodamage");
          }
          this.stepDone();
        }
      }
      return;
    }
    if (it.kind === "stop") {
      const need = lv.parkSpeed || 3;
      if (d < GAME.city.parkRadius && speed <= need) {
        this._dwell = (this._dwell || 0) + dt;
        if (this._dwell >= 0.8) {
          this._dwell = 0;
          this.perfectRow += 1;
          this.audio.play("deliver");
          // Lv4 彩蛋：连续 3 站一次停准
          if (this.perfectRow >= 3 && lv.egg && lv.egg.type === "perfect") this.triggerEgg("perfect");
          this.completeStep(it);
        }
      } else {
        if (this._dwell > 0 && this.perfectRow < 3) this.perfectRow = 0;
        if (d > GAME.city.parkRadius + 4) {
          if (this._dwell > 0.3 && this._slowToastCd <= 0) {
            this._slowToastCd = 3;
            this.ui.toast(t("toast.parkRetry"), 1500);
          }
          this._dwell = 0;
        }
      }
    }
  }

  completeStep(it) {
    this.delivered += 1;
    this.score += 100;
    const bonus = Math.round(10 + this.longestDrift * 4);
    this.coins += bonus;
    this.audio.play("deliver");
    this.ui.banner(t("banner.bonus", { n: bonus }), 1100);
    this.stopIndex += 1;
    this.world.setRouteTarget(this.route[this.stopIndex] || null);
    this.stepDone();
  }

  stepDone() {
    if (this.delivered >= this.level.goal) {
      this.world.setRouteTarget(null);
      this.clearLevel();
      return;
    }
    this.pushHud();
  }

  /** 彩蛋总入口：一次过关只触发一个，给金币 + 横幅 */
  triggerEgg(type) {
    if (this.eggDone) return;
    this.eggDone = true;
    this.coins += 30;
    this.audio.play("win");
    this.ui.banner(t("banner.egg", { n: 30 }), 1800);
    this.ui.toast(t(`egg.${type}`), 2600);
  }

  _eggCheck(dt) {
    const lv = this.level;
    if (!lv.egg || this.eggDone) return;
    if (lv.egg.type === "drift") {
      const f = GAME.city.fountain;
      const inZone = dist2(this.car.x, this.car.z, f.x, f.z) < f.r;
      if (inZone && this.car.drifting) {
        this._eggAcc += dt;
        if (this._eggAcc >= 3) this.triggerEgg("drift");
      } else {
        this._eggAcc = Math.max(0, this._eggAcc - dt * 2);
      }
    }
  }

  advanceGuide() {
    if (this.guide.done) return;
    if (this.guide.stage === 1 && (this.input.throttle > 0 || this.input.pad.gas)) {
      this.guide.stage = 2;
      if (this.isTouch) this.ui.hint(true, t("guide.steer"), { x: 640, y: 560 });
      return;
    }
    if (this.guide.stage === 2 && this.delivered >= 1) {
      this.guide.stage = 3;
      this.guide.done = true;
      this.ui.hint(false);
    }
  }

  // ---------------------------------------------------------------- 结算
  _funnelPayload() {
    return {
      level: this.level.id,
      score: this.score,
      coins: this.coins,
      durationMs: Math.round(performance.now() - (this.levelStartAt || performance.now())),
      progress: this.level.goal ? Math.round((this.delivered / this.level.goal) * 100) / 100 : 0,
      revived: !!this.revived
    };
  }

  gameOver(reason = "cold") {
    if (this.state === "over") return;
    this.state = "over";
    this.reason = reason;
    this.best = Math.max(this.best, this.score);
    this.save();
    this.audio.play("fail");
    this.ads.gameOver(this._funnelPayload());
    this.ui.keybar(false);
    this.ui.hint(false);
    this.ui.showHud(false);

    const refresh = () => {
      const canRevive = this.ads.canShow(GAME.ads.revive);
      const canDouble = !canRevive && this.ads.canShow(GAME.ads.doubleCoins);
      this.ui.showOver({
        reason, done: this.delivered, goal: this.level.goal,
        coins: this.coins, canRevive, canDouble
      });
      return canRevive || canDouble;
    };
    refresh();
    let polls = 0;
    clearInterval(this._pollOver);
    this._pollOver = setInterval(() => {
      polls += 1;
      if (this.state !== "over" || polls > 5 || refresh()) clearInterval(this._pollOver);
    }, 900);
  }

  clearLevel() {
    this.state = "clear";
    const timeLeft = Math.max(0, Math.round(this.timeLeft));
    // Lv6 彩蛋：比标准线快 20 秒完赛
    if (this.level.egg && this.level.egg.type === "goldenlap" && this.timeLeft >= 20) {
      this.triggerEgg("goldenlap");
    }
    const bonus = Math.round(20 + timeLeft * 2 + this.longestDrift * 10);
    this.coins += bonus;
    this.lastBonus = bonus;
    this.score += 200 + timeLeft * 10;
    this.best = Math.max(this.best, this.score);
    this.save();
    this.audio.play("win");
    this.ads.levelCleared(this._funnelPayload());
    this.ui.keybar(false);
    this.ui.hint(false);
    this.ui.showHud(false);

    this.ui.showClear({
      time: timeLeft, drift: this.longestDrift, coins: this.coins,
      reward: bonus, canDouble: this.ads.canShow(GAME.ads.doubleCoins),
      last: this.levelIndex >= LEVELS.length - 1
    });

    if (this.levelIndex + 1 > GAME.ads.interstitial.skipFirstLevels) {
      setTimeout(() => { this.ads.interstitial(GAME.ads.interstitial.placement); }, 700);
    }
    if (this.levelIndex < LEVELS.length - 1) {
      this.saved.level = this.levelIndex + 1;
      this.save();
    }
  }

  nextLevel() {
    const next = Math.min(LEVELS.length - 1, this.levelIndex + 1);
    this.ui.hideAll();
    this.startLevel(next);
  }

  async revive() {
    const ok = await this.ads.rewarded(GAME.ads.revive);
    if (ok !== true) { this.ui.toast(t("toast.adFail")); return; }
    this.revived = true;
    this.ads.track("revive_used", this._funnelPayload());
    this.integrity = Math.max(this.integrity, 0.6);
    if (this.level.timeLimit) this.timeLeft = Math.max(this.timeLeft, 15);
    if (this.mech.haul && this.fareState === "dropoff") this.patience = Math.max(this.patience, 12);
    this.car.reset(this.car.x, this.car.z, this.car.yaw);
    this.state = "play";
    this.ui.hideOver();
    this.ui.showHud(true);
    this.ui.banner(t("ad.revive.title"), 1300);
    this.audio.play("click");
  }

  async doubleCoins() {
    const ok = await this.ads.rewarded(GAME.ads.doubleCoins);
    if (ok !== true) { this.ui.toast(t("toast.adFail")); return; }
    this.coins *= 2;
    this.save();
    this.ads.track("coins_doubled", { coins: this.coins, level: this.level.id });
    if (this.state === "clear") {
      this.ui.showClear({
        time: Math.max(0, Math.round(this.timeLeft)), drift: this.longestDrift,
        coins: this.coins, reward: this.lastBonus || 0, canDouble: false,
        last: this.levelIndex >= LEVELS.length - 1
      });
    } else {
      this.ui.showOver({
        reason: this.reason, done: this.delivered, goal: this.level.goal,
        coins: this.coins, canRevive: false, canDouble: false
      });
    }
  }

  /** 助攻 = 漂移灌注：计时关补 4.5 秒 + 顺带给一脚冲力 */
  async assistAction() {
    if (this.state !== "play") return;
    if (this.assist.canUse) { this.useAssist(); return; }
    if (!this.assist.canRefill) { this.ui.toast(t("assist.empty")); return; }
    const ok = await this.ads.rewarded(GAME.ads.assist);
    if (ok !== true) { this.ui.toast(t("toast.adFail")); return; }
    this.assist.refill();
    const snap = this.assist.snapshot();
    this.ui.setAssist(snap);
    this.ads.track("assist_refill", { level: this.level.id, refills: snap.refills });
    this.ui.banner(t("assist.refill", { n: snap.refillSize }), 1300);
    this.audio.play("win");
  }

  useAssist() {
    if (!this.assist.use()) return false;
    if (this.level.timeLimit) this.timeLeft = Math.min(this.level.timeLimit, this.timeLeft + 4.5);
    this.car.vx = Math.sin(this.car.yaw) * 10;
    this.car.vz = Math.cos(this.car.yaw) * 10;
    this.audio.play("drift");
    this.ui.setAssist(this.assist.snapshot());
    this.ui.banner(t("assist.name"), 1000);
    return true;
  }

  // ---------------------------------------------------------------- 商店（金币出口）
  buyLivery(key) {
    const price = GAME.ads.shop.liveryPrice;
    if (this.saved.liveries.includes(key)) {
      this.livery = key;
      this.rig.setLivery(this.liveryColor());
      this.save();
      this.ui.toast(t("toast.equipped"), 1200);
      return true;
    }
    if (this.coins < price) { this.ui.toast(t("toast.nocoins"), 1400); return false; }
    this.coins -= price;
    this.saved.liveries = [...this.saved.liveries, key];
    this.livery = key;
    this.rig.setLivery(this.liveryColor());
    this.save();
    this.ui.toast(t("toast.newlivery"), 1400);
    return true;
  }

  // ---------------------------------------------------------------- HUD / 音频
  taskLabel() {
    const lv = this.level;
    const args = { done: this.delivered, goal: lv.goal, n: lv.zoneKmh || lv.parkSpeed || "" };
    if (lv.id === LEVELS.length) return t("task.mixed", args);
    if (this.mech.speedzone) return t("task.gate", args);
    if (this.mech.park) return t("task.park", args);
    if (this.mech.haul) return this.fareState === "dropoff" ? t("task.fare", args) : t("task.pickup");
    return t("task.beacon", args);
  }

  pushHud() {
    const lv = this.level;
    const t2 = lv.timeLimit ? Math.max(0, this.timeLeft) : null;
    const speed = Math.hypot(this.car.vx, this.car.vz);
    this.ui.setHud({
      level: lv.id,
      stops: `${this.delivered}/${lv.goal}`,
      delivered: this.delivered,
      goal: lv.goal,
      coins: this.coins,
      time: t2,
      heatRatio: lv.timeLimit ? clamp(this.timeLeft / Math.max(1, lv.timeLimit), 0, 1)
        : (this.mech.haul && this.fareState === "dropoff"
          ? clamp(this.patience / (lv.id === 5 ? GAME.heat.patienceLv5 : GAME.heat.patienceLv2), 0, 1) : 1),
      speed: speed * 3.6,
      gear: this.car.gear === 0 ? "R" : (this.car.gear === 1 && Math.abs(this.car.speed) < 0.6 ? "N" : String(this.car.gear)),
      rpm: this.car.rpm,
      warn: (!!lv.timeLimit && this.timeLeft <= GAME.heat.warnAt)
        || (this.mech.haul && this.fareState === "dropoff" && this.patience <= 8),
      navi: this.naviVector(),
      heatOn: !!lv.timeLimit,
      task: this.taskLabel(),
      vehicle: t(GAME.vehicles[this.vehicleKey].nameKey),
      damage: this.integrity
    });
  }

  /** 当前目标投影到相机平面：相对屏幕角度 + 直线距离 */
  naviVector() {
    const target = this.route && this.route[this.stopIndex];
    if (!target) return null;
    const cam = this.world.camera;
    cam.updateMatrixWorld();
    const m = cam.matrixWorld.elements;
    const rx = m[0], rz = m[2];
    const fx = -m[8], fz = -m[10];
    const dx = target.x - this.car.x;
    const dz = target.z - this.car.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.5) return { deg: 0, dist: 0 };
    const deg = (Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz) * 180) / Math.PI;
    return { deg, dist };
  }

  syncEngineAudio() {
    if (!this.audio || !this.audio.setEngine) return;
    const speed = Math.hypot(this.car.vx, this.car.vz);
    this.audio.setEngine(this.state === "play" ? speed : 0);
  }

  // ---------------------------------------------------------------- 调试契约
  snapshot() {
    const lv = this.level;
    const goal = Number(lv.goal) || 1;
    return {
      state: this.state,
      level: lv.id,
      levelIndex: this.levelIndex,
      score: this.score,
      best: this.best,
      coins: this.coins,
      caught: this.delivered,
      goal,
      progress: Math.min(1, this.delivered / goal),
      lives: Math.ceil(this.integrity * this.maxLives),
      integrity: Math.round(this.integrity * 100) / 100,
      vehicle: this.vehicleKey,
      camera: this.cameraMode,
      timeLeft: Math.round(Math.max(0, this.timeLeft) * 10) / 10,
      drifting: !!this.car.drifting,
      player: {
        x: Math.round(this.car.x * 10) / 10,
        y: Math.round(this.car.z * 10) / 10,
        angle: Math.round(this.car.yaw * 100) / 100,
        speed: Math.round(Math.hypot(this.car.vx, this.car.vz) * 10) / 10
      },
      // 契约字段 items：当前任务目标之后的路线（smoke 机器人追 items[0]）
      items: this.route.slice(this.stopIndex).map((s) => ({
        x: Math.round(s.x), y: Math.round(s.z), kind: s.kind
      }))
    };
  }

  render() {
    this.world.render();
  }

  resize() {
    const vp = this.viewport;
    const pr = vp ? vp.pixelRatio : Math.min(window.devicePixelRatio || 1, GAME.design.maxPixelRatio);
    this.world.resize(window.innerWidth, window.innerHeight, pr);
  }
}
