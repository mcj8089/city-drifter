// src/core/audio.js — 音频：BGM 循环 + 短音效 + 引擎层，首次交互解锁，静音持久化
//
// 三条经验（踩过坑，别简化掉）：
//   1) 静音键必须带 slug，否则同域名多款游戏互相串静音
//   2) unlock 幂等且监听常驻：自动播放被拦一次就永久无声，比"多试几次"代价大得多
//   3) 引擎声是**持续音层**，用 playbackRate 跟车速，10Hz 节流，绝不每帧写 media 属性
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class GameAudio {
  constructor(cfg) {
    this.cfg = cfg || {};
    this.dir = this.cfg.dir || "assets/audio/";
    this.files = this.cfg.files || {};
    this.master = typeof this.cfg.master === "number" ? this.cfg.master : 0.8;
    this.muted = false;
    this.unlocked = false;
    this.bgmEl = null;
    this.engineEl = null;
    this.pool = new Map();
    this.muteKey = this.cfg.muteKey || "pipy:muted";
    this._engAt = 0;
    this._engVol = 0;
    try { this.muted = localStorage.getItem(this.muteKey) === "1"; } catch (_) { /* 隐私模式忽略 */ }
  }

  /** 建立音频元素（不 await，不挡开屏：浏览器自动播放策略下它本就不会先播） */
  build() {
    const mk = (file, loop) => {
      if (!file) return null;
      const el = document.createElement("audio");
      el.src = this.dir + file;
      el.preload = "auto";
      el.loop = !!loop;
      el.volume = this.master;
      el.muted = this.muted;
      return el;
    };
    this.bgmEl = mk(this.cfg.bgm, true);
    this.engineEl = mk(this.cfg.engine, true);
    if (this.engineEl) this.engineEl.volume = 0;
    for (const [name, file] of Object.entries(this.files)) {
      this.pool.set(name, mk(file, false));
    }
    return this;
  }

  /** 用户交互后调用（幂等：BGM 没真正起播前每次交互都会重试，见 music()） */
  unlock() {
    this.unlocked = true;
    this.music();
  }

  music() {
    if (!this.bgmEl || this.muted) return;
    this.bgmEl.muted = false;
    this.bgmEl.volume = this.master * 0.5;
    const p = this.bgmEl.play();
    if (p && p.then) {
      p.then(() => { this._bgmStarted = true; }).catch(() => {
        // 自动播放策略拦截：登记待重试，下次任意交互（unlock）再起。
        // 禁止「只试一次就摘监听」——那会导致进游戏永远无声。
        if (!this._bgmStarted) this._retryStart = true;
      });
    }
  }

  play(name, opts = {}) {
    const el = this.pool.get(name);
    if (!el || this.muted) return;
    try {
      el.pause();
      el.currentTime = 0;
      el.volume = Math.min(1, this.master * (opts.volume ?? 1));
      const p = el.play();
      if (p && p.catch) p.catch(() => { /* 静默失败：音效缺失不阻断玩法 */ });
    } catch (_) { /* 忽略 */ }
  }

  /**
   * 引擎音层：3 秒无缝循环，速率与音量随车速。
   * 10Hz 节流（写 playbackRate 会触发解码器重配置，每帧写会掉帧）。
   */
  setEngine(speed) {
    const el = this.engineEl;
    if (!el) return;
    const now = performance.now();
    if (now - this._engAt < 100) return;
    this._engAt = now;

    const v = Math.abs(Number(speed) || 0);
    const maxSpeed = Number(this.cfg.maxSpeed) || 42;
    const norm = clamp(v / maxSpeed, 0, 1);
    const target = (v < 0.35 || this.muted || !this.unlocked) ? 0 : this.master * (0.18 + norm * 0.42);

    // 音量线性靠近：直接赋值会有台阶感（一个节流周期内跳 0.1 就听得出来）
    this._engVol += (target - this._engVol) * 0.35;
    if (this._engVol < 0.004) this._engVol = 0;
    el.volume = clamp(this._engVol, 0, 1);
    el.playbackRate = clamp(0.62 + norm * 0.95, 0.55, 1.75);

    try {
      if (this._engVol > 0 && el.paused) el.play().catch(() => { /* 等下次交互重试 */ });
      else if (this._engVol === 0 && !el.paused) el.pause();
    } catch (_) { /* 忽略 */ }
  }

  setMuted(next) {
    this.muted = !!next;
    try { localStorage.setItem(this.muteKey, this.muted ? "1" : "0"); } catch (_) { /* 忽略 */ }
    for (const el of this.pool.values()) el.muted = this.muted;
    if (this.bgmEl) {
      this.bgmEl.muted = this.muted;
      if (this.muted) this.bgmEl.pause();
      else this.music();
    }
    if (this.engineEl) {
      this.engineEl.muted = this.muted;
      if (this.muted) { this.engineEl.pause(); this._engVol = 0; }
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** 广告/失焦时统一静音，结束后恢复原状态 */
  suspend() { this._wasMuted = this.muted; this.setMuted(true); }
  restore() { this.setMuted(this._wasMuted ?? false); }
}
