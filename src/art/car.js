// src/art/car.js — 三台载具：轿跑（玩家涂装）/ 出租车（顶灯）/ 城市巴士（程序化低模）
//
// 造型口径（红线 1）：不临摹原作任何载具造型。跑车/出租用 polyfork 底模换原创漆色，
// 巴士本地库没有 GLB，用 BoxGeometry 拼一台低多边形巴士（与城市体块同一渲染语言）。
// 夜间关（Lv5/6）给前灯挂真实 SpotLight 锥形照明 —— 黑城的车灯就是玩法的一部分。
import * as THREE from "three";
import { paintVehicle } from "art/paint.js";
import { GAME } from "config/game.config.js";

export class CarRig {
  constructor({ pool, scene, palette }) {
    this.pool = pool;
    this.scene = scene;
    this.palette = palette;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.vehicles = {};        // key -> { group, wheels, steerPivots, tail, head, radius }
    this.active = null;
    this.ready = false;
    this.dust = [];
    this._dustAcc = 0;
    this.fxFrames = null;
  }

  /** 一次建齐三台车（切车 = 切可见性，不重载模型） */
  async build({ livery = "#e8b34a" } = {}) {
    const defs = GAME.vehicles;
    await this._buildFromGLB(defs.sports, livery);
    await this._buildFromGLB(defs.taxi, defs.taxi.paint);
    this._buildBus(defs.bus);
    this.setVehicle("sports", { silent: true });
    this.ready = true;
    return this;
  }

  async _buildFromGLB(def, color) {
    const inst = await this.pool.spawn(def.model);
    const car = inst.object;
    car.traverse((o) => {
      if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = true; }
    });
    // 顶点色换漆：只给最大网格换色相，保留玻璃/轮胎/镀铬原色（见 art/paint.js D4）
    if (color) paintVehicle(car, color, { ratio: 0.45 });
    const rig = this._finishRig(car, def.radius);
    if (def.key === "taxi") this._buildTaxiSign(rig);
    this.vehicles[def.key] = rig;
    this.group.add(car);
  }

  /** 程序化低模巴士：12 米级车身 + 车窗带 + 四轮，碰撞半径同步放大 */
  _buildBus(def) {
    const g = new THREE.Group();
    const L = 11.4, W = 2.45, H = 2.9;
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(W, H, L),
      new THREE.MeshStandardMaterial({ color: def.paint, roughness: 0.5, metalness: 0.1 })
    );
    body.position.y = H / 2 + 0.42;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);
    // 车窗带（深色玻璃，四周一圈）
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x101820, roughness: 0.25, metalness: 0.3 });
    const band = new THREE.Mesh(new THREE.BoxGeometry(W + 0.04, 0.85, L * 0.78), glassMat);
    band.position.y = H - 0.72;
    g.add(band);
    // 车顶空调鼓包（巴士的识别件）
    const ac = new THREE.Mesh(
      new THREE.BoxGeometry(W * 0.6, 0.28, 2.6),
      new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.6 })
    );
    ac.position.set(0, H + 0.56, 0.6);
    g.add(ac);
    // 轮：四只圆柱
    const wheelGeo = new THREE.CylinderGeometry(0.52, 0.52, 0.34, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.9 });
    const wheels = [];
    const zoff = [[1, 3.7], [-1, 3.7], [1, -3.4], [-1, -3.4]];
    for (const [sx, z] of zoff) {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.position.set(sx * (W / 2 - 0.05), 0.52, z);
      w.castShadow = true;
      g.add(w);
      wheels.push(w);
    }
    // 车头/尾灯
    const tail = this._lampMesh("#ff3b25", [-0.9, 0.9, -L / 2 - 0.02], [0.4, 0.16, 0.06], g);
    const tail2 = this._lampMesh("#ff3b25", [0.9, 0.9, -L / 2 - 0.02], [0.4, 0.16, 0.06], g);
    const head = this._lampMesh("#ffe9b0", [-0.85, 0.95, L / 2 + 0.02], [0.32, 0.18, 0.06], g);
    const head2 = this._lampMesh("#ffe9b0", [0.85, 0.95, L / 2 + 0.02], [0.32, 0.18, 0.06], g);
    this.vehicles[def.key] = {
      group: g, root: g, wheels, steerPivots: [],
      tail, tail2, head, head2, radius: def.radius, pivotYaw: null
    };
    this.group.add(g);
  }

  /** 出租车顶灯（发光小盒 + TAXI 面片，原创件） */
  _buildTaxiSign(rig) {
    const s = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.28, 0.4),
      new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.6 })
    );
    s.position.set(0, 1.62, 0.4);
    rig.root.add(s);
    const face = this._lampMesh("#ffd76a", [0, 1.62, 0.2], [0.9, 0.2, 0.02], rig.root);
    face.position.set(0, 1.62, 0.21);
  }

  _lampMesh(color, pos, size, parent) {
    const g = new THREE.BoxGeometry(size[0], size[1], size[2]);
    const m = new THREE.MeshStandardMaterial({
      color: 0x220000, emissive: new THREE.Color(color), emissiveIntensity: 1.2, roughness: 0.5
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(pos[0], pos[1], pos[2]);
    parent.add(mesh);
    return mesh;
  }

  _finishRig(car, radius) {
    const wheels = [];
    const steerPivots = [];
    for (const name of ["wheel-fl", "wheel-fr", "wheel-rl", "wheel-rr"]) {
      const p = car.getObjectByName ? this._find(car, name) : null;
      if (p) wheels.push(p);
    }
    for (const name of ["steer-fl", "steer-fr"]) {
      const p = this._find(car, name);
      if (p) steerPivots.push(p);
    }
    const tail = this._find(car, "tail-light");
    const head = this._find(car, "head-light");
    // GLB 自带灯位找不到时退回自建灯块（polyfork 车模多数没有灯网格）
    const root = car;
    return {
      group: car, root, wheels, steerPivots,
      tail: tail || this._lampMesh("#ff3b25", [-0.72, 0.78, -2.4], [0.34, 0.16, 0.06], root),
      tail2: tail ? null : this._lampMesh("#ff3b25", [0.72, 0.78, -2.4], [0.34, 0.16, 0.06], root),
      head: head || this._lampMesh("#ffe9b0", [-0.66, 0.72, 2.3], [0.26, 0.16, 0.06], root),
      head2: head ? null : this._lampMesh("#ffe9b0", [0.66, 0.72, 2.3], [0.26, 0.16, 0.06], root),
      radius
    };
  }

  _find(root, name) {
    let found = null;
    root.traverse((o) => { if (!found && o.name === name) found = o; });
    return found;
  }

  /** 换车：可见性切换 + 返回半径（物理碰撞半径随车变） */
  setVehicle(key, { silent = false } = {}) {
    const rig = this.vehicles[key] || this.vehicles.sports;
    for (const k of Object.keys(this.vehicles)) {
      this.vehicles[k].group.visible = k === key;
    }
    this.active = key;
    this.rig = rig;
    // 夜间车灯锥（SpotLight 挂在 group 顶层，切车跟随）
    this._ensureSpot();
    return { key, radius: rig.radius, silent };
  }

  _ensureSpot() {
    if (this.spot) return;
    const spot = new THREE.SpotLight(0xffe6b8, 0, 55, 0.62, 0.45, 1.2);
    spot.position.set(0, 1.4, 1.8);
    spot.castShadow = false;
    const target = new THREE.Object3D();
    target.position.set(0, 0, 30);
    this.group.add(target);
    spot.target = target;
    this.group.add(spot);
    this.spot = spot;
  }

  /** 换涂装（商店里点一下就换，不用重载模型；只作用于跑车） */
  setLivery(color) {
    const rig = this.vehicles.sports;
    if (rig && rig.root) paintVehicle(rig.root, color, { ratio: 0.45 });
    this.livery = color;
  }

  setFxFrames(frames) {
    this.fxFrames = frames && frames.length >= 5 ? frames : null;
  }

  get radius() { return this.rig ? this.rig.radius : 1.5; }

  /** 每帧同步：位置 / 车头 / 轮子自转 / 前轮打角 / 灯光 / 车姿 / 漂移烟 */
  sync(car, dt, { night = false } = {}) {
    if (!this.ready || !this.rig) return;
    this.group.position.set(car.x, 0, car.z);
    this.group.rotation.y = car.yaw;

    const rig = this.rig;
    for (const w of rig.wheels) w.rotation.x = car.wheelSpin;
    for (const s of rig.steerPivots) s.rotation.y = car.steer * 0.9;

    const braking = car.speed > 0.5 && (car.handbrake || car.brakeLight);
    const tail = braking ? 3.2 : 1.0;
    if (rig.tail) rig.tail.material.emissiveIntensity = tail;
    if (rig.tail2) rig.tail2.material.emissiveIntensity = tail;
    const head = night ? 2.6 : 0.7;
    if (rig.head) rig.head.material.emissiveIntensity = head;
    if (rig.head2) rig.head2.material.emissiveIntensity = head;
    // 车灯锥：夜间开（玩法级照明），白天收
    if (this.spot) {
      this.spot.intensity += ((night ? 320 : 0) - this.spot.intensity) * Math.min(1, dt * 5);
    }

    // 车身姿态：加速抬头 / 刹车点头 / 转弯侧倾（读起来才有重量）
    const body = rig.root;
    const pitch = THREE.MathUtils.clamp(-car.speed / 60 + (car.handbrake ? 0.03 : 0), -0.05, 0.05);
    const roll = THREE.MathUtils.clamp(-car.slip * 0.012 - car.steer * 0.06, -0.09, 0.09);
    body.rotation.x += (pitch - body.rotation.x) * Math.min(1, dt * 6);
    body.rotation.z += (roll - body.rotation.z) * Math.min(1, dt * 6);

    this._emitDust(car, dt);
  }

  /** 漂移烟尘：6 帧程序化烟团贴图，按年龄推进帧号（不是 2 帧轮播） */
  _emitDust(car, dt) {
    if (!this.fxFrames) return;
    const sliding = car.drifting || car.handbrake;
    const moving = Math.abs(car.speed) > 4;
    if (sliding && moving) {
      this._dustAcc += dt * (6 + Math.abs(car.slip) * 1.4);
      while (this._dustAcc >= 1) {
        this._dustAcc -= 1;
        const p = this._takeDust();
        if (!p) break;
        const back = -2.1;
        const side = (Math.random() > 0.5 ? 1 : -1) * (0.75 + Math.random() * 0.3);
        const fx = Math.sin(car.yaw);
        const fz = Math.cos(car.yaw);
        p.sprite.position.set(
          car.x + fx * back + Math.cos(car.yaw) * side,
          0.35 + Math.random() * 0.2,
          car.z + fz * back - Math.sin(car.yaw) * side
        );
        p.sprite.visible = true;
        p.age = 0;
        p.life = 0.62;
        p.size = 1.2 + Math.random() * 0.7;
        p.vx = (Math.random() - 0.5) * 1.6;
        p.vz = (Math.random() - 0.5) * 1.6;
      }
    }
    for (const p of this.dust) {
      if (!p.sprite.visible) continue;
      p.age += dt;
      const k = p.age / p.life;
      if (k >= 1) { p.sprite.visible = false; continue; }
      const frame = Math.min(this.fxFrames.length - 1, Math.floor(k * this.fxFrames.length));
      p.sprite.material.map = this.fxFrames[frame];
      p.sprite.material.opacity = 0.55 * (1 - k);
      p.sprite.scale.setScalar(p.size * (0.7 + k * 1.9));
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.z += p.vz * dt;
      p.sprite.position.y += dt * 0.5;
    }
  }

  _takeDust() {
    let p = this.dust.find((d) => !d.sprite.visible);
    if (p) return p;
    if (this.dust.length >= 26) return null;      // 上限：再多也看不见，只是烧 GPU
    const mat = new THREE.SpriteMaterial({
      map: this.fxFrames[0], transparent: true, opacity: 0.5, depthWrite: false, fog: true
    });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    sprite.renderOrder = 4;
    this.scene.add(sprite);
    p = { sprite, age: 0, life: 1, size: 1, vx: 0, vz: 0 };
    this.dust.push(p);
    return p;
  }
}
