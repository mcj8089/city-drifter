// src/game/traffic.js — 街上的车流（会动的障碍）+ 巡逻车
//
// 参考作里车流只是布景（沙盒没人撞你）；本作把它做成「会动的墙」：
// 撞上就要赔保温时间，所以读车流的时机成为一关的主要压力来源之一。
// 布局由关卡的 spawnPattern 决定（arcade 类别的难度靠换布局，不只靠加数量）。
import * as THREE from "three";
import { MODELS } from "../../assets/models/manifest.js";
import { paintVehicle } from "art/paint.js";

const CARS = ["boxy-sedan-70s-7d55f7", "hatchback-80s-e95554", "station-wagon-70s-11d67b", "wedge-coupe-80s-9f8b5e", "muscle-car-60s-524d46"];
const POLICE = "security-patrol-cruiser-b40d27";

const TINTS = ["#b8492f", "#3f6f8a", "#c9b28a", "#7a5c8a", "#4f7a4a", "#8a8a8a", "#d9a441"];

export class Traffic {
  constructor({ pool, scene, city }) {
    this.pool = pool;
    this.scene = scene;
    this.city = city;
    this.cars = [];
    this.police = null;
    this.rng = Math.random;
  }

  layout(level, city) {
    const { cols, rows, pitch, road } = city;
    const roads = [];
    for (let i = 0; i <= cols; i += 1) roads.push({ axis: "z", at: i * pitch - pitch / 2 });
    for (let j = 0; j <= rows; j += 1) roads.push({ axis: "x", at: j * pitch - pitch / 2 });

    const pattern = level.spawnPattern || "commute";
    const n = Math.max(0, Math.min(16, level.traffic || 0));
    const out = [];
    let mainOnly = false;
    if (pattern === "tight") mainOnly = true;
    for (let k = 0; k < n; k += 1) {
      let pool = roads;
      if (pattern === "cross") pool = roads.filter((r) => r.axis === (k % 2 ? "x" : "z"));
      if (mainOnly) pool = roads.filter((_, idx) => idx % 2 === 0);
      const r = pool[Math.floor(this.rng() * pool.length)] || roads[0];
      const dir = this.rng() < 0.5 ? 1 : -1;
      const lane = (this.rng() < 0.5 ? 1 : -1) * (road / 4 + 0.4);
      out.push({ axis: r.axis, at: r.at, lane, dir });
    }
    return out;
  }

  async spawn(level, city) {
    this.clear();
    this.rng = Math.random;
    const specs = this.layout(level, city);
    const speed = Math.max(4, level.speed || 14);
    const b = city.bounds;
    for (let i = 0; i < specs.length; i += 1) {
      const s = specs[i];
      const id = CARS[i % CARS.length];
      const inst = await this.pool.spawn(id);
      paintVehicle(inst.object, TINTS[i % TINTS.length]);
      const obj = inst.object;
      obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      const along = s.axis === "z" ? b.z0 + this.rng() * (b.z1 - b.z0) : b.x0 + this.rng() * (b.x1 - b.x0);
      const lateral = s.at + s.lane;
      const car = {
        inst, obj, axis: s.axis, dir: s.dir, speed: speed * (0.85 + this.rng() * 0.35),
        x: s.axis === "z" ? lateral : along,
        z: s.axis === "z" ? along : lateral,
        yaw: s.axis === "z" ? (s.dir > 0 ? 0 : Math.PI) : (s.dir > 0 ? Math.PI / 2 : -Math.PI / 2),
        hx: 1.15, hz: 2.55,
        baseLateral: lateral,     // 喇叭让道：以这条车道为基准做侧向偏移
        latOffset: 0, latTarget: 0,
        yieldT: 0,                // >0 = 正在给喇叭让路
        honks: 0                  // 彩蛋：同一台车被按喇叭的次数
      };
      obj.position.set(car.x, 0.04, car.z);
      obj.rotation.y = car.yaw;
      this.scene.add(obj);
      this.cars.push(car);
    }
  }

  async spawnPolice(pos) {
    if (this.police) { this.police.active = true; return this.police; }
    const inst = await this.pool.spawn(POLICE);
    const obj = inst.object;
    obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    this.scene.add(obj);
    this.police = { inst, obj, x: pos.x, z: pos.z, yaw: 0, speed: 0, active: true, hx: 1.2, hz: 2.6 };
    return this.police;
  }

  despawnPolice() {
    if (!this.police) return;
    this.police.active = false;
    this.police.obj.visible = false;
  }

  clear() {
    for (const c of this.cars) c.obj.parent && c.obj.parent.remove(c.obj);
    this.cars.length = 0;
    if (this.police) {
      this.police.obj.parent && this.police.obj.parent.remove(this.police.obj);
      this.police = null;
    }
  }

  /** 简单巡逻：沿车道直行，出界绕回；喇叭让道时侧滑半个车道位 */
  update(dt, player, city) {
    const b = city.bounds;
    for (const car of this.cars) {
      // 让道：横向偏移从当前值滑向目标值（smooth，不是瞬移）
      car.latOffset += (car.latTarget - car.latOffset) * Math.min(1, dt * 2.2);
      if (car.yieldT > 0) {
        car.yieldT -= dt;
        if (car.yieldT <= 0) car.latTarget = 0;
      }
      const lat = car.baseLateral + car.latOffset;
      const v = car.speed * car.dir;
      if (car.axis === "z") {
        car.z += v * dt;
        car.x = lat;
        if (car.z > b.z1 + 8) car.z = b.z0 - 8;
        if (car.z < b.z0 - 8) car.z = b.z1 + 8;
      } else {
        car.x += v * dt;
        car.z = lat;
        if (car.x > b.x1 + 8) car.x = b.x0 - 8;
        if (car.x < b.x0 - 8) car.x = b.x1 + 8;
      }
      car.obj.position.set(car.x, 0.04, car.z);
      car.obj.rotation.y = car.yaw;
    }

    // 巡逻车：直追玩家，但转向有延迟，弯道能甩掉
    const p = this.police;
    if (p && p.active) {
      const dx = player.x - p.x;
      const dz = player.z - p.z;
      const dist = Math.hypot(dx, dz);
      const want = Math.atan2(dx, dz);
      let diff = ((want - p.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      p.yaw += Math.max(-1.6 * dt, Math.min(1.6 * dt, diff));
      const targetSpeed = dist > 14 ? 26 : 20;
      p.speed += (targetSpeed - p.speed) * Math.min(1, dt * 1.5);
      p.x += Math.sin(p.yaw) * p.speed * dt;
      p.z += Math.cos(p.yaw) * p.speed * dt;
      p.obj.position.set(p.x, 0.04, p.z);
      p.obj.rotation.y = p.yaw;
      // 顶一下就跑：贴太近时把玩家推出去（压迫感来自"被顶"，不是"被撞停"）
      if (dist < 3.6) {
        const nx = dx / (dist || 1);
        const nz = dz / (dist || 1);
        player.x -= nx * 0.6;
        player.z -= nz * 0.6;
        p.speed *= 0.45;
      }
    }
  }

  /** 喇叭让道：正前方扇形区内的车横移半条车道让缝，返回被按喇叭的车（彩蛋计数用） */
  horn(px, pz, yaw) {
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    let hit = null;
    for (const car of this.cars) {
      const dx = car.x - px, dz = car.z - pz;
      const d = Math.hypot(dx, dz);
      if (d > 20 || d < 2) continue;
      const dot = (dx * fx + dz * fz) / (d || 1);
      if (dot < 0.45) continue;              // 只理大致在前方的车
      car.honks += 1;
      car.yieldT = 4.0;
      // 让的方向 = 远离玩家所在半幅的那一侧
      const side = car.axis === "z" ? Math.sign(dx || 1) : Math.sign(dz || 1);
      car.latTarget = side * 3.0;
      if (!hit) hit = car;
    }
    return hit;
  }

  /** 玩家与车流的碰撞（轴对齐近似：车流只沿街走，用定向盒换算成 AABB 足够） */
  hitTest(px, pz, radius) {
    for (const car of this.cars) {
      const hx = car.axis === "z" ? car.hx : car.hz;
      const hz = car.axis === "z" ? car.hz : car.hx;
      if (Math.abs(px - car.x) < hx + radius && Math.abs(pz - car.z) < hz + radius) {
        return { car, nx: px > car.x ? 1 : -1, nz: pz > car.z ? 1 : -1 };
      }
    }
    const p = this.police;
    if (p && p.active && Math.hypot(px - p.x, pz - p.z) < 3.4) {
      return { car: p, nx: px > p.x ? 1 : -1, nz: pz > p.z ? 1 : -1 };
    }
    return null;
  }
}

export const TRAFFIC_MODELS = [...CARS, POLICE, ...MODELS.filter(() => false).map((m) => m.id)];
