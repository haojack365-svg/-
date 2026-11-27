import fs from 'node:fs/promises';
import path from 'node:path';
import { OcctDecodeEngine } from '../node_modules/@wintaru/part-viewer/dist/engine/OcctDecodeEngine.js';
import { analyzeFaceTriangles, compareAnalyzedFaces } from './.tmp/viewer/StepFaceInspector.js';

const stepPath = path.resolve('public/sample_demo.step');
const wasmPath = path.resolve('public/occt-import-js.wasm');

async function main() {
  const wasmBytes = new Uint8Array(await fs.readFile(wasmPath));
  const stepBytes = new Uint8Array(await fs.readFile(stepPath));

  const engine = new OcctDecodeEngine({ read: async () => wasmBytes.buffer });
  const decoded = await engine.transform(stepBytes);

  console.log('Decoded meshes:', decoded.meshes.length, 'diagnostics:', decoded.diagnostics);
  const mesh = decoded.meshes[0];
  console.log('Total B-rep faces in 431B_底座.step:', mesh.faces.length);

  const analyzed = [];
  for (let i = 0; i < mesh.faces.length; i++) {
    const f = mesh.faces[i];
    const triPos = new Float32Array(f.count * 3);
    const triNorm = new Float32Array(f.count * 3);
    for (let k = 0; k < f.count; k++) {
      const vi = mesh.indices[f.start + k];
      triPos[k * 3] = mesh.positions[vi * 3];
      triPos[k * 3 + 1] = mesh.positions[vi * 3 + 1];
      triPos[k * 3 + 2] = mesh.positions[vi * 3 + 2];
      triNorm[k * 3] = mesh.normals[vi * 3];
      triNorm[k * 3 + 1] = mesh.normals[vi * 3 + 1];
      triNorm[k * 3 + 2] = mesh.normals[vi * 3 + 2];
    }
    analyzed.push(analyzeFaceTriangles(`face_${i}`, triPos, triNorm));
  }

  const planes = analyzed.filter((x) => x.kind === 'plane');
  const cyls = analyzed.filter((x) => x.kind === 'cylinder');
  const free = analyzed.filter((x) => x.kind === 'freeform');
  console.log(`Classification -> planes: ${planes.length}, cylinders: ${cyls.length}, freeform: ${free.length}`);

  console.log('\n=== Cylinders (holes / bosses / fillets) ===');
  for (const c of cyls) {
    console.log(
      `${c.faceKey} | ${c.isConcave ? 'CONCAVE(孔/内弧)' : 'CONVEX(外柱/圆角)'} | Ø=${c.diameterMm} mm (R=${c.radiusMm}) | H=${c.heightMm} mm | sweep=${c.sweepDeg}°`,
    );
  }

  console.log('\n=== Sample Planes ===');
  for (const p of planes.slice(0, 8)) {
    console.log(
      `${p.faceKey} | size=${p.size2DMm[0]} x ${p.size2DMm[1]} mm | area=${p.areaMm2} mm² | n=[${p.normal.map((v) => v.toFixed(2)).join(',')}]`,
    );
  }

  // 验证平行平面距离（底板厚度 3.00 mm、总高 23.70 mm）
  const parallelDists = new Set();
  for (let i = 0; i < planes.length; i++) {
    for (let j = i + 1; j < planes.length; j++) {
      const rel = compareAnalyzedFaces(planes[i], planes[j]);
      if (rel.kind === 'parallel-planes') {
        parallelDists.add(rel.primaryValue);
      }
    }
  }
  console.log('\n=== Parallel Plane Distances Found ===');
  console.log(Array.from(parallelDists).sort().join(', '));

  // 验证完整圆孔之间的中心距
  const fullHoles = cyls.filter((c) => c.isConcave && c.sweepDeg >= 175);
  console.log(`\n=== Cylindrical Holes (${fullHoles.length}) Sample Pairwise Center Distances ===`);
  for (let i = 0; i < Math.min(4, fullHoles.length); i++) {
    for (let j = i + 1; j < Math.min(6, fullHoles.length); j++) {
      const rel = compareAnalyzedFaces(fullHoles[i], fullHoles[j]);
      console.log(`${fullHoles[i].faceKey} <-> ${fullHoles[j].faceKey}: ${rel.primaryLabel} = ${rel.primaryValue}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
