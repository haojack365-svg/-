import * as THREE from 'three';
import type {
  AnalyzedCylinderFace,
  AnalyzedFace,
  AnalyzedPlaneFace,
  BBoxMm,
  FacePairRelation,
} from '../types';
import type { SceneManager } from './SceneManager';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function len(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}

function normalize(a: Vec3): Vec3 {
  const l = len(a);
  if (l < 1e-12) return { x: 0, y: 0, z: 1 };
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

function orthoBasis(n: Vec3): { u: Vec3; v: Vec3 } {
  const ref: Vec3 = Math.abs(n.x) < 0.8 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  const u = normalize(cross(ref, n));
  const v = normalize(cross(n, u));
  return { u, v };
}

/** 3×3 对称矩阵 Jacobi 特征值分解（返回按特征值升序排列的特征对） */
function eigenSymmetric3x3(m: number[][]): { values: number[]; vectors: Vec3[] } {
  const a = [
    [m[0][0], m[0][1], m[0][2]],
    [m[1][0], m[1][1], m[1][2]],
    [m[2][0], m[2][1], m[2][2]],
  ];
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];

  for (let iter = 0; iter < 30; iter++) {
    let p = 0;
    let q = 1;
    let maxOff = Math.abs(a[0][1]);
    if (Math.abs(a[0][2]) > maxOff) {
      p = 0;
      q = 2;
      maxOff = Math.abs(a[0][2]);
    }
    if (Math.abs(a[1][2]) > maxOff) {
      p = 1;
      q = 2;
      maxOff = Math.abs(a[1][2]);
    }
    if (maxOff < 1e-12) break;

    const app = a[p][p];
    const aqq = a[q][q];
    const apq = a[p][q];
    const tau = (aqq - app) / (2 * apq);
    const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
    const c = 1 / Math.sqrt(1 + t * t);
    const s = t * c;

    a[p][p] = app - t * apq;
    a[q][q] = aqq + t * apq;
    a[p][q] = 0;
    a[q][p] = 0;

    for (let r = 0; r < 3; r++) {
      if (r !== p && r !== q) {
        const arp = a[r][p];
        const arq = a[r][q];
        a[r][p] = c * arp - s * arq;
        a[p][r] = a[r][p];
        a[r][q] = s * arp + c * arq;
        a[q][r] = a[r][q];
      }
      const vrp = v[r][p];
      const vrq = v[r][q];
      v[r][p] = c * vrp - s * vrq;
      v[r][q] = s * vrp + c * vrq;
    }
  }

  const pairs = [0, 1, 2]
    .map((idx) => ({
      val: a[idx][idx],
      vec: normalize({ x: v[0][idx], y: v[1][idx], z: v[2][idx] }),
    }))
    .sort((x, y) => x.val - y.val);

  return {
    values: pairs.map((p) => p.val),
    vectors: pairs.map((p) => p.vec),
  };
}

/** 3×3 线性方程组求解（部分主元高斯消元） */
function solve3x3(A: number[][], b: number[]): number[] | null {
  const m = [
    [A[0][0], A[0][1], A[0][2], b[0]],
    [A[1][0], A[1][1], A[1][2], b[1]],
    [A[2][0], A[2][1], A[2][2], b[2]],
  ];

  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    }
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    if (pivot !== col) {
      const tmp = m[col];
      m[col] = m[pivot];
      m[pivot] = tmp;
    }
    for (let row = col + 1; row < 3; row++) {
      const factor = m[row][col] / m[col][col];
      for (let k = col; k < 4; k++) {
        m[row][k] -= factor * m[col][k];
      }
    }
  }

  const x = [0, 0, 0];
  for (let row = 2; row >= 0; row--) {
    let sum = m[row][3];
    for (let col = row + 1; col < 3; col++) {
      sum -= m[row][col] * x[col];
    }
    x[row] = sum / m[row][row];
  }
  return x.every(Number.isFinite) ? x : null;
}

/** 2D 最小二乘圆拟合 (Kåsa 代数拟合) */
function fitCircle2D(pts: Array<{ u: number; v: number }>): {
  cu: number;
  cv: number;
  r: number;
  rms: number;
} | null {
  if (pts.length < 4) return null;
  let su = 0;
  let sv = 0;
  for (const p of pts) {
    su += p.u;
    sv += p.v;
  }
  const mu = su / pts.length;
  const mv = sv / pts.length;

  const A = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const b = [0, 0, 0];
  for (const p of pts) {
    const u = p.u - mu;
    const v = p.v - mv;
    const r2 = u * u + v * v;
    const row = [u, v, 1];
    for (let i = 0; i < 3; i++) {
      b[i] -= r2 * row[i];
      for (let j = 0; j < 3; j++) {
        A[i][j] += row[i] * row[j];
      }
    }
  }

  const sol = solve3x3(A, b);
  if (!sol) return null;
  const cuLocal = -0.5 * sol[0];
  const cvLocal = -0.5 * sol[1];
  const radSq = cuLocal * cuLocal + cvLocal * cvLocal - sol[2];
  if (radSq <= 1e-8) return null;
  const r = Math.sqrt(radSq);

  let errSq = 0;
  for (const p of pts) {
    const du = p.u - mu - cuLocal;
    const dv = p.v - mv - cvLocal;
    const dr = Math.hypot(du, dv) - r;
    errSq += dr * dr;
  }
  const rms = Math.sqrt(errSq / pts.length);
  return { cu: cuLocal + mu, cv: cvLocal + mv, r, rms };
}

/** 计算圆柱面顶点围绕轴线张开的最大圆心角（°） */
function computeAngularSweepDeg(pts: Array<{ u: number; v: number }>, cu: number, cv: number): number {
  const angles = pts
    .map((p) => Math.atan2(p.v - cv, p.u - cu))
    .sort((a, b) => a - b);
  if (angles.length < 3) return 0;
  let maxGap = 0;
  for (let i = 1; i < angles.length; i++) {
    maxGap = Math.max(maxGap, angles[i] - angles[i - 1]);
  }
  const wrapGap = angles[0] + Math.PI * 2 - angles[angles.length - 1];
  maxGap = Math.max(maxGap, wrapGap);
  const sweep = (Math.PI * 2 - maxGap) * (180 / Math.PI);
  return maxGap < 0.35 ? 360 : Math.max(0, Math.min(360, sweep));
}

/**
 * 纯几何分析函数：根据毫米级三角片与法向，自动识别 B-rep 面的解析类别：
 * - 平面 (plane): 法向 + 质心 + 主轴长宽尺寸 + 面积
 * - 圆柱/圆孔/圆角面 (cylinder): 轴线 + 直径 Ø + 半径 R + 轴向长度 + 张角 + 内/外柱判定
 * - 自由曲面 (freeform): 面积 + 包围盒
 */
export function analyzeFaceTriangles(
  faceKey: string,
  triPositionsMm: Float32Array,
  triNormals?: Float32Array,
): AnalyzedFace {
  const triCount = Math.floor(triPositionsMm.length / 9);
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const uniqueMap = new Map<string, Vec3>();
  const triangles: Array<{ c: Vec3; fn: Vec3; vn: Vec3; area: number }> = [];
  let totalArea = 0;

  for (let i = 0; i < triCount; i++) {
    const base = i * 9;
    const p0: Vec3 = {
      x: triPositionsMm[base],
      y: triPositionsMm[base + 1],
      z: triPositionsMm[base + 2],
    };
    const p1: Vec3 = {
      x: triPositionsMm[base + 3],
      y: triPositionsMm[base + 4],
      z: triPositionsMm[base + 5],
    };
    const p2: Vec3 = {
      x: triPositionsMm[base + 6],
      y: triPositionsMm[base + 7],
      z: triPositionsMm[base + 8],
    };

    for (const p of [p0, p1, p2]) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      minZ = Math.min(minZ, p.z);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
      maxZ = Math.max(maxZ, p.z);
      const key = `${Math.round(p.x * 1000)}_${Math.round(p.y * 1000)}_${Math.round(p.z * 1000)}`;
      if (!uniqueMap.has(key)) uniqueMap.set(key, p);
    }

    const e1: Vec3 = { x: p1.x - p0.x, y: p1.y - p0.y, z: p1.z - p0.z };
    const e2: Vec3 = { x: p2.x - p0.x, y: p2.y - p0.y, z: p2.z - p0.z };
    const cr = cross(e1, e2);
    const crLen = len(cr);
    const area = 0.5 * crLen;
    if (area < 1e-8) continue;
    const fn: Vec3 = { x: cr.x / crLen, y: cr.y / crLen, z: cr.z / crLen };

    let vn = fn;
    if (triNormals && triNormals.length >= base + 9) {
      const avgN: Vec3 = {
        x: (triNormals[base] + triNormals[base + 3] + triNormals[base + 6]) / 3,
        y: (triNormals[base + 1] + triNormals[base + 4] + triNormals[base + 7]) / 3,
        z: (triNormals[base + 2] + triNormals[base + 5] + triNormals[base + 8]) / 3,
      };
      if (len(avgN) > 0.2) vn = normalize(avgN);
    }

    const c: Vec3 = {
      x: (p0.x + p1.x + p2.x) / 3,
      y: (p0.y + p1.y + p2.y) / 3,
      z: (p0.z + p1.z + p2.z) / 3,
    };
    totalArea += area;
    triangles.push({ c, fn, vn, area });
  }

  const bboxMm: BBoxMm = Number.isFinite(minX)
    ? {
        min: [Number(minX.toFixed(3)), Number(minY.toFixed(3)), Number(minZ.toFixed(3))],
        max: [Number(maxX.toFixed(3)), Number(maxY.toFixed(3)), Number(maxZ.toFixed(3))],
        size: [
          Number((maxX - minX).toFixed(3)),
          Number((maxY - minY).toFixed(3)),
          Number((maxZ - minZ).toFixed(3)),
        ],
      }
    : { min: [0, 0, 0], max: [0, 0, 0], size: [0, 0, 0] };

  const uniquePts = Array.from(uniqueMap.values());
  if (triangles.length === 0 || uniquePts.length < 3 || totalArea <= 0) {
    return {
      kind: 'freeform',
      faceKey,
      areaMm2: 0,
      bboxMm,
    };
  }

  // 1) 尝试识别平面：统计面积加权平均法向（使用几何法向 fn 并统一半球避免翻转干扰）
  const refN = triangles[0].vn;
  let sumNx = 0;
  let sumNy = 0;
  let sumNz = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const t of triangles) {
    const s = dot(t.fn, refN) >= 0 ? 1 : -1;
    sumNx += t.fn.x * s * t.area;
    sumNy += t.fn.y * s * t.area;
    sumNz += t.fn.z * s * t.area;
    cx += t.c.x * t.area;
    cy += t.c.y * t.area;
    cz += t.c.z * t.area;
  }
  const centroid: Vec3 = { x: cx / totalArea, y: cy / totalArea, z: cz / totalArea };
  const meanN = normalize({ x: sumNx, y: sumNy, z: sumNz });

  let alignedArea = 0;
  for (const t of triangles) {
    if (Math.abs(dot(t.fn, meanN)) > 0.9985) alignedArea += t.area;
  }
  let maxPlaneErr = 0;
  for (const p of uniquePts) {
    const d = Math.abs(
      (p.x - centroid.x) * meanN.x + (p.y - centroid.y) * meanN.y + (p.z - centroid.z) * meanN.z,
    );
    if (d > maxPlaneErr) maxPlaneErr = d;
  }

  if (alignedArea / totalArea >= 0.98 && maxPlaneErr < 0.08) {
    // 2D 主成分方向求平面最小外接长宽
    const { u, v } = orthoBasis(meanN);
    const uv = uniquePts.map((p) => ({
      u: (p.x - centroid.x) * u.x + (p.y - centroid.y) * u.y + (p.z - centroid.z) * u.z,
      v: (p.x - centroid.x) * v.x + (p.y - centroid.y) * v.y + (p.z - centroid.z) * v.z,
    }));
    let sUU = 0;
    let sVV = 0;
    let sUV = 0;
    for (const q of uv) {
      sUU += q.u * q.u;
      sVV += q.v * q.v;
      sUV += q.u * q.v;
    }
    const theta = 0.5 * Math.atan2(2 * sUV, sUU - sVV);
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    let minA = Infinity;
    let maxA = -Infinity;
    let minB = Infinity;
    let maxB = -Infinity;
    for (const q of uv) {
      const a = q.u * ct + q.v * st;
      const b = -q.u * st + q.v * ct;
      minA = Math.min(minA, a);
      maxA = Math.max(maxA, a);
      minB = Math.min(minB, b);
      maxB = Math.max(maxB, b);
    }
    const spanA = maxA - minA;
    const spanB = maxB - minB;
    const size2D: [number, number] =
      spanA >= spanB
        ? [Number(spanA.toFixed(2)), Number(spanB.toFixed(2))]
        : [Number(spanB.toFixed(2)), Number(spanA.toFixed(2))];

    return {
      kind: 'plane',
      faceKey,
      normal: [meanN.x, meanN.y, meanN.z],
      point: [centroid.x, centroid.y, centroid.z],
      areaMm2: Number(totalArea.toFixed(2)),
      size2DMm: size2D,
      bboxMm,
    };
  }

  // 2) 尝试识别圆柱面（含通孔、盲孔、外圆柱、等半径圆角）
  const cov = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (const t of triangles) {
    const n = t.vn;
    const w = t.area / totalArea;
    cov[0][0] += w * n.x * n.x;
    cov[0][1] += w * n.x * n.y;
    cov[0][2] += w * n.x * n.z;
    cov[1][1] += w * n.y * n.y;
    cov[1][2] += w * n.y * n.z;
    cov[2][2] += w * n.z * n.z;
  }
  cov[1][0] = cov[0][1];
  cov[2][0] = cov[0][2];
  cov[2][1] = cov[1][2];

  const eig = eigenSymmetric3x3(cov);
  const lambdaMin = eig.values[0];
  const lambdaMid = eig.values[1];
  if (lambdaMin < 0.015 && lambdaMid > 0.005) {
    const axis = eig.vectors[0];
    const { u, v } = orthoBasis(axis);
    const uvPts = uniquePts.map((p) => ({
      u: dot(p, u),
      v: dot(p, v),
    }));
    const circle = fitCircle2D(uvPts);
    if (
      circle &&
      circle.r > 0.05 &&
      circle.r < 50000 &&
      circle.rms < Math.max(0.12, 0.025 * circle.r)
    ) {
      let tMin = Infinity;
      let tMax = -Infinity;
      for (const p of uniquePts) {
        const tProj = dot(p, axis);
        tMin = Math.min(tMin, tProj);
        tMax = Math.max(tMax, tProj);
      }
      const tMid = 0.5 * (tMin + tMax);
      const axisPoint: Vec3 = {
        x: circle.cu * u.x + circle.cv * v.x + tMid * axis.x,
        y: circle.cu * u.y + circle.cv * v.y + tMid * axis.y,
        z: circle.cu * u.z + circle.cv * v.z + tMid * axis.z,
      };

      // 通过法向相对轴线指向内外，区分内孔（凹面）与外柱（凸面）
      let inwardVote = 0;
      for (const t of triangles) {
        const rel: Vec3 = {
          x: t.c.x - axisPoint.x,
          y: t.c.y - axisPoint.y,
          z: t.c.z - axisPoint.z,
        };
        const axial = dot(rel, axis);
        const radial: Vec3 = {
          x: rel.x - axial * axis.x,
          y: rel.y - axial * axis.y,
          z: rel.z - axial * axis.z,
        };
        inwardVote += dot(radial, t.vn) * t.area;
      }

      const sweepDeg = computeAngularSweepDeg(uvPts, circle.cu, circle.cv);
      return {
        kind: 'cylinder',
        faceKey,
        axis: [axis.x, axis.y, axis.z],
        axisPoint: [axisPoint.x, axisPoint.y, axisPoint.z],
        radiusMm: Number(circle.r.toFixed(3)),
        diameterMm: Number((circle.r * 2).toFixed(3)),
        heightMm: Number((tMax - tMin).toFixed(3)),
        sweepDeg: Number(sweepDeg.toFixed(1)),
        isConcave: inwardVote < 0,
        areaMm2: Number(totalArea.toFixed(2)),
        bboxMm,
      };
    }
  }

  return {
    kind: 'freeform',
    faceKey,
    areaMm2: Number(totalArea.toFixed(2)),
    bboxMm,
  };
}

function bboxCenter(b: BBoxMm): Vec3 {
  return {
    x: 0.5 * (b.min[0] + b.max[0]),
    y: 0.5 * (b.min[1] + b.max[1]),
    z: 0.5 * (b.min[2] + b.max[2]),
  };
}

/** 计算两个已选中几何面之间的精确工程尺寸关系 */
export function compareAnalyzedFaces(a: AnalyzedFace, b: AnalyzedFace): FacePairRelation {
  // 1. 平面 vs 平面
  if (a.kind === 'plane' && b.kind === 'plane') {
    const nA: Vec3 = { x: a.normal[0], y: a.normal[1], z: a.normal[2] };
    const nB: Vec3 = { x: b.normal[0], y: b.normal[1], z: b.normal[2] };
    const cosAng = Math.min(1, Math.max(-1, Math.abs(dot(nA, nB))));
    if (cosAng > 0.999) {
      const diff: Vec3 = {
        x: b.point[0] - a.point[0],
        y: b.point[1] - a.point[1],
        z: b.point[2] - a.point[2],
      };
      const dist = Math.abs(dot(diff, nA));
      return {
        kind: 'parallel-planes',
        primaryLabel: '平行面垂直距离（壁厚/高度）',
        primaryValue: `${dist.toFixed(2)} mm`,
        details: [
          `精准垂直间距：${dist.toFixed(3)} mm`,
          `面 A 尺寸：${a.size2DMm[0]} × ${a.size2DMm[1]} mm`,
          `面 B 尺寸：${b.size2DMm[0]} × ${b.size2DMm[1]} mm`,
        ],
      };
    }

    const angle = (Math.acos(cosAng) * 180) / Math.PI;
    const cA = bboxCenter(a.bboxMm);
    const cB = bboxCenter(b.bboxMm);
    const centerDist = Math.hypot(cB.x - cA.x, cB.y - cA.y, cB.z - cA.z);
    return {
      kind: 'angled-planes',
      primaryLabel: '两平面夹角',
      primaryValue: `${angle.toFixed(2)}°`,
      details: [
        `锐角 / 补角：${angle.toFixed(2)}° / ${(180 - angle).toFixed(2)}°`,
        `面中心距参考：${centerDist.toFixed(2)} mm`,
      ],
    };
  }

  // 2. 圆柱/圆孔 vs 圆柱/圆孔
  if (a.kind === 'cylinder' && b.kind === 'cylinder') {
    const axA: Vec3 = { x: a.axis[0], y: a.axis[1], z: a.axis[2] };
    const axB: Vec3 = { x: b.axis[0], y: b.axis[1], z: b.axis[2] };
    const cosAng = Math.min(1, Math.max(-1, Math.abs(dot(axA, axB))));
    const diff: Vec3 = {
      x: b.axisPoint[0] - a.axisPoint[0],
      y: b.axisPoint[1] - a.axisPoint[1],
      z: b.axisPoint[2] - a.axisPoint[2],
    };
    if (cosAng > 0.999) {
      const axialComp = dot(diff, axA);
      const perp: Vec3 = {
        x: diff.x - axialComp * axA.x,
        y: diff.y - axialComp * axA.y,
        z: diff.z - axialComp * axA.z,
      };
      const axisDist = len(perp);
      const isCoaxial = axisDist < 0.05;
      return {
        kind: isCoaxial ? 'coaxial-cylinders' : 'parallel-cylinders',
        primaryLabel: isCoaxial ? '同轴圆柱（轴向中心距）' : '平行孔/轴中心距',
        primaryValue: isCoaxial ? `同轴 (Δ=${Math.abs(axialComp).toFixed(2)} mm)` : `${axisDist.toFixed(2)} mm`,
        details: [
          `垂直轴线间距：${axisDist.toFixed(3)} mm`,
          `沿轴线偏移：${Math.abs(axialComp).toFixed(3)} mm`,
          `直径对比：Ø${a.diameterMm.toFixed(2)} mm / Ø${b.diameterMm.toFixed(2)} mm`,
        ],
      };
    }

    const angle = (Math.acos(cosAng) * 180) / Math.PI;
    const crossAx = cross(axA, axB);
    const skewDist = len(crossAx) > 1e-6 ? Math.abs(dot(diff, normalize(crossAx))) : 0;
    return {
      kind: 'general',
      primaryLabel: '异面轴线最近距离 / 夹角',
      primaryValue: `${skewDist.toFixed(2)} mm · ${angle.toFixed(1)}°`,
      details: [
        `直径对比：Ø${a.diameterMm.toFixed(2)} mm / Ø${b.diameterMm.toFixed(2)} mm`,
      ],
    };
  }

  // 3. 圆柱/圆孔 vs 平面
  if (
    (a.kind === 'cylinder' && b.kind === 'plane') ||
    (a.kind === 'plane' && b.kind === 'cylinder')
  ) {
    const cyl = (a.kind === 'cylinder' ? a : b) as AnalyzedCylinderFace;
    const pln = (a.kind === 'plane' ? a : b) as AnalyzedPlaneFace;
    const ax: Vec3 = { x: cyl.axis[0], y: cyl.axis[1], z: cyl.axis[2] };
    const n: Vec3 = { x: pln.normal[0], y: pln.normal[1], z: pln.normal[2] };
    const cosAxN = Math.abs(dot(ax, n));
    const diff: Vec3 = {
      x: cyl.axisPoint[0] - pln.point[0],
      y: cyl.axisPoint[1] - pln.point[1],
      z: cyl.axisPoint[2] - pln.point[2],
    };
    const centerToPlane = Math.abs(dot(diff, n));
    if (cosAxN < 0.025) {
      // 孔轴线平行于平面：中心距、近边缘距
      return {
        kind: 'cylinder-to-plane',
        primaryLabel: '孔/轴心到平面距离',
        primaryValue: `${centerToPlane.toFixed(2)} mm`,
        details: [
          `圆心到面：${centerToPlane.toFixed(3)} mm`,
          `最近壁距参考：${Math.max(0, centerToPlane - cyl.radiusMm).toFixed(3)} mm`,
          `圆柱直径：Ø${cyl.diameterMm.toFixed(2)} mm`,
        ],
      };
    }
    if (cosAxN > 0.999) {
      return {
        kind: 'cylinder-to-plane',
        primaryLabel: '轴线垂直于平面（中心距）',
        primaryValue: `${centerToPlane.toFixed(2)} mm`,
        details: [
          `轴线夹角：90.0° 垂直`,
          `圆柱直径：Ø${cyl.diameterMm.toFixed(2)} mm · 柱高 ${cyl.heightMm.toFixed(2)} mm`,
        ],
      };
    }
  }

  // 4. 通用包围盒中心距兜底
  const cA = bboxCenter(a.bboxMm);
  const cB = bboxCenter(b.bboxMm);
  const dist = Math.hypot(cB.x - cA.x, cB.y - cA.y, cB.z - cA.z);
  return {
    kind: 'general',
    primaryLabel: '两面中心空间距离',
    primaryValue: `${dist.toFixed(2)} mm`,
    details: [
      `ΔX=${Math.abs(cB.x - cA.x).toFixed(2)}  ΔY=${Math.abs(cB.y - cA.y).toFixed(2)}  ΔZ=${Math.abs(cB.z - cA.z).toFixed(2)} mm`,
    ],
  };
}

export interface FaceInspectState {
  active: boolean;
  faceA: AnalyzedFace | null;
  faceB: AnalyzedFace | null;
  relation: FacePairRelation | null;
  notice: string | null;
}

/**
 * 移动端 B-rep 点面测尺寸交互控制器：
 * 点击 STEP 实体表面，实时高亮面片并输出孔径 Ø / 半径 R / 深度 / 平面长宽 / 两面间距与孔心距。
 */
export class StepFaceInspector {
  private readonly sceneMgr: SceneManager;
  private readonly raycaster = new THREE.Raycaster();
  private readonly overlayGroup = new THREE.Group();
  private active = true;
  private downX = 0;
  private downY = 0;
  private faceA: AnalyzedFace | null = null;
  private faceB: AnalyzedFace | null = null;
  private highlightA: THREE.Object3D | null = null;
  private highlightB: THREE.Object3D | null = null;
  private faceCache = new Map<string, AnalyzedFace>();
  private onChange?: (state: FaceInspectState) => void;

  constructor(sceneMgr: SceneManager, onChange?: (state: FaceInspectState) => void) {
    this.sceneMgr = sceneMgr;
    this.onChange = onChange;
    this.sceneMgr.scene.add(this.overlayGroup);

    const dom = this.sceneMgr.getDomElement();
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointerup', this.onPointerUp);
  }

  public setActive(enabled: boolean): void {
    this.active = enabled;
    this.emit(null);
  }

  public clear(): void {
    this.faceA = null;
    this.faceB = null;
    this.clearHighlights();
    this.emit(null);
  }

  public resetModelCache(): void {
    this.faceCache.clear();
    this.clear();
  }

  private onPointerDown = (ev: PointerEvent): void => {
    this.downX = ev.clientX;
    this.downY = ev.clientY;
  };

  private onPointerUp = (ev: PointerEvent): void => {
    if (!this.active) return;
    if (Math.hypot(ev.clientX - this.downX, ev.clientY - this.downY) > 8) return;

    const dom = this.sceneMgr.getDomElement();
    const rect = dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((ev.clientX - rect.left) / rect.width) * 2 - 1,
      -((ev.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.sceneMgr.camera);
    const meshes = this.sceneMgr.getModelMeshes().filter((m) => m.visible);
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (hits.length === 0) return;

    const hit = hits[0];
    const mesh = hit.object as THREE.Mesh;
    const matIdx = hit.face?.materialIndex ?? 0;
    const groups = mesh.geometry.groups;

    if (!groups || groups.length === 0) {
      this.emit('当前模型无 B-rep 分面信息（如 STL 网格），请使用「点对点测距」量取尺寸。');
      return;
    }

    const group = groups[matIdx] ?? groups[0];
    const faceKey = `${mesh.uuid}::${group.start}_${group.count}`;
    let analyzed = this.faceCache.get(faceKey);
    if (!analyzed) {
      analyzed = this.analyzeMeshGroup(faceKey, mesh, group.start, group.count);
      this.faceCache.set(faceKey, analyzed);
    }

    // 同一面连续点击不重复覆盖 B
    if (!this.faceA || (this.faceA && this.faceB)) {
      this.faceA = analyzed;
      this.faceB = null;
      this.setHighlight('A', mesh, group.start, group.count, analyzed);
      this.clearHighlight('B');
    } else if (this.faceA.faceKey === analyzed.faceKey) {
      return;
    } else {
      this.faceB = analyzed;
      this.setHighlight('B', mesh, group.start, group.count, analyzed);
    }

    this.emit(null);
  };

  private analyzeMeshGroup(
    faceKey: string,
    mesh: THREE.Mesh,
    start: number,
    count: number,
  ): AnalyzedFace {
    mesh.updateMatrixWorld(true);
    const posAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const normAttr = mesh.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const indexAttr = mesh.geometry.getIndex();

    const triPositions = new Float32Array(count * 3);
    const triNormals = normAttr ? new Float32Array(count * 3) : undefined;
    const worldMat = mesh.matrixWorld;
    const normalMat = new THREE.Matrix3().getNormalMatrix(worldMat);
    const vTmp = new THREE.Vector3();
    const nTmp = new THREE.Vector3();

    for (let k = 0; k < count; k++) {
      const vertIdx = indexAttr ? indexAttr.getX(start + k) : start + k;
      vTmp.fromBufferAttribute(posAttr, vertIdx).applyMatrix4(worldMat);
      triPositions[k * 3] = vTmp.x;
      triPositions[k * 3 + 1] = vTmp.y;
      triPositions[k * 3 + 2] = vTmp.z;

      if (triNormals && normAttr) {
        nTmp.fromBufferAttribute(normAttr, vertIdx).applyMatrix3(normalMat).normalize();
        triNormals[k * 3] = nTmp.x;
        triNormals[k * 3 + 1] = nTmp.y;
        triNormals[k * 3 + 2] = nTmp.z;
      }
    }

    return analyzeFaceTriangles(faceKey, triPositions, triNormals);
  }

  private setHighlight(
    slot: 'A' | 'B',
    mesh: THREE.Mesh,
    start: number,
    count: number,
    analyzed: AnalyzedFace,
  ): void {
    this.clearHighlight(slot);
    const color = slot === 'A' ? 0x38bdf8 : 0xf59e0b;

    const posAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const indexAttr = mesh.geometry.getIndex();
    const subPos = new Float32Array(count * 3);
    const worldMat = mesh.matrixWorld;
    const vTmp = new THREE.Vector3();

    for (let k = 0; k < count; k++) {
      const vertIdx = indexAttr ? indexAttr.getX(start + k) : start + k;
      vTmp.fromBufferAttribute(posAttr, vertIdx).applyMatrix4(worldMat);
      subPos[k * 3] = vTmp.x;
      subPos[k * 3 + 1] = vTmp.y;
      subPos[k * 3 + 2] = vTmp.z;
    }

    const holder = new THREE.Group();
    const subGeo = new THREE.BufferGeometry();
    subGeo.setAttribute('position', new THREE.BufferAttribute(subPos, 3));
    const subMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const overlayMesh = new THREE.Mesh(subGeo, subMat);
    overlayMesh.raycast = () => {};
    holder.add(overlayMesh);

    // 若为圆柱面，额外绘制中心轴线便于观察同轴与孔心
    if (analyzed.kind === 'cylinder') {
      const ap = new THREE.Vector3(...analyzed.axisPoint);
      const ax = new THREE.Vector3(...analyzed.axis);
      const half = Math.max(analyzed.heightMm * 0.7, analyzed.diameterMm * 0.8, 8);
      const p1 = ap.clone().addScaledVector(ax, -half);
      const p2 = ap.clone().addScaledVector(ax, half);
      const lineGeo = new THREE.BufferGeometry().setFromPoints([p1, p2]);
      const lineMat = new THREE.LineBasicMaterial({ color, depthTest: false });
      const axisLine = new THREE.Line(lineGeo, lineMat);
      axisLine.renderOrder = 995;
      axisLine.raycast = () => {};
      holder.add(axisLine);
    }

    this.overlayGroup.add(holder);
    if (slot === 'A') this.highlightA = holder;
    else this.highlightB = holder;
  }

  private clearHighlight(slot: 'A' | 'B'): void {
    const target = slot === 'A' ? this.highlightA : this.highlightB;
    if (!target) return;
    this.overlayGroup.remove(target);
    target.traverse((obj) => {
      const m = obj as THREE.Mesh | THREE.Line;
      if (m.geometry) m.geometry.dispose();
      if (m.material) (m.material as THREE.Material).dispose();
    });
    if (slot === 'A') this.highlightA = null;
    else this.highlightB = null;
  }

  private clearHighlights(): void {
    this.clearHighlight('A');
    this.clearHighlight('B');
  }

  private emit(notice: string | null): void {
    const relation =
      this.faceA && this.faceB ? compareAnalyzedFaces(this.faceA, this.faceB) : null;
    this.onChange?.({
      active: this.active,
      faceA: this.faceA,
      faceB: this.faceB,
      relation,
      notice,
    });
  }
}
