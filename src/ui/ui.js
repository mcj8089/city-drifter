// src/ui/ui.js — 全部 UI 组件（HUD / 开屏 / 覆盖层 / 商店 / 引导 / 提示）
// 原则：结构在 index.html，文字全部走 t()，样式全在 styles.css；不做分享面板。
//
// 与 index.html 的契约（改一处必须同步另一处）：
//   HUD      hud-level / hud-coins / hud-time / hud-heat-fill / hud-stops
//            hud-speed / hud-gear / tacho-needle / tacho-ticks / assist-badge
//   覆盖层   ov-menu / ov-shop#shop-grid / ov-pause / ov-over / ov-clear
//   引导     keybar / hint#hint-text
//   开屏     boot / boot-fill / boot-pct / boot-tip
import { t, applyStatic } from "core/i18n.js";

const $ = (id) => document.getElementById(id);

const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 13 4.5 4.5L19 7"/></svg>';

export class UI {
  constructor() {
    this.el = {
      // 开屏
      boot: $("boot"), bootBg: $("boot-bg"), bootFill: $("boot-fill"),
      bootPct: $("boot-pct"), bootTip: $("boot-tip"), bootTitle: $("boot-title"),
      // HUD
      hud: $("hud"), level: $("hud-level"), coins: $("hud-coins"),
      time: $("hud-time"), heat: $("hud-heat"), heatFill: $("hud-heat-fill"),
      heatLabel: $("hud-heat-label"),
      stops: $("hud-stops"), speed: $("hud-speed"), gear: $("hud-gear"),
      needle: $("tacho-needle"), ticks: $("tacho-ticks"),
      navi: $("navi"), naviArrow: $("navi-arrow"), naviDist: $("navi-dist"),
      // 引导
      keybar: $("keybar"), hint: $("hint"), hintText: $("hint-text"),
      touch: $("touch"), padLeft: $("pad-left"), padRight: $("pad-right"),
      padBrake: $("pad-brake"), padGas: $("pad-gas"),
      // 提示
      toast: $("toast"), banner: $("banner"),
      // 覆盖层
      menu: $("ov-menu"), menuTitle: $("menu-title"),
      shop: $("ov-shop"), shopGrid: $("shop-grid"),
      pause: $("ov-pause"), over: $("ov-over"), clear: $("ov-clear"),
      overTitle: $("over-title"), overDesc: $("over-desc"),
      overStops: $("over-stops"), overCoins: $("over-coins"),
      clearTime: $("clear-time"), clearDrift: $("clear-drift"), clearCoins: $("clear-coins"),
      // 任务/载具/车损（City Drifter HUD 扩展）
      task: $("hud-task"), vehicle: $("hud-vehicle"), damageFill: $("hud-damage-fill"),
      // 按钮
      btnPlay: $("btn-play"), btnShop: $("btn-shop"), btnMenuShop: $("btn-menu-shop"),
      btnShopClose: $("btn-shop-close"), btnPause: $("btn-pause"), btnSound: $("btn-sound"),
      btnResume: $("btn-resume"), btnPauseHome: $("btn-pause-home"),
      btnRetry: $("btn-retry"), btnHome: $("btn-home"),
      btnRevive: $("btn-revive"), btnDouble: $("btn-double"),
      btnClearDouble: $("btn-clear-double"), btnNext: $("btn-next"),
      btnAssist: $("btn-assist"), assistBadge: $("assist-badge")
    };
    this._handlers = new Map();
    this._bannerTimer = 0;
    this._toastTimer = 0;
    this._hudCache = {};
    this._shakeTimer = 0;
    this.shop = { coins: 0, price: 0, owned: [], current: "" };

    this._buildTacho();
    applyStatic(document);
    this._bind();
  }

  // ---------------------------------------------------------------- 事件
  on(name, fn) {
    if (!this._handlers.has(name)) this._handlers.set(name, []);
    this._handlers.get(name).push(fn);
  }

  _emit(name, data) {
    for (const fn of this._handlers.get(name) || []) fn(data);
  }

  _bind() {
    const click = (el, name, arg) => {
      if (!el) return;
      el.addEventListener("click", (e) => {
        e.preventDefault();
        this._emit(name, arg);
      });
    };
    click(this.el.btnPlay, "play");
    click(this.el.btnResume, "resume");
    click(this.el.btnRetry, "retry");
    click(this.el.btnHome, "home");
    click(this.el.btnPauseHome, "home");
    click(this.el.btnRevive, "revive");
    click(this.el.btnDouble, "double");
    click(this.el.btnClearDouble, "double");
    click(this.el.btnNext, "next");
    click(this.el.btnAssist, "assist");
    click(this.el.btnPause, "pause");
    click(this.el.btnSound, "sound");
    click(this.el.btnShop, "shop");
    click(this.el.btnMenuShop, "shop");
    click(this.el.btnShopClose, "shopclose");

    // 涂装卡片用事件委托：卡片是动态渲染的
    if (this.el.shopGrid) {
      this.el.shopGrid.addEventListener("click", (e) => {
        const card = e.target.closest("[data-livery]");
        if (!card) return;
        e.preventDefault();
        this._emit("buy", card.getAttribute("data-livery"));
      });
    }
  }

  /** 转速表刻度：9 条（0..8 档位刻度），只在构造时生成一次 */
  _buildTacho() {
    const g = this.el.ticks;
    if (!g) return;
    const NS = "http://www.w3.org/2000/svg";
    for (let i = 0; i <= 8; i += 1) {
      const a = (-220 + (i * 260) / 8) * (Math.PI / 180);
      const r0 = 30;
      const r1 = i % 2 === 0 ? 36 : 33;
      const line = document.createElementNS(NS, "line");
      line.setAttribute("x1", String(50 + Math.sin(a) * r0));
      line.setAttribute("y1", String(46 - Math.cos(a) * r0));
      line.setAttribute("x2", String(50 + Math.sin(a) * r1));
      line.setAttribute("y2", String(46 - Math.cos(a) * r1));
      line.setAttribute("stroke-width", i % 2 === 0 ? "2.4" : "1.2");
      g.appendChild(line);
    }
  }

  // ---------------------------------------------------------------- 开屏
  /** 真实进度：0..1 → 数字百分比 + 进度条（禁止静态假进度） */
  setBoot(p, tipKey) {
    const pct = Math.max(0, Math.min(1, Number(p) || 0));
    const n = Math.round(pct * 100);
    if (this.el.bootPct) this.el.bootPct.textContent = String(n);
    if (this.el.bootFill) this.el.bootFill.style.width = `${n}%`;
    if (tipKey && this.el.bootTip) this.el.bootTip.textContent = t(tipKey);
  }

  bootDone() {
    if (!this.el.boot) return;
    this.el.boot.classList.add("is-done");
    setTimeout(() => { this.el.boot.hidden = true; }, 520);
  }

  // ---------------------------------------------------------------- HUD
  showHud(on = true) {
    if (this.el.hud) this.el.hud.hidden = !on;
  }

  /**
   * 每帧节流写入（调用方 12Hz）。只改有变化的节点，避免 layout 抖动。
   * time = null 表示本关无计时（L1 / L3 / L8 这类不靠保暖过关的关）
   */
  setHud({
    level = 1, stops = "0/0", delivered = 0, goal = 1, coins = 0,
    time = null, heatRatio = 1, speed = 0, gear = "N", rpm = 0, warn = false,
    navi = null, heatOn = true, task = "", vehicle = "", damage = 1
  } = {}) {
    const c = this._hudCache;
    const setText = (key, el, val) => {
      if (!el || c[key] === val) return;
      c[key] = val;
      el.textContent = val;
    };

    setText("level", this.el.level, String(level));
    setText("coins", this.el.coins, String(coins));
    setText("stops", this.el.stops, stops);
    setText("speed", this.el.speed, String(Math.round(speed)));
    setText("gear", this.el.gear, gear);
    setText("task", this.el.task, task);
    setText("vehicle", this.el.vehicle, vehicle);
    if (this.el.damageFill) {
      const dpct = Math.round(Math.max(0, Math.min(1, damage)) * 1000) / 10;
      if (c.damage !== dpct) {
        c.damage = dpct;
        this.el.damageFill.style.width = `${dpct}%`;
        this.el.damageFill.dataset.low = dpct < 35 ? "1" : "0";
      }
    }

    const tTxt = time == null ? "∞" : `${Math.ceil(time)}s`;
    setText("time", this.el.time, tTxt);
    // 没有保温机制的关（教学关）显示「不计时」，别让玩家对着一个 ∞ 猜是不是坏了
    setText("heatLabel", this.el.heatLabel, heatOn ? t("hud.time") : t("hud.free"));

    if (this.el.heatFill) {
      const pct = Math.round(Math.max(0, Math.min(1, heatRatio)) * 1000) / 10;
      if (c.heat !== pct) {
        c.heat = pct;
        this.el.heatFill.style.width = `${pct}%`;
      }
    }
    const warnOn = !!warn;
    if (c.warn !== warnOn) {
      c.warn = warnOn;
      if (this.el.heat) this.el.heat.classList.toggle("is-warn", warnOn);
    }

    // 导航：箭头朝当前站点，deg 0 = 正前方，正数 = 右手边
    if (this.el.navi) {
      const on = !!navi;
      if (c.naviOn !== on) {
        c.naviOn = on;
        this.el.navi.dataset.on = on ? "1" : "0";
      }
      if (on) {
        const deg = Math.round(navi.deg);
        if (c.naviDeg !== deg && this.el.naviArrow) {
          c.naviDeg = deg;
          this.el.naviArrow.style.transform = `rotate(${deg}deg)`;
        }
        // 目标跑到身后（±100° 以外）时换成警示色：玩家大多时候是"开过头了"才发现
        const far = Math.abs(deg) > 100;
        if (c.naviFar !== far) {
          c.naviFar = far;
          this.el.navi.dataset.far = far ? "1" : "0";
        }
        setText("naviDist", this.el.naviDist, String(Math.max(0, Math.round(navi.dist))));
      }
    }

    // 指针：-220° → +40°，按 RPM 归一（0..1）
    if (this.el.needle) {
      const deg = Math.round((-220 + Math.max(0, Math.min(1, rpm)) * 260) * 10) / 10;
      if (c.needle !== deg) {
        c.needle = deg;
        this.el.needle.setAttribute("transform", `rotate(${deg} 50 46)`);
      }
    }
  }

  /**
   * 助攻按钮三态（次数常显，用光不消失）：
   *   ready  有次数 → 徽标显示剩余数，点击消耗
   *   refill 用光且还有补充额度 → 徽标显示 +N，点击走激励视频
   *   empty  本局补充额度用尽 → 禁用，徽标显示 0
   */
  setAssist({ left = 0, canRefill = false, refillSize = 3 } = {}) {
    const btn = this.el.btnAssist;
    if (!btn) return;
    const state = left > 0 ? "ready" : canRefill ? "refill" : "empty";
    btn.dataset.state = state;
    btn.disabled = state === "empty";
    if (this.el.assistBadge) {
      this.el.assistBadge.textContent = state === "refill" ? `+${refillSize}` : String(left);
    }
    btn.setAttribute("aria-label", t(
      state === "refill" ? "btn.assistRefill" : "btn.assist",
      { n: state === "refill" ? refillSize : left }
    ));
  }

  // ---------------------------------------------------------------- 覆盖层
  _open(el, on) {
    if (!el) return;
    el.classList.toggle("is-open", !!on);
  }

  showMenu(on) { this._open(this.el.menu, on); }
  showPause(on) { this._open(this.el.pause, on); }
  showShop(on) { this._open(this.el.shop, on); }

  showOver({ reason = "cold", done = 0, goal = 1, coins = 0, canRevive = false, canDouble = false } = {}) {
    if (this.el.overTitle) {
      const key = reason === "wrecked" ? "over.wrecked" : reason === "meter" ? "over.meter" : "over.cold";
      this.el.overTitle.textContent = t(key);
    }
    if (this.el.overDesc) this.el.overDesc.textContent = t("over.desc", { done, goal });
    if (this.el.overStops) this.el.overStops.textContent = `${done}/${goal}`;
    if (this.el.overCoins) this.el.overCoins.textContent = String(coins);
    this.setAdButtons(canRevive, canDouble);
    // 注意：元素都挂在 this.el.* 下，写成 this.over 会拿到 undefined，
    // _open 的 if(!el) return 会静默吞掉 —— 表现为"游戏停了但结算面板不出现"。
    this._open(this.el.over, true);
  }

  showClear({ time = 0, drift = 0, coins = 0, reward = 0, canDouble = false, last = false } = {}) {
    if (this.el.clearTime) this.el.clearTime.textContent = `${Math.round(time)}s`;
    if (this.el.clearDrift) this.el.clearDrift.textContent = `${(Math.round(drift * 10) / 10).toFixed(1)}s`;
    if (this.el.clearCoins) this.el.clearCoins.textContent = String(coins);
    if (this.el.btnClearDouble) this.el.btnClearDouble.hidden = !canDouble;
    const adBox = this.el.btnClearDouble?.closest(".panel__ad");
    if (adBox) adBox.hidden = !canDouble;
    if (this.el.btnNext) this.el.btnNext.textContent = t(last ? "btn.home" : "btn.next");
    if (this.el.clear && reward > 0) this.el.clear.dataset.reward = String(reward);
    this._open(this.el.clear, true);
  }

  hideOver() { this._open(this.el.over, false); }
  hideClear() { this._open(this.el.clear, false); }

  hideAll() {
    this.showMenu(false);
    this.showPause(false);
    this.showShop(false);
    this.hideOver();
    this.hideClear();
  }

  // ---------------------------------------------------------------- 商店（金币出口）
  /**
   * data = { coins, price, owned:['teal',...], current:'teal', items:[{key,color}] }
   * 只渲染结构，词条全部走 t()；买不到也允许点（点了提示金币不够，不静默）。
   */
  setShop(data = {}) {
    this.shop = { ...this.shop, ...data };
    const grid = this.el.shopGrid;
    if (!grid) return;
    const { coins = 0, price = 0, owned = [], current = "", items = [] } = this.shop;
    grid.textContent = "";
    for (const it of items) {
      const has = owned.includes(it.key);
      const active = current === it.key;
      const card = document.createElement("button");
      card.type = "button";
      card.className = "livery";
      card.dataset.livery = it.key;
      card.dataset.state = active ? "equipped" : has ? "owned" : coins >= price ? "buyable" : "locked";
      card.disabled = active;
      card.setAttribute("aria-label", t(active ? "btn.equipped" : has ? "btn.equip" : "btn.buy"));

      const swatch = document.createElement("span");
      swatch.className = "livery__swatch";
      swatch.style.background = it.color;
      card.appendChild(swatch);

      const label = document.createElement("span");
      label.className = "livery__label";
      label.textContent = t(it.nameKey || "shop.title");
      card.appendChild(label);

      const tag = document.createElement("span");
      tag.className = "livery__tag num";
      if (active) tag.innerHTML = ICON_CHECK;
      else tag.textContent = has ? t("btn.equip") : String(price);
      card.appendChild(tag);

      grid.appendChild(card);
    }
  }

  // ---------------------------------------------------------------- 提示
  banner(text, ms = 1500) {
    if (!this.el.banner) return;
    this.el.banner.textContent = text;
    this.el.banner.classList.add("is-open");
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => this.el.banner.classList.remove("is-open"), ms);
  }

  toast(text, ms = 1800) {
    if (!this.el.toast) return;
    this.el.toast.textContent = text;
    this.el.toast.classList.add("is-open");
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.el.toast.classList.remove("is-open"), ms);
  }

  /** 撞击震屏：只抖 #stage，抖完清干净（不留 transform 残影） */
  shake(power = 0.4) {
    const stage = $("stage");
    if (!stage) return;
    const amp = Math.min(14, 4 + power * 18);
    stage.style.setProperty("--shake", `${amp.toFixed(1)}px`);
    stage.classList.remove("is-shaking");
    // 强制回流，让同一帧内连续撞击也能重启动画
    void stage.offsetWidth;
    stage.classList.add("is-shaking");
    clearTimeout(this._shakeTimer);
    this._shakeTimer = setTimeout(() => stage.classList.remove("is-shaking"), 320);
  }

  // ---------------------------------------------------------------- 新手引导
  /** 底部按键图例：随引导阶段出现/退出 */
  keybar(on) {
    if (!this.el.keybar) return;
    this.el.keybar.classList.toggle("is-open", !!on);
  }

  /** 游戏内提示：屏幕坐标定位（不依赖 canvas 尺寸） */
  hint(on, text = "", { x = 0, y = 0 } = {}) {
    if (!this.el.hint) return;
    if (text && this.el.hintText) this.el.hintText.textContent = text;
    if (x || y) {
      this.el.hint.style.left = `${x}px`;
      this.el.hint.style.top = `${y}px`;
      this.el.hint.style.transform = "translate(-50%, -50%)";
    }
    this.el.hint.classList.toggle("is-open", !!on);
  }

  setTouch(on) {
    if (this.el.touch) this.el.touch.classList.toggle("is-on", !!on);
  }

  setMuted(muted) {
    document.body.classList.toggle("is-muted", !!muted);
    if (this.el.btnSound) {
      this.el.btnSound.setAttribute("aria-label", t(muted ? "btn.soundOn" : "btn.soundOff"));
      this.el.btnSound.dataset.muted = muted ? "1" : "0";
    }
  }

  setTitle(text) {
    if (this.el.menuTitle) this.el.menuTitle.textContent = text;
    if (this.el.bootTitle) this.el.bootTitle.textContent = text;
  }

  /** 广告按钮可用性：频控外隐藏，点了没填充就提示，绝不白送奖励 */
  setAdButtons(canRevive, canDouble) {
    if (this.el.btnRevive) this.el.btnRevive.hidden = !canRevive;
    if (this.el.btnDouble) this.el.btnDouble.hidden = !canDouble;
    // 两个都没有时整块广告区一起收起，否则面板里会留一个空的虚线框
    const box = this.el.btnRevive?.closest(".panel__ad");
    if (box) box.hidden = !canRevive && !canDouble;
  }

  /** 调试用：把 HUD 内部缓存清掉，负向自证时能看出是真的在写 DOM */
  _resetHudCache() {
    this._hudCache = {};
  }
}
