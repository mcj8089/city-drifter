// src/art/paint.js — 顶点色模型的"换漆"工具
//
// 为什么需要它：polyfork 的车/建筑都是**单材质 + 顶点色**（GLB 里只有一个
// baseColorFactor 为空的材质，颜色全烘在 COLOR_0 里）。对这类模型：
//   · pool.tint() 只是把 material.color 覆盖成一个色 → 玻璃/轮胎/车漆全同色，
//     低多边形立刻失去体块感，阴影里就是一坨深色块；
//   · material.color 乘法（color = 亮色）也救不回来 —— 顶点色本身带偏色
//     （车身是暖棕 0.44/0.36/0.31），乘青色只会得到更暗的棕色。
// 正解：**重写顶点色**——保留每个顶点的相对明暗（luma / 网格均值），
// 色相全部换成涂装色。只给占比最大的网格（= 车身）换，轮子/玻璃保留原色。
import * as THREE from "three";

const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * @param {THREE.Object3D} root 实例根节点（必须是本实例独占的 clone）
 * @param {string} hex 涂装色
 * @param {{ratio?:number}} opts ratio=车身顶点数阈值（占最大网格的比例）
 * @returns {number} 被换漆的网格数量（0 表示这个模型不适合换漆）
 */
export function paintVehicle(root, hex, { ratio = 0.45 } = {}) {
  const meshes = [];
  root.traverse((o) => { if (o.isMesh && o.geometry) meshes.push(o); });
  if (!meshes.length) return 0;

  const counts = meshes.map((m) => m.geometry.attributes.position?.count || 0);
  const maxCount = Math.max(...counts);
  const paint = new THREE.Color(hex);
  let painted = 0;

  for (let i = 0; i < meshes.length; i += 1) {
    const mesh = meshes[i];
    if (counts[i] < maxCount * ratio) continue;      // 轮子/灯/玻璃：保留原材质
    const geo = mesh.geometry;
    const col = geo.getAttribute("color");
    const baseMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!baseMat) continue;

    const mat = baseMat.clone();
    mat.color.setRGB(1, 1, 1);                        // 颜色全部交给顶点色

    if (!col) {
      // 没有顶点色（纯材质模型）：直接给材质上色
      mat.color.copy(paint);
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(() => mat) : mat;
      painted += 1;
      continue;
    }

    // 平均亮度：用于把每个顶点归一化到"同一个亮度分布"，只换色相不改明暗
    let sum = 0;
    for (let k = 0; k < col.count; k += 1) sum += luma(col.getX(k), col.getY(k), col.getZ(k));
    const avg = Math.max(1e-4, sum / col.count);

    const g2 = geo.clone();                           // 每实例一份，不能污染原型
    const src = g2.getAttribute("color");
    const out = new THREE.BufferAttribute(new Float32Array(src.count * 3), 3);
    for (let k = 0; k < src.count; k += 1) {
      const l = luma(src.getX(k), src.getY(k), src.getZ(k)) / avg;
      const f = Math.min(1.7, Math.max(0.3, l));      // 保留高光/暗部，但不让它彻底黑掉
      out.setXYZ(
        k,
        Math.min(1, paint.r * f),
        Math.min(1, paint.g * f),
        Math.min(1, paint.b * f)
      );
    }
    g2.setAttribute("color", out);
    mesh.geometry = g2;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(() => mat) : mat;
    painted += 1;
  }
  return painted;
}

/** 整体提亮/压暗（路口沥青顶点色只有 0.11，直接渲是纯黑路面） */
export function scaleMaterial(mesh, k) {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  mesh.material = Array.isArray(mesh.material)
    ? mats.map((m) => { const c = m.clone(); c.color.setRGB(k, k, k * 1.02); return c; })
    : (() => { const c = mats[0].clone(); c.color.setRGB(k, k, k * 1.02); return c; })();
}
