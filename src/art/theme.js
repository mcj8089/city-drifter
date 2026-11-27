// src/art/theme.js — 世界观主题注入：3D 场景配色 + CSS UI token 同源
// 本作基调 = cinematic（电影感：青橙调色 + 强光比）→ 黄昏暖金主色 + 青蓝辅助 + 沥青中性。
const WORLDS = {
  cinematic: {
    primary: "#f0a34a",   // 黄昏光柱暖金（强调色，见 asset-plan.md accent）
    secondary: "#3f9ab0", // 青蓝（路牌 / 次要按钮）
    danger: "#b02418",
    cream: "#f2e7d3",
    ink: "#161a22",
    asphalt: "#3c3f45",
    concrete: "#b9b1a2",
    sand: "#d9c49a",
    sky: "#e0a468"
  },
  toy: {
    primary: "#e2653a",
    secondary: "#2f8f8a",
    danger: "#c8402f",
    cream: "#f6e8cf",
    ink: "#231a14",
    asphalt: "#4a4643",
    concrete: "#c8bda8",
    sand: "#d9c49a",
    sky: "#8fb6c9"
  }
};

const DEFAULT = WORLDS.cinematic;

export function palette(theme = {}) {
  return { ...DEFAULT, ...(WORLDS[theme.world] || {}) };
}

/** 把主题写进 CSS 变量（UI 与 3D 共用同一份色板，避免局内局外像两个游戏） */
export function applyTheme(theme = {}) {
  const world = WORLDS[theme.world] ? theme.world : "cinematic";
  const p = palette(theme);
  document.body.dataset.world = world;

  const root = document.documentElement.style;
  root.setProperty("--ui-primary", p.primary);
  root.setProperty("--ui-secondary", p.secondary);
  root.setProperty("--ui-danger", p.danger);
  root.setProperty("--ui-cream", p.cream);
  root.setProperty("--ui-ink", p.ink);
  root.setProperty("--ui-asphalt", p.asphalt);
  if (Number(theme.hue)) root.setProperty("--ui-hue", String(Number(theme.hue)));

  return p;
}

/**
 * 六关六种时段光照（一关一世界：同一条街换光线就是换情绪）。
 * 每档：天空渐变端色 / 雾色 / 太阳方向·色·强度 / 环境光 / 曝光 / 主光色温。
 * night / deep 两档太阳退位成"月光"，照明主力交给车灯锥（见 car.js SpotLight）。
 */
export const LIGHTING = {
  dawn: {   // Lv1 清晨：低色温金橙长影
    sky: ["#3a4664", "#7e89a8", "#d9a86a", "#f2d9ab"],
    fog: "#c9b394",
    fogNear: 80, fogFar: 320,
    sun: "#ffc98f", sunIntensity: 2.3, sunDir: [0.7, 0.3, 0.45],
    ambient: "#8fa0bd", ambientIntensity: 0.95,
    exposure: 1.02, night: false
  },
  morning: { // Lv2 上午：干净偏白的城市光
    sky: ["#5f89a8", "#9dbecd", "#cfd8d2", "#e8e4cf"],
    fog: "#bcc9c9",
    fogNear: 90, fogFar: 340,
    sun: "#fff1d6", sunIntensity: 2.2, sunDir: [-0.5, 0.75, 0.4],
    ambient: "#a8bdd0", ambientIntensity: 1.05,
    exposure: 1.0, night: false
  },
  noon: {   // Lv3 正午：高反差硬光
    sky: ["#4f7ea8", "#8fb2c4", "#c9cfc4", "#f2efe0"],
    fog: "#c4c9c4",
    fogNear: 110, fogFar: 380,
    sun: "#ffffff", sunIntensity: 2.6, sunDir: [0.15, 0.92, 0.1],
    ambient: "#b0c0cc", ambientIntensity: 0.9,
    exposure: 1.06, night: false
  },
  dusk: {   // Lv4 黄昏：橙紫天光
    sky: ["#3a3a5a", "#8a4a6a", "#d97a4a", "#f0c98a"],
    fog: "#b98a6a",
    fogNear: 80, fogFar: 320,
    sun: "#ffb37a", sunIntensity: 2.3, sunDir: [0.62, 0.3, 0.5],
    ambient: "#7c6a86", ambientIntensity: 1.0,
    exposure: 1.06, night: false
  },
  night: {  // Lv5 午夜：车灯是主光
    sky: ["#0a0e18", "#141b2c", "#1e2a40", "#2a3752"],
    fog: "#101623",
    fogNear: 30, fogFar: 170,
    sun: "#5a6fa8", sunIntensity: 0.5, sunDir: [-0.3, 0.7, -0.4],
    ambient: "#2a3550", ambientIntensity: 0.5,
    exposure: 1.1, night: true
  },
  deep: {   // Lv6 深夜：霓虹 + 探照灯氛围
    sky: ["#0c1020", "#161e36", "#243052", "#324064"],
    fog: "#12182a",
    fogNear: 34, fogFar: 190,
    sun: "#6a80c0", sunIntensity: 0.6, sunDir: [0.3, 0.75, -0.35],
    ambient: "#303c5c", ambientIntensity: 0.55,
    exposure: 1.12, night: true
  }
};
