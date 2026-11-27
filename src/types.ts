import type * as THREE from 'three';

/** 三维包围盒（单位：mm） */
export interface BBoxMm {
  min: [number, number, number];
  max: [number, number, number];
  size: [number, number, number];
}

/** 零部件节点（用于装配体或实体显隐控制与聚焦定位） */
export interface ComponentNode {
  id: string;
  name: string;
  bboxMm: BBoxMm | null;
  objectIds: string[];
  visible: boolean;
}

/** 统一加载后的 CAD 模型结构 */
export interface LoadedCadModel {
  formatLabel: string;
  fileName: string;
  units: 'mm';
  boundingBoxMm: BBoxMm | null;
  components: ComponentNode[];
  diagnostics: string[];
  rootGroup: THREE.Group;
  hasBrepFaces: boolean;
}

/** 平面分析结果 */
export interface AnalyzedPlaneFace {
  kind: 'plane';
  faceKey: string;
  normal: [number, number, number];
  point: [number, number, number];
  areaMm2: number;
  size2DMm: [number, number];
  bboxMm: BBoxMm;
}

/** 圆柱/圆孔/圆角面分析结果 */
export interface AnalyzedCylinderFace {
  kind: 'cylinder';
  faceKey: string;
  axis: [number, number, number];
  axisPoint: [number, number, number];
  radiusMm: number;
  diameterMm: number;
  heightMm: number;
  sweepDeg: number;
  isConcave: boolean;
  areaMm2: number;
  bboxMm: BBoxMm;
}

/** 自由曲面分析结果 */
export interface AnalyzedFreeformFace {
  kind: 'freeform';
  faceKey: string;
  areaMm2: number;
  bboxMm: BBoxMm;
}

export type AnalyzedFace =
  | AnalyzedPlaneFace
  | AnalyzedCylinderFace
  | AnalyzedFreeformFace;

/** 双面几何关系（距离、壁厚、孔中心距、夹角） */
export interface FacePairRelation {
  kind:
    | 'parallel-planes'
    | 'angled-planes'
    | 'parallel-cylinders'
    | 'coaxial-cylinders'
    | 'cylinder-to-plane'
    | 'general';
  primaryLabel: string;
  primaryValue: string;
  details: string[];
}

export type DisplayMode = 'shaded-edges' | 'shaded' | 'wireframe' | 'xray';
export type StandardView = 'iso' | 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
