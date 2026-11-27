// src/game/physics.js — 街机车辆物理（纵向推进 + 侧向抓地衰减）
//
// 为什么不用完整轮胎模型：参考作是 Unity WheelCollider 的街机化调参，手感目标是
// 「打方向就转、松油就滑、手刹一拉车尾走」，用「速度矢量不跟着车头转 + 侧向速度按
// grip 指数衰减」就能得到同样的可玩性，而且漂移强度只有一个旋钮（grip），
// 关卡要的「积沙路面」也只是把 grip 乘个系数。
//
// 状态全部是纯数值，不碰 three：这样冒烟与负向自证可以在无渲染环境下断言。

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class CarPhysics {
  constructor(cfg) {
    this.cfg = cfg;
    this.reset(0, 0, 0);
  }

  reset(x, z, yaw) {
    this.x = x;
    this.z = z;
    this.yaw = yaw || 0;
    this.vx = 0;
    this.vz = 0;
    this.steer = 0;
    this.speed = 0;      // 沿车头的纵向速度 m/s
    this.slip = 0;       // 侧向速度 m/s（漂移强度）
    this.drifting = false;
    this.gear = 1;
    this.rpm = this.cfg.idleRpm;
    this.handbrake = false;
    this.crashCd = 0;
    this.wheelSpin = 0;
    this.surface = 1;
  }

  get forward() {
    return { x: Math.sin(this.yaw), z: Math.cos(this.yaw) };
  }

  get right() {
    return { x: Math.cos(this.yaw), z: -Math.sin(this.yaw) };
  }

  /** 世界速度矢量（用于相机拖尾、胎痕判断） */
  get velocity() {
    return { x: this.vx, z: this.vz };
  }

  get kmh() {
    const v = Math.hypot(this.vx, this.vz);
    return Math.round(v * 3.6);
  }

  /**
   * @param {number} dt 秒（已被主循环夹到 ≤0.05）
   * @param {{throttle:number, brake:number, steer:number, handbrake:boolean}} input
   * @param {number} surfaceGrip 路况抓地系数（1 = 干柏油，0.78 = 积沙）
   */
  update(dt, input, surfaceGrip = 1) {
    const c = this.cfg;
    if (dt <= 0) return;
    this.surface = surfaceGrip;
    this.handbrake = !!input.handbrake;
    this.crashCd = Math.max(0, this.crashCd - dt);

    const f = this.forward;
    const r = this.right;
    let vLong = this.vx * f.x + this.vz * f.z;
    let vLat = this.vx * r.x + this.vz * r.z;

    // ---- 纵向：油门 / 刹车 / 倒车 / 阻力
    const throttle = clamp(input.throttle || 0, 0, 1);
    const brake = clamp(input.brake || 0, 0, 1);
    if (throttle > 0) {
      if (vLong < c.maxSpeed) vLong += c.accel * throttle * dt;
    }
    if (brake > 0) {
      if (vLong > 0.4) vLong -= c.brake * brake * dt;
      else if (vLong > -c.reverseMax) vLong -= c.accel * 0.62 * brake * dt;
    }
    if (throttle === 0 && brake === 0) {
      const eb = c.engineBrake * dt;
      vLong = Math.abs(vLong) <= eb ? 0 : vLong - Math.sign(vLong) * eb;
    }
    if (this.handbrake) {
      const hb = c.handbrakeDecel * dt;
      vLong = Math.abs(vLong) <= hb ? 0 : vLong - Math.sign(vLong) * hb;
    }
    // 空气阻力 + 滚动阻力
    vLong -= Math.sign(vLong) * (c.dragQuad * vLong * vLong + c.rollFriction) * dt;
    vLong = clamp(vLong, -c.reverseMax, c.maxSpeed);

    // ---- 侧向：抓地衰减（漂移的唯一旋钮）
    const gripBase = this.handbrake ? c.gripHandbrake : c.gripNormal;
    const grip = Math.max(0.6, gripBase * clamp(surfaceGrip, 0.4, 1.4));
    vLat *= Math.exp(-grip * dt);

    // ---- 转向：低速大角、高速收角；自行车模型给角速度
    const speedAbs = Math.abs(vLong);
    const maxSteer = c.steerMax - (c.steerMax - c.steerMin) * clamp(speedAbs / c.maxSpeed, 0, 1);
    const want = clamp(input.steer || 0, -1, 1) * maxSteer;
    const rate = (Math.abs(want) > 0.01 ? c.steerSpeed : c.steerReturn) * dt;
    this.steer += clamp(want - this.steer, -rate, rate);

    // 轴距随载具（跑车 2.55 / 出租 2.9 / 巴士 5.2）：大轴距转向半径大，是巴士关手感差异的来源
    const wheelbase = c.wheelbase || 3.05;
    const yawRate = (vLong / wheelbase) * Math.tan(this.steer) * clamp(speedAbs / 2.2, 0, 1);
    this.yaw += yawRate * dt;

    // ---- 重新组装世界速度（注意：车头已经转了，速度矢量没转 → 这中间的夹角就是漂移）
    const f2 = this.forward;
    const r2 = this.right;
    this.vx = f2.x * vLong + r2.x * vLat;
    this.vz = f2.z * vLong + r2.z * vLat;

    // ---- 位移
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    // ---- 派生量
    this.speed = vLong;
    this.slip = vLat;
    const drifting = Math.abs(vLat) > c.driftSlipMin && speedAbs > c.driftSpeedMin;
    this.drifting = drifting;
    this.wheelSpin += (speedAbs * dt) / 0.34;   // 轮胎半径 0.34m

    // 档位与转速（手动挡手感：档位跟着车速走，转速在换档时回跳）
    const g = c.gears;
    let gear = 1;
    for (let i = 1; i < g.length; i += 1) if (speedAbs >= g[i - 1]) gear = i;
    if (vLong < -0.6) gear = 0;
    this.gear = gear;
    const lo = g[Math.max(0, gear - 1)] || 0;
    const hi = g[gear] || c.maxSpeed;
    const t = clamp((speedAbs - lo) / Math.max(1, hi - lo), 0, 1);
    const target = gear === 0 ? c.idleRpm : c.idleRpm + t * (c.redlineRpm - c.idleRpm);
    this.rpm += (target - this.rpm) * clamp(dt * 8, 0, 1);
  }

  /** 撞墙：把速度反射并衰减，返回撞击强度（0~1），由调用方决定扣多少 */
  bounce(nx, nz, dt) {
    const vn = this.vx * nx + this.vz * nz;
    if (vn >= 0) return 0;                       // 已经在离开，不重复结算
    const impact = Math.min(1, Math.abs(vn) / 18);
    this.vx -= 1.5 * vn * nx;
    this.vz -= 1.5 * vn * nz;
    this.vx *= 0.42;
    this.vz *= 0.42;
    this.crashCd = this.cfg.crashCooldown;
    return impact;
  }
}

/** 点到轴对齐盒的最近距离 + 推出向量（碰撞用，单位米） */
export function resolveAABB(px, pz, radius, box) {
  const dx = px - box.x;
  const dz = pz - box.z;
  const ex = box.hx + radius;
  const ez = box.hz + radius;
  if (Math.abs(dx) > ex || Math.abs(dz) > ez) return null;
  const ox = ex - Math.abs(dx);
  const oz = ez - Math.abs(dz);
  if (ox < oz) return { nx: Math.sign(dx) || 1, nz: 0, push: ox };
  return { nx: 0, nz: Math.sign(dz) || 1, push: oz };
}
