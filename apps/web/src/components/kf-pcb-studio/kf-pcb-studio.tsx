import type {
  HardwarePlanResult,
  PcbAutoRouteEngine,
  PcbConfig,
  PcbControllerPlacement,
  PcbEdgeCutShape,
  PcbFinish,
  PcbPlacementOverride,
  PcbSilkscreenColor,
  PcbSolderMaskColor,
} from '@keyforge/core-model';
import {
  applyRoutingToDesign,
  buildPcbDesign,
  generateKicadPcb,
  generateKicadPro,
  generateKicadSch,
  importSpecctraSes,
  type KiCadValidationReport,
  type PcbComponentMetadata,
  type PcbCopperLayer,
  type PcbDesign,
  type PcbDrcReport,
  type PcbDrcViolation,
  type PcbPad,
  type PcbTrack,
  type PcbVia,
  type RoutingResult,
  routePcbDesign,
  runPcbDrc,
  validateKicadProjectFiles,
} from '@keyforge/pcb-engine';
import { getPlatformBridge } from '@keyforge/platform';
import { Component, Element, Host, h, State } from '@stencil/core';
import { state as appState, refreshLocalTools } from '../../global/app-store';
import {
  clearPcbPlacementOverrides,
  projectState,
  resetPcbConfig,
  setPcbPlacementOverride,
  updatePcbConfig,
  updatePcbRoutingRules,
} from '../../global/project-store';
import { runPcbAutorouterWorker } from '../../workers/pcb-router.worker';
import {
  exportPcbProjectZip,
  exportPcbSingleFile,
  type PcbExportFileKind,
} from './pcb-export-helpers';
import {
  DEFAULT_PCB_LAYER_VISIBILITY,
  formatComponentHudText,
  getKeyModules,
  getModuleBlockColor,
  getSilkscreenStroke,
  getSolderMaskFill,
  outlineToSvgPath,
  PCB_AUTOROUTE_ENGINE_OPTIONS,
  PCB_CONTROLLER_PLACEMENT_OPTIONS,
  PCB_EDGE_SHAPE_OPTIONS,
  PCB_FINISH_OPTIONS,
  PCB_INSPECTOR_TABS,
  PCB_LAYER_DEFS,
  PCB_MASK_COLORS,
  PCB_SILKSCREEN_OPTIONS,
  PCB_THICKNESS_PRESETS,
  PCB_USB_SIDE_OPTIONS,
  type PcbInspectorTabId,
  type PcbLayerToggleId,
  type PcbLayerVisibility,
  polygonToSvgPath,
  readSelectValue,
  readToggleChecked,
  toPlainProjectForPcb,
} from './pcb-studio-helpers';

const BASE_PX_PER_MM = 3.2;
const MIN_PCB_ZOOM = 0.25;
const MAX_PCB_ZOOM = 14;

function clampPcbZoom(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.round(Math.min(MAX_PCB_ZOOM, Math.max(MIN_PCB_ZOOM, value)) * 100) / 100;
}

interface StatusBanner {
  kind: 'success' | 'error' | 'info';
  text: string;
}

@Component({
  tag: 'kf-pcb-studio',
  styleUrl: 'kf-pcb-studio.scss',
  shadow: false,
})
export class KfPcbStudio {
  @Element() hostEl!: HTMLElement;

  @State() private activeTab: PcbInspectorTabId = 'board';
  @State() private layers: PcbLayerVisibility = { ...DEFAULT_PCB_LAYER_VISIBILITY };
  @State() private flipBottomView = false;
  @State() private showGrid = true;
  @State() private showDimensions = true;
  @State() private showSolderMask = true;
  @State() private showDrcDrawer = false;
  @State() private selectedComponentRef: string | null = null;
  @State() private hoveredComponentRef: string | null = null;
  @State() private hoveredNetName: string | null = null;
  @State() private placementTargetRef = 'U1';
  @State() private focusedDrcIndex: number | null = null;

  @State() private isRouting = false;
  @State() private routerGridStepMm: 0.5 | 1.0 = 0.5;
  @State() private routerRouteGround = false;
  @State() private routingResult: RoutingResult | null = null;
  @State() private routingDesignKey = '';
  @State() private statusBanner: StatusBanner | null = null;

  @State() private zoom = 1;
  @State() private panX = 24;
  @State() private panY = 24;
  @State() private isPanning = false;

  private viewportEl?: HTMLDivElement;
  private svgEl?: SVGSVGElement;
  private resizeObserver?: ResizeObserver;
  private fitRafId?: number;
  private statusTimer?: ReturnType<typeof setTimeout>;
  private hasUserViewportInteraction = false;
  private lastAutoFitKey = '';
  private latestBoardBounds: PcbDesign['outline']['bounds'] | null = null;
  private latestBoardWidthMm = 100;
  private latestBoardHeightMm = 60;

  private routingRunId = 0;
  private projectRevision = 0;

  // Memoized design & validation caches so hover/pan/zoom/layer toggles never recompute buildPcbDesign
  private cachedProjectRef: unknown = null;
  private cachedPlainProject: ReturnType<typeof toPlainProjectForPcb> | null = null;
  private cachedBaseDesign: PcbDesign | null = null;
  private cachedDesignKey = '';
  private cachedEffectiveKey = '';
  private cachedEffectiveDesign: PcbDesign | null = null;
  private cachedEffectiveDrc: PcbDrcReport | null = null;
  private cachedValidation: KiCadValidationReport | null = null;

  private panSession: {
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
    moved: boolean;
  } | null = null;

  componentDidLoad(): void {
    const scheduleAutoFit = (): void => {
      if (this.hasUserViewportInteraction) {
        return;
      }
      if (this.fitRafId !== undefined) {
        cancelAnimationFrame(this.fitRafId);
      }
      this.fitRafId = requestAnimationFrame(() => {
        this.fitRafId = undefined;
        if (
          !this.hasUserViewportInteraction &&
          this.viewportEl &&
          this.viewportEl.clientWidth > 60 &&
          this.viewportEl.clientHeight > 60 &&
          this.latestBoardBounds
        ) {
          this.fitBoardToViewport(
            this.latestBoardBounds,
            this.latestBoardWidthMm,
            this.latestBoardHeightMm,
          );
        }
      });
    };

    this.resizeObserver = new ResizeObserver(scheduleAutoFit);
    if (this.viewportEl) {
      this.resizeObserver.observe(this.viewportEl);
    }
    scheduleAutoFit();
  }

  componentDidUpdate(): void {
    const ranges = this.hostEl.querySelectorAll('ds-range');
    for (const rangeEl of Array.from(ranges)) {
      const refreshable = rangeEl as HTMLDsRangeElement;
      if (typeof refreshable.refresh === 'function') {
        void refreshable.refresh();
      }
    }

    if (
      !this.hasUserViewportInteraction &&
      this.latestBoardBounds &&
      this.viewportEl &&
      this.viewportEl.clientWidth > 60 &&
      this.viewportEl.clientHeight > 60
    ) {
      const key = `${this.latestBoardWidthMm.toFixed(2)}:${this.latestBoardHeightMm.toFixed(2)}`;
      if (key !== this.lastAutoFitKey) {
        this.lastAutoFitKey = key;
        this.fitBoardToViewport(
          this.latestBoardBounds,
          this.latestBoardWidthMm,
          this.latestBoardHeightMm,
        );
      }
    }
  }

  disconnectedCallback(): void {
    this.routingRunId += 1;
    if (this.fitRafId !== undefined) {
      cancelAnimationFrame(this.fitRafId);
      this.fitRafId = undefined;
    }
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
      this.statusTimer = undefined;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
  }

  private getMemoizedContext(): {
    plainProject: ReturnType<typeof toPlainProjectForPcb>;
    baseDesign: PcbDesign;
    designKey: string;
    effectiveDesign: PcbDesign;
    drc: PcbDrcReport;
    validation: KiCadValidationReport;
  } {
    const currentProjectRef = projectState.project;
    if (
      currentProjectRef !== this.cachedProjectRef ||
      !this.cachedPlainProject ||
      !this.cachedBaseDesign
    ) {
      this.projectRevision += 1;
      const plainProject = toPlainProjectForPcb(currentProjectRef);
      const baseDesign = buildPcbDesign(plainProject);
      const designKey = `rev:${this.projectRevision}:${plainProject.id}:${plainProject.updatedAt}:${baseDesign.stats.pcbFootprintCount}:${baseDesign.stats.netCount}:${baseDesign.outline.widthMm}:${baseDesign.outline.heightMm}`;
      this.cachedProjectRef = currentProjectRef;
      this.cachedPlainProject = plainProject;
      this.cachedBaseDesign = baseDesign;
      this.cachedDesignKey = designKey;
    }

    const activeRouting =
      this.routingResult && this.routingDesignKey === this.cachedDesignKey
        ? this.routingResult
        : null;
    const effectiveKey = activeRouting
      ? `${this.cachedDesignKey}:routed:${activeRouting.stats.trackCount}:${activeRouting.stats.viaCount}:${activeRouting.drc.completionPct}`
      : `${this.cachedDesignKey}:unrouted`;

    if (
      effectiveKey !== this.cachedEffectiveKey ||
      !this.cachedEffectiveDesign ||
      !this.cachedEffectiveDrc ||
      !this.cachedValidation
    ) {
      const baseDesign = this.cachedBaseDesign;
      const plainProject = this.cachedPlainProject;
      const effectiveDesign = activeRouting
        ? applyRoutingToDesign(baseDesign, {
            tracks: activeRouting.tracks,
            vias: activeRouting.vias,
          })
        : baseDesign;
      const drc = activeRouting ? activeRouting.drc : runPcbDrc(effectiveDesign);
      const validation = validateKicadProjectFiles({
        projectJson: generateKicadPro(plainProject, effectiveDesign),
        schematic: generateKicadSch(plainProject, effectiveDesign),
        pcb: generateKicadPcb(plainProject, effectiveDesign),
        design: effectiveDesign,
      });

      this.cachedEffectiveKey = effectiveKey;
      this.cachedEffectiveDesign = effectiveDesign;
      this.cachedEffectiveDrc = drc;
      this.cachedValidation = validation;
    }

    return {
      plainProject: this.cachedPlainProject,
      baseDesign: this.cachedBaseDesign,
      designKey: this.cachedDesignKey,
      effectiveDesign: this.cachedEffectiveDesign,
      drc: this.cachedEffectiveDrc,
      validation: this.cachedValidation,
    };
  }

  private setTransientStatus(kind: StatusBanner['kind'], text: string): void {
    this.statusBanner = { kind, text };
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
    }
    this.statusTimer = setTimeout(() => {
      this.statusBanner = null;
      this.statusTimer = undefined;
    }, 7000);
  }

  private fitBoardToViewport(
    bounds: PcbDesign['outline']['bounds'],
    widthMm: number,
    heightMm: number,
  ): void {
    const container = this.viewportEl;
    if (!container) {
      return;
    }
    const viewW = container.clientWidth;
    const viewH = container.clientHeight;
    if (viewW <= 0 || viewH <= 0) {
      return;
    }

    const safeW = Math.max(10, widthMm);
    const safeH = Math.max(10, heightMm);
    const padLeft = 36;
    const padTop = this.showDimensions ? 54 : 36;
    const padRight = this.showDimensions ? 60 : 36;
    const padBottom = 44;

    const availW = Math.max(100, viewW - padLeft - padRight);
    const availH = Math.max(100, viewH - padTop - padBottom);
    const scaleX = availW / (safeW * BASE_PX_PER_MM);
    const scaleY = availH / (safeH * BASE_PX_PER_MM);
    const nextZoom = clampPcbZoom(Math.min(scaleX, scaleY, 6));
    const totalScale = nextZoom * BASE_PX_PER_MM;

    const centerMmX = bounds.minX + safeW * 0.5;
    const centerMmY = bounds.minY + safeH * 0.5;
    this.lastAutoFitKey = `${safeW.toFixed(2)}:${safeH.toFixed(2)}`;
    this.zoom = nextZoom;
    this.panX = Math.round((padLeft + availW * 0.5 - centerMmX * totalScale) * 100) / 100;
    this.panY = Math.round((padTop + availH * 0.5 - centerMmY * totalScale) * 100) / 100;
  }

  private handleFitClick = (design: PcbDesign): void => {
    this.hasUserViewportInteraction = false;
    this.fitBoardToViewport(design.outline.bounds, design.outline.widthMm, design.outline.heightMm);
  };

  private handleZoomButton = (factor: number): void => {
    const container = this.viewportEl;
    const viewW = container?.clientWidth ?? 600;
    const viewH = container?.clientHeight ?? 400;
    this.zoomAtPoint(viewW * 0.5, viewH * 0.5, factor);
  };

  private zoomAtPoint(localX: number, localY: number, factor: number): void {
    this.hasUserViewportInteraction = true;
    const oldScale = this.zoom * BASE_PX_PER_MM;
    const nextZoom = clampPcbZoom(this.zoom * factor);
    if (nextZoom === this.zoom) {
      return;
    }
    const newScale = nextZoom * BASE_PX_PER_MM;
    const mmX = (localX - this.panX) / oldScale;
    const mmY = (localY - this.panY) / oldScale;
    this.zoom = nextZoom;
    this.panX = Math.round((localX - mmX * newScale) * 100) / 100;
    this.panY = Math.round((localY - mmY * newScale) * 100) / 100;
  }

  private handleViewportWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const rect = this.svgEl?.getBoundingClientRect();
    const localX = rect ? event.clientX - rect.left : event.clientX;
    const localY = rect ? event.clientY - rect.top : event.clientY;
    const factor = event.deltaY < 0 ? 1.14 : 1 / 1.14;
    this.zoomAtPoint(localX, localY, factor);
  };

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 && event.button !== 1) {
      return;
    }
    event.preventDefault();
    this.svgEl?.setPointerCapture?.(event.pointerId);
    this.hasUserViewportInteraction = true;
    this.isPanning = true;
    this.panSession = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPanX: this.panX,
      startPanY: this.panY,
      moved: false,
    };
  };

  private handlePointerMove = (event: PointerEvent): void => {
    const session = this.panSession;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - session.startClientX;
    const dy = event.clientY - session.startClientY;
    if (Math.hypot(dx, dy) > 4) {
      session.moved = true;
    }
    this.panX = Math.round((session.startPanX + dx) * 100) / 100;
    this.panY = Math.round((session.startPanY + dy) * 100) / 100;
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const session = this.panSession;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }
    this.svgEl?.releasePointerCapture?.(event.pointerId);
    const wasDrag = session.moved;
    this.panSession = null;
    this.isPanning = false;

    if (!wasDrag && event.button === 0) {
      const target = event.target as Element | null;
      const compRef = target?.closest('[data-comp-ref]')?.getAttribute('data-comp-ref') ?? null;
      if (compRef) {
        this.selectedComponentRef = compRef;
        this.focusedDrcIndex = null;
        if (this.activeTab !== 'placement') {
          this.activeTab = 'placement';
        }
        const ctx = this.getMemoizedContext();
        const isKeyModule = getKeyModules(ctx.effectiveDesign).some((m) => m.ref === compRef);
        if (isKeyModule) {
          this.placementTargetRef = compRef;
        }
      } else {
        this.selectedComponentRef = null;
      }
    }
  };

  private handleSvgMouseMove = (event: MouseEvent): void => {
    if (this.panSession) {
      return;
    }
    const target = event.target as Element | null;
    const compRef = target?.closest('[data-comp-ref]')?.getAttribute('data-comp-ref') ?? null;
    const netName = target?.closest('[data-net-name]')?.getAttribute('data-net-name') ?? null;
    if (compRef !== this.hoveredComponentRef) {
      this.hoveredComponentRef = compRef;
    }
    if (netName !== this.hoveredNetName) {
      this.hoveredNetName = netName;
    }
  };

  private handleSvgMouseLeave = (): void => {
    if (this.hoveredComponentRef !== null) {
      this.hoveredComponentRef = null;
    }
    if (this.hoveredNetName !== null) {
      this.hoveredNetName = null;
    }
  };

  private handleRunAutorouter = async (baseDesign: PcbDesign, designKey: string): Promise<void> => {
    if (this.isRouting) {
      this.routingRunId += 1;
      this.isRouting = false;
      this.setTransientStatus('info', 'Autorouting cancelled');
      return;
    }

    const runId = ++this.routingRunId;
    this.isRouting = true;
    this.focusedDrcIndex = null;

    const options = {
      gridStepMm: this.routerGridStepMm,
      routeGround: this.routerRouteGround,
    };

    try {
      let result: RoutingResult;
      try {
        result = await runPcbAutorouterWorker(baseDesign, options);
      } catch {
        result = await new Promise<RoutingResult>((resolve) => {
          setTimeout(() => resolve(routePcbDesign(baseDesign, options)), 0);
        });
      }

      if (runId !== this.routingRunId || designKey !== this.cachedDesignKey) {
        return;
      }

      this.routingResult = result;
      this.routingDesignKey = designKey;
      this.isRouting = false;
      this.setTransientStatus(
        result.drc.errorCount > 0 ? 'error' : 'success',
        `Routed ${result.stats.trackCount} tracks, ${result.stats.viaCount} vias (${result.drc.completionPct.toFixed(1)}% · ${result.stats.durationMs} ms)`,
      );
    } catch (error) {
      if (runId !== this.routingRunId) {
        return;
      }
      this.isRouting = false;
      const detail = error instanceof Error ? error.message : String(error);
      this.setTransientStatus('error', `Autorouter failed: ${detail}`);
    }
  };

  private handleClearRoutes = (): void => {
    this.routingRunId += 1;
    this.isRouting = false;
    this.routingResult = null;
    this.routingDesignKey = '';
    this.focusedDrcIndex = null;
    this.setTransientStatus('info', 'Cleared routed tracks and vias');
  };

  private handleImportSes = async (baseDesign: PcbDesign, designKey: string): Promise<void> => {
    try {
      const picked = await getPlatformBridge().pickTextFile({
        accept: '.ses',
        title: 'Import Specctra .ses routing session',
      });
      if (!picked) {
        return;
      }

      const t0 = performance.now();
      const imported = importSpecctraSes(picked.content, baseDesign);
      const routedDesign = applyRoutingToDesign(baseDesign, {
        tracks: imported.tracks,
        vias: imported.vias,
      });
      const drc = runPcbDrc(routedDesign);
      const totalLengthMm =
        Math.round(
          imported.tracks.reduce(
            (sum, tr) => sum + Math.hypot(tr.end.x - tr.start.x, tr.end.y - tr.start.y),
            0,
          ) * 100,
        ) / 100;

      const result: RoutingResult = {
        tracks: imported.tracks,
        vias: imported.vias,
        unroutedEdges: routedDesign.ratsnest,
        drc,
        stats: {
          trackCount: imported.tracks.length,
          viaCount: imported.vias.length,
          totalLengthMm,
          completionPct: drc.completionPct,
          durationMs: Math.round(performance.now() - t0),
        },
      };

      this.routingRunId += 1;
      this.isRouting = false;
      this.routingResult = result;
      this.routingDesignKey = designKey;
      this.focusedDrcIndex = null;

      if (imported.tracks.length === 0 && imported.warnings.length > 0) {
        this.setTransientStatus('error', `SES import warning: ${imported.warnings[0]}`);
      } else {
        const warnSuffix =
          imported.unmatchedNets.length > 0
            ? ` · ${imported.unmatchedNets.length} unmatched nets`
            : '';
        this.setTransientStatus(
          drc.errorCount > 0 ? 'error' : 'success',
          `Imported ${picked.name}: ${imported.tracks.length} tracks, ${imported.vias.length} vias (${drc.completionPct.toFixed(1)}%${warnSuffix})`,
        );
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.setTransientStatus('error', `SES import failed: ${detail}`);
    }
  };

  private handleExportSingle = async (
    plainProject: ReturnType<typeof toPlainProjectForPcb>,
    effectiveDesign: PcbDesign,
    kind: PcbExportFileKind,
  ): Promise<void> => {
    try {
      const res = await exportPcbSingleFile(plainProject, effectiveDesign, kind);
      if (res.saved) {
        this.setTransientStatus('success', `Saved ${res.filename}`);
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.setTransientStatus('error', `Export failed: ${detail}`);
    }
  };

  private handleExportZip = async (
    plainProject: ReturnType<typeof toPlainProjectForPcb>,
    effectiveDesign: PcbDesign,
    drc: PcbDrcReport,
  ): Promise<void> => {
    try {
      const res = await exportPcbProjectZip(plainProject, effectiveDesign, drc);
      if (res.saved) {
        const routeNote = (effectiveDesign.tracks?.length ?? 0) > 0 ? ' (routed)' : '';
        this.setTransientStatus('success', `Saved ${res.filename}${routeNote}`);
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.setTransientStatus('error', `ZIP export failed: ${detail}`);
    }
  };

  private handleRangeNumberInput(
    event: Event,
    apply: (val: number) => void,
    min: number,
    max?: number,
  ): void {
    const raw = (event.target as HTMLInputElement).value.trim();
    if (raw === '' || raw === '-' || raw === '.') {
      return;
    }
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed) || parsed < min) {
      return;
    }
    if (max !== undefined && parsed > max) {
      apply(max);
      return;
    }
    apply(parsed);
  }

  private panToViolation(violation: PcbDrcViolation, index: number, design: PcbDesign): void {
    this.focusedDrcIndex = index;
    if (violation.x === undefined || violation.y === undefined) {
      return;
    }
    const container = this.viewportEl;
    const viewW = container?.clientWidth ?? 600;
    const viewH = container?.clientHeight ?? 400;
    const boardCenterX = (design.outline.bounds.minX + design.outline.bounds.maxX) * 0.5;
    const targetX = this.flipBottomView ? 2 * boardCenterX - violation.x : violation.x;
    const targetY = violation.y;

    this.hasUserViewportInteraction = true;
    this.zoom = clampPcbZoom(Math.max(this.zoom, 2.2));
    const scale = this.zoom * BASE_PX_PER_MM;
    this.panX = Math.round((viewW * 0.5 - targetX * scale) * 100) / 100;
    this.panY = Math.round((viewH * 0.5 - targetY * scale) * 100) / 100;
  }

  private toggleLayer = (id: PcbLayerToggleId): void => {
    this.layers = {
      ...this.layers,
      [id]: !this.layers[id],
    };
  };

  private renderHeaderStrip(
    plainProject: ReturnType<typeof toPlainProjectForPcb>,
    baseDesign: PcbDesign,
    designKey: string,
    effectiveDesign: PcbDesign,
    drc: PcbDrcReport,
    validation: KiCadValidationReport,
  ) {
    const trackCount = effectiveDesign.tracks?.length ?? 0;
    const viaCount = effectiveDesign.vias?.length ?? 0;
    const hasRoutes = this.routingResult !== null && this.routingDesignKey === designKey;
    const drcBadgeType =
      drc.errorCount > 0 ? 'error' : drc.warningCount > 0 ? 'warning' : 'success';
    const drcBadgeText =
      drc.errorCount > 0
        ? `${drc.errorCount} DRC Err`
        : drc.warningCount > 0
          ? `${drc.warningCount} DRC Warn`
          : 'DRC Pass';

    return (
      <section class="kf-pcb-header" aria-label="PCB summary and actions">
        <div class="kf-pcb-header__stats">
          <div class="kf-pcb-stat">
            <span class="kf-pcb-stat__label">Board</span>
            <div class="kf-pcb-stat__val-row">
              <strong>
                {`${effectiveDesign.outline.widthMm.toFixed(1)} × ${effectiveDesign.outline.heightMm.toFixed(1)} mm`}
              </strong>
              <ds-badge type="neutral">{`${effectiveDesign.config.layers}L`}</ds-badge>
            </div>
          </div>

          <div class="kf-pcb-stat">
            <span class="kf-pcb-stat__label">Components</span>
            <strong>{`${effectiveDesign.stats.pcbFootprintCount} fp`}</strong>
          </div>

          <div class="kf-pcb-stat">
            <span class="kf-pcb-stat__label">Nets / Airwires</span>
            <strong>{`${effectiveDesign.stats.netCount} / ${effectiveDesign.ratsnest.length}`}</strong>
          </div>

          <div class="kf-pcb-stat">
            <span class="kf-pcb-stat__label">Routing</span>
            <strong>{`${drc.completionPct.toFixed(0)}% · ${trackCount}T / ${viaCount}V`}</strong>
          </div>

          <div class="kf-pcb-stat">
            <span class="kf-pcb-stat__label">Checks</span>
            <div class="kf-pcb-stat__val-row">
              <button
                type="button"
                class="kf-pcb-badge-btn"
                aria-expanded={String(this.showDrcDrawer)}
                onClick={() => {
                  this.showDrcDrawer = !this.showDrcDrawer;
                }}
              >
                <ds-badge type={drcBadgeType}>{drcBadgeText}</ds-badge>
              </button>
              <button
                type="button"
                class="kf-pcb-badge-btn"
                aria-expanded={String(this.showDrcDrawer)}
                onClick={() => {
                  this.showDrcDrawer = !this.showDrcDrawer;
                }}
              >
                <ds-badge type={validation.isValid ? 'success' : 'error'}>
                  {validation.isValid ? 'ERC/AST OK' : `${validation.errors.length} AST Err`}
                </ds-badge>
              </button>
            </div>
          </div>
        </div>

        <div class="kf-pcb-header__actions">
          {this.statusBanner && (
            <span key="pcb-status-banner" role="status" aria-live="polite">
              <ds-badge
                type={
                  this.statusBanner.kind === 'error'
                    ? 'error'
                    : this.statusBanner.kind === 'info'
                      ? 'info'
                      : 'success'
                }
              >
                {this.statusBanner.text}
              </ds-badge>
            </span>
          )}

          <div class="kf-pcb-action-btns">
            <ds-trigger
              type="button"
              mods={this.isRouting ? 'xs,stl-2' : 'xs,stl-1'}
              onClick={() => {
                void this.handleRunAutorouter(baseDesign, designKey);
              }}
            >
              {this.isRouting && <ds-icon type="loading" />}
              <span>{this.isRouting ? 'Cancel' : 'Auto-Route'}</span>
            </ds-trigger>

            {hasRoutes && (
              <ds-trigger
                key="clear-routes-btn"
                type="button"
                mods="xs,stl-2"
                onClick={this.handleClearRoutes}
              >
                <ds-icon type="delete" />
                <span>Clear</span>
              </ds-trigger>
            )}

            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => {
                void this.handleImportSes(baseDesign, designKey);
              }}
            >
              Import .ses
            </ds-trigger>

            <ds-trigger
              type="button"
              mods="xs,stl-1"
              onClick={() => {
                void this.handleExportZip(plainProject, effectiveDesign, drc);
              }}
            >
              Export KiCad ZIP
            </ds-trigger>
          </div>
        </div>
      </section>
    );
  }

  private renderDrcDrawer(
    effectiveDesign: PcbDesign,
    drc: PcbDrcReport,
    validation: KiCadValidationReport,
  ) {
    if (!this.showDrcDrawer) {
      return null;
    }

    return (
      <section class="kf-pcb-drc-drawer" aria-label="DRC and KiCad structural validation report">
        <div class="kf-pcb-drc-drawer__head">
          <div class="kf-pcb-drc-drawer__summary">
            <strong>{`DRC Summary: ${drc.completionPct.toFixed(1)}% routed`}</strong>
            <ds-badge type={drc.errorCount > 0 ? 'error' : 'success'}>
              {`${drc.errorCount} Errors`}
            </ds-badge>
            <ds-badge type={drc.warningCount > 0 ? 'warning' : 'neutral'}>
              {`${drc.warningCount} Warnings`}
            </ds-badge>
            <ds-badge type={validation.isValid ? 'success' : 'error'}>
              {validation.isValid
                ? `KiCad AST Valid (${validation.summary.schematicSymbols} sym · ${validation.summary.pcbFootprints} fp)`
                : `${validation.errors.length} AST Errors`}
            </ds-badge>
          </div>

          <ds-trigger
            type="button"
            mods="xs,stl-2"
            label="Close DRC drawer"
            onClick={() => {
              this.showDrcDrawer = false;
            }}
          >
            <ds-icon type="cancel" />
          </ds-trigger>
        </div>

        <div class="kf-pcb-drc-drawer__grid">
          <div class="kf-pcb-drc-col">
            <h4>{`DRC Violations (${drc.violations.length})`}</h4>
            {drc.violations.length === 0 ? (
              <p class="kf-pcb-muted">No DRC violations detected.</p>
            ) : (
              <div class="kf-pcb-drc-list">
                {drc.violations.map((v, idx) => {
                  const hasCoords = v.x !== undefined && v.y !== undefined;
                  const isFocused = this.focusedDrcIndex === idx;
                  return (
                    <button
                      key={`${v.code}-${idx}`}
                      type="button"
                      class={{
                        'kf-pcb-drc-item': true,
                        [`--${v.severity}`]: true,
                        '--focused': isFocused,
                      }}
                      onClick={() => this.panToViolation(v, idx, effectiveDesign)}
                    >
                      <div class="kf-pcb-drc-item__top">
                        <code>{v.code}</code>
                        {hasCoords && <span>{`(${v.x?.toFixed(1)}, ${v.y?.toFixed(1)}) mm`}</span>}
                      </div>
                      <p>{v.message}</p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div class="kf-pcb-drc-col">
            <h4>
              {`KiCad AST & Builder Notes (${validation.errors.length + validation.warnings.length + effectiveDesign.warnings.length})`}
            </h4>
            {validation.errors.length === 0 &&
            validation.warnings.length === 0 &&
            effectiveDesign.warnings.length === 0 ? (
              <p class="kf-pcb-muted">All schematic, PCB, and cross-check AST assertions passed.</p>
            ) : (
              <div class="kf-pcb-drc-list">
                {validation.errors.map((issue, idx) => (
                  <ds-alert
                    key={`ast-err-${issue.code}-${idx}`}
                    type="error"
                    heading={`${issue.file} · ${issue.code}`}
                    mods="kf-pcb-alert"
                  >
                    <p class="kf-pcb-alert__msg">{issue.message}</p>
                  </ds-alert>
                ))}
                {validation.warnings.map((issue, idx) => (
                  <ds-alert
                    key={`ast-warn-${issue.code}-${idx}`}
                    type="warning"
                    heading={`${issue.file} · ${issue.code}`}
                    mods="kf-pcb-alert"
                  >
                    <p class="kf-pcb-alert__msg">{issue.message}</p>
                  </ds-alert>
                ))}
                {effectiveDesign.warnings.map((warn, idx) => (
                  <ds-alert
                    key={`bld-warn-${warn.code}-${idx}`}
                    type={warn.severity}
                    heading={warn.ref ? `${warn.ref} · ${warn.code}` : warn.code}
                    mods="kf-pcb-alert"
                  >
                    <p class="kf-pcb-alert__msg">{warn.message}</p>
                  </ds-alert>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    );
  }

  private renderLeftSidebar(effectiveDesign: PcbDesign, drc: PcbDrcReport, config: PcbConfig) {
    const tracks = effectiveDesign.tracks ?? [];
    const fCuCount = tracks.filter((t) => t.layer === 'F.Cu').length;
    const bCuCount = tracks.filter((t) => t.layer === 'B.Cu').length;
    const padCount = effectiveDesign.stats.padCount;
    const viaCount = effectiveDesign.vias?.length ?? 0;

    const layerCounts: Record<PcbLayerToggleId, number> = {
      fCu: fCuCount,
      bCu: bCuCount,
      pads: padCount,
      vias: viaCount,
      silk: effectiveDesign.stats.pcbFootprintCount,
      edge: effectiveDesign.outline.segments.length,
      keepouts: effectiveDesign.keepoutZones.length,
      zones: effectiveDesign.copperZones.length,
      ratsnest: effectiveDesign.ratsnest.length,
      drc: drc.violations.length,
    };

    const keyModules = getKeyModules(effectiveDesign);

    return (
      <aside class="kf-pcb-sidebar" aria-label="PCB layers, display options, and key modules">
        <div class="kf-pcb-panel-head">
          <span>Layers &amp; Display</span>
          <span class="kf-pcb-panel-head__sub">{this.flipBottomView ? 'B.Cu' : 'F.Cu'}</span>
        </div>

        <div class="kf-pcb-sidebar__scroll">
          <div class="kf-pcb-layer-list">
            {PCB_LAYER_DEFS.map((layerDef) => {
              const active = this.layers[layerDef.id];
              return (
                <button
                  key={layerDef.id}
                  type="button"
                  aria-pressed={String(active)}
                  class={{ 'kf-pcb-layer-btn': true, '--active': active }}
                  onClick={() => this.toggleLayer(layerDef.id)}
                >
                  <span
                    class="kf-pcb-layer-swatch"
                    style={{ backgroundColor: layerDef.swatchColor }}
                    aria-hidden="true"
                  />
                  <span class="kf-pcb-layer-name">{layerDef.label}</span>
                  <span class="kf-pcb-layer-count">{layerCounts[layerDef.id]}</span>
                </button>
              );
            })}
          </div>

          <div class="kf-pcb-display-group">
            <div class="kf-pcb-subhead">Display</div>
            <div class="kf-pcb-chip-grid">
              <button
                type="button"
                aria-pressed={String(this.flipBottomView)}
                class={{ 'kf-cad-chip': true, '--active': this.flipBottomView }}
                onClick={() => {
                  this.flipBottomView = !this.flipBottomView;
                }}
              >
                Flip Bottom View
              </button>
              <button
                type="button"
                aria-pressed={String(this.showGrid)}
                class={{ 'kf-cad-chip': true, '--active': this.showGrid }}
                onClick={() => {
                  this.showGrid = !this.showGrid;
                }}
              >
                Grid
              </button>
              <button
                type="button"
                aria-pressed={String(this.showDimensions)}
                class={{ 'kf-cad-chip': true, '--active': this.showDimensions }}
                onClick={() => {
                  this.showDimensions = !this.showDimensions;
                }}
              >
                Dimensions
              </button>
              <button
                type="button"
                aria-pressed={String(this.showSolderMask)}
                class={{ 'kf-cad-chip': true, '--active': this.showSolderMask }}
                onClick={() => {
                  this.showSolderMask = !this.showSolderMask;
                }}
              >
                Solder Mask
              </button>
            </div>
          </div>

          <div class="kf-pcb-modules-group">
            <div class="kf-pcb-subhead">
              <span>Key Modules</span>
              <span>{keyModules.length}</span>
            </div>
            <div class="kf-pcb-module-list">
              {keyModules.map((mod) => {
                const isSelected = this.selectedComponentRef === mod.ref;
                const isModified = Boolean(config.placementOverrides?.[mod.ref]);
                return (
                  <button
                    key={mod.ref}
                    type="button"
                    class={{ 'kf-pcb-module-card': true, '--selected': isSelected }}
                    onClick={() => {
                      this.selectedComponentRef = mod.ref;
                      this.placementTargetRef = mod.ref;
                      this.activeTab = 'placement';
                    }}
                  >
                    <div class="kf-pcb-module-card__top">
                      <span class="kf-pcb-module-ref">
                        <i
                          class="kf-pcb-module-dot"
                          style={{ backgroundColor: getModuleBlockColor(mod.block) }}
                          aria-hidden="true"
                        />
                        <strong>{mod.ref}</strong>
                        {isModified && (
                          <span class="kf-pcb-mod-indicator" title="Placement overridden">
                            ●
                          </span>
                        )}
                      </span>
                      <ds-badge type={mod.side === 'F.Cu' ? 'info' : 'neutral'}>
                        {mod.side}
                      </ds-badge>
                    </div>
                    <div class="kf-pcb-module-card__val">{mod.value}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </aside>
    );
  }

  private renderPadSvg(
    comp: PcbComponentMetadata,
    pad: PcbPad,
    idx: number,
    isHighlightedNet: boolean,
    isSelectedComp: boolean,
  ) {
    const padKey = `${comp.ref}-p-${pad.number || idx}`;
    const isNpth = pad.type === 'np_thru_hole';
    const isTht = pad.type === 'thru_hole';
    const isBackOnly = !isTht && !isNpth && pad.layers.every((l) => l.startsWith('B.'));
    const padColor = isNpth ? '#0f172a' : isTht ? '#f59e0b' : isBackOnly ? '#60a5fa' : '#facc15';
    const strokeCol = isHighlightedNet
      ? '#ffffff'
      : isSelectedComp
        ? '#38bdf8'
        : isNpth
          ? '#94a3b8'
          : 'none';
    const strokeW = isHighlightedNet || isSelectedComp ? 0.12 : isNpth ? 0.08 : 0;

    // KiCad positive rotation is CCW in Y-down; SVG rotate is CW in Y-down
    const rotTransform =
      pad.rotationDeg !== 0 ? `rotate(${-pad.rotationDeg} ${pad.x} ${pad.y})` : undefined;

    const padW = Math.max(0.1, pad.width);
    const padH = Math.max(0.1, pad.height);
    const rx =
      pad.shape === 'roundrect'
        ? Math.min(padW, padH) * (pad.roundrectRratio ?? 0.25)
        : pad.shape === 'oval'
          ? Math.min(padW, padH) * 0.5
          : 0;

    const shapeEl =
      pad.shape === 'circle' ? (
        <circle
          cx={pad.x}
          cy={pad.y}
          r={padW * 0.5}
          fill={isNpth ? 'none' : padColor}
          stroke={strokeCol}
          stroke-width={strokeW}
        />
      ) : (
        <rect
          x={pad.x - padW * 0.5}
          y={pad.y - padH * 0.5}
          width={padW}
          height={padH}
          rx={rx}
          ry={rx}
          fill={isNpth ? 'none' : padColor}
          stroke={strokeCol}
          stroke-width={strokeW}
          transform={rotTransform}
        />
      );

    return (
      <g key={padKey} data-net-name={pad.netName || undefined}>
        {shapeEl}
        {pad.drill !== undefined && pad.drill > 0 && (
          <circle
            cx={pad.x}
            cy={pad.y}
            r={pad.drill * 0.5}
            fill="#090d14"
            stroke={isNpth ? '#64748b' : 'none'}
            stroke-width={isNpth ? 0.06 : 0}
          />
        )}
      </g>
    );
  }

  private renderTracksLayer(tracks: readonly PcbTrack[], layer: PcbCopperLayer, dimmed: boolean) {
    const layerTracks = tracks.filter((t) => t.layer === layer);
    if (layerTracks.length === 0) {
      return null;
    }
    const baseColor =
      layer === 'F.Cu'
        ? '#ef4444'
        : layer === 'B.Cu'
          ? '#3b82f6'
          : layer === 'In1.Cu'
            ? '#eab308'
            : '#a855f7';

    return (
      <g key={`tracks-${layer}`} class="kf-pcb-tracks" opacity={dimmed ? 0.42 : 0.94}>
        {layerTracks.map((tr) => {
          const isNetActive = this.hoveredNetName !== null && this.hoveredNetName === tr.netName;
          return (
            <line
              key={tr.id}
              data-net-name={tr.netName}
              x1={tr.start.x}
              y1={tr.start.y}
              x2={tr.end.x}
              y2={tr.end.y}
              stroke={isNetActive ? '#fef08a' : baseColor}
              stroke-width={isNetActive ? tr.widthMm * 1.45 : tr.widthMm}
              stroke-linecap="round"
            />
          );
        })}
      </g>
    );
  }

  private renderDimensionsMm(design: PcbDesign, scale: number) {
    if (!this.showDimensions) {
      return null;
    }

    const { bounds, widthMm, heightMm } = design.outline;
    const offsetMm = 18 / scale;
    const tickOvershootMm = 4 / scale;
    const fontSizeMm = 11 / scale;
    const strokeMm = 1 / scale;
    const pillW = 64 / scale;
    const pillH = 18 / scale;
    const pillR = 4 / scale;

    const minX = bounds.minX;
    const maxX = bounds.maxX;
    const minY = bounds.minY;
    const maxY = bounds.maxY;
    const midX = (minX + maxX) * 0.5;
    const midY = (minY + maxY) * 0.5;
    const topY = minY - offsetMm;
    const rightX = maxX + offsetMm;

    return (
      <g class="kf-cad-dims" pointer-events="none">
        <line
          x1={minX}
          y1={minY - 3 / scale}
          x2={minX}
          y2={topY - tickOvershootMm}
          class="kf-cad-dim-tick"
          stroke-width={strokeMm}
        />
        <line
          x1={maxX}
          y1={minY - 3 / scale}
          x2={maxX}
          y2={topY - tickOvershootMm}
          class="kf-cad-dim-tick"
          stroke-width={strokeMm}
        />
        <line
          x1={minX}
          y1={topY}
          x2={maxX}
          y2={topY}
          class="kf-cad-dim-line"
          stroke-width={strokeMm * 1.1}
        />
        <rect
          x={midX - pillW * 0.5}
          y={topY - pillH * 0.5}
          width={pillW}
          height={pillH}
          rx={pillR}
          class="kf-cad-dim-pill"
          stroke-width={strokeMm}
        />
        <text
          x={midX}
          y={topY}
          font-size={fontSizeMm}
          text-anchor="middle"
          dominant-baseline="central"
          class="kf-cad-dim-text"
        >
          {`${widthMm.toFixed(1)} mm`}
        </text>

        <line
          x1={maxX + 3 / scale}
          y1={minY}
          x2={rightX + tickOvershootMm}
          y2={minY}
          class="kf-cad-dim-tick"
          stroke-width={strokeMm}
        />
        <line
          x1={maxX + 3 / scale}
          y1={maxY}
          x2={rightX + tickOvershootMm}
          y2={maxY}
          class="kf-cad-dim-tick"
          stroke-width={strokeMm}
        />
        <line
          x1={rightX}
          y1={minY}
          x2={rightX}
          y2={maxY}
          class="kf-cad-dim-line"
          stroke-width={strokeMm * 1.1}
        />
        <g transform={`rotate(90 ${rightX} ${midY})`}>
          <rect
            x={rightX - pillW * 0.5}
            y={midY - pillH * 0.5}
            width={pillW}
            height={pillH}
            rx={pillR}
            class="kf-cad-dim-pill"
            stroke-width={strokeMm}
          />
          <text
            x={rightX}
            y={midY}
            font-size={fontSizeMm}
            text-anchor="middle"
            dominant-baseline="central"
            class="kf-cad-dim-text"
          >
            {`${heightMm.toFixed(1)} mm`}
          </text>
        </g>
      </g>
    );
  }

  private renderViewport(effectiveDesign: PcbDesign, drc: PcbDrcReport) {
    const theme = appState.theme;
    const scale = this.zoom * BASE_PX_PER_MM;
    const gridStrokeMm = 0.85 / scale;
    const gridAxisStrokeMm = 1.1 / scale;
    const outlineStrokeMm = 1.6 / scale;
    const ratsnestStrokeMm = 0.9 / scale;
    const courtyardStrokeMm = 0.8 / scale;

    const outlinePath = outlineToSvgPath(effectiveDesign.outline);
    const maskFill = this.showSolderMask
      ? getSolderMaskFill(effectiveDesign.config.solderMaskColor)
      : theme === 'dark'
        ? '#141c2b'
        : '#dbe3ef';
    const silkStroke = getSilkscreenStroke(
      effectiveDesign.config.silkscreenColor,
      this.showSolderMask,
      theme,
    );

    const boardCenterX =
      (effectiveDesign.outline.bounds.minX + effectiveDesign.outline.bounds.maxX) * 0.5;
    const flipTransform = this.flipBottomView
      ? `translate(${2 * boardCenterX}, 0) scale(-1, 1)`
      : undefined;

    const activeRef = this.hoveredComponentRef ?? this.selectedComponentRef;
    const activeComponent = activeRef
      ? (effectiveDesign.components.find((c) => c.ref === activeRef) ?? null)
      : null;

    const tracks = effectiveDesign.tracks ?? [];
    const vias = effectiveDesign.vias ?? [];
    const onBoardComponents = effectiveDesign.components.filter((c) => c.onBoard);

    return (
      <section class="kf-pcb-viewport-col" aria-label="2D interactive PCB layout viewport">
        <div class="kf-cad-toolbar">
          <div class="kf-pcb-view-indicator">
            <button
              type="button"
              class={{ 'kf-cad-chip': true, '--active': !this.flipBottomView }}
              onClick={() => {
                this.flipBottomView = false;
              }}
            >
              Front (F.Cu)
            </button>
            <button
              type="button"
              class={{ 'kf-cad-chip': true, '--active': this.flipBottomView }}
              onClick={() => {
                this.flipBottomView = true;
              }}
            >
              Bottom (B.Cu)
            </button>
            {this.hoveredNetName && (
              <ds-badge key="net-hover-badge" type="info">
                {`Net: ${this.hoveredNetName}`}
              </ds-badge>
            )}
          </div>

          <div class="kf-cad-zoom">
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              label="Zoom out"
              onClick={() => this.handleZoomButton(1 / 1.2)}
            >
              <ds-icon type="minus" />
            </ds-trigger>
            <span class="kf-cad-zoom__pct">{`${Math.round(this.zoom * 100)}%`}</span>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              label="Zoom in"
              onClick={() => this.handleZoomButton(1.2)}
            >
              <ds-icon type="plus" />
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              label="Fit PCB to view"
              onClick={() => this.handleFitClick(effectiveDesign)}
            >
              <ds-icon type="refresh" />
              <span>Fit</span>
            </ds-trigger>
          </div>
        </div>

        <div
          ref={(el) => {
            this.viewportEl = el;
          }}
          class={{
            'kf-cad-canvas': true,
            '--panning': this.isPanning,
          }}
        >
          <svg
            ref={(el) => {
              this.svgEl = el as SVGSVGElement | undefined;
            }}
            class="kf-cad-svg"
            onPointerDown={this.handlePointerDown}
            onPointerMove={this.handlePointerMove}
            onPointerUp={this.handlePointerUp}
            onPointerCancel={this.handlePointerUp}
            onMouseMove={this.handleSvgMouseMove}
            onMouseLeave={this.handleSvgMouseLeave}
            onWheel={this.handleViewportWheel}
            onDblClick={() => this.handleFitClick(effectiveDesign)}
          >
            <title>{`${effectiveDesign.projectName} 2D PCB Preview`}</title>
            <defs>
              <pattern id="kf-pcb-grid-10mm" width={10} height={10} patternUnits="userSpaceOnUse">
                <path
                  d="M 10 0 L 0 0 0 10"
                  fill="none"
                  class="kf-cad-grid-line"
                  stroke-width={gridStrokeMm}
                />
              </pattern>
              <pattern
                id="kf-pcb-keepout-hatch"
                width={3}
                height={3}
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <line
                  x1={0}
                  y1={0}
                  x2={0}
                  y2={3}
                  stroke="#f43f5e"
                  stroke-width={0.65}
                  stroke-opacity={0.45}
                />
              </pattern>
            </defs>

            <g transform={`translate(${this.panX}, ${this.panY}) scale(${scale})`}>
              {this.showGrid && (
                <g class="kf-cad-grid-layer" pointer-events="none">
                  <rect
                    x={-1500}
                    y={-1500}
                    width={3000}
                    height={3000}
                    fill="url(#kf-pcb-grid-10mm)"
                  />
                  <line
                    x1={-1500}
                    y1={0}
                    x2={1500}
                    y2={0}
                    class="kf-cad-grid-axis"
                    stroke-width={gridAxisStrokeMm}
                  />
                  <line
                    x1={0}
                    y1={-1500}
                    x2={0}
                    y2={1500}
                    class="kf-cad-grid-axis"
                    stroke-width={gridAxisStrokeMm}
                  />
                </g>
              )}

              <g transform={flipTransform}>
                {/* Board Substrate / Solder Mask */}
                <path
                  d={outlinePath}
                  fill={maskFill}
                  fill-opacity={this.showSolderMask ? 0.94 : 0.45}
                  stroke="none"
                />

                {/* Copper Pour Zones */}
                {this.layers.zones && (
                  <g class="kf-pcb-zones" pointer-events="none">
                    {effectiveDesign.copperZones.map((zone) => (
                      <path
                        key={zone.id}
                        d={polygonToSvgPath(zone.polygon)}
                        fill={zone.layer === 'B.Cu' ? '#10b981' : '#38bdf8'}
                        fill-opacity={0.11}
                        stroke={zone.layer === 'B.Cu' ? '#10b981' : '#38bdf8'}
                        stroke-opacity={0.38}
                        stroke-width={0.35}
                        stroke-dasharray="1.5 1.2"
                      />
                    ))}
                  </g>
                )}

                {/* Keepout Zones */}
                {this.layers.keepouts && (
                  <g class="kf-pcb-keepouts" pointer-events="none">
                    {effectiveDesign.keepoutZones.map((kz) => {
                      const polyPath = polygonToSvgPath(kz.polygon);
                      const xs = kz.polygon.map((p) => p.x);
                      const ys = kz.polygon.map((p) => p.y);
                      const cx = xs.length > 0 ? (Math.min(...xs) + Math.max(...xs)) * 0.5 : 0;
                      const cy = ys.length > 0 ? (Math.min(...ys) + Math.max(...ys)) * 0.5 : 0;
                      const labelTransform = this.flipBottomView
                        ? `translate(${cx}, ${cy}) scale(-1, 1) translate(${-cx}, ${-cy})`
                        : undefined;
                      return (
                        <g key={kz.id}>
                          <path
                            d={polyPath}
                            fill="url(#kf-pcb-keepout-hatch)"
                            stroke="#f43f5e"
                            stroke-width={0.45}
                            stroke-dasharray="1.8 1.0"
                          />
                          <text
                            x={cx}
                            y={cy}
                            text-anchor="middle"
                            dominant-baseline="central"
                            font-size={2.1}
                            fill="#fda4af"
                            font-weight="700"
                            transform={labelTransform}
                          >
                            {`KEEPOUT: ${kz.reason.toUpperCase()}`}
                          </text>
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* Inner layer tracks (4-layer stackup) */}
                {effectiveDesign.config.layers === 4 && (
                  <g pointer-events="none">
                    {this.renderTracksLayer(tracks, 'In1.Cu', true)}
                    {this.renderTracksLayer(tracks, 'In2.Cu', true)}
                  </g>
                )}

                {/* Copper Tracks ordered according to Front vs Bottom View */}
                {this.flipBottomView ? (
                  <g>
                    {this.layers.fCu && this.renderTracksLayer(tracks, 'F.Cu', true)}
                    {this.layers.bCu && this.renderTracksLayer(tracks, 'B.Cu', false)}
                  </g>
                ) : (
                  <g>
                    {this.layers.bCu && this.renderTracksLayer(tracks, 'B.Cu', true)}
                    {this.layers.fCu && this.renderTracksLayer(tracks, 'F.Cu', false)}
                  </g>
                )}

                {/* Component Pads */}
                {this.layers.pads && (
                  <g class="kf-pcb-pads">
                    {onBoardComponents.map((comp) => {
                      const isSel = this.selectedComponentRef === comp.ref;
                      return (
                        <g
                          key={`pads-${comp.ref}`}
                          data-comp-ref={comp.ref}
                          class="kf-pcb-comp-hit"
                        >
                          {comp.pads.map((pad, idx) => {
                            const isNetHi =
                              this.hoveredNetName !== null && this.hoveredNetName === pad.netName;
                            return this.renderPadSvg(comp, pad, idx, isNetHi, isSel);
                          })}
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* Plated Vias */}
                {this.layers.vias && vias.length > 0 && (
                  <g class="kf-pcb-vias">
                    {vias.map((via: PcbVia) => {
                      const isNetHi =
                        this.hoveredNetName !== null && this.hoveredNetName === via.netName;
                      return (
                        <g key={via.id} data-net-name={via.netName}>
                          <circle
                            cx={via.x}
                            cy={via.y}
                            r={via.diameterMm * 0.5}
                            fill={isNetHi ? '#fef08a' : '#38bdf8'}
                            stroke="#0f172a"
                            stroke-width={0.08}
                          />
                          <circle cx={via.x} cy={via.y} r={via.drillMm * 0.5} fill="#090d14" />
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* Silkscreen & Component Courtyards */}
                {this.layers.silk && (
                  <g class="kf-pcb-silk">
                    {onBoardComponents.map((comp) => {
                      const crtW = Math.max(0.5, comp.courtyard.maxX - comp.courtyard.minX);
                      const crtH = Math.max(0.5, comp.courtyard.maxY - comp.courtyard.minY);
                      const isSelected = this.selectedComponentRef === comp.ref;
                      const isHovered = this.hoveredComponentRef === comp.ref;
                      const isKeyMod =
                        comp.block === 'mcu' ||
                        comp.block === 'power' ||
                        comp.block === 'peripherals' ||
                        comp.block === 'sbc';
                      const showLabel = isKeyMod || isSelected || isHovered || this.zoom >= 1.15;
                      const fontSize = isKeyMod ? 2.1 : 1.5;
                      const labelX = comp.x;
                      const labelY = comp.y;
                      const textFlip = this.flipBottomView
                        ? `translate(${labelX}, ${labelY}) scale(-1, 1) translate(${-labelX}, ${-labelY})`
                        : undefined;

                      return (
                        <g
                          key={`silk-${comp.ref}`}
                          data-comp-ref={comp.ref}
                          class="kf-pcb-comp-hit"
                        >
                          <rect
                            x={comp.courtyard.minX}
                            y={comp.courtyard.minY}
                            width={crtW}
                            height={crtH}
                            rx={0.25}
                            fill={isSelected ? 'rgb(56 189 248 / 12%)' : 'transparent'}
                            stroke={
                              isSelected
                                ? '#38bdf8'
                                : isHovered
                                  ? '#facc15'
                                  : isKeyMod
                                    ? getModuleBlockColor(comp.block)
                                    : silkStroke
                            }
                            stroke-opacity={isSelected || isHovered ? 0.95 : isKeyMod ? 0.72 : 0.36}
                            stroke-width={
                              isSelected || isHovered ? courtyardStrokeMm * 1.8 : courtyardStrokeMm
                            }
                          />
                          {showLabel && (
                            <text
                              x={labelX}
                              y={labelY}
                              text-anchor="middle"
                              dominant-baseline="central"
                              font-size={fontSize}
                              fill={isSelected ? '#38bdf8' : silkStroke}
                              fill-opacity={isKeyMod || isSelected ? 0.95 : 0.78}
                              font-weight={isKeyMod ? '700' : '600'}
                              class="kf-pcb-silk-ref"
                              pointer-events="none"
                              transform={textFlip}
                            >
                              {comp.ref}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </g>
                )}

                {/* Edge.Cuts Outline */}
                {this.layers.edge && (
                  <path
                    d={outlinePath}
                    fill="none"
                    stroke="#f59e0b"
                    stroke-width={outlineStrokeMm}
                    stroke-linejoin="round"
                    pointer-events="none"
                  />
                )}

                {/* Remaining Airwires (Ratsnest) */}
                {this.layers.ratsnest && effectiveDesign.ratsnest.length > 0 && (
                  <g class="kf-pcb-ratsnest" pointer-events="none">
                    {effectiveDesign.ratsnest.map((edge, idx) => {
                      const isNetHi =
                        this.hoveredNetName !== null && this.hoveredNetName === edge.netName;
                      return (
                        <line
                          key={`rat-${edge.netId}-${idx}`}
                          x1={edge.fromX}
                          y1={edge.fromY}
                          x2={edge.toX}
                          y2={edge.toY}
                          stroke={isNetHi ? '#fde047' : '#cbd5e1'}
                          stroke-opacity={isNetHi ? 0.95 : 0.48}
                          stroke-width={isNetHi ? ratsnestStrokeMm * 1.6 : ratsnestStrokeMm}
                          stroke-dasharray={`${(1.4 / scale) * 2.2} ${(1.1 / scale) * 2.2}`}
                        />
                      );
                    })}
                  </g>
                )}

                {/* DRC Violation Markers */}
                {this.layers.drc && drc.violations.length > 0 && (
                  <g class="kf-pcb-drc-markers" pointer-events="none">
                    {drc.violations.map((v, idx) => {
                      if (v.x === undefined || v.y === undefined) {
                        return null;
                      }
                      const isFocused = this.focusedDrcIndex === idx;
                      if (tracks.length === 0 && v.severity === 'warning' && !isFocused) {
                        return null;
                      }
                      const markerColor = v.severity === 'error' ? '#ef4444' : '#f59e0b';
                      const markerR = (isFocused ? 8 : 5) / scale;
                      return (
                        <g key={`drc-m-${idx}`}>
                          <circle
                            cx={v.x}
                            cy={v.y}
                            r={markerR}
                            fill={markerColor}
                            fill-opacity={isFocused ? 0.35 : 0.2}
                            stroke={isFocused ? '#ffffff' : markerColor}
                            stroke-width={(isFocused ? 2.2 : 1.4) / scale}
                          />
                          <line
                            x1={v.x - markerR * 0.65}
                            y1={v.y - markerR * 0.65}
                            x2={v.x + markerR * 0.65}
                            y2={v.y + markerR * 0.65}
                            stroke={markerColor}
                            stroke-width={1.5 / scale}
                          />
                          <line
                            x1={v.x + markerR * 0.65}
                            y1={v.y - markerR * 0.65}
                            x2={v.x - markerR * 0.65}
                            y2={v.y + markerR * 0.65}
                            stroke={markerColor}
                            stroke-width={1.5 / scale}
                          />
                        </g>
                      );
                    })}
                  </g>
                )}
              </g>

              {this.renderDimensionsMm(effectiveDesign, scale)}
            </g>
          </svg>

          {activeComponent && (
            <div key="pcb-comp-hud" class="kf-cad-hud" aria-live="polite">
              <span class="kf-cad-hud__kind">{activeComponent.block}</span>
              <strong>{formatComponentHudText(activeComponent)}</strong>
            </div>
          )}
        </div>
      </section>
    );
  }

  private renderTab1BoardAndRules(config: PcbConfig) {
    const rules = config.routingRules;

    return (
      <div key="pcb-tab-board" class="kf-pcb-tab-body">
        <div class="kf-pcb-group">
          <h4>Stackup &amp; Finish</h4>

          <div class="kf-pcb-field-row">
            <span class="kf-pcb-field-lbl">Copper Layers</span>
            <fieldset class="kf-pcb-seg-pair" aria-label="Copper layers">
              {([2, 4] as const).map((cnt) => (
                <button
                  key={`layers-${cnt}`}
                  type="button"
                  aria-pressed={String(config.layers === cnt)}
                  class={{ 'kf-pcb-seg-btn': true, '--active': config.layers === cnt }}
                  onClick={() => updatePcbConfig({ layers: cnt })}
                >
                  {`${cnt} Layers`}
                </button>
              ))}
            </fieldset>
          </div>

          <div class="kf-pcb-field-row">
            <span class="kf-pcb-field-lbl">Board Thickness</span>
            <div class="kf-pcb-chips">
              {PCB_THICKNESS_PRESETS.map((thk) => (
                <button
                  key={`pcb-thk-${thk}`}
                  type="button"
                  class={{
                    'kf-pcb-chip': true,
                    '--active': Math.abs(config.thicknessMm - thk) < 0.02,
                  }}
                  onClick={() => updatePcbConfig({ thicknessMm: thk })}
                >
                  {`${thk.toFixed(1)} mm`}
                </button>
              ))}
            </div>
          </div>

          <div class="kf-pcb-field-row">
            <span class="kf-pcb-field-lbl">Copper Weight</span>
            <fieldset class="kf-pcb-seg-pair" aria-label="Copper weight">
              {([1, 2] as const).map((oz) => (
                <button
                  key={`cu-${oz}`}
                  type="button"
                  aria-pressed={String(config.copperWeightOz === oz)}
                  class={{ 'kf-pcb-seg-btn': true, '--active': config.copperWeightOz === oz }}
                  onClick={() => updatePcbConfig({ copperWeightOz: oz })}
                >
                  {`${oz} oz`}
                </button>
              ))}
            </fieldset>
          </div>

          <ds-field label="Surface Finish">
            <ds-select
              key={`pcb-finish-${config.surfaceFinish}`}
              label="Surface finish"
              defaultValue={config.surfaceFinish}
              onValueChange={(e) => {
                const val = readSelectValue(e) as PcbFinish;
                if (val) updatePcbConfig({ surfaceFinish: val });
              }}
            >
              {PCB_FINISH_OPTIONS.map((opt) => (
                <option
                  key={opt.value}
                  value={opt.value}
                  selected={config.surfaceFinish === opt.value}
                >
                  {opt.label}
                </option>
              ))}
            </ds-select>
          </ds-field>

          <div class="kf-pcb-field-row">
            <span class="kf-pcb-field-lbl">Solder Mask Color</span>
            <fieldset class="kf-pcb-swatches" aria-label="Solder mask color">
              {PCB_MASK_COLORS.map((swatch) => (
                <button
                  key={swatch.value}
                  type="button"
                  title={swatch.label}
                  aria-label={swatch.label}
                  aria-pressed={String(config.solderMaskColor === swatch.value)}
                  class={{
                    'kf-pcb-swatch': true,
                    '--active': config.solderMaskColor === swatch.value,
                  }}
                  style={{
                    backgroundColor: swatch.fillHex,
                    borderColor:
                      config.solderMaskColor === swatch.value ? '#38bdf8' : swatch.borderHex,
                  }}
                  onClick={() => updatePcbConfig({ solderMaskColor: swatch.value })}
                />
              ))}
            </fieldset>
            <ds-select
              key={`pcb-mask-${config.solderMaskColor}`}
              label="Solder mask color"
              defaultValue={config.solderMaskColor}
              onValueChange={(e) => {
                const val = readSelectValue(e) as PcbSolderMaskColor;
                if (val) updatePcbConfig({ solderMaskColor: val });
              }}
            >
              {PCB_MASK_COLORS.map((opt) => (
                <option
                  key={opt.value}
                  value={opt.value}
                  selected={config.solderMaskColor === opt.value}
                >
                  {opt.label}
                </option>
              ))}
            </ds-select>
          </div>

          <div class="kf-pcb-field-row">
            <span class="kf-pcb-field-lbl">Silkscreen</span>
            <fieldset class="kf-pcb-seg-pair" aria-label="Silkscreen color">
              {PCB_SILKSCREEN_OPTIONS.map((opt) => (
                <button
                  key={`silk-${opt.value}`}
                  type="button"
                  aria-pressed={String(config.silkscreenColor === opt.value)}
                  class={{
                    'kf-pcb-seg-btn': true,
                    '--active': config.silkscreenColor === opt.value,
                  }}
                  onClick={() =>
                    updatePcbConfig({ silkscreenColor: opt.value as PcbSilkscreenColor })
                  }
                >
                  {opt.label}
                </button>
              ))}
            </fieldset>
          </div>
        </div>

        <div class="kf-pcb-group">
          <h4>Board Outline</h4>

          <ds-field label="Edge Shape">
            <ds-select
              key={`pcb-edge-${config.edgeCutShape}`}
              label="Board edge shape"
              defaultValue={config.edgeCutShape}
              onValueChange={(e) => {
                const val = readSelectValue(e) as PcbEdgeCutShape;
                if (val) updatePcbConfig({ edgeCutShape: val });
              }}
            >
              {PCB_EDGE_SHAPE_OPTIONS.map((opt) => (
                <option
                  key={opt.value}
                  value={opt.value}
                  selected={config.edgeCutShape === opt.value}
                >
                  {opt.label}
                </option>
              ))}
            </ds-select>
          </ds-field>

          <div class="kf-pcb-slider-field">
            <div class="kf-pcb-slider-field__head">
              <label htmlFor="kf-pcb-margin">Edge Margin</label>
              <div class="kf-pcb-num-wrap">
                <input
                  type="number"
                  class="kf-input kf-pcb-num"
                  aria-label="PCB edge margin (mm)"
                  min="0"
                  max="30"
                  step="0.5"
                  value={String(config.edgeMarginMm)}
                  onInput={(e) =>
                    this.handleRangeNumberInput(
                      e,
                      (v) => updatePcbConfig({ edgeMarginMm: v }),
                      0,
                      30,
                    )
                  }
                />
                <span>mm</span>
              </div>
            </div>
            <ds-range>
              <input
                id="kf-pcb-margin"
                type="range"
                min="1.5"
                max="15"
                step="0.5"
                value={String(Math.min(15, Math.max(1.5, config.edgeMarginMm)))}
                onInput={(e) =>
                  this.handleRangeNumberInput(e, (v) => updatePcbConfig({ edgeMarginMm: v }), 0, 30)
                }
              />
            </ds-range>
          </div>

          <div class="kf-pcb-slider-field">
            <div class="kf-pcb-slider-field__head">
              <label htmlFor="kf-pcb-radius">Corner Radius</label>
              <div class="kf-pcb-num-wrap">
                <input
                  type="number"
                  class="kf-input kf-pcb-num"
                  aria-label="PCB corner radius (mm)"
                  min="0"
                  max="20"
                  step="0.5"
                  value={String(config.cornerRadiusMm)}
                  onInput={(e) =>
                    this.handleRangeNumberInput(
                      e,
                      (v) => updatePcbConfig({ cornerRadiusMm: v }),
                      0,
                      20,
                    )
                  }
                />
                <span>mm</span>
              </div>
            </div>
            <ds-range>
              <input
                id="kf-pcb-radius"
                type="range"
                min="0"
                max="12"
                step="0.5"
                value={String(Math.min(12, Math.max(0, config.cornerRadiusMm)))}
                onInput={(e) =>
                  this.handleRangeNumberInput(
                    e,
                    (v) => updatePcbConfig({ cornerRadiusMm: v }),
                    0,
                    20,
                  )
                }
              />
            </ds-range>
          </div>
        </div>

        <div class="kf-pcb-group">
          <h4>Design Rules (JLCPCB)</h4>

          <div class="kf-pcb-rules-grid">
            <ds-field label="Signal Width (mm)">
              <input
                type="number"
                class="kf-input"
                min="0.1"
                max="2.0"
                step="0.05"
                value={String(rules.signalWidthMm)}
                onInput={(e) =>
                  this.handleRangeNumberInput(
                    e,
                    (v) => updatePcbRoutingRules({ signalWidthMm: v }),
                    0.1,
                    2.0,
                  )
                }
              />
            </ds-field>
            <ds-field label="Power Width (mm)">
              <input
                type="number"
                class="kf-input"
                min="0.2"
                max="3.0"
                step="0.05"
                value={String(rules.powerWidthMm)}
                onInput={(e) =>
                  this.handleRangeNumberInput(
                    e,
                    (v) => updatePcbRoutingRules({ powerWidthMm: v }),
                    0.2,
                    3.0,
                  )
                }
              />
            </ds-field>
            <ds-field label="Clearance (mm)">
              <input
                type="number"
                class="kf-input"
                min="0.1"
                max="2.0"
                step="0.02"
                value={String(rules.clearanceMm)}
                onInput={(e) =>
                  this.handleRangeNumberInput(
                    e,
                    (v) => updatePcbRoutingRules({ clearanceMm: v }),
                    0.1,
                    2.0,
                  )
                }
              />
            </ds-field>
            <ds-field label="Via Outer Ø (mm)">
              <input
                type="number"
                class="kf-input"
                min="0.3"
                max="2.0"
                step="0.05"
                value={String(rules.viaDiameterMm)}
                onInput={(e) =>
                  this.handleRangeNumberInput(
                    e,
                    (v) => updatePcbRoutingRules({ viaDiameterMm: v }),
                    0.3,
                    2.0,
                  )
                }
              />
            </ds-field>
            <ds-field label="Via Drill Ø (mm)">
              <input
                type="number"
                class="kf-input"
                min="0.15"
                max="1.5"
                step="0.05"
                value={String(rules.viaDrillMm)}
                onInput={(e) =>
                  this.handleRangeNumberInput(
                    e,
                    (v) => updatePcbRoutingRules({ viaDrillMm: v }),
                    0.15,
                    1.5,
                  )
                }
              />
            </ds-field>
            <ds-field label="External Router">
              <ds-select
                key={`pcb-engine-${config.autoRouteEngine}`}
                label="External router preference"
                defaultValue={config.autoRouteEngine}
                onValueChange={(e) => {
                  const val = readSelectValue(e) as PcbAutoRouteEngine;
                  if (val) updatePcbConfig({ autoRouteEngine: val });
                }}
              >
                {PCB_AUTOROUTE_ENGINE_OPTIONS.map((opt) => (
                  <option
                    key={opt.value}
                    value={opt.value}
                    selected={config.autoRouteEngine === opt.value}
                  >
                    {opt.label}
                  </option>
                ))}
              </ds-select>
            </ds-field>
          </div>

          <div class="kf-pcb-reset-row">
            <ds-trigger
              type="button"
              mods="sm,stl-2"
              onClick={() => {
                resetPcbConfig();
              }}
            >
              Reset PCB Defaults
            </ds-trigger>
          </div>
        </div>
      </div>
    );
  }

  private renderTab2Placement(effectiveDesign: PcbDesign, config: PcbConfig) {
    const keyModules = getKeyModules(effectiveDesign);
    const activeTargetRef = keyModules.some((m) => m.ref === this.placementTargetRef)
      ? this.placementTargetRef
      : (keyModules[0]?.ref ?? 'U1');

    const targetComp = effectiveDesign.components.find((c) => c.ref === activeTargetRef) ?? null;
    const currentOverride: PcbPlacementOverride = config.placementOverrides?.[activeTargetRef] ?? {
      dxMm: 0,
      dyMm: 0,
    };
    const activeSide = currentOverride.side ?? targetComp?.side ?? 'F.Cu';
    const activeRot = currentOverride.rotationDeg ?? targetComp?.rotationDeg ?? 0;

    const applyOverridePatch = (patch: Partial<PcbPlacementOverride>): void => {
      setPcbPlacementOverride(activeTargetRef, {
        dxMm: patch.dxMm ?? currentOverride.dxMm ?? 0,
        dyMm: patch.dyMm ?? currentOverride.dyMm ?? 0,
        ...(patch.rotationDeg !== undefined
          ? { rotationDeg: patch.rotationDeg }
          : currentOverride.rotationDeg !== undefined
            ? { rotationDeg: currentOverride.rotationDeg }
            : {}),
        ...(patch.side !== undefined
          ? { side: patch.side }
          : currentOverride.side !== undefined
            ? { side: currentOverride.side }
            : {}),
      });
    };

    const selectedComp = this.selectedComponentRef
      ? (effectiveDesign.components.find((c) => c.ref === this.selectedComponentRef) ?? null)
      : targetComp;

    return (
      <div key="pcb-tab-placement" class="kf-pcb-tab-body">
        <div class="kf-pcb-group">
          <h4>Controller &amp; USB Cutout</h4>
          <ds-field label="Controller Placement">
            <ds-select
              key={`pcb-ctrl-pos-${config.controllerPlacement}`}
              label="Controller placement"
              defaultValue={config.controllerPlacement}
              onValueChange={(e) => {
                const val = readSelectValue(e) as PcbControllerPlacement;
                if (val) updatePcbConfig({ controllerPlacement: val });
              }}
            >
              {PCB_CONTROLLER_PLACEMENT_OPTIONS.map((opt) => (
                <option
                  key={opt.value}
                  value={opt.value}
                  selected={config.controllerPlacement === opt.value}
                >
                  {opt.label}
                </option>
              ))}
            </ds-select>
          </ds-field>

          <ds-field label="USB Cutout Side">
            <ds-select
              key={`pcb-usb-side-${config.usbCutoutSide}`}
              label="USB cutout side"
              defaultValue={config.usbCutoutSide}
              onValueChange={(e) => {
                const val = readSelectValue(e) as 'top' | 'left' | 'right';
                if (val) updatePcbConfig({ usbCutoutSide: val });
              }}
            >
              {PCB_USB_SIDE_OPTIONS.map((opt) => (
                <option
                  key={opt.value}
                  value={opt.value}
                  selected={config.usbCutoutSide === opt.value}
                >
                  {opt.label}
                </option>
              ))}
            </ds-select>
          </ds-field>
        </div>

        <div class="kf-pcb-group">
          <h4>Fine Module Placement</h4>
          <ds-field label="Target Module">
            <ds-select
              key={`pcb-target-${activeTargetRef}-${keyModules.length}`}
              label="Module to fine-place"
              defaultValue={activeTargetRef}
              onValueChange={(e) => {
                const val = readSelectValue(e);
                if (val) {
                  this.placementTargetRef = val;
                  this.selectedComponentRef = val;
                }
              }}
            >
              {keyModules.map((mod) => (
                <option key={mod.ref} value={mod.ref} selected={activeTargetRef === mod.ref}>
                  {`${mod.ref} — ${mod.value} (${mod.side})`}
                </option>
              ))}
            </ds-select>
          </ds-field>

          <div class="kf-pcb-nudge-block">
            <div class="kf-pcb-slider-field__head">
              <label htmlFor="kf-pcb-dx">ΔX Offset (mm)</label>
              <input
                id="kf-pcb-dx"
                type="number"
                class="kf-input kf-pcb-num"
                min="-120"
                max="120"
                step="0.5"
                value={String(currentOverride.dxMm ?? 0)}
                onInput={(e) =>
                  this.handleRangeNumberInput(e, (v) => applyOverridePatch({ dxMm: v }), -120, 120)
                }
              />
            </div>
            <div class="kf-pcb-nudge-row">
              {([-5, -1, 1, 5] as const).map((step) => (
                <button
                  key={`dx-${step}`}
                  type="button"
                  class="kf-pcb-chip"
                  onClick={() => applyOverridePatch({ dxMm: (currentOverride.dxMm ?? 0) + step })}
                >
                  {step > 0 ? `+${step}` : String(step)}
                </button>
              ))}
            </div>
          </div>

          <div class="kf-pcb-nudge-block">
            <div class="kf-pcb-slider-field__head">
              <label htmlFor="kf-pcb-dy">ΔY Offset (mm)</label>
              <input
                id="kf-pcb-dy"
                type="number"
                class="kf-input kf-pcb-num"
                min="-120"
                max="120"
                step="0.5"
                value={String(currentOverride.dyMm ?? 0)}
                onInput={(e) =>
                  this.handleRangeNumberInput(e, (v) => applyOverridePatch({ dyMm: v }), -120, 120)
                }
              />
            </div>
            <div class="kf-pcb-nudge-row">
              {([-5, -1, 1, 5] as const).map((step) => (
                <button
                  key={`dy-${step}`}
                  type="button"
                  class="kf-pcb-chip"
                  onClick={() => applyOverridePatch({ dyMm: (currentOverride.dyMm ?? 0) + step })}
                >
                  {step > 0 ? `+${step}` : String(step)}
                </button>
              ))}
            </div>
          </div>

          <div class="kf-pcb-field-row">
            <span class="kf-pcb-field-lbl">Rotation</span>
            <div class="kf-pcb-chips">
              {([0, 90, 180, 270] as const).map((deg) => (
                <button
                  key={`rot-${deg}`}
                  type="button"
                  class={{
                    'kf-pcb-chip': true,
                    '--active': Math.abs((((activeRot % 360) + 360) % 360) - deg) < 0.1,
                  }}
                  onClick={() => applyOverridePatch({ rotationDeg: deg })}
                >
                  {`${deg}°`}
                </button>
              ))}
            </div>
          </div>

          <div class="kf-pcb-field-row">
            <span class="kf-pcb-field-lbl">PCB Side</span>
            <fieldset class="kf-pcb-seg-pair" aria-label="Module PCB side">
              {(['F.Cu', 'B.Cu'] as const).map((sideOpt) => (
                <button
                  key={`side-${sideOpt}`}
                  type="button"
                  aria-pressed={String(activeSide === sideOpt)}
                  class={{ 'kf-pcb-seg-btn': true, '--active': activeSide === sideOpt }}
                  onClick={() => applyOverridePatch({ side: sideOpt })}
                >
                  {sideOpt}
                </button>
              ))}
            </fieldset>
          </div>

          <div class="kf-pcb-placement-actions">
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => setPcbPlacementOverride(activeTargetRef, null)}
            >
              Reset Module
            </ds-trigger>
            <ds-trigger type="button" mods="xs,stl-2" onClick={() => clearPcbPlacementOverrides()}>
              Reset All Overrides
            </ds-trigger>
          </div>
        </div>

        <div class="kf-pcb-group">
          <h4>Selected Component Inspector</h4>
          {selectedComp ? (
            <div class="kf-pcb-comp-card">
              <div class="kf-pcb-comp-card__head">
                <strong>{`${selectedComp.ref} · ${selectedComp.value}`}</strong>
                <ds-badge type={selectedComp.side === 'F.Cu' ? 'info' : 'neutral'}>
                  {selectedComp.side}
                </ds-badge>
              </div>
              <dl class="kf-pcb-kv">
                <div>
                  <dt>Block</dt>
                  <dd>{selectedComp.block}</dd>
                </div>
                <div>
                  <dt>Footprint</dt>
                  <dd>{selectedComp.footprintName}</dd>
                </div>
                <div>
                  <dt>World Pos</dt>
                  <dd>{`(${selectedComp.x.toFixed(2)}, ${selectedComp.y.toFixed(2)}) mm · ${selectedComp.rotationDeg}°`}</dd>
                </div>
                {selectedComp.lcsc && (
                  <div>
                    <dt>LCSC</dt>
                    <dd>{selectedComp.lcsc}</dd>
                  </div>
                )}
                {selectedComp.mpn && (
                  <div>
                    <dt>MPN</dt>
                    <dd>{selectedComp.mpn}</dd>
                  </div>
                )}
              </dl>

              {Object.keys(selectedComp.pinNets).length > 0 && (
                <div class="kf-pcb-mini-table-wrap">
                  <table class="kf-pcb-mini-table">
                    <thead>
                      <tr>
                        <th>Pin</th>
                        <th>Net</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(selectedComp.pinNets).map(([pinNum, netName]) => (
                        <tr key={`pin-${pinNum}`}>
                          <td>
                            <code>{pinNum}</code>
                          </td>
                          <td>
                            <code>{netName || 'NC'}</code>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <p class="kf-pcb-muted">
              Click any component on the PCB canvas to inspect its pads &amp; nets.
            </p>
          )}
        </div>
      </div>
    );
  }

  private renderTab3PinoutAndBuses(
    effectiveDesign: PcbDesign,
    plan: HardwarePlanResult,
    plainProject: ReturnType<typeof toPlainProjectForPcb>,
  ) {
    const sbcCfg = plainProject.hardware.sbc;
    const sbcHeaderRef =
      sbcCfg.enabled && sbcCfg.keyboardLink === 'internal-usb-jst'
        ? 'J_SBC_USB'
        : sbcCfg.enabled && sbcCfg.keyboardLink === 'uart'
          ? 'J_SBC_UART'
          : null;

    const topNets = [...effectiveDesign.nets]
      .sort((a, b) => b.pins.length - a.pins.length || a.name.localeCompare(b.name))
      .slice(0, 12);

    return (
      <div key="pcb-tab-pinout" class="kf-pcb-tab-body">
        <div class="kf-pcb-group">
          <div class="kf-pcb-group__head">
            <h4>Controller Pinout</h4>
            <ds-badge type={plan.pins.overflow > 0 ? 'error' : 'info'}>
              {`${plan.pins.usedGpio} / ${plan.pins.availableGpio} GPIO`}
            </ds-badge>
          </div>
          <p class="kf-pcb-muted">{`${plan.controller.name} · ${plan.controller.mcu}`}</p>

          <div class="kf-pcb-mini-table-wrap kf-pcb-mini-table-wrap--tall">
            <table class="kf-pcb-mini-table">
              <thead>
                <tr>
                  <th>Side</th>
                  <th>Pin</th>
                  <th>Label</th>
                  <th>Signal</th>
                  <th>Role</th>
                </tr>
              </thead>
              <tbody>
                {plan.pins.assignments.map((assign) => (
                  <tr key={`${assign.side}-${assign.position}`}>
                    <td>{assign.side === 'left' ? 'L' : 'R'}</td>
                    <td>{assign.position}</td>
                    <td>
                      <code>{assign.mcuPin ?? assign.label}</code>
                    </td>
                    <td>
                      <code>{assign.signal}</code>
                    </td>
                    <td>
                      <span class="kf-pcb-role-pill">{assign.role}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div class="kf-pcb-group">
          <div class="kf-pcb-group__head">
            <h4>I2C Bus &amp; Addresses</h4>
            <ds-badge type={plan.buses.i2c.conflicts.length > 0 ? 'error' : 'neutral'}>
              {plan.buses.i2c.enabled ? 'Active' : 'Unused'}
            </ds-badge>
          </div>

          {plan.buses.i2c.enabled ? (
            <div class="kf-pcb-bus-box">
              <div class="kf-pcb-bus-meta">
                <span>{`SDA: ${plan.buses.i2c.sda ?? '—'} · SCL: ${plan.buses.i2c.scl ?? '—'}`}</span>
                <span>Pull-ups: R_SDA, R_SCL (4.7kΩ)</span>
              </div>
              {plan.buses.i2c.conflicts.length > 0 && (
                <ds-alert type="error" heading="I2C Address Conflict" mods="kf-pcb-alert">
                  <p class="kf-pcb-alert__msg">
                    {plan.buses.i2c.conflicts
                      .map((c) => `${c.address}: ${c.devices.join(', ')}`)
                      .join(' · ')}
                  </p>
                </ds-alert>
              )}
              {plan.buses.i2c.devices.length > 0 ? (
                <table class="kf-pcb-mini-table">
                  <thead>
                    <tr>
                      <th>Device</th>
                      <th>Addr</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.buses.i2c.devices.map((dev) => (
                      <tr key={dev.id}>
                        <td>{dev.name}</td>
                        <td>
                          <code>{dev.address}</code>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p class="kf-pcb-muted">No I2C slave devices configured.</p>
              )}
            </div>
          ) : (
            <p class="kf-pcb-muted">I2C bus not active for current peripherals.</p>
          )}
        </div>

        <div class="kf-pcb-group">
          <div class="kf-pcb-group__head">
            <h4>SPI &amp; SBC Interconnect</h4>
            <ds-badge type={plan.buses.spi.enabled ? 'info' : 'neutral'}>
              {plan.buses.spi.enabled ? 'SPI On' : 'SPI Off'}
            </ds-badge>
          </div>
          {plan.buses.spi.enabled ? (
            <div class="kf-pcb-bus-box">
              <div class="kf-pcb-bus-meta">
                <span>
                  {`MOSI: ${plan.buses.spi.mosi ?? '—'} · SCK: ${plan.buses.spi.sck ?? '—'}${plan.buses.spi.miso ? ` · MISO: ${plan.buses.spi.miso}` : ''}`}
                </span>
              </div>
              {plan.buses.spi.devices.map((dev) => (
                <div key={dev.id} class="kf-pcb-bus-row">
                  <span>{dev.name}</span>
                  <code>{`CS: ${dev.csPin ?? '—'}`}</code>
                </div>
              ))}
            </div>
          ) : (
            <p class="kf-pcb-muted">No SPI peripherals configured.</p>
          )}

          <div class="kf-pcb-bus-box">
            <div class="kf-pcb-bus-meta">
              <strong>{`SBC Link: ${sbcCfg.enabled ? sbcCfg.keyboardLink : 'Disabled'}`}</strong>
              {sbcHeaderRef && <code>{`Header: ${sbcHeaderRef}`}</code>}
              {plan.buses.uart.enabled && (
                <span>{`TX: ${plan.buses.uart.tx ?? '—'} · RX: ${plan.buses.uart.rx ?? '—'}`}</span>
              )}
            </div>
          </div>
        </div>

        <div class="kf-pcb-group">
          <div class="kf-pcb-group__head">
            <h4>Power Rails &amp; Top Nets</h4>
            <span class="kf-pcb-muted">{`${effectiveDesign.nets.length} nets`}</span>
          </div>
          <div class="kf-pcb-rails-row">
            {effectiveDesign.powerRails.map((rail) => (
              <ds-badge key={rail} type="warning">
                {rail}
              </ds-badge>
            ))}
          </div>
          <div class="kf-pcb-mini-table-wrap">
            <table class="kf-pcb-mini-table">
              <thead>
                <tr>
                  <th>Net</th>
                  <th>Class</th>
                  <th>Pins</th>
                </tr>
              </thead>
              <tbody>
                {topNets.map((net) => (
                  <tr key={net.id}>
                    <td>
                      <code>{net.name}</code>
                    </td>
                    <td>{net.netClass}</td>
                    <td>{net.pins.length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  private renderTab4RoutingAndExport(
    plainProject: ReturnType<typeof toPlainProjectForPcb>,
    baseDesign: PcbDesign,
    designKey: string,
    effectiveDesign: PcbDesign,
    drc: PcbDrcReport,
  ) {
    const hasRoutes = this.routingResult !== null && this.routingDesignKey === designKey;
    const activeResult = hasRoutes ? this.routingResult : null;
    const tools = appState.localTools;

    return (
      <div key="pcb-tab-routing" class="kf-pcb-tab-body">
        <div class="kf-pcb-group">
          <h4>Integrated 2-Layer Autorouter</h4>

          <div class="kf-pcb-field-row">
            <span class="kf-pcb-field-lbl">Routing Grid Step</span>
            <fieldset class="kf-pcb-seg-pair" aria-label="Autorouter grid step">
              {([0.5, 1.0] as const).map((step) => (
                <button
                  key={`grid-${step}`}
                  type="button"
                  aria-pressed={String(this.routerGridStepMm === step)}
                  class={{
                    'kf-pcb-seg-btn': true,
                    '--active': this.routerGridStepMm === step,
                  }}
                  onClick={() => {
                    this.routerGridStepMm = step;
                  }}
                >
                  {step === 0.5 ? '0.5 mm (Fine)' : '1.0 mm (Fast)'}
                </button>
              ))}
            </fieldset>
          </div>

          <div class="kf-pcb-toggle-row">
            <div>
              <strong>Route GND Explicitly</strong>
              <span>Add copper GND tracks alongside the B.Cu pour.</span>
            </div>
            <ds-toggle
              type="switch"
              label="Route GND explicitly"
              checked={this.routerRouteGround}
              onToggle={(e) => {
                this.routerRouteGround = readToggleChecked(e);
              }}
            />
          </div>

          <div class="kf-pcb-router-actions">
            <ds-trigger
              type="button"
              mods={this.isRouting ? 'sm,stl-2' : 'sm,stl-1'}
              onClick={() => {
                void this.handleRunAutorouter(baseDesign, designKey);
              }}
            >
              {this.isRouting && <ds-icon type="loading" />}
              <span>{this.isRouting ? 'Cancel Autorouter' : 'Run Autorouter'}</span>
            </ds-trigger>

            {hasRoutes && (
              <ds-trigger type="button" mods="sm,stl-2" onClick={this.handleClearRoutes}>
                Clear Routes
              </ds-trigger>
            )}
          </div>

          {this.isRouting && (
            <div key="routing-progress" class="kf-pcb-progress">
              <ds-loader inline showLabel label="Routing 2-layer PCB in worker…" />
            </div>
          )}

          <div class="kf-pcb-kpi-grid">
            <div class="kf-pcb-kpi">
              <span>Tracks</span>
              <strong>{effectiveDesign.tracks?.length ?? 0}</strong>
            </div>
            <div class="kf-pcb-kpi">
              <span>Vias</span>
              <strong>{effectiveDesign.vias?.length ?? 0}</strong>
            </div>
            <div class="kf-pcb-kpi">
              <span>Length</span>
              <strong>
                {activeResult ? `${activeResult.stats.totalLengthMm.toFixed(1)} mm` : '—'}
              </strong>
            </div>
            <div class="kf-pcb-kpi">
              <span>Completion</span>
              <strong>{`${drc.completionPct.toFixed(1)}%`}</strong>
            </div>
            <div class="kf-pcb-kpi">
              <span>Duration</span>
              <strong>{activeResult ? `${activeResult.stats.durationMs} ms` : '—'}</strong>
            </div>
            <div class="kf-pcb-kpi">
              <span>DRC Errors</span>
              <strong>{drc.errorCount}</strong>
            </div>
          </div>
        </div>

        <div class="kf-pcb-group">
          <h4>Specctra DSN / SES Round-Trip</h4>
          <p class="kf-pcb-muted">
            Export `.dsn` for Freerouting or `fastroute`, then import the routed `.ses` back into
            the studio.
          </p>
          <div class="kf-pcb-router-actions">
            <ds-trigger
              type="button"
              mods="sm,stl-2"
              onClick={() => {
                void this.handleExportSingle(plainProject, effectiveDesign, 'dsn');
              }}
            >
              Export .dsn
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="sm,stl-2"
              onClick={() => {
                void this.handleImportSes(baseDesign, designKey);
              }}
            >
              Import .ses
            </ds-trigger>
          </div>
        </div>

        <div class="kf-pcb-group">
          <h4>Individual KiCad &amp; Fab Exports</h4>
          <div class="kf-pcb-export-grid">
            {(
              [
                ['kicad_pro', '.kicad_pro'],
                ['kicad_sch', '.kicad_sch'],
                ['kicad_pcb', '.kicad_pcb'],
                ['dsn', '.dsn'],
                ['kicad_jobset', '.kicad_jobset'],
                ['workflow_yml', 'build-pcb.yml'],
                ['bom_csv', 'jlcpcb-bom.csv'],
                ['cpl_csv', 'jlcpcb-cpl.csv'],
              ] as const
            ).map(([kind, label]) => (
              <ds-trigger
                key={kind}
                type="button"
                mods="xs,stl-2"
                onClick={() => {
                  void this.handleExportSingle(plainProject, effectiveDesign, kind);
                }}
              >
                {label}
              </ds-trigger>
            ))}
          </div>

          <ds-trigger
            type="button"
            mods="sm,stl-1,kf-pcb-zip-btn"
            onClick={() => {
              void this.handleExportZip(plainProject, effectiveDesign, drc);
            }}
          >
            Export KiCad &amp; Fab ZIP
          </ds-trigger>
        </div>

        <div class="kf-pcb-group">
          <div class="kf-pcb-group__head">
            <h4>Desktop Local Tools</h4>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => {
                void refreshLocalTools();
              }}
            >
              <ds-icon type="refresh" />
              <span>Detect Tools</span>
            </ds-trigger>
          </div>

          <div class="kf-pcb-tools-list">
            <div class="kf-pcb-tool-row">
              <span>kicad-cli</span>
              <ds-badge type={tools.kicadCli ? 'success' : 'neutral'}>
                {tools.kicadCli ?? 'Not detected'}
              </ds-badge>
            </div>
            <div class="kf-pcb-tool-row">
              <span>fastroute</span>
              <ds-badge type={tools.fastroute ? 'success' : 'neutral'}>
                {tools.fastroute ?? 'Not detected'}
              </ds-badge>
            </div>
            <div class="kf-pcb-tool-row">
              <span>freerouting</span>
              <ds-badge type={tools.freerouting ? 'success' : 'neutral'}>
                {tools.freerouting ?? 'Not detected'}
              </ds-badge>
            </div>
          </div>

          <p class="kf-pcb-muted">
            {appState.runtime === 'tauri'
              ? 'Desktop Tauri mode can invoke installed kicad-cli, fastroute, and Freerouting binaries directly.'
              : 'Web browser mode uses the integrated 2-layer Web Worker autorouter and downloads KiCad 9 / JLCPCB packs directly.'}
          </p>
        </div>
      </div>
    );
  }

  private renderInspector(
    plainProject: ReturnType<typeof toPlainProjectForPcb>,
    baseDesign: PcbDesign,
    designKey: string,
    effectiveDesign: PcbDesign,
    drc: PcbDrcReport,
  ) {
    const config = effectiveDesign.config;

    return (
      <aside class="kf-pcb-inspector" aria-label="PCB parameters, placement, pinout, and export">
        <div class="kf-pcb-tabs" role="tablist" aria-label="PCB studio inspector tabs">
          {PCB_INSPECTOR_TABS.map((tab, idx) => {
            const active = this.activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={String(active)}
                class={{ 'kf-pcb-tab': true, '--active': active }}
                onClick={() => {
                  this.activeTab = tab.id;
                }}
              >
                <span class="kf-pcb-tab__num" aria-hidden="true">
                  {idx + 1}
                </span>
                <span class="kf-pcb-tab__lbl">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div class="kf-pcb-inspector__scroll">
          {this.activeTab === 'board' && this.renderTab1BoardAndRules(config)}
          {this.activeTab === 'placement' && this.renderTab2Placement(effectiveDesign, config)}
          {this.activeTab === 'pinout' &&
            this.renderTab3PinoutAndBuses(
              effectiveDesign,
              effectiveDesign.hardwarePlan,
              plainProject,
            )}
          {this.activeTab === 'routing' &&
            this.renderTab4RoutingAndExport(
              plainProject,
              baseDesign,
              designKey,
              effectiveDesign,
              drc,
            )}
        </div>
      </aside>
    );
  }

  render() {
    const { plainProject, baseDesign, designKey, effectiveDesign, drc, validation } =
      this.getMemoizedContext();

    this.latestBoardBounds = effectiveDesign.outline.bounds;
    this.latestBoardWidthMm = effectiveDesign.outline.widthMm;
    this.latestBoardHeightMm = effectiveDesign.outline.heightMm;

    return (
      <Host class="kf-pcb-studio">
        {this.renderHeaderStrip(
          plainProject,
          baseDesign,
          designKey,
          effectiveDesign,
          drc,
          validation,
        )}
        {this.renderDrcDrawer(effectiveDesign, drc, validation)}

        <div class="kf-pcb-workspace">
          {this.renderLeftSidebar(effectiveDesign, drc, effectiveDesign.config)}
          {this.renderViewport(effectiveDesign, drc)}
          {this.renderInspector(plainProject, baseDesign, designKey, effectiveDesign, drc)}
        </div>
      </Host>
    );
  }
}
