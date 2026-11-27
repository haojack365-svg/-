import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { BBoxMm, DisplayMode, StandardView } from '../types';

/**
 * 移动端 Three.js 场景管理器：
 * 负责触控轨道控制（单指旋转、双指缩放平移）、CAD 光照、显示模式切换、标准视角与特征聚焦。
 */
export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly controls: OrbitControls;

  private readonly host: HTMLElement;
  private modelGroup: THREE.Group | null = null;
  private edgeLines: THREE.LineSegments[] = [];
  private gridHelper: THREE.GridHelper;
  private highlightBoxMesh: THREE.LineSegments | null = null;
  private modelBox = new THREE.Box3();
  private displayMode: DisplayMode = 'shaded-edges';
  private frameListeners: Array<() => void> = [];
  private rafId = 0;

  constructor(host: HTMLElement) {
    this.host = host;
    this.scene = new THREE.Scene();

    const width = Math.max(host.clientWidth, 1);
    const height = Math.max(host.clientHeight, 1);

    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 500000);
    this.camera.position.set(160, 130, 160);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    // 限制像素比上限为 2，兼顾手机清晰度与发热量
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.localClippingEnabled = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);

    // 工业风三点照明 + 环境半球光
    const hemi = new THREE.HemisphereLight(0xf8fafc, 0x334155, 1.1);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(180, 260, 200);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.7);
    fillLight.position.set(-200, -120, -160);
    this.scene.add(fillLight);

    // 底部参考网格（毫米制）
    this.gridHelper = new THREE.GridHelper(400, 20, 0x334155, 0x1e293b);
    this.gridHelper.visible = true;
    this.scene.add(this.gridHelper);

    // 手机端触控优化：单指旋转，双指缩放+平移
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.rotateSpeed = 0.85;
    this.controls.zoomSpeed = 1.1;
    this.controls.panSpeed = 0.85;
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };

    window.addEventListener('resize', this.handleResize);
    this.animate();
  }

  public onFrame(cb: () => void): void {
    this.frameListeners.push(cb);
  }

  public getDomElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  public getModelMeshes(): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    if (!this.modelGroup) return meshes;
    this.modelGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        meshes.push(obj as THREE.Mesh);
      }
    });
    return meshes;
  }

  /** 载入新模型并自动适配视角与参考网格尺寸 */
  public setModel(group: THREE.Group, displayMode: DisplayMode = this.displayMode): void {
    if (this.modelGroup) {
      this.scene.remove(this.modelGroup);
      this.disposeGroup(this.modelGroup);
    }
    this.clearHighlightBox();
    this.edgeLines = [];
    this.modelGroup = group;
    this.scene.add(group);

    // 为所有实体生成可切换的 CAD 棱边线框
    group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((m) => {
          m.userData.__origOpacity = m.opacity;
          m.userData.__origTransparent = m.transparent;
        });

        const edgesGeo = new THREE.EdgesGeometry(mesh.geometry, 28);
        const edgesMat = new THREE.LineBasicMaterial({
          color: 0x0f172a,
          transparent: true,
          opacity: 0.65,
        });
        const lines = new THREE.LineSegments(edgesGeo, edgesMat);
        lines.raycast = () => {}; // 避免线框干扰点击测距射线
        mesh.add(lines);
        this.edgeLines.push(lines);
      }
    });

    this.modelBox.setFromObject(group);
    this.updateGridToBox(this.modelBox);
    this.setDisplayMode(displayMode);
    this.fitToModel();
  }

  public setDisplayMode(mode: DisplayMode): void {
    this.displayMode = mode;
    if (!this.modelGroup) return;

    this.modelGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((m) => {
          const std = m as THREE.MeshStandardMaterial;
          if (mode === 'wireframe') {
            std.wireframe = true;
            std.transparent = false;
            std.opacity = 1;
            std.depthWrite = true;
          } else if (mode === 'xray') {
            std.wireframe = false;
            std.transparent = true;
            std.opacity = 0.34;
            std.depthWrite = false;
          } else {
            std.wireframe = false;
            const origTrans = Boolean(std.userData.__origTransparent);
            std.transparent = origTrans;
            std.opacity = typeof std.userData.__origOpacity === 'number' ? std.userData.__origOpacity : 1;
            std.depthWrite = !origTrans;
          }
          std.needsUpdate = true;
        });
      }
    });

    const showEdges = mode === 'shaded-edges' || mode === 'xray';
    for (const line of this.edgeLines) {
      line.visible = showEdges;
    }
  }

  public setGridVisible(visible: boolean): void {
    this.gridHelper.visible = visible;
  }

  /** 将剖切平面应用到模型所有材质 */
  public setClippingPlanes(planes: THREE.Plane[]): void {
    if (!this.modelGroup) return;
    this.modelGroup.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((m) => {
          m.clippingPlanes = planes;
          m.clipShadows = true;
          m.needsUpdate = true;
        });
      }
    });
    for (const line of this.edgeLines) {
      (line.material as THREE.Material).clippingPlanes = planes;
    }
  }

  /** 按模型或指定包围盒自动拉近居中 */
  public fitToModel(): void {
    if (this.modelBox.isEmpty()) return;
    this.fitCameraToBox(this.modelBox);
  }

  public focusBBoxMm(bbox: BBoxMm | null): void {
    if (!bbox) return;
    const box = new THREE.Box3(
      new THREE.Vector3(bbox.min[0], bbox.min[1], bbox.min[2]),
      new THREE.Vector3(bbox.max[0], bbox.max[1], bbox.max[2]),
    );
    this.highlightBBoxMm(bbox);
    this.fitCameraToBox(box, 2.2);
  }

  public highlightBBoxMm(bbox: BBoxMm | null): void {
    this.clearHighlightBox();
    if (!bbox) return;
    const min = new THREE.Vector3(bbox.min[0], bbox.min[1], bbox.min[2]);
    const max = new THREE.Vector3(bbox.max[0], bbox.max[1], bbox.max[2]);
    const size = new THREE.Vector3().subVectors(max, min);
    const center = new THREE.Vector3().addVectors(min, max).multiplyScalar(0.5);

    const boxGeo = new THREE.BoxGeometry(
      Math.max(size.x, 0.5),
      Math.max(size.y, 0.5),
      Math.max(size.z, 0.5),
    );
    const edges = new THREE.EdgesGeometry(boxGeo);
    const mat = new THREE.LineBasicMaterial({ color: 0x38bdf8 });
    this.highlightBoxMesh = new THREE.LineSegments(edges, mat);
    this.highlightBoxMesh.position.copy(center);
    this.highlightBoxMesh.raycast = () => {};
    boxGeo.dispose();
    this.scene.add(this.highlightBoxMesh);
  }

  public clearHighlightBox(): void {
    if (this.highlightBoxMesh) {
      this.scene.remove(this.highlightBoxMesh);
      this.highlightBoxMesh.geometry.dispose();
      (this.highlightBoxMesh.material as THREE.Material).dispose();
      this.highlightBoxMesh = null;
    }
  }

  public setStandardView(view: StandardView): void {
    if (this.modelBox.isEmpty()) return;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    this.modelBox.getCenter(center);
    this.modelBox.getSize(size);
    const dist = Math.max(size.length(), 10) * 1.45;

    const dirs: Record<StandardView, [number, number, number]> = {
      iso: [1, 0.85, 1],
      front: [0, 0, 1],
      back: [0, 0, -1],
      right: [1, 0, 0],
      left: [-1, 0, 0],
      top: [0, 1, 0.001],
      bottom: [0, -1, 0.001],
    };

    const d = new THREE.Vector3(...dirs[view]).normalize();
    this.camera.position.copy(center).addScaledVector(d, dist);
    this.controls.target.copy(center);
    this.controls.update();
  }

  private fitCameraToBox(box: THREE.Box3, paddingFactor = 1.55): void {
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);

    const maxDim = Math.max(size.x, size.y, size.z, 1);
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    const dist = (maxDim / (2 * Math.tan(fov / 2))) * paddingFactor;

    const dir = new THREE.Vector3(1, 0.8, 1).normalize();
    this.camera.position.copy(center).addScaledVector(dir, dist);
    this.camera.near = Math.max(dist / 2000, 0.05);
    this.camera.far = Math.max(dist * 60, 20000);
    this.camera.updateProjectionMatrix();

    this.controls.target.copy(center);
    this.controls.update();
  }

  private updateGridToBox(box: THREE.Box3): void {
    if (box.isEmpty()) return;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const span = Math.max(size.x, size.y, size.z, 40) * 2.5;
    const step = Math.pow(10, Math.floor(Math.log10(span / 10)));
    const gridSize = Math.ceil(span / step) * step;

    this.scene.remove(this.gridHelper);
    this.gridHelper.geometry.dispose();
    (this.gridHelper.material as THREE.Material).dispose();
    this.gridHelper = new THREE.GridHelper(gridSize, 20, 0x334155, 0x1e293b);
    this.gridHelper.position.set(center.x, box.min.y - 0.2, center.z);
    this.scene.add(this.gridHelper);
  }

  private handleResize = (): void => {
    const width = Math.max(this.host.clientWidth, 1);
    const height = Math.max(this.host.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    for (const cb of this.frameListeners) {
      cb();
    }
  };

  private disposeGroup(group: THREE.Group): void {
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((m) => m.dispose());
      }
    });
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
