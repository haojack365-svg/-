import type {
  AnalyzedFace,
  ComponentNode,
  DisplayMode,
  LoadedCadModel,
  StandardView,
} from '../types';
import type { BBoxRulerOverlay } from '../viewer/BBoxRulerOverlay';
import type { MeasureResult, MeasureTool } from '../viewer/MeasureTool';
import type { SceneManager } from '../viewer/SceneManager';
import type { SectionAxis, SectionTool } from '../viewer/SectionTool';
import type { FaceInspectState, StepFaceInspector } from '../viewer/StepFaceInspector';

export type TabKey = 'inspect' | 'measure' | 'section' | 'info';

function formatFaceSummary(face: AnalyzedFace): { title: string; mainVal: string; sub: string } {
  if (face.kind === 'cylinder') {
    const label = face.isConcave
      ? face.sweepDeg >= 175
        ? '圆柱孔'
        : '内圆弧/圆角'
      : face.sweepDeg >= 175
        ? '外圆柱'
        : '外圆角';
    return {
      title: `${label} · Ø${face.diameterMm.toFixed(2)} mm`,
      mainVal: `Ø${face.diameterMm.toFixed(2)} mm (R${face.radiusMm.toFixed(2)})`,
      sub: `柱高/深 ${face.heightMm.toFixed(2)} mm · 包角 ${face.sweepDeg.toFixed(0)}°`,
    };
  }
  if (face.kind === 'plane') {
    return {
      title: `平面 · ${face.size2DMm[0].toFixed(2)} × ${face.size2DMm[1].toFixed(2)} mm`,
      mainVal: `${face.size2DMm[0].toFixed(2)} × ${face.size2DMm[1].toFixed(2)} mm`,
      sub: `面积 ${face.areaMm2.toFixed(1)} mm²`,
    };
  }
  return {
    title: `曲面 · 面积 ${face.areaMm2.toFixed(1)} mm²`,
    mainVal: `包围 ${face.bboxMm.size[0].toFixed(1)}×${face.bboxMm.size[1].toFixed(1)}×${face.bboxMm.size[2].toFixed(1)} mm`,
    sub: `面积 ${face.areaMm2.toFixed(1)} mm²`,
  };
}

/**
 * 移动端 STEP 看图与尺寸交互控制器：
 * 管理点面测尺寸（默认激活）、点对点测距、实时剖切、总尺寸外框与零部件显隐。
 */
export class MobileUiController {
  private readonly sceneMgr: SceneManager;
  private readonly bboxRuler: BBoxRulerOverlay;
  private readonly faceInspector: StepFaceInspector;
  private readonly measureTool: MeasureTool;
  private readonly sectionTool: SectionTool;

  private model: LoadedCadModel | null = null;
  private activeTab: TabKey | null = null;
  private activeTool: 'inspect' | 'measure' = 'inspect';
  private displayMode: DisplayMode = 'shaded-edges';
  private gridVisible = true;
  private lastInspectState: FaceInspectState = {
    active: true,
    faceA: null,
    faceB: null,
    relation: null,
    notice: null,
  };
  private lastMeasureState: { active: boolean; step: 1 | 2 | 3; result: MeasureResult | null } = {
    active: false,
    step: 1,
    result: null,
  };

  private readonly docTitleEl = document.getElementById('docTitle')!;
  private readonly modeBadgeEl = document.getElementById('modeBadge')!;
  private readonly drawerEl = document.getElementById('bottomDrawer')!;
  private readonly drawerTitleEl = document.getElementById('drawerTitle')!;
  private readonly drawerBodyEl = document.getElementById('drawerBody')!;
  private readonly hudEl = document.getElementById('inspectHud')!;
  private readonly hudTitleEl = document.getElementById('inspectHudTitle')!;
  private readonly hudBodyEl = document.getElementById('inspectHudBody')!;
  private readonly toastEl = document.getElementById('toastMsg')!;
  private toastTimer = 0;

  constructor(
    sceneMgr: SceneManager,
    bboxRuler: BBoxRulerOverlay,
    faceInspector: StepFaceInspector,
    measureTool: MeasureTool,
    sectionTool: SectionTool,
  ) {
    this.sceneMgr = sceneMgr;
    this.bboxRuler = bboxRuler;
    this.faceInspector = faceInspector;
    this.measureTool = measureTool;
    this.sectionTool = sectionTool;
    this.bindChromeEvents();
  }

  private bindChromeEvents(): void {
    document.getElementById('btnFitView')?.addEventListener('click', () => {
      this.sceneMgr.clearHighlightBox();
      this.sceneMgr.fitToModel();
    });

    document.getElementById('btnCloseDrawer')?.addEventListener('click', () => {
      this.closeDrawer();
    });

    document.getElementById('btnClearInspectHud')?.addEventListener('click', () => {
      if (this.activeTool === 'measure') {
        this.measureTool.clear();
      } else {
        this.faceInspector.clear();
      }
    });

    document.querySelectorAll('#quickViews button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = (btn as HTMLElement).dataset.view as StandardView;
        this.sceneMgr.setStandardView(view);
      });
    });

    document.querySelectorAll('#bottomNav .nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = (btn as HTMLElement).dataset.tab as TabKey;
        if (this.activeTab === tab) {
          this.closeDrawer();
        } else {
          this.openTab(tab);
        }
      });
    });
  }

  public setModel(model: LoadedCadModel): void {
    this.model = model;
    this.docTitleEl.textContent = model.fileName;

    const sz = model.boundingBoxMm?.size;
    const dimSummary = sz
      ? `${sz[0].toFixed(1)} × ${sz[1].toFixed(1)} × ${sz[2].toFixed(1)} mm`
      : '已加载';

    this.modeBadgeEl.textContent = `${model.formatLabel} · ${dimSummary}`;
    this.modeBadgeEl.classList.toggle('fallback', !model.hasBrepFaces);

    this.sceneMgr.setModel(model.rootGroup, this.displayMode);
    this.bboxRuler.setBBox(model.boundingBoxMm);
    this.sectionTool.setBBox(model.boundingBoxMm);
    this.sectionTool.setAxis('off');
    this.faceInspector.resetModelCache();
    this.measureTool.clear();

    // 默认开启「点面测尺寸」；若无 B-rep 分面（如 STL）则自动切换点对点测距
    if (model.hasBrepFaces) {
      this.setToolMode('inspect');
    } else {
      this.setToolMode('measure');
    }

    if (this.activeTab) {
      this.renderActiveTab();
    }
  }

  private setToolMode(tool: 'inspect' | 'measure'): void {
    this.activeTool = tool;
    this.faceInspector.setActive(tool === 'inspect');
    this.measureTool.setActive(tool === 'measure');
    this.updateHud();
  }

  public onFaceInspectState(state: FaceInspectState): void {
    this.lastInspectState = state;
    if (state.notice) {
      this.showToast(state.notice);
    }
    this.updateHud();
    if (this.activeTab === 'inspect') {
      this.renderActiveTab();
    }
  }

  public onMeasureState(state: {
    active: boolean;
    step: 1 | 2 | 3;
    result: MeasureResult | null;
  }): void {
    this.lastMeasureState = state;
    this.updateHud();
    if (this.activeTab === 'measure') {
      this.renderActiveTab();
    }
  }

  private updateHud(): void {
    if (!this.model) {
      this.hudEl.classList.add('hidden');
      return;
    }

    if (this.activeTool === 'measure') {
      this.hudEl.classList.remove('hidden');
      const st = this.lastMeasureState;
      if (st.step === 1) {
        this.hudTitleEl.textContent = '点对点测距：请点击第 1 个点';
        this.hudBodyEl.textContent = '';
      } else if (st.step === 2) {
        this.hudTitleEl.textContent = '点对点测距：请点击第 2 个点';
        this.hudBodyEl.textContent = '';
      } else if (st.result) {
        const r = st.result;
        this.hudTitleEl.textContent = `直线距离 D = ${r.distanceMm.toFixed(2)} mm`;
        this.hudBodyEl.textContent = `ΔX=${r.dxMm.toFixed(2)}  ΔY=${r.dyMm.toFixed(2)}  ΔZ=${r.dzMm.toFixed(2)} mm`;
      }
      return;
    }

    // 点面测尺寸模式
    const st = this.lastInspectState;
    if (!st.faceA) {
      this.hudEl.classList.add('hidden');
      return;
    }
    this.hudEl.classList.remove('hidden');
    const sA = formatFaceSummary(st.faceA);
    if (!st.faceB) {
      this.hudTitleEl.textContent = `面A：${sA.title}`;
      this.hudBodyEl.textContent = `${sA.sub}（再点第2个面可测面间距/孔心距/夹角）`;
    } else if (st.relation) {
      const sB = formatFaceSummary(st.faceB);
      this.hudTitleEl.textContent = `${st.relation.primaryLabel}：${st.relation.primaryValue}`;
      this.hudBodyEl.innerHTML = `<div>面A：${sA.mainVal}</div><div>面B：${sB.mainVal}</div>`;
    }
  }

  public showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
    }, 3200);
  }

  public openTab(tab: TabKey): void {
    this.activeTab = tab;
    this.drawerEl.classList.remove('hidden');
    document.querySelectorAll('#bottomNav .nav-btn').forEach((btn) => {
      btn.classList.toggle('active', (btn as HTMLElement).dataset.tab === tab);
    });

    if (tab === 'inspect') {
      this.setToolMode('inspect');
    } else if (tab === 'measure') {
      this.setToolMode('measure');
    }
    this.renderActiveTab();
  }

  public closeDrawer(): void {
    this.activeTab = null;
    this.drawerEl.classList.add('hidden');
    document.querySelectorAll('#bottomNav .nav-btn').forEach((btn) => {
      btn.classList.toggle('active', (btn as HTMLElement).dataset.tab === this.activeTool);
    });
  }

  private renderActiveTab(): void {
    if (!this.activeTab) return;
    if (!this.model) {
      this.drawerTitleEl.textContent = '尚未加载模型';
      this.drawerBodyEl.innerHTML = `<div class="notice-box">请点击右上角「打开STEP」，选择 .step / .stp / .iges / .stl / .sldprt 文件。</div>`;
      return;
    }

    switch (this.activeTab) {
      case 'inspect':
        this.renderInspectTab(this.model);
        break;
      case 'measure':
        this.renderMeasureTab();
        break;
      case 'section':
        this.renderSectionTab();
        break;
      case 'info':
        this.renderInfoTab(this.model);
        break;
    }
  }

  private renderInspectTab(model: LoadedCadModel): void {
    this.drawerTitleEl.textContent = 'STEP 智能点面测尺寸';
    this.drawerBodyEl.innerHTML = '';

    const ctrlRow = document.createElement('div');
    ctrlRow.className = 'pill-btn-row';

    const rulerBtn = document.createElement('button');
    rulerBtn.className = `pill-btn ${this.bboxRuler.isVisible() ? 'active' : ''}`;
    rulerBtn.textContent = this.bboxRuler.isVisible() ? '总尺寸外框: 开' : '总尺寸外框: 关';
    rulerBtn.addEventListener('click', () => {
      this.bboxRuler.setVisible(!this.bboxRuler.isVisible());
      this.renderInspectTab(model);
    });

    const clearBtn = document.createElement('button');
    clearBtn.className = 'pill-btn';
    clearBtn.textContent = '清除选面';
    clearBtn.addEventListener('click', () => {
      this.faceInspector.clear();
    });

    ctrlRow.append(rulerBtn, clearBtn);
    this.drawerBodyEl.appendChild(ctrlRow);

    if (model.boundingBoxMm) {
      const sz = model.boundingBoxMm.size;
      const boxCard = document.createElement('div');
      boxCard.className = 'info-card';
      boxCard.innerHTML = `
        <div class="info-k">总体外接轮廓尺寸 (长 X × 宽 Y × 高 Z)</div>
        <div class="info-v">${sz[0].toFixed(2)} × ${sz[1].toFixed(2)} × ${sz[2].toFixed(2)} mm</div>
      `;
      this.drawerBodyEl.appendChild(boxCard);
    }

    if (!model.hasBrepFaces) {
      const notice = document.createElement('div');
      notice.className = 'notice-box';
      notice.textContent =
        '当前文件不含 B-rep 几何面信息（如 STL），无法直接识别圆孔直径，请切换到「点对点测距」标签页量取尺寸。';
      this.drawerBodyEl.appendChild(notice);
      return;
    }

    const st = this.lastInspectState;
    if (!st.faceA) {
      const tip = document.createElement('div');
      tip.className = 'notice-box';
      tip.style.borderColor = 'rgba(56,189,248,0.45)';
      tip.style.background = 'rgba(56,189,248,0.1)';
      tip.style.color = '#e0f2fe';
      tip.innerHTML =
        '<strong>点选任意表面即可读取精确尺寸：</strong><br/>• 点圆孔/圆柱 → 自动识别直径 Ø、半径 R、柱高/孔深<br/>• 点平面 → 识别长宽与面积；点第 2 个面 → 自动算壁厚/面间距/两孔中心距/夹角';
      this.drawerBodyEl.appendChild(tip);
      return;
    }

    if (st.relation) {
      const relCard = document.createElement('div');
      relCard.className = 'info-card relation';
      relCard.innerHTML = `
        <div class="info-k">${st.relation.primaryLabel}</div>
        <div class="info-v" style="color:var(--success)">${st.relation.primaryValue}</div>
        <div class="item-sub" style="margin-top:4px">${st.relation.details.join('<br/>')}</div>
      `;
      this.drawerBodyEl.appendChild(relCard);
    }

    const sA = formatFaceSummary(st.faceA);
    const cardA = document.createElement('div');
    cardA.className = 'info-card face-a';
    cardA.innerHTML = `
      <div class="info-k">面 A（青色高亮）</div>
      <div class="info-v">${sA.mainVal}</div>
      <div class="item-sub">${sA.sub}</div>
    `;
    this.drawerBodyEl.appendChild(cardA);

    if (st.faceB) {
      const sB = formatFaceSummary(st.faceB);
      const cardB = document.createElement('div');
      cardB.className = 'info-card face-b';
      cardB.innerHTML = `
        <div class="info-k">面 B（橙色高亮）</div>
        <div class="info-v">${sB.mainVal}</div>
        <div class="item-sub">${sB.sub}</div>
      `;
      this.drawerBodyEl.appendChild(cardB);
    }
  }

  private renderMeasureTab(): void {
    this.drawerTitleEl.textContent = '三维点对点自由测距';
    this.drawerBodyEl.innerHTML = `
      <div class="notice-box" style="border-color: rgba(56,189,248,0.45); background: rgba(56,189,248,0.1); color: #e0f2fe;">
        <strong>操作说明：</strong><br/>
        • 单指旋转模型、双指缩放平移寻找任意待测棱边或表面<br/>
        • 轻点第 1 个点（绿球），再轻点第 2 个点（橙球）即可实时显示空间直线距离 D 与 ΔX/ΔY/ΔZ 分量。
      </div>
      <div class="pill-btn-row">
        <button class="pill-btn" id="drawerClearMeasure">清除当前测点</button>
        <button class="pill-btn" id="drawerBackInspect">切回点面测尺寸</button>
      </div>
    `;
    document.getElementById('drawerClearMeasure')?.addEventListener('click', () => {
      this.measureTool.clear();
    });
    document.getElementById('drawerBackInspect')?.addEventListener('click', () => {
      this.openTab('inspect');
    });
  }

  private renderSectionTab(): void {
    this.drawerTitleEl.textContent = '三维实时剖切';
    const st = this.sectionTool.getState();
    this.drawerBodyEl.innerHTML = '';

    const axisRow = document.createElement('div');
    axisRow.className = 'pill-btn-row';
    const axes: Array<{ key: SectionAxis; label: string }> = [
      { key: 'off', label: '关闭剖切' },
      { key: 'x', label: 'X 轴剖面' },
      { key: 'y', label: 'Y 轴剖面' },
      { key: 'z', label: 'Z 轴剖面' },
    ];
    for (const a of axes) {
      const btn = document.createElement('button');
      btn.className = `pill-btn ${st.axis === a.key ? 'active' : ''}`;
      btn.textContent = a.label;
      btn.addEventListener('click', () => {
        this.sectionTool.setAxis(a.key);
        this.renderSectionTab();
      });
      axisRow.appendChild(btn);
    }
    this.drawerBodyEl.appendChild(axisRow);

    if (st.axis !== 'off') {
      const sliderWrap = document.createElement('div');
      sliderWrap.className = 'slider-row';
      const label = document.createElement('span');
      label.style.fontSize = '12px';
      label.style.minWidth = '88px';
      label.textContent = `${st.axis.toUpperCase()} = ${st.coordMm.toFixed(1)} mm`;

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.min = '0';
      slider.max = '100';
      slider.value = String(Math.round(st.ratio * 100));
      slider.addEventListener('input', () => {
        this.sectionTool.setRatio(Number(slider.value) / 100);
        label.textContent = `${st.axis.toUpperCase()} = ${this.sectionTool.getCurrentCoordMm().toFixed(1)} mm`;
      });

      const flipBtn = document.createElement('button');
      flipBtn.className = `pill-btn ${st.flipped ? 'active' : ''}`;
      flipBtn.textContent = '反转方向';
      flipBtn.addEventListener('click', () => {
        this.sectionTool.toggleFlip();
        this.renderSectionTab();
      });

      sliderWrap.append(label, slider, flipBtn);
      this.drawerBodyEl.appendChild(sliderWrap);
    }
  }

  private renderInfoTab(model: LoadedCadModel): void {
    this.drawerTitleEl.textContent = '零部件显隐与显示设置';
    this.drawerBodyEl.innerHTML = '';

    const modeRow = document.createElement('div');
    modeRow.className = 'pill-btn-row';
    const modes: Array<{ key: DisplayMode; label: string }> = [
      { key: 'shaded-edges', label: '着色+边线' },
      { key: 'shaded', label: '纯着色' },
      { key: 'xray', label: '半透明X光' },
      { key: 'wireframe', label: '线框' },
    ];
    for (const m of modes) {
      const btn = document.createElement('button');
      btn.className = `pill-btn ${this.displayMode === m.key ? 'active' : ''}`;
      btn.textContent = m.label;
      btn.addEventListener('click', () => {
        this.displayMode = m.key;
        this.sceneMgr.setDisplayMode(m.key);
        this.renderInfoTab(model);
      });
      modeRow.appendChild(btn);
    }

    const gridBtn = document.createElement('button');
    gridBtn.className = `pill-btn ${this.gridVisible ? 'active' : ''}`;
    gridBtn.textContent = this.gridVisible ? '底网格: 开' : '底网格: 关';
    gridBtn.addEventListener('click', () => {
      this.gridVisible = !this.gridVisible;
      this.sceneMgr.setGridVisible(this.gridVisible);
      this.renderInfoTab(model);
    });
    modeRow.appendChild(gridBtn);
    this.drawerBodyEl.appendChild(modeRow);

    const grid = document.createElement('div');
    grid.className = 'info-grid';
    const sz = model.boundingBoxMm?.size;
    const cards: Array<[string, string]> = [
      ['文件名', model.fileName],
      ['格式', model.formatLabel],
      ['外接长宽高', sz ? `${sz[0].toFixed(2)} × ${sz[1].toFixed(2)} × ${sz[2].toFixed(2)} mm` : '未知'],
      ['实体/零件数', String(model.components.length)],
    ];
    for (const [k, v] of cards) {
      const card = document.createElement('div');
      card.className = 'info-card';
      card.style.marginBottom = '0';
      card.innerHTML = `<div class="info-k">${k}</div><div class="info-v" style="font-size:13px">${v}</div>`;
      grid.appendChild(card);
    }
    this.drawerBodyEl.appendChild(grid);

    if (model.components.length > 0) {
      const sub = document.createElement('div');
      sub.className = 'item-sub';
      sub.style.margin = '6px 0';
      sub.textContent = `实体 / 装配体零件显隐 (${model.components.length})`;
      this.drawerBodyEl.appendChild(sub);

      for (const comp of model.components) {
        this.drawerBodyEl.appendChild(this.createComponentItem(comp, model));
      }
    }

    if (model.diagnostics.length > 0) {
      const diagBox = document.createElement('div');
      diagBox.className = 'notice-box';
      diagBox.textContent = `解析提示：${model.diagnostics.join('；')}`;
      this.drawerBodyEl.appendChild(diagBox);
    }
  }

  private createComponentItem(comp: ComponentNode, model: LoadedCadModel): HTMLElement {
    const row = document.createElement('div');
    row.className = 'list-item';

    const main = document.createElement('div');
    main.className = 'item-main';
    const sz = comp.bboxMm?.size;
    main.innerHTML = `
      <div class="item-title">${comp.name}</div>
      <div class="item-sub">${sz ? `${sz[0].toFixed(1)} × ${sz[1].toFixed(1)} × ${sz[2].toFixed(1)} mm` : '点击定位'}</div>
    `;

    const toggle = document.createElement('button');
    toggle.className = 'mini-btn';
    toggle.style.marginTop = '0';
    toggle.textContent = comp.visible ? '显示中' : '隐藏中';
    toggle.addEventListener('click', (ev) => {
      ev.stopPropagation();
      comp.visible = !comp.visible;
      const idSet = new Set(comp.objectIds);
      model.rootGroup.traverse((obj) => {
        if (idSet.has(obj.uuid)) obj.visible = comp.visible;
      });
      this.renderInfoTab(model);
    });

    row.append(main, toggle);
    row.addEventListener('click', () => {
      if (comp.bboxMm) this.sceneMgr.focusBBoxMm(comp.bboxMm);
    });
    return row;
  }
}
