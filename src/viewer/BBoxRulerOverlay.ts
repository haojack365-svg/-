import * as THREE from 'three';
import type { BBoxMm } from '../types';
import type { SceneManager } from './SceneManager';

interface RulerAnchor {
  el: HTMLDivElement;
  pos: THREE.Vector3;
}

/**
 * 三维外接轮廓总尺寸标尺层：
 * 自动在模型外框标出 长 X / 宽 Y / 高 Z (mm)，打开模型即可直观读取整体尺寸。
 */
export class BBoxRulerOverlay {
  private readonly layer: HTMLElement;
  private readonly sceneMgr: SceneManager;
  private boxFrame: THREE.LineSegments | null = null;
  private anchors: RulerAnchor[] = [];
  private visible = true;

  constructor(layer: HTMLElement, sceneMgr: SceneManager) {
    this.layer = layer;
    this.sceneMgr = sceneMgr;
  }

  public setVisible(show: boolean): void {
    this.visible = show;
    if (this.boxFrame) this.boxFrame.visible = show;
    this.layer.classList.toggle('hidden', !show);
    this.updatePositions();
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public setBBox(bbox: BBoxMm | null): void {
    this.clear();
    if (!bbox) return;

    const min = new THREE.Vector3(...bbox.min);
    const max = new THREE.Vector3(...bbox.max);
    const size = new THREE.Vector3().subVectors(max, min);
    const center = new THREE.Vector3().addVectors(min, max).multiplyScalar(0.5);

    const boxGeo = new THREE.BoxGeometry(
      Math.max(size.x, 0.2),
      Math.max(size.y, 0.2),
      Math.max(size.z, 0.2),
    );
    const edges = new THREE.EdgesGeometry(boxGeo);
    const mat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.36,
    });
    this.boxFrame = new THREE.LineSegments(edges, mat);
    this.boxFrame.position.copy(center);
    this.boxFrame.raycast = () => {};
    this.boxFrame.visible = this.visible;
    boxGeo.dispose();
    this.sceneMgr.scene.add(this.boxFrame);

    const specs: Array<{ label: string; pos: THREE.Vector3 }> = [
      {
        label: `X ${bbox.size[0].toFixed(2)} mm`,
        pos: new THREE.Vector3(center.x, min.y, max.z),
      },
      {
        label: `Y ${bbox.size[1].toFixed(2)} mm`,
        pos: new THREE.Vector3(max.x, center.y, max.z),
      },
      {
        label: `Z ${bbox.size[2].toFixed(2)} mm`,
        pos: new THREE.Vector3(max.x, min.y, center.z),
      },
    ];

    for (const s of specs) {
      const el = document.createElement('div');
      el.className = 'bbox-pill';
      el.textContent = s.label;
      this.layer.appendChild(el);
      this.anchors.push({ el, pos: s.pos });
    }
    this.updatePositions();
  }

  public updatePositions(): void {
    if (!this.visible || this.anchors.length === 0) return;
    const width = this.layer.clientWidth;
    const height = this.layer.clientHeight;
    if (width <= 0 || height <= 0) return;

    const proj = new THREE.Vector3();
    for (const a of this.anchors) {
      proj.copy(a.pos).project(this.sceneMgr.camera);
      if (proj.z < -1 || proj.z > 1) {
        a.el.style.display = 'none';
        continue;
      }
      const x = (proj.x * 0.5 + 0.5) * width;
      const y = (-proj.y * 0.5 + 0.5) * height;
      a.el.style.display = 'block';
      a.el.style.left = `${x.toFixed(1)}px`;
      a.el.style.top = `${y.toFixed(1)}px`;
    }
  }

  public clear(): void {
    if (this.boxFrame) {
      this.sceneMgr.scene.remove(this.boxFrame);
      this.boxFrame.geometry.dispose();
      (this.boxFrame.material as THREE.Material).dispose();
      this.boxFrame = null;
    }
    this.layer.innerHTML = '';
    this.anchors = [];
  }
}
