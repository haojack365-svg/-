import { ModelLoader, type SceneNode } from '@wintaru/part-viewer';
import { toThree } from '@wintaru/part-viewer/three';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import type { BBoxMm, ComponentNode, LoadedCadModel } from '../types';

let sharedLoader: ModelLoader | null = null;

function getPartViewerLoader(): ModelLoader {
  if (!sharedLoader) {
    // Worker 位于 /assets/ 子目录，必须解析为绝对 URL 才能正确加载根目录的 .wasm
    const wasmUrl = new URL('./occt-import-js.wasm', window.location.href).href;
    sharedLoader = new ModelLoader(undefined, undefined, wasmUrl);
  }
  return sharedLoader;
}

function box3ToBBoxMm(box: THREE.Box3): BBoxMm | null {
  if (box.isEmpty()) return null;
  const size = new THREE.Vector3();
  box.getSize(size);
  return {
    min: [Number(box.min.x.toFixed(3)), Number(box.min.y.toFixed(3)), Number(box.min.z.toFixed(3))],
    max: [Number(box.max.x.toFixed(3)), Number(box.max.y.toFixed(3)), Number(box.max.z.toFixed(3))],
    size: [Number(size.x.toFixed(3)), Number(size.y.toFixed(3)), Number(size.z.toFixed(3))],
  };
}

function collectComponents(group: THREE.Group, treeNodes: readonly SceneNode[]): {
  components: ComponentNode[];
  hasBrepFaces: boolean;
} {
  const components: ComponentNode[] = [];
  let hasBrepFaces = false;
  group.updateMatrixWorld(true);

  let idx = 0;
  group.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      idx += 1;
      if (mesh.geometry.groups && mesh.geometry.groups.length > 0) {
        hasBrepFaces = true;
      }
      const box = new THREE.Box3().setFromObject(mesh);
      components.push({
        id: `node_${idx}`,
        name: mesh.name || treeNodes[idx - 1]?.name || `实体/零件 ${idx}`,
        bboxMm: box3ToBBoxMm(box),
        objectIds: [mesh.uuid],
        visible: true,
      });
    }
  });
  return { components, hasBrepFaces };
}

/**
 * 移动端 CAD 模型离线解析器：
 * 主力支持 SolidWorks 导出的 .STEP / .STP（基于 OCCT WASM 保留完整 B-rep 平面/圆柱面信息），
 * 同时兼容 .IGES / .STL / .SLDPRT / .SLDASM / .DXF。
 */
export async function loadCadBuffer(buffer: ArrayBuffer, fileName: string): Promise<LoadedCadModel> {
  const lower = fileName.toLowerCase();
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.')) : '';

  if (ext === '.stl') {
    const stlLoader = new STLLoader();
    const geometry = stlLoader.parse(buffer);
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.25,
      roughness: 0.45,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = fileName;
    const rootGroup = new THREE.Group();
    rootGroup.name = fileName;
    rootGroup.add(mesh);

    const bboxMm = box3ToBBoxMm(new THREE.Box3().setFromObject(rootGroup));
    return {
      formatLabel: 'STL 三维网格',
      fileName,
      units: 'mm',
      boundingBoxMm: bboxMm,
      components: [
        {
          id: 'stl_1',
          name: fileName,
          bboxMm,
          objectIds: [mesh.uuid],
          visible: true,
        },
      ],
      diagnostics: ['STL 为纯三角网格（无 B-rep 圆柱/平面分组），请使用「点对点测距」工具测量尺寸。'],
      rootGroup,
      hasBrepFaces: false,
    };
  }

  const loader = getPartViewerLoader();
  const decoded = await loader.load(buffer);
  const rootGroup = toThree(decoded);
  rootGroup.name = fileName;

  if (decoded.meshes.length === 0) {
    const reason =
      decoded.diagnostics.map((d) => d.message).join('；') ||
      '未能从该文件中提取出可渲染的三维实体';
    throw new Error(reason);
  }

  const bboxMm = box3ToBBoxMm(new THREE.Box3().setFromObject(rootGroup));
  const { components, hasBrepFaces } = collectComponents(rootGroup, decoded.tree);

  const formatLabel =
    ext === '.step' || ext === '.stp'
      ? 'STEP 三维实体'
      : ext === '.iges' || ext === '.igs'
        ? 'IGES 三维实体'
        : ext === '.sldprt'
          ? '原生 .SLDPRT 网格'
          : ext === '.sldasm'
            ? '原生 .SLDASM 网格'
            : ext === '.dxf'
              ? 'DXF 图纸'
              : 'CAD 三维模型';

  const diagnostics = decoded.diagnostics.map((d) => d.message);
  if (!hasBrepFaces) {
    diagnostics.push('该格式未携带 B-rep 精确分面，建议使用「点对点测距」或导出为 .STEP 格式后打开。');
  }

  return {
    formatLabel,
    fileName,
    units: 'mm',
    boundingBoxMm: bboxMm,
    components,
    diagnostics,
    rootGroup,
    hasBrepFaces,
  };
}
