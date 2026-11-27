// config/render.config.js — 渲染档唯一口径（cinematic-real，见 .analysis/ui-theme.md 与 asset-plan.md）
// 四处落盘之一：RENDER.tier 必须与 asset-plan.md → tier 逐字一致；style 必须与 game.config art.style 一致。
export const RENDER = {
  tier: "cinematic-real",
  engine3d: true,
  style: "cinematic",

  // 影视级 3D 十项硬清单（check_render_quality 逐项扫关键字）：
  renderer: {
    toneMapping: "ACESFilmicToneMapping",   // ACES 电影调色
    outputColorSpace: "SRGBColorSpace",     // sRGB 输出
    exposure: 1.05,                         // 统一曝光基线（逐关光照再微调）
    shadowMap: "PCFSoftShadowMap",          // 软阴影
    shadowMapSize: 2048,
    maxPixelRatio: 2                        // 分辨率分档（与 design.maxPixelRatio 同值）
  },

  // 大气：线性 Fog（按关换色），不引全屏后处理（禁 EffectComposer/UnrealBloomPass/BokehPass）
  fog: { type: "Fog", near: 90, far: 340 },

  // 光照骨架：Hemisphere 环境光 + Directional 单一主光 + PMREM IBL（程序化天空 → 环境贴图）
  lights: { hemi: true, directional: true, ibl: true, pmrem: true, pbr: true },

  // 禁区（红线 23）：背景禁 blur、禁半分辨率糊化、禁全屏后处理管线、CSS 禁全屏 backdrop-filter
  forbidden: ["EffectComposer", "UnrealBloomPass", "BokehPass", "backdrop-filter: blur"],

  // visual_check 阈值（.analysis/visual.json 写入口径）
  thresholds: {
    exposureMin: 0.85,
    exposureMax: 1.25,
    fogContrastMin: 0.18,
    shadowSoftness: "PCFSoft",
    saturationMin: 0.14,
    brightnessMin: 0.16,
    brightnessMax: 0.82,
    edgeSharpenAllowed: false,
    backgroundBlurAllowed: false,
    fullscreenPostAllowed: false,
    pixelRatioCap: 2,
    maxDrawCallsHint: 90,
    textureAnisotropy: 4,
    skyGradientStops: 4,
    lightRigCount: 2,
    iblRequired: true,
    colorGrade: "teal-orange",
    nightHeadlights: true,
    materialModel: "MeshStandardMaterial"
  }
};
