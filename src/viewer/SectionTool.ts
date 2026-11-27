import * as THREE from 'three';
import type { BBoxMm } from '../types';
import type { SceneManager } from './SceneManager';

export type SectionAxis = 'off' | 'x' | 'y' | 'z';

/**
 * 实时剖切工具：沿 X / Y / Z 轴按毫米坐标实时剖切模型内部结构。
 */
export class SectionTool {
  private readonly sceneMgr: SceneManager;
  private axis: SectionAxis = 'off';
  private flipped = false;
  private ratio = 0.5;
  private bbox: BBoxMm = { min: [-50, -50, -50], max: [50, 50, 50], size: [100, 100, 100] };

  constructor(sceneMgr: SceneManager) {
    this.sceneMgr = sceneMgr;
  }

  public setBBox(bbox: BBoxMm | null): void {
    if (bbox) {
      this.bbox = bbox;
    }
    this.apply();
  }

  public setAxis(axis: SectionAxis): void {
    this.axis = axis;
    this.apply();
  }

  public setRatio(ratio: number): void {
    this.ratio = Math.max(0, Math.min(1, ratio));
    this.apply();
  }

  public toggleFlip(): boolean {
    this.flipped = !this.flipped;
    this.apply();
    return this.flipped;
  }

  public getState(): { axis: SectionAxis; ratio: number; flipped: boolean; coordMm: number } {
    return {
      axis: this.axis,
      ratio: this.ratio,
      flipped: this.flipped,
      coordMm: this.getCurrentCoordMm(),
    };
  }

  public getCurrentCoordMm(): number {
    if (this.axis === 'off') return 0;
    const idx = this.axis === 'x' ? 0 : this.axis === 'y' ? 1 : 2;
    const min = this.bbox.min[idx];
    const max = this.bbox.max[idx];
    return min + (max - min) * this.ratio;
  }

  public apply(): void {
    if (this.axis === 'off') {
      this.sceneMgr.setClippingPlanes([]);
      return;
    }
    const sign = this.flipped ? 1 : -1;
    const normal =
      this.axis === 'x'
        ? new THREE.Vector3(sign, 0, 0)
        : this.axis === 'y'
          ? new THREE.Vector3(0, sign, 0)
          : new THREE.Vector3(0, 0, sign);
    const coord = this.getCurrentCoordMm();
    // 平面方程 dot(normal, p) + constant >= 0 保留
    const constant = this.flipped ? -coord : coord;
    this.sceneMgr.setClippingPlanes([new THREE.Plane(normal, constant)]);
  }
}
