// src/game/input.js — 键盘 + 触屏统一输入（玩法只读这 4 个量，不关心来源）
// 油门 / 刹车 / 转向 / 手刹 与参考作的 Unity Input Manager 轴一一对应
// （Horizontal / Vertical / Jump(手刹) / mouse 环绕），手感差异只在物理参数里。
const GAS = new Set(["w", "W", "ArrowUp"]);
const BRAKE = new Set(["s", "S", "ArrowDown"]);
const LEFT = new Set(["a", "A", "ArrowLeft"]);
const RIGHT = new Set(["d", "D", "ArrowRight"]);
const HANDBRAKE = new Set([" ", "Shift"]);
const PAUSE = new Set(["Escape", "p", "P"]);
const RESET = new Set(["r", "R"]);
const SWITCH = new Set(["v", "V"]);
const CAMERA = new Set(["c", "C"]);
const HORN = new Set(["h", "H"]);

export class Input {
  constructor(stageEl, { onPause, onFirstAction, onReset, onSwitch, onCamera, onHorn } = {}) {
    this.stage = stageEl;
    this.onPause = onPause;
    this.onFirstAction = onFirstAction;
    this.onReset = onReset;
    this.onSwitch = onSwitch;
    this.onCamera = onCamera;
    this.onHorn = onHorn;
    this.keys = { gas: false, brake: false, left: false, right: false, hand: false };
    this.pad = { gas: false, brake: false, left: false, right: false };
    this.used = false;
    this.orbit = 0;          // 相机环绕偏移（rad），松手自动回正
    this.orbitTarget = 0;
    this._resetLatch = false;
    this._bind();
  }

  get throttle() { return this.keys.gas || this.pad.gas ? 1 : 0; }
  get brake() { return this.keys.brake || this.pad.brake ? 1 : 0; }
  get handbrake() { return this.keys.hand; }
  get steer() {
    const l = this.keys.left || this.pad.left ? 1 : 0;
    const r = this.keys.right || this.pad.right ? 1 : 0;
    // 符号说明（别顺手"修"回去）：本作的偏航基是 forward = (sin yaw, cos yaw)，
    // 而追尾相机在车后、其屏幕右轴 = 世界 -x，于是 **yaw 增大会让车头朝屏幕左边偏**。
    // 物理层的 yawRate = (vLong/轴距)·tan(steer) 是标准的，错的是「steer 正 = 右」这个直觉，
    // 所以这里给负号，A/D 才和屏幕上看到的左右一致。
    // 车轮偏转 (car.js: rotation.y = steer·0.9) 与车身侧倾共用同一个 steer 值，
    // 因此翻转输入不会让「车头方向」和「车轮朝向」打架，两者会一起正确。
    return l - r;
  }

  /** 一次性事件：车辆复位（卡住时自救，不用广告） */
  consumeReset() {
    const v = this._resetLatch;
    this._resetLatch = false;
    return v;
  }

  _markUsed() {
    if (this.used) return;
    this.used = true;
    if (this.onFirstAction) this.onFirstAction();
  }

  _bind() {
    this._onKeyDown = (e) => {
      if (GAS.has(e.key)) { this.keys.gas = true; this._markUsed(); e.preventDefault(); }
      else if (BRAKE.has(e.key)) { this.keys.brake = true; this._markUsed(); e.preventDefault(); }
      else if (LEFT.has(e.key)) { this.keys.left = true; this._markUsed(); e.preventDefault(); }
      else if (RIGHT.has(e.key)) { this.keys.right = true; this._markUsed(); e.preventDefault(); }
      else if (HANDBRAKE.has(e.key)) { this.keys.hand = true; this._markUsed(); e.preventDefault(); }
      else if (RESET.has(e.key)) { this._resetLatch = true; this._markUsed(); e.preventDefault(); }
      else if (SWITCH.has(e.key)) { if (this.onSwitch) this.onSwitch(); this._markUsed(); e.preventDefault(); }
      else if (CAMERA.has(e.key)) { if (this.onCamera) this.onCamera(); this._markUsed(); e.preventDefault(); }
      else if (HORN.has(e.key)) { if (this.onHorn) this.onHorn(); this._markUsed(); e.preventDefault(); }
      else if (PAUSE.has(e.key)) { if (this.onPause) this.onPause(); e.preventDefault(); }
    };
    this._onKeyUp = (e) => {
      if (GAS.has(e.key)) this.keys.gas = false;
      else if (BRAKE.has(e.key)) this.keys.brake = false;
      else if (LEFT.has(e.key)) this.keys.left = false;
      else if (RIGHT.has(e.key)) this.keys.right = false;
      else if (HANDBRAKE.has(e.key)) this.keys.hand = false;
    };
    this._onBlur = () => {
      this.keys.gas = this.keys.brake = this.keys.left = this.keys.right = this.keys.hand = false;
      this.pad.gas = this.pad.brake = this.pad.left = this.pad.right = false;
    };

    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    window.addEventListener("blur", this._onBlur);

    // 鼠标拖拽围绕车身看一圈（参考作的 CameraOrbit），松手回正
    const canvas = this.stage.querySelector("canvas") || this.stage;
    this._dragging = false;
    this._dragX = 0;
    this._onDown = (e) => {
      if (e.target.closest && e.target.closest("button")) return;
      if (e.pointerType === "touch") return;      // 触屏留给四个踏板键
      this._dragging = true;
      this._dragX = e.clientX;
    };
    this._onMove = (e) => {
      if (!this._dragging) return;
      const dx = e.clientX - this._dragX;
      this._dragX = e.clientX;
      this.orbitTarget = Math.max(-0.62, Math.min(0.62, this.orbitTarget - dx * 0.004));
    };
    this._onUp = () => { this._dragging = false; this.orbitTarget = 0; };
    canvas.addEventListener("pointerdown", this._onDown);
    window.addEventListener("pointermove", this._onMove);
    window.addEventListener("pointerup", this._onUp);
    window.addEventListener("pointercancel", this._onUp);
  }

  /** 触屏踏板键：按住生效，抬起失效（pointercapture 保证手指滑出也复位） */
  bindPad(btn, key) {
    if (!btn) return;
    const on = (e) => {
      e.preventDefault();
      this.pad[key] = true;
      this._markUsed();
      btn.classList.add("is-on");
      try { btn.setPointerCapture(e.pointerId); } catch (_) { /* 老浏览器忽略 */ }
    };
    const off = () => { this.pad[key] = false; btn.classList.remove("is-on"); };
    btn.addEventListener("pointerdown", on);
    btn.addEventListener("pointerup", off);
    btn.addEventListener("pointerleave", off);
    btn.addEventListener("pointercancel", off);
    btn.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  /** 每帧衰减环绕偏移：松手后缓慢回正（不是瞬间弹回，避免头晕） */
  update(dt) {
    this.orbit += (this.orbitTarget - this.orbit) * Math.min(1, dt * 6);
    if (!Number.isFinite(this.orbit)) this.orbit = 0;      // 指针事件可能带来 NaN，兜底归零
    if (!Number.isFinite(this.orbitTarget)) this.orbitTarget = 0;
  }

  destroy() {
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    window.removeEventListener("blur", this._onBlur);
    window.removeEventListener("pointermove", this._onMove);
    window.removeEventListener("pointerup", this._onUp);
    window.removeEventListener("pointercancel", this._onUp);
  }
}

export function isTouchDevice() {
  return (navigator.maxTouchPoints || 0) > 0 || "ontouchstart" in window;
}
