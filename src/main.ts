import './style.css';
import { consumeAndroidPendingFile, listenAndroidOpenFile } from './android/intentBridge';
import { loadCadBuffer } from './loaders/cadLoader';
import { MobileUiController } from './ui/mobileUi';
import { BBoxRulerOverlay } from './viewer/BBoxRulerOverlay';
import { MeasureTool } from './viewer/MeasureTool';
import { SceneManager } from './viewer/SceneManager';
import { SectionTool } from './viewer/SectionTool';
import { StepFaceInspector } from './viewer/StepFaceInspector';

const canvasHost = document.getElementById('canvasHost')!;
const bboxLayer = document.getElementById('bboxOverlayLayer')!;
const loadingOverlay = document.getElementById('loadingOverlay')!;
const loadingText = document.getElementById('loadingText')!;
const fileInput = document.getElementById('fileInput') as HTMLInputElement;
const btnOpenFile = document.getElementById('btnOpenFile')!;

const sceneMgr = new SceneManager(canvasHost);
const bboxRuler = new BBoxRulerOverlay(bboxLayer, sceneMgr);
let ui!: MobileUiController;

const faceInspector = new StepFaceInspector(sceneMgr, (state) => {
  ui.onFaceInspectState(state);
});

const measureTool = new MeasureTool(sceneMgr, (state) => {
  ui.onMeasureState(state);
});

const sectionTool = new SectionTool(sceneMgr);
ui = new MobileUiController(sceneMgr, bboxRuler, faceInspector, measureTool, sectionTool);

// 每帧同步外接总尺寸标尺的三维投影坐标
sceneMgr.onFrame(() => {
  bboxRuler.updatePositions();
});

function setLoading(visible: boolean, text = '正在解析 STEP 模型...'): void {
  loadingText.textContent = text;
  loadingOverlay.classList.toggle('hidden', !visible);
}

async function openModelBuffer(buffer: ArrayBuffer, fileName: string): Promise<void> {
  setLoading(true, `正在加载 ${fileName}...`);
  try {
    const model = await loadCadBuffer(buffer, fileName);
    ui.setModel(model);
    if (model.hasBrepFaces) {
      ui.showToast(`已加载 ${model.fileName}：点击模型任意孔/面即可读尺寸`);
    } else {
      ui.showToast(`已加载 ${model.fileName}：可使用「点对点测距」量尺寸`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ui.showToast(`加载失败: ${msg}`);
    console.error('[STEP看图] 模型加载失败:', err);
  } finally {
    setLoading(false);
  }
}

btnOpenFile.addEventListener('click', () => {
  fileInput.value = '';
  fileInput.click();
});

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  const buf = await file.arrayBuffer();
  await openModelBuffer(buf, file.name);
});

canvasHost.addEventListener('dragover', (ev) => {
  ev.preventDefault();
});
canvasHost.addEventListener('drop', async (ev) => {
  ev.preventDefault();
  const file = ev.dataTransfer?.files?.[0];
  if (!file) return;
  const buf = await file.arrayBuffer();
  await openModelBuffer(buf, file.name);
});

// 初始化启动：优先读取安卓 Intent 传入文件，否则载入内置 STEP 示例
async function bootstrap(): Promise<void> {
  listenAndroidOpenFile((incoming) => {
    void openModelBuffer(incoming.buffer, incoming.fileName);
  });

  const pending = consumeAndroidPendingFile();
  if (pending) {
    await openModelBuffer(pending.buffer, pending.fileName);
    return;
  }

  try {
    setLoading(true, '正在载入示例 STEP 零件...');
    const resp = await fetch('./sample_demo.step');
    if (resp.ok) {
      const buf = await resp.arrayBuffer();
      await openModelBuffer(buf, '431B_底座.step');
    } else {
      setLoading(false);
    }
  } catch {
    setLoading(false);
  }
}

void bootstrap();
