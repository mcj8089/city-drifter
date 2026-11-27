// src/art/world.js — 3D 世界：渲染器 / 相机 / 时段光照 / 街区 / 碰撞体 / 任务标记
//
// 设计口径：
//   · 城市固定：6 关共用同一张图，只换「时段光线 + 车流 + 任务标记」（一关一世界靠氛围与机制）
//   · 渲染档 cinematic-real：ACES + sRGB + PCFSoft 软阴影 + PMREM IBL + 线性雾 + 双光骨架
//     （禁止全屏后处理管线，见 config/render.config.js forbidden）
//   · 任务标记全部贴地（环/框）+ 少量实体信标塔：不造透明大光柱（fill-rate 黑洞，D5）
import * as THREE from "three";
import { LIGHTING, palette } from "art/theme.js";
import { RENDER } from "config/render.config.js";
import { MODELS } from "../../assets/models/manifest.js";

const CITY = {
  cols: 5,
  rows: 4,
  pitch: 56,
  road: 16,
  tile: 8,
  wallInset: 2
};

/** 确定性 PRNG：同一个 seed 永远长出同一条街 */
function mulberry32(a) {
  return function rng() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BUILDINGS = [
  "street-diner-40fc87", "streamline-diner-car-de9777", "motel-office-104c3a",
  "motel-room-run-089f71", "pump-island-canopy-c3aa62", "service-bay-garage-aaf8e0",
  "souvenir-stand-4ab3f6", "brick-tenement-7d2014", "corner-shop-5aec8c",
  "movie-theater-40eeef", "auto-repair-garage-b91464", "fire-station-e2b756",
  "office-tower-1538cc", "water-tower-7eb7ec"
];
const PROPS = ["street-lamp-b4fa26", "phone-booth-10967f", "gas-pump-5014a8", "planter-f0dab0", "oil-drum-386c30", "traffic-cone-c421e4"];
const SIGNS = { diner: "diner-sign-ab5f0a", motel: "motel-sign-21033b" };
const TRAFFIC_CARS = ["boxy-sedan-70s-7d55f7", "hatchback-80s-e95554", "station-wagon-70s-11d67b", "wedge-coupe-80s-9f8b5e", "muscle-car-60s-524d46"];
const PARKED_CARS = ["boxy-sedan-70s-7d55f7", "hatchback-80s-e95554", "pickup-truck-70s-8c0080", "wedge-coupe-80s-9f8b5e"];
const POLICE = "security-patrol-cruiser-b40d27";

// 任务标记配色（信标金 / 测速门红 / 上客绿 / 下客青蓝 / 站框橙）
export const MARK_COLORS = {
  beacon: 0xe9c46a,
  gate: 0xd8552e,
  pickup: 0x58c48a,
  dropoff: 0x4fa8c0,
  stop: 0xe8925a
};

export const CITY_CONST = CITY;

export class World {
  constructor({ container, theme, pool, onProgress }) {
    this.container = container;
    this.pool = pool;
    this.city = CITY;
    this.palette = palette(theme);
    this.onProgress = onProgress;
    this.colliders = [];        // { x, z, hx, hz } 轴对齐盒
    this.stops = [];            // 候选站点锚点 { x, z, yaw, key }
    this.time = 0;
    this.ready = false;
    this.markers = [];
    this.lampPool = [];
    this.cameraMode = "chase";

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = RENDER.renderer.exposure;
    this.renderer.shadowMap.enabled = true;
    // cinematic-real：2048 软阴影（阴影贴图只跟玩家，见 followCamera）
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.setAttribute("aria-label", "City Drifter");
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 900);

    this.hemi = new THREE.HemisphereLight(0xa8bdd0, 0x6b6157, 0.9);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(RENDER.renderer.shadowMapSize, RENDER.renderer.shadowMapSize);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 220;
    this.sun.shadow.camera.left = -70;
    this.sun.shadow.camera.right = 70;
    this.sun.shadow.camera.top = 70;
    this.sun.shadow.camera.bottom = -70;
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.035;
    this.scene.add(this.sun);
    this.sunTarget = new THREE.Object3D();
    this.scene.add(this.sunTarget);
    this.sun.target = this.sunTarget;

    this.scene.fog = new THREE.Fog(0xb9c6c9, 90, 340);
    this._buildSky();
  }

  // ---------------------------------------------------------------- 天空 + IBL
  _buildSky() {
    const geo = new THREE.SphereGeometry(560, 24, 16);
    const mat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
    this.skyDome = new THREE.Mesh(geo, mat);
    this.skyDome.renderOrder = -10;
    this.scene.add(this.skyDome);
    this._applySky(["#5f89a8", "#9dbecd", "#d8cfae", "#e8d7b4"]);
  }

  /** 程序化渐变天空：4 端色，顶部到地平线；同时刷新 PMREM IBL 环境贴图 */
  _applySky(stops) {
    const c = document.createElement("canvas");
    c.width = 8;
    c.height = 128;
    const ctx = c.getContext("2d");
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    const n = stops.length;
    for (let i = 0; i < n; i += 1) g.addColorStop(i / (n - 1), stops[i]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 8, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.LinearFilter;
    tex.colorSpace = THREE.SRGBColorSpace;
    if (this.skyDome.material.map) this.skyDome.material.map.dispose();
    this.skyDome.material.map = tex;
    this.skyDome.material.color.set("#ffffff");
    this.skyDome.material.needsUpdate = true;
    this._updateEnv();
  }

  /** PMREM IBL：拿当前天空渐变烘一张环境贴图（夜间档自动变暗，色温跟着走） */
  _updateEnv() {
    try {
      if (!this.pmrem) this.pmrem = new THREE.PMREMGenerator(this.renderer);
      const envScene = new THREE.Scene();
      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(100, 16, 12),
        new THREE.MeshBasicMaterial({ map: this.skyDome.material.map, side: THREE.BackSide })
      );
      envScene.add(sphere);
      const env = this.pmrem.fromScene(envScene, 0.04).texture;
      if (this.scene.environment) this.scene.environment.dispose();
      this.scene.environment = env;
      sphere.geometry.dispose();
      sphere.material.dispose();
    } catch (_) { /* 环境贴图失败不阻断：还有 hemi + sun 兜底 */ }
  }

  setLighting(kind = "morning") {
    const L = LIGHTING[kind] || LIGHTING.morning;
    this.hemi.color.set(L.ambient);
    this.hemi.intensity = L.ambientIntensity;
    this.sun.color.set(L.sun);
    this.sun.intensity = L.sunIntensity;
    const [x, y, z] = L.sunDir;
    this.sunOffset = new THREE.Vector3(x, y, z).normalize().multiplyScalar(90);
    this.scene.fog.color.set(L.fog);
    this.scene.fog.near = L.fogNear;
    this.scene.fog.far = L.fogFar;
    this.renderer.toneMappingExposure = L.exposure;
    if (L.sky) this._applySky(L.sky);
    this.night = !!L.night;
    this.lightKind = kind;
  }

  // ---------------------------------------------------------------- 街区
  /** 建城（只做一次）：地砖 → 街区板 → 建筑 → 路灯 → 站点锚点 */
  async buildStatic(onProgress) {
    const ids = new Set(MODELS.map((m) => m.id));
    const need = [...BUILDINGS, ...PROPS, ...Object.values(SIGNS), ...TRAFFIC_CARS, ...PARKED_CARS, POLICE, "two-lane-street-tile-fe56b6", "guardrail-d3bd42"]
      .filter((id) => ids.has(id));
    this.pool.track(need);
    await this.pool.preload(need);
    if (onProgress) onProgress(1);

    const { cols, rows, pitch, road } = CITY;
    const half = (pitch - road) / 2;
    this.half = half;
    this.bounds = {
      x0: -half - road / 2 - road, x1: (cols - 1) * pitch + half + road / 2 + road,
      z0: -half - road / 2 - road, z1: (rows - 1) * pitch + half + road / 2 + road
    };

    await this._buildRoads();
    this._buildBlocks();
    await this._buildBlockContent();
    await this._buildStreetFurniture();
    this._buildStopAnchors();
    this.setLighting("morning");
    this.ready = true;
  }

  /** 街道：8×8 双车道砖实例化铺满所有街心线（去重后一次 draw call） */
  async _buildRoads() {
    const { cols, rows, pitch, road, tile } = CITY;
    const roadX = [];
    for (let i = 0; i <= cols; i += 1) roadX.push(i * pitch - pitch / 2);
    const roadZ = [];
    for (let j = 0; j <= rows; j += 1) roadZ.push(j * pitch - pitch / 2);

    const cells = new Map();
    const x0 = roadX[0] - road / 2;
    const z0 = roadZ[0] - road / 2;
    const xEnd = roadX[roadX.length - 1] + road / 2;
    const zEnd = roadZ[roadZ.length - 1] + road / 2;

    const inRoadX = (cx) => roadX.some((rx) => Math.abs(cx - rx) < road / 2 - 0.001);
    const inRoadZ = (cz) => roadZ.some((rz) => Math.abs(cz - rz) < road / 2 - 0.001);

    for (let gx = 0; x0 + (gx + 1) * tile <= xEnd + 0.001; gx += 1) {
      for (let gz = 0; z0 + (gz + 1) * tile <= zEnd + 0.001; gz += 1) {
        const cx = x0 + (gx + 0.5) * tile;
        const cz = z0 + (gz + 0.5) * tile;
        const rx = inRoadX(cx);
        const rz = inRoadZ(cz);
        if (!rx && !rz) continue;
        cells.set(`${gx},${gz}`, { x: cx, z: cz, rot: rz ? 1 : 0 });
      }
    }

    const inst = await this.pool.createInstanced("two-lane-street-tile-fe56b6", Math.max(1, cells.size));
    const geo = inst.geometry;
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const offX = -(bb.min.x + bb.max.x) / 2;
    const offZ = -(bb.min.z + bb.max.z) / 2;
    const offY = -bb.min.y + 0.005;

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    let i = 0;
    for (const c of cells.values()) {
      q.setFromAxisAngle(up, c.rot ? Math.PI / 2 : 0);
      p.set(c.x + (c.rot ? offZ : offX), offY, c.z + (c.rot ? offX : offZ));
      m.compose(p, q, s);
      inst.setMatrixAt(i, m);
      i += 1;
    }
    for (; i < inst.count; i += 1) {
      m.compose(new THREE.Vector3(0, -400, 0), new THREE.Quaternion(), s);
      inst.setMatrixAt(i, m);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = false;
    inst.receiveShadow = true;
    if (inst.material) {
      const mat = inst.material.clone();
      mat.color.setRGB(2.05, 2.05, 2.1);
      inst.material = mat;
    }
    this.scene.add(inst);
    this.roadMesh = inst;
  }

  /** 街区板：合成一整块水泥地（1 次 draw call） */
  _buildBlocks() {
    const { cols, rows, pitch } = CITY;
    const size = this.half * 2;
    const geoms = [];
    const part = new THREE.BoxGeometry(size, 0.16, size);
    for (let i = 0; i < cols; i += 1) {
      for (let j = 0; j < rows; j += 1) {
        const g = part.clone();
        g.translate(i * pitch, 0.08, j * pitch);
        geoms.push(g);
      }
    }
    let total = 0;
    for (const g of geoms) total += g.attributes.position.count;
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const idx = [];
    let vo = 0;
    for (const g of geoms) {
      const pa = g.attributes.position.array;
      const na = g.attributes.normal.array;
      pos.set(pa, vo * 3);
      nor.set(na, vo * 3);
      const ia = g.index.array;
      for (let k = 0; k < ia.length; k += 1) idx.push(ia[k] + vo);
      vo += g.attributes.position.count;
      g.dispose();
    }
    part.dispose();
    const merged = new THREE.BufferGeometry();
    merged.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    merged.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    merged.setIndex(idx);

    const tex = this._sidewalkTexture();
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, map: tex });
    const mesh = new THREE.Mesh(merged, mat);
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.blockMesh = mesh;
  }

  _sidewalkTexture() {
    const c = document.createElement("canvas");
    c.width = 128; c.height = 128;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#c0b39c";
    ctx.fillRect(0, 0, 128, 128);
    const rng = mulberry32(7);
    for (let i = 0; i < 2200; i += 1) {
      const v = 186 + Math.floor(rng() * 42);
      ctx.fillStyle = `rgba(${v},${v - 10},${v - 26},0.5)`;
      ctx.fillRect(rng() * 128, rng() * 128, 2, 2);
    }
    ctx.strokeStyle = "rgba(120,108,90,0.55)";
    ctx.lineWidth = 2;
    for (let i = 0; i <= 128; i += 32) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 128); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(128, i); ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(5, 5);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  /** 建筑沿街区四边落位（落位即写碰撞盒） */
  async _buildBlockContent() {
    const { cols, rows, pitch } = CITY;
    const rng = mulberry32(1977);
    const sizeOf = (id) => {
      const m = MODELS.find((x) => x.id === id);
      return m ? m.size : [8, 8, 8];
    };
    const group = new THREE.Group();
    this.scene.add(group);
    this.buildingGroup = group;

    for (let i = 0; i < cols; i += 1) {
      for (let j = 0; j < rows; j += 1) {
        const cx = i * pitch;
        const cz = j * pitch;
        const edges = ["n", "s", "e", "w"].filter(() => rng() < 0.82);
        if (!edges.length) edges.push("n");
        for (const edge of edges) {
          const id = BUILDINGS[Math.floor(rng() * BUILDINGS.length)];
          const size = sizeOf(id);
          const wRaw = edge === "n" || edge === "s" ? size[0] : size[2];
          const dRaw = edge === "n" || edge === "s" ? size[2] : size[0];
          const along = this.half * 2 - 4;
          const count = wRaw < 11 && rng() < 0.55 ? 2 : 1;
          for (let k = 0; k < count; k += 1) {
            const t = count === 1 ? 0 : (k === 0 ? -0.24 : 0.24);
            const jitter = (rng() - 0.5) * 4;
            let x = cx;
            let z = cz;
            let yaw = 0;
            if (edge === "n") { z = cz - this.half + dRaw / 2; x = cx + t * along + jitter * 0.4; yaw = Math.PI; }
            if (edge === "s") { z = cz + this.half - dRaw / 2; x = cx + t * along + jitter * 0.4; yaw = 0; }
            if (edge === "e") { x = cx + this.half - dRaw / 2; z = cz + t * along + jitter * 0.4; yaw = -Math.PI / 2; }
            if (edge === "w") { x = cx - this.half + dRaw / 2; z = cz + t * along + jitter * 0.4; yaw = Math.PI / 2; }
            const inst = await this.pool.spawn(id);
            inst.object.position.set(x, 0.16, z);
            inst.object.rotation.y = yaw;
            inst.object.userData.kind = "building";
            this._hardenMaterials(inst.object, { cast: false });
            group.add(inst.object);
            const hx = (edge === "n" || edge === "s" ? wRaw : dRaw) / 2;
            const hz = (edge === "n" || edge === "s" ? dRaw : wRaw) / 2;
            this.colliders.push({ x, z, hx, hz });
            if (id.startsWith("street-diner") || id.startsWith("streamline")) {
              this.stops.push({ x: x + (edge === "e" ? -6 : edge === "w" ? 6 : 0), z: z + (edge === "n" ? 8 : edge === "s" ? -8 : 0), yaw });
            }
          }
        }
      }
    }
  }

  /**
   * 材质修复（3D 资产库的固定坑）：
   * 带 alpha 的贴图不设 alphaTest 会半透明破洞；SkinnedMesh 不关视锥剔除会整块消失。
   */
  _hardenMaterials(root, { cast = true } = {}) {
    root.traverse((o) => {
      if (o.isSkinnedMesh) o.frustumCulled = false;
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => {
        if (!m) return;
        if (m.map && m.map.magFilter !== undefined) m.map.anisotropy = 4;
        m.transparent = false;
        m.depthWrite = true;
        if (m.alphaTest === 0) m.alphaTest = 0.5;
        m.needsUpdate = true;
      });
      o.castShadow = cast;
      o.receiveShadow = true;
    });
  }

  /** 路灯 + 招牌 + 红绿灯 */
  async _buildStreetFurniture() {
    const { cols, rows, pitch } = CITY;
    const rng = mulberry32(4242);
    const look = new THREE.Group();
    this.scene.add(look);

    const lampPos = [];
    for (let i = 0; i < cols; i += 1) {
      for (let j = 0; j < rows; j += 1) {
        const cx = i * pitch;
        const cz = j * pitch;
        for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          lampPos.push([cx + dx * (this.half + 1.4), cz + dz * (this.half + 1.4), dx, dz]);
        }
      }
    }
    const lampInst = await this.pool.createInstanced("street-lamp-b4fa26", lampPos.length);
    lampInst.geometry.computeBoundingBox();
    const bb = lampInst.geometry.boundingBox;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1, 1, 1);
    const p = new THREE.Vector3();
    lampPos.forEach(([x, z, dx, dz], idx) => {
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-dx, -dz));
      p.set(x - (bb.min.x + bb.max.x) / 2, -bb.min.y, z - (bb.min.z + bb.max.z) / 2);
      m.compose(p, q, s);
      lampInst.setMatrixAt(idx, m);
    });
    lampInst.instanceMatrix.needsUpdate = true;
    lampInst.castShadow = true;
    lampInst.receiveShadow = true;
    look.add(lampInst);

    const signIds = Object.values(SIGNS);
    for (let k = 0; k < 6; k += 1) {
      const id = signIds[k % signIds.length];
      const inst = await this.pool.spawn(id);
      const i = Math.floor(rng() * cols);
      const j = Math.floor(rng() * rows);
      const side = rng() < 0.5 ? -1 : 1;
      inst.object.position.set(i * pitch + (rng() - 0.5) * 20, 0.16, j * pitch + side * (this.half + 2.6));
      inst.object.rotation.y = side < 0 ? Math.PI : 0;
      this._hardenMaterials(inst.object);
      look.add(inst.object);
    }

    this.trafficLights = [];
    const tlProto = await this.pool.ensure("traffic-light-5e5ae6");
    for (let i = 0; i <= cols; i += 1) {
      for (let j = 0; j <= rows; j += 1) {
        const x = i * pitch - pitch / 2;
        const z = j * pitch - pitch / 2;
        for (const [dx, dz] of [[-1, -1], [1, 1]]) {
          const obj = tlProto.clone(true);
          obj.position.set(x + dx * 9.2, 0.02, z + dz * 9.2);
          obj.rotation.y = Math.atan2(-dx, -dz);
          obj.visible = false;
          look.add(obj);
          this.trafficLights.push({ obj, x, z, axis: dx === dz ? "x" : "z" });
        }
      }
    }
  }

  /** 站点锚点：每条街的中段取「路边停车位」，作为任务地址池 */
  _buildStopAnchors() {
    const { cols, rows, pitch } = CITY;
    const rng = mulberry32(31337);
    const anchors = [];
    for (let i = 0; i < cols; i += 1) {
      for (let j = 0; j < rows; j += 1) {
        const cx = i * pitch;
        const cz = j * pitch;
        for (const [dx, dz, yaw] of [[0, -1, 0], [0, 1, Math.PI], [1, 0, -Math.PI / 2], [-1, 0, Math.PI / 2]]) {
          const off = this.half + 5.2;
          anchors.push({
            x: cx + dx * off + (dx === 0 ? (rng() - 0.5) * 16 : 0),
            z: cz + dz * off + (dz === 0 ? (rng() - 0.5) * 16 : 0),
            yaw,
            block: `${i},${j}`
          });
        }
      }
    }
    this.stopAnchors = anchors;
    if (!this.stops.length) this.stops = anchors;
  }

  // ---------------------------------------------------------------- 每关变化
  /** 按关卡刷新：时段光照、红绿灯、路边停障 */
  applyLevel(level, { rng } = {}) {
    // 一关一世界：光照档按关卡 id 走（见 theme.js LIGHTING 六档）
    const KINDS = ["dawn", "morning", "noon", "dusk", "night", "deep"];
    this.setLighting(KINDS[Math.max(0, Math.min(5, (level.id || 1) - 1))]);
    const r = rng || Math.random;

    this.trafficLights.forEach((t) => { t.obj.visible = !!level.trafficLights; });

    if (this.parkedGroup) {
      this.parkedGroup.forEach((o) => o.parent && o.parent.remove(o));
    }
    this.parkedGroup = [];
    this._parkGen = (this._parkGen || 0) + 1;   // 代际号：异步落位的路边车只认本关
    const gen = this._parkGen;
    this.colliders = this.colliders.filter((c) => c.kind !== "parked");
    const n = Math.max(0, Math.min(40, level.obstacles || 0));
    const spots = this._curbSpots();
    for (let i = 0; i < n && spots.length; i += 1) {
      const spot = spots.splice(Math.floor(r() * spots.length), 1)[0];
      const id = PARKED_CARS[Math.floor(r() * PARKED_CARS.length)];
      const inst = this.pool.spawn(id);
      inst.then((it) => {
        if (gen !== this._parkGen) return;      // 晚到的上一关车流直接丢弃
        it.object.position.set(spot.x, 0.05, spot.z);
        it.object.rotation.y = spot.yaw;
        this._hardenMaterials(it.object);
        this.scene.add(it.object);
        this.parkedGroup.push(it.object);
        this.colliders.push({ x: spot.x, z: spot.z, hx: 1.2, hz: 2.6, kind: "parked" });
      }).catch(() => {});
    }
    if (this.sandMesh) this.sandMesh.visible = false;
  }

  /** 路边停车位（沿街、贴路缘，不与建筑重叠） */
  _curbSpots() {
    const { cols, rows, pitch, road } = CITY;
    const out = [];
    const step = 12;
    for (let i = 0; i <= cols; i += 1) {
      const x = i * pitch - pitch / 2;
      for (let j = 0; j < rows; j += 1) {
        for (let z = j * pitch - this.half + 6; z < j * pitch + this.half - 6; z += step) {
          out.push({ x: x + road / 2 - 2.4, z, yaw: Math.PI / 2 });
          out.push({ x: x - road / 2 + 2.4, z: z + 5, yaw: -Math.PI / 2 });
        }
      }
    }
    for (let j = 0; j <= rows; j += 1) {
      const z = j * pitch - pitch / 2;
      for (let i = 0; i < cols; i += 1) {
        for (let x = i * pitch - this.half + 6; x < i * pitch + this.half - 6; x += step) {
          out.push({ x, z: z + road / 2 - 2.4, yaw: 0 });
          out.push({ x: x + 5, z: z - road / 2 + 2.4, yaw: Math.PI });
        }
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- 任务标记
  /**
   * 当前任务目标：贴地双环 + 外扩声呐环 + 悬浮箭头 + 实体小塔。
   * 不用透明大光柱（fill-rate 黑洞）：竖向可读性来自**实体几何**（信标塔/门柱/框缘），
   * 横向可读性来自贴地环脉冲。
   */
  setRouteTarget(item) {
    if (!this.routeRig) this._buildRouteRig();
    const rig = this.routeRig;
    if (!item) { rig.group.visible = false; return; }
    const kind = item.kind || "beacon";
    const color = MARK_COLORS[kind] || MARK_COLORS.beacon;
    rig.group.visible = true;
    rig.group.position.set(item.x, 0, item.z);
    // 环与箭头统一换色
    for (const mesh of rig.tinted) mesh.material.color.set(color);
    // 实体件按类型切换：信标塔 / 门柱对 / 站框
    rig.beaconTower.visible = kind === "beacon";
    rig.gatePosts.visible = kind === "gate";
    rig.stopFrame.visible = kind === "stop";
    rig.pickupPost.visible = kind === "pickup" || kind === "dropoff";
    rig.pickupPost.scale.setScalar(kind === "pickup" ? 1 : 1.2);
  }

  _buildRouteRig() {
    const group = new THREE.Group();

    const tinted = [];
    const ringGeo = new THREE.RingGeometry(5.2, 6.6, 40);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: MARK_COLORS.beacon, transparent: true, opacity: 0.95, depthWrite: false });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.24;
    group.add(ring);
    tinted.push(ring);

    const padGeo = new THREE.CircleGeometry(5.2, 28);
    padGeo.rotateX(-Math.PI / 2);
    const padMat = new THREE.MeshBasicMaterial({ color: MARK_COLORS.beacon, transparent: true, opacity: 0.2, depthWrite: false });
    const pad = new THREE.Mesh(padGeo, padMat);
    pad.position.y = 0.22;
    group.add(pad);
    tinted.push(pad);

    const sonar = [];
    for (let i = 0; i < 2; i += 1) {
      const g = new THREE.RingGeometry(6.6, 7.2, 32);
      g.rotateX(-Math.PI / 2);
      const m = new THREE.MeshBasicMaterial({ color: MARK_COLORS.beacon, transparent: true, opacity: 0.5, depthWrite: false });
      const mesh = new THREE.Mesh(g, m);
      mesh.position.y = 0.2;
      group.add(mesh);
      tinted.push(mesh);
      sonar.push(mesh);
    }

    const arrowGeo = new THREE.ConeGeometry(1.8, 3.6, 4);
    const arrowMat = new THREE.MeshBasicMaterial({ color: MARK_COLORS.beacon });
    const arrow = new THREE.Mesh(arrowGeo, arrowMat);
    arrow.position.y = 6.2;
    arrow.rotation.x = Math.PI;
    group.add(arrow);
    tinted.push(arrow);

    // 信标塔：细长实体柱，夜里也看得见轮廓（不透明，无 fill-rate 风险）
    const tower = new THREE.Group();
    const towerMat = new THREE.MeshStandardMaterial({
      color: 0x2a2620, emissive: MARK_COLORS.beacon, emissiveIntensity: 1.4, roughness: 0.5
    });
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.9, 7.5, 0.9), towerMat);
    pole.position.y = 3.75;
    pole.castShadow = true;
    tower.add(pole);
    const crown = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.1, 1.6), towerMat);
    crown.position.y = 7.9;
    tower.add(crown);
    group.add(tower);

    // 测速门：两侧门柱 + 顶梁（实体，穿门感）
    const gatePosts = new THREE.Group();
    const postMat = new THREE.MeshStandardMaterial({
      color: 0x241a18, emissive: MARK_COLORS.gate, emissiveIntensity: 1.1, roughness: 0.55
    });
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.8, 4.6, 0.8), postMat);
      post.position.set(sx * 6.4, 2.3, 0);
      post.castShadow = true;
      gatePosts.add(post);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(13.6, 0.7, 0.7), postMat);
    beam.position.y = 4.6;
    gatePosts.add(beam);
    group.add(gatePosts);

    // 站框：四条实体框缘（巴士要停进这个框）
    const stopFrame = new THREE.Group();
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x201814, emissive: MARK_COLORS.stop, emissiveIntensity: 1.0, roughness: 0.6
    });
    const FL = 13.5, FW = 4.6, FH = 0.34;
    for (const [w, d, x, z] of [
      [FL, 0.5, 0, -FW / 2], [FL, 0.5, 0, FW / 2],
      [0.5, FW, -FL / 2, 0], [0.5, FW, FL / 2, 0]
    ]) {
      const seg = new THREE.Mesh(new THREE.BoxGeometry(w, FH, d), frameMat);
      seg.position.set(x, FH / 2, z);
      stopFrame.add(seg);
    }
    group.add(stopFrame);

    // 上/下车点：一根立柱（绿环里的候车牌）
    const pickupPost = new THREE.Group();
    const pMat = new THREE.MeshStandardMaterial({
      color: 0x1a2018, emissive: MARK_COLORS.pickup, emissiveIntensity: 1.1, roughness: 0.55
    });
    const pp = new THREE.Mesh(new THREE.BoxGeometry(0.5, 3.4, 0.5), pMat);
    pp.position.y = 1.7;
    pp.castShadow = true;
    pickupPost.add(pp);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.9, 0.16), pMat);
    sign.position.y = 3.5;
    pickupPost.add(sign);
    group.add(pickupPost);

    this.routeRig = { group, tinted, sonar, arrow, beaconTower: tower, gatePosts, stopFrame, pickupPost };
    this.scene.add(group);
    group.visible = false;
  }

  /** 路线上其它信标的静态指引：贴地暗环（信标关专属，帮助玩家找路） */
  showRouteItems(items) {
    if (this.routeDots) {
      this.routeDots.forEach((m) => this.scene.remove(m));
    }
    this.routeDots = [];
    const geo = new THREE.RingGeometry(6.8, 7.6, 28);
    geo.rotateX(-Math.PI / 2);
    for (const it of items || []) {
      const color = MARK_COLORS[it.kind] || MARK_COLORS.beacon;
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthWrite: false });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(it.x, 0.2, it.z);
      this.scene.add(mesh);
      this.routeDots.push(mesh);
    }
  }

  pulseStop(t) {
    const r = this.routeRig;
    if (!r || !r.group.visible) return;
    r.tinted[0].scale.setScalar(1 + Math.sin(t * 3.4) * 0.05);
    for (let i = 0; i < r.sonar.length; i += 1) {
      const k = (t * 0.55 + i * 0.5) % 1;
      r.sonar[i].scale.setScalar(1 + k * 1.5);
      r.sonar[i].material.opacity = 0.5 * (1 - k);
    }
    r.arrow.position.y = 6.2 + Math.sin(t * 2.2) * 0.45;
    r.arrow.rotation.y = t * 1.2;
  }

  // ---------------------------------------------------------------- 渲染
  resize(vw, vh, pixelRatio) {
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(vw, vh, false);
    this.camera.aspect = vw / Math.max(vh, 1);
    this.camera.updateProjectionMatrix();
  }

  /**
   * 相机三视角（复刻原作 cameraSwitch）：C 键循环 追尾 → 引擎盖 → 高空。
   * hood 为刚性视角（不 lerp，否则引擎盖视角会飘）；chase/high 保留弹簧跟。
   */
  followCamera(target, dt, camCfg, orbit = { yaw: 0, pitch: 0 }, mode = "chase") {
    // NaN 防御：任何一路数值被污染都不能让相机永久黑屏（lerp 对 NaN 无自愈能力）
    const oy = Number.isFinite(orbit.yaw) ? orbit.yaw : 0;
    const op = Number.isFinite(orbit.pitch) ? orbit.pitch : 0;
    const tx = Number.isFinite(target.x) ? target.x : 28;
    const tz = Number.isFinite(target.z) ? target.z : -28;
    const tyaw = Number.isFinite(target.yaw) ? target.yaw : 0;
    const yaw = tyaw + Math.PI + oy;
    const fx = Math.sin(tyaw);
    const fz = Math.cos(tyaw);

    if (mode === "hood") {
      this.camera.position.set(
        tx + fx * 0.9,
        camCfg.hood.height,
        tz + fz * 0.9
      );
      this.camera.lookAt(tx + fx * camCfg.hood.ahead, camCfg.hood.height - 0.15, tz + fz * camCfg.hood.ahead);
    } else {
      const dist = mode === "high" ? camCfg.high.distance : camCfg.distance;
      const height = mode === "high" ? camCfg.high.height : camCfg.height;
      const lookH = mode === "high" ? 1.6 : camCfg.lookAtHeight;
      const desired = new THREE.Vector3(
        tx + Math.sin(yaw) * dist,
        height + op * 6,
        tz + Math.cos(yaw) * dist
      );
      const k = mode === "high" ? 0.5 : 1 - Math.exp(-camCfg.followLerp * dt);
      if (!Number.isFinite(this.camera.position.x + this.camera.position.y + this.camera.position.z)) {
        this.camera.position.copy(desired);       // 已被污染：直接复位到期望位
      } else {
        this.camera.position.lerp(desired, Math.min(1, k));
      }
      this.camera.lookAt(tx, lookH, tz);
    }

    // 阴影相机跟着玩家，保证 2048 贴图都用在附近
    this.sunTarget.position.set(tx, 0, tz);
    this.sun.position.set(
      tx + (this.sunOffset ? this.sunOffset.x : 40),
      this.sunOffset ? this.sunOffset.y : 90,
      tz + (this.sunOffset ? this.sunOffset.z : 40)
    );
    this.sunTarget.updateMatrixWorld();

    this.skyDome.position.set(this.camera.position.x, 0, this.camera.position.z);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
