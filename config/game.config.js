// config/game.config.js — City Drifter 全局配置。所有数值都从这里读，src/ 里不写死玩法数值。
export const GAME = {
  id: "city-drifter",               // pipysdk 的 data-app-id（与 index.html 保持一致）
  name: "City Drifter",
  nameZh: "城市漂移者",
  slug: "city-drifter",
  version: "1.0.0",

  // 画面固定配置：横屏全屏渲染，禁止 9:16 竖屏。
  // 1280×720 是「逻辑坐标系」（HUD 排版与安全区都按它算），3D 场景另由相机投影负责。
  design: {
    width: 1280,
    height: 720,
    fit: "bleed",
    safe: 0.05,
    // 渲染分辨率上限：手机真机 DPR 常在 2.6~3.5，3D 场景按原生分辨率填像素
    // 会让中低端机直接掉帧。2 倍对低多边形画面肉眼几乎无差，填充量却少 40%+。
    maxPixelRatio: 2
  },

  // 美术风格：cinematic（电影感，用户选择，见 .analysis/decisions.md）
  // framing=three：真 3D 空间（自由视角/追尾/引擎盖相机），必须带 lib/three.module.js + 本地 GLB
  art: {
    style: "cinematic",
    framing: "three",
    styleLock:
      "cinematic urban driving, golden hour key light, teal-and-orange grade, volumetric haze, " +
      "low-poly city blocks, soft sun shadow, same proportions across all assets"
  },

  // 类别与身份（genre=riding/racing，见 .analysis/source-facts.md）
  identity: {
    genre: "racing",
    hook: "整座城是你的跑道 —— 信标、测速门、站框，把每一脚油门连成一条不断线",
    verb: "drift",
    world: "cinematic",
    signature: "三台车一套手感：跑车漂、出租赶、巴士稳，同一座城开出三种节奏",
    tone: "电影感 / 自由 / 利落",
    worldRule: "清晨到午夜的一座连通城市，任务跟着时段走：车流、光线、路权都是关卡的一部分"
  },

  // UI 世界观：与 identity.world 同源
  theme: { world: "cinematic", hue: 34 },

  // 逐帧资产：manifest 是唯一事实来源（本作 3D 角色走 GLB，逐帧只用于漂移烟尘特效）
  frames: {
    dir: "assets/images/frames/",
    manifest: "assets/images/frame-manifest.json",
    canvas: 256,
    baseline: 0,
    ext: "webp"
  },

  // 静态背景（≤3 张）：只用于开屏与主菜单的氛围图；3D 天空是程序化渐变
  images: {
    dir: "assets/images/",
    backgrounds: ["bg_menu.webp"]
  },

  audio: {
    dir: "assets/audio/",
    master: 0.75,
    bgm: "bgm_main.wav",
    // 静音键带 slug：同域名多款游戏不互相串静音
    muteKey: "pipy:city-drifter:muted",
    files: {
      click: "sfx_click.wav",
      deliver: "sfx_deliver.wav",
      crash: "sfx_crash.wav",
      drift: "sfx_drift.wav",
      lowheat: "sfx_lowheat.wav",
      fail: "sfx_fail.wav",
      win: "sfx_win.wav",
      shift: "sfx_shift.wav",
      horn: "sfx_horn.wav"
    },
    // 引擎音层：3 秒无缝循环，playbackRate 随车速变化
    engine: "engine_loop.wav",
    maxSpeed: 47
  },

  // ---------------------------------------------------------------- 驾驶手感（P0）
  // 「纵向推进 + 侧向抓地」模型：侧向速度按 grip 指数衰减 → 衰减越慢越容易甩尾。
  // 这份是"跑车"基准；出租车/巴士在 vehicles.* 里按比例改写。
  car: {
    maxSpeed: 47.0,          // m/s ≈ 169 km/h
    reverseMax: 9.0,
    accel: 10.5,             // m/s²
    brake: 20.0,
    engineBrake: 2.6,
    dragQuad: 0.0016,
    rollFriction: 0.9,
    steerMax: 0.62,          // rad，低速最大打角
    steerMin: 0.17,          // rad，高速最小打角
    steerSpeed: 3.4,
    steerReturn: 5.0,
    gripNormal: 7.6,         // 侧向速度衰减率（1/s）——越大越"咬地"
    gripHandbrake: 1.9,
    handbrakeDecel: 5.5,
    driftSlipMin: 3.2,       // m/s，超过算在漂移
    driftSpeedMin: 8.0,      // m/s
    gears: [0, 9, 17, 26, 34, 48],   // 换档车速（m/s）
    redlineRpm: 7.2,
    idleRpm: 0.85,
    crashSpeedMin: 4.0,
    crashCooldown: 0.45,
    wheelbase: 2.55
  },

  // ---------------------------------------------------------------- 载具系统（复刻原作 SelectVehicle）
  // Lv1 全程 V 键切换；其余关由 levels.vehicle 指定本关载具。
  vehicles: {
    sports: {
      key: "sports", model: "wedge-coupe-80s-9f8b5e", procedural: false,
      nameKey: "vehicle.sports", paint: null,          // paint=null → 用玩家涂装色
      mods: { wheelbase: 2.55 },
      radius: 1.5
    },
    taxi: {
      key: "taxi", model: "boxy-sedan-70s-7d55f7", procedural: false,
      nameKey: "vehicle.taxi", paint: "#e0b64f",       // 出租黄（顶灯另建）
      mods: { maxSpeed: 40, accel: 9.0, gripNormal: 7.2, gripHandbrake: 2.1, wheelbase: 2.9 },
      radius: 1.55
    },
    bus: {
      key: "bus", model: null, procedural: true,       // 巴士为程序化低模（本地库无巴士 GLB）
      nameKey: "vehicle.bus", paint: "#4f7ea8",
      mods: { maxSpeed: 30, reverseMax: 6, accel: 5.6, brake: 16, engineBrake: 3.2,
              gripNormal: 8.4, gripHandbrake: 2.6, steerMax: 0.5, steerMin: 0.14,
              gears: [0, 7, 13, 20, 27, 32], wheelbase: 5.2 },
      radius: 2.4
    }
  },

  // 任务经济：计时关的结算加成系数
  heat: {
    deliverBonus: 2.5,
    warnAt: 8.0,
    capRatio: 1.0,
    patienceLv2: 40,         // 每单乘客耐心（秒）
    patienceLv5: 34
  },

  // 街区布局：一座连通城市（任务换时段光线/车流/任务语义，不换渲染语言）。
  city: {
    cols: 5,
    rows: 4,
    pitch: 56,
    road: 16,
    tile: 8,
    beaconRadius: 9.0,     // 信标判定半径（车中心）
    pickupRadius: 7.0,     // 上/下车环判定半径
    pickupSlowSpeed: 8.0,  // 进环允许最高速度（m/s）
    gateRadius: 8.0,       // 测速门判定半径（进出各一次）
    parkRadius: 7.0,       // 站框判定半径（巴士）
    fountain: { x: 112, z: 56, r: 20 },   // 彩蛋区：中央广场
    wallInset: 2.0
  },

  // 相机：C 键循环 追尾 → 引擎盖 → 高空（复刻原作 cameraSwitch）
  camera: {
    distance: 7.6,
    height: 3.35,
    lookAtHeight: 1.25,
    fov: 62,
    followLerp: 4.6,
    yawRange: 0.62,
    pitchRange: 0.16,
    returnSpeed: 1.6,
    modes: ["chase", "hood", "high"],
    hood: { height: 1.45, ahead: 14 },
    high: { distance: 13.5, height: 7.0 }
  },

  // ---------------------------------------------------------------- 广告
  ads: {
    revive: "revive",
    doubleCoins: "doubleCoins",
    assist: "assist",
    placements: ["revive", "doubleCoins", "assist", "stageClear", "gameOver"],

    // 助攻（本作 = 漂移灌注计时）：次数上限 + 每局补充封顶
    assists: { perRun: 3, refill: 3, maxRefillPerRun: 2 },

    interstitial: { skipFirstLevels: 3, placement: "stageClear" },

    // 金币出口：换涂装（跑车漆色），doubleCoins 翻的是这个可消费货币
    shop: { liveryPrice: 40, liveries: ["gold", "midnight", "crimson", "frost"] }
  },

  saveKey: "pipy:city-drifter:v1",

  // 金币出口：跑车涂装。颜色与名字都从这里读
  liveries: [
    { key: "gold", color: "#e8b34a", nameKey: "shop.livery.gold" },
    { key: "midnight", color: "#1d2430", nameKey: "shop.livery.midnight" },
    { key: "crimson", color: "#a8322c", nameKey: "shop.livery.crimson" },
    { key: "frost", color: "#dfe6ea", nameKey: "shop.livery.frost" }
  ]
};
