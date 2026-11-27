import * as THREE from 'three';
import type { SceneManager } from './SceneManager';

export interface MeasureResult {
  distanceMm: number;
  dxMm: number;
  dyMm: number;
  dzMm: number;
  p1: [number, number, number];
  p2: [number, number, number];
}

/**
 * 移动端触控点对点测量工具：
 * 区分点击与旋转拖拽（位移 < 8px 才拾取），在模型表面选取两点并计算空间距离及 XYZ 分量。
 */
export class MeasureTool {
  private readonly sceneMgr: SceneManager;
  private readonly raycaster = new THREE.Raycaster();
  private readonly group = new THREE.Group();
  private active = false;
  private pointA: THREE.Vector3 | null = null;
  private pointB: THREE.Vector3 | null = null;
  private downX = 0;
  private downY = 0;
  private onUpdate?: (state: { active: boolean; step: 1 | 2 | 3; result: MeasureResult | null }) => void;

  constructor(
    sceneMgr: SceneManager,
    onUpdate?: (state: { active: boolean; step: 1 | 2 | 3; result: MeasureResult | null }) => void,
  ) {
    this.sceneMgr = sceneMgr;
    this.onUpdate = onUpdate;
    this.sceneMgr.scene.add(this.group);

    const dom = this.sceneMgr.getDomElement();
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointerup', this.onPointerUp);
  }

  public setActive(enabled: boolean): void {
    this.active = enabled;
    if (!enabled) {
      this.notify(null);
    } else {
      this.notify(this.buildResult());
    }
  }

  public isActive(): boolean {
    return this.active;
  }

  public clear(): void {
    this.pointA = null;
    this.pointB = null;
    this.clearVisuals();
    this.notify(null);
  }

  private onPointerDown = (ev: PointerEvent): void => {
    this.downX = ev.clientX;
    this.downY = ev.clientY;
  };

  private onPointerUp = (ev: PointerEvent): void => {
    if (!this.active) return;
    const distMoved = Math.hypot(ev.clientX - this.downX, ev.clientY - this.downY);
    // 超过 8 像素视为旋转或平移手势，不触发落点
    if (distMoved > 8) return;

    const hit = this.pickSurface(ev.clientX, ev.clientY);
    if (!hit) return;

    if (!this.pointA || (this.pointA && this.pointB)) {
      this.pointA = hit.clone();
      this.pointB = null;
    } else {
      this.pointB = hit.clone();
    }

    this.redrawVisuals();
    this.notify(this.buildResult());
  };

  private pickSurface(clientX: number, clientY: number): THREE.Vector3 | null {
    const dom = this.sceneMgr.getDomElement();
    const rect = dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.sceneMgr.camera);
    const meshes = this.sceneMgr.getModelMeshes().filter((m) => m.visible);
    const hits = this.raycaster.intersectObjects(meshes, false);
    return hits.length > 0 ? hits[0].point : null;
  }

  private createPin(pos: THREE.Vector3, colorHex: number): THREE.Mesh {
    // 根据相机距离自适应标记球半径
    const dist = this.sceneMgr.camera.position.distanceTo(pos);
    const radius = Math.max(dist * 0.012, 0.35);
    const geo = new THREE.SphereGeometry(radius, 16, 16);
    const mat = new THREE.MeshBasicMaterial({ color: colorHex, depthTest: false });
    const sphere = new THREE.Mesh(geo, mat);
    sphere.position.copy(pos);
    sphere.renderOrder = 999;
    return sphere;
  }

  private redrawVisuals(): void {
    this.clearVisuals();
    if (this.pointA) {
      this.group.add(this.createPin(this.pointA, 0x34d399));
    }
    if (this.pointB && this.pointA) {
      this.group.add(this.createPin(this.pointB, 0xf59e0b));
      const lineGeo = new THREE.BufferGeometry().setFromPoints([this.pointA, this.pointB]);
      const lineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, depthTest: false });
      const line = new THREE.Line(lineGeo, lineMat);
      line.renderOrder = 998;
      this.group.add(line);
    }
  }

  private clearVisuals(): void {
    while (this.group.children.length > 0) {
      const child = this.group.children[0] as THREE.Mesh | THREE.Line;
      this.group.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) (child.material as THREE.Material).dispose();
    }
  }

  private buildResult(): MeasureResult | null {
    if (!this.pointA || !this.pointB) return null;
    const dx = this.pointB.x - this.pointA.x;
    const dy = this.pointB.y - this.pointA.y;
    const dz = this.pointB.z - this.pointA.z;
    return {
      distanceMm: this.pointA.distanceTo(this.pointB),
      dxMm: Math.abs(dx),
      dyMm: Math.abs(dy),
      dzMm: Math.abs(dz),
      p1: [this.pointA.x, this.pointA.y, this.pointA.z],
      p2: [this.pointB.x, this.pointB.y, this.pointB.z],
    };
  }

  private notify(result: MeasureResult | null): void {
    const step: 1 | 2 | 3 = !this.pointA ? 1 : !this.pointB ? 2 : 3;
    this.onUpdate?.({ active: this.active, step, result });
  }
}
