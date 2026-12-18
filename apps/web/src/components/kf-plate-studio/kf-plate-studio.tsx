import type { PlateCutoutStandard, PlateMaterial, PlateMountStyle } from '@keyforge/core-model';
import {
  generatePlateStack,
  type PlateCutout,
  type PlateLayer,
  type PlateLayerId,
  type PlateStackResult,
  polygonBounds,
} from '@keyforge/plate-engine';
import { Component, Element, Host, h, State } from '@stencil/core';
import { state as appState } from '../../global/app-store';
import { projectState, resetPlateConfig, updatePlateConfig } from '../../global/project-store';
import {
  buildPlateFilename,
  exportPlateLayerFile,
  exportPlateStackZip,
  type PlateExportFormat,
} from './plate-export-helpers';
import {
  buildLayerBodyEvenOddPath,
  CUTOUT_STANDARD_OPTIONS,
  countLayerCutouts,
  formatCutoutHudText,
  formatKerfHint,
  getCutoutSemanticGroup,
  getCutoutStrokeColor,
  MOUNT_STYLE_OPTIONS,
  MOUNTING_HOLE_PRESETS,
  PLATE_LEGEND_ITEMS,
  PLATE_MATERIAL_OPTIONS,
  type PlateViewMode,
  polygonToSvgPath,
  readSelectValue,
  readToggleChecked,
  THICKNESS_PRESETS_MM,
  toPlainProjectForPlates,
} from './plate-studio-helpers';

const BASE_PX_PER_MM = 3;
const MIN_STUDIO_ZOOM = 0.25;
const MAX_STUDIO_ZOOM = 8;

function clampStudioZoom(value: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.round(Math.min(MAX_STUDIO_ZOOM, Math.max(MIN_STUDIO_ZOOM, value)) * 100) / 100;
}

interface ExportStatus {
  kind: 'success' | 'error';
  text: string;
}

@Component({
  tag: 'kf-plate-studio',
  styleUrl: 'kf-plate-studio.scss',
  shadow: false,
})
export class KfPlateStudio {
  @Element() hostEl!: HTMLElement;

  @State() private activeLayerId: PlateLayerId = 'switch-plate';
  @State() private viewMode: PlateViewMode = 'preview';
  @State() private showDimensions = true;
  @State() private showGrid = true;
  @State() private showCutoutLabels = false;
  @State() private showWarnings = false;
  @State() private zipOnlyRecommended = true;
  @State() private hoveredCutoutId: string | null = null;
  @State() private exportStatus: ExportStatus | null = null;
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
  private latestActiveLayer: PlateLayer | null = null;
  private lastAutoFitKey = '';
  private panSession: {
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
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
          this.latestActiveLayer
        ) {
          this.fitLayerToViewport(this.latestActiveLayer);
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
      this.latestActiveLayer &&
      this.viewportEl &&
      this.viewportEl.clientWidth > 60 &&
      this.viewportEl.clientHeight > 60
    ) {
      const key = `${this.latestActiveLayer.id}:${this.latestActiveLayer.widthMm.toFixed(2)}:${this.latestActiveLayer.heightMm.toFixed(2)}`;
      if (key !== this.lastAutoFitKey) {
        this.lastAutoFitKey = key;
        this.fitLayerToViewport(this.latestActiveLayer);
      }
    }
  }

  disconnectedCallback(): void {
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

  private setTransientStatus(kind: ExportStatus['kind'], text: string): void {
    this.exportStatus = { kind, text };
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
    }
    this.statusTimer = setTimeout(() => {
      this.exportStatus = null;
      this.statusTimer = undefined;
    }, 4500);
  }

  private fitLayerToViewport(layer: PlateLayer): void {
    const container = this.viewportEl;
    if (!container) {
      return;
    }
    const viewW = container.clientWidth;
    const viewH = container.clientHeight;
    if (viewW <= 0 || viewH <= 0) {
      return;
    }

    const plateW = Math.max(10, layer.widthMm);
    const plateH = Math.max(10, layer.heightMm);
    const padLeft = 36;
    const padTop = this.showDimensions ? 54 : 36;
    const padRight = this.showDimensions ? 60 : 36;
    const padBottom = 44;

    const availW = Math.max(100, viewW - padLeft - padRight);
    const availH = Math.max(100, viewH - padTop - padBottom);
    const scaleX = availW / (plateW * BASE_PX_PER_MM);
    const scaleY = availH / (plateH * BASE_PX_PER_MM);
    const nextZoom = clampStudioZoom(Math.min(scaleX, scaleY, 5));
    const totalScale = nextZoom * BASE_PX_PER_MM;

    const centerMmX = layer.bounds.minX + plateW * 0.5;
    const centerMmY = layer.bounds.minY + plateH * 0.5;
    this.lastAutoFitKey = `${layer.id}:${layer.widthMm.toFixed(2)}:${layer.heightMm.toFixed(2)}`;
    this.zoom = nextZoom;
    this.panX = Math.round((padLeft + availW * 0.5 - centerMmX * totalScale) * 100) / 100;
    this.panY = Math.round((padTop + availH * 0.5 - centerMmY * totalScale) * 100) / 100;
  }

  private handleFitClick = (layer: PlateLayer): void => {
    this.hasUserViewportInteraction = false;
    this.fitLayerToViewport(layer);
  };

  private handleZoomButton = (factor: number): void => {
    const container = this.viewportEl;
    const viewW = container?.clientWidth ?? 600;
    const viewH = container?.clientHeight ?? 400;
    const anchorX = viewW * 0.5;
    const anchorY = viewH * 0.5;
    this.zoomAtPoint(anchorX, anchorY, factor);
  };

  private zoomAtPoint(localX: number, localY: number, factor: number): void {
    this.hasUserViewportInteraction = true;
    const oldScale = this.zoom * BASE_PX_PER_MM;
    const nextZoom = clampStudioZoom(this.zoom * factor);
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
    const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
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
    };
  };

  private handlePointerMove = (event: PointerEvent): void => {
    const session = this.panSession;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }
    this.panX =
      Math.round((session.startPanX + (event.clientX - session.startClientX)) * 100) / 100;
    this.panY =
      Math.round((session.startPanY + (event.clientY - session.startClientY)) * 100) / 100;
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const session = this.panSession;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }
    this.svgEl?.releasePointerCapture?.(event.pointerId);
    this.panSession = null;
    this.isPanning = false;
  };

  private handleSvgMouseMove = (event: MouseEvent): void => {
    if (this.panSession) {
      return;
    }
    const target = event.target as Element | null;
    const cutoutId = target?.closest('[data-cutout-id]')?.getAttribute('data-cutout-id') ?? null;
    if (cutoutId !== this.hoveredCutoutId) {
      this.hoveredCutoutId = cutoutId;
    }
  };

  private handleSvgMouseLeave = (): void => {
    if (this.hoveredCutoutId !== null) {
      this.hoveredCutoutId = null;
    }
  };

  private handleExportLayer = async (
    projectSlug: string,
    layer: PlateLayer,
    format: PlateExportFormat,
  ): Promise<void> => {
    try {
      const filename = buildPlateFilename(projectSlug, layer.id, format);
      const result = await exportPlateLayerFile(projectSlug, layer, format);
      if (!result.saved) {
        return;
      }
      if (format === 'stl') {
        const suffix = result.watertight ? ' · Watertight STL' : '';
        this.setTransientStatus('success', `Saved ${filename}${suffix}`);
      } else {
        this.setTransientStatus('success', `Saved ${filename}`);
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.setTransientStatus('error', `Export failed: ${detail}`);
    }
  };

  private handleExportZip = async (
    plainProject: ReturnType<typeof toPlainProjectForPlates>,
    stack: PlateStackResult,
  ): Promise<void> => {
    try {
      const result = await exportPlateStackZip(plainProject, stack, {
        onlyRecommended: this.zipOnlyRecommended,
      });
      if (!result.saved) {
        return;
      }
      const count = this.zipOnlyRecommended
        ? stack.layers.filter((l) => l.recommended).length
        : stack.layers.length;
      const slug = plainProject.slug || 'keyboard';
      this.setTransientStatus('success', `Saved ${slug}-plates-pack.zip (${count} layers)`);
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

  private renderHeaderStrip(
    plainProject: ReturnType<typeof toPlainProjectForPlates>,
    stack: PlateStackResult,
    activeLayer: PlateLayer,
  ) {
    const counts = countLayerCutouts(activeLayer);
    const warnCount = stack.warnings.length;
    const hasWarnOrError = stack.warnings.some(
      (w) => w.severity === 'warning' || w.severity === 'error',
    );
    const warnBadgeType = warnCount === 0 ? 'success' : hasWarnOrError ? 'warning' : 'info';

    return (
      <section class="kf-plate-header" aria-label="Plate summary and exports">
        <div class="kf-plate-header__stats">
          <div class="kf-plate-stat">
            <span class="kf-plate-stat__label">Active Layer</span>
            <div class="kf-plate-stat__val-row">
              <strong>{activeLayer.name}</strong>
              <ds-badge type={activeLayer.recommended ? 'success' : 'neutral'}>
                {`${activeLayer.thicknessMm.toFixed(1)} mm ×${activeLayer.quantity}`}
              </ds-badge>
            </div>
          </div>

          <div class="kf-plate-stat">
            <span class="kf-plate-stat__label">Dimensions</span>
            <strong>{`${activeLayer.widthMm.toFixed(1)} × ${activeLayer.heightMm.toFixed(1)} mm`}</strong>
          </div>

          <div class="kf-plate-stat">
            <span class="kf-plate-stat__label">Cutouts</span>
            <strong class="kf-plate-stat__cutouts">
              {`${counts.switches} Switches · ${counts.stabilizers} Stabs · ${counts.peripherals} Periph · ${counts.holes} Holes`}
            </strong>
          </div>

          <div class="kf-plate-stat">
            <span class="kf-plate-stat__label">Rec. Stack</span>
            <strong>{`${stack.summary.totalThicknessMm.toFixed(1)} mm`}</strong>
          </div>

          <div class="kf-plate-stat">
            <span class="kf-plate-stat__label">Checks</span>
            <button
              type="button"
              class="kf-plate-warn-btn"
              aria-expanded={warnCount > 0 ? String(this.showWarnings) : undefined}
              disabled={warnCount === 0}
              onClick={() => {
                if (warnCount > 0) {
                  this.showWarnings = !this.showWarnings;
                }
              }}
            >
              <ds-badge type={warnBadgeType}>
                {warnCount === 0 ? '0 Warnings' : `${warnCount} Info/Warn`}
              </ds-badge>
            </button>
          </div>
        </div>

        <div class="kf-plate-header__actions">
          {this.exportStatus && (
            <ds-badge
              key="export-status"
              type={this.exportStatus.kind === 'error' ? 'error' : 'success'}
              mods="kf-export-status"
            >
              {this.exportStatus.text}
            </ds-badge>
          )}

          <div class="kf-plate-export-btns">
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => {
                void this.handleExportLayer(plainProject.slug, activeLayer, 'svg-laser');
              }}
            >
              SVG (Laser)
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => {
                void this.handleExportLayer(plainProject.slug, activeLayer, 'dxf');
              }}
            >
              DXF
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => {
                void this.handleExportLayer(plainProject.slug, activeLayer, 'stl');
              }}
            >
              STL
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-1"
              onClick={() => {
                void this.handleExportZip(plainProject, stack);
              }}
            >
              {this.zipOnlyRecommended ? 'Export ZIP' : 'Export All 6 ZIP'}
            </ds-trigger>
          </div>
        </div>
      </section>
    );
  }

  private renderWarningsDrawer(stack: PlateStackResult) {
    if (!this.showWarnings || stack.warnings.length === 0) {
      return null;
    }

    return (
      <section class="kf-plate-warnings" aria-label="Plate generation notes and warnings">
        {stack.warnings.map((warn, idx) => (
          <ds-alert
            key={`${warn.code}-${idx}`}
            type={warn.severity}
            heading={warn.layerId ? `${warn.layerId} · ${warn.code}` : warn.code}
            mods="kf-plate-alert"
          >
            <p class="kf-plate-alert__msg">{warn.message}</p>
          </ds-alert>
        ))}
      </section>
    );
  }

  private renderStackSidebar(stack: PlateStackResult, activeLayer: PlateLayer) {
    const recommendedLayers = stack.layers.filter((l) => l.recommended);
    return (
      <aside class="kf-plate-stack" aria-label="Mechanical plate stack layers">
        <div class="kf-plate-panel-head">
          <span>Plate Stack</span>
          <span class="kf-plate-panel-head__sub">{`${stack.layers.length} Layers`}</span>
        </div>

        <div class="kf-plate-stack__list" role="tablist" aria-label="Select plate layer">
          {stack.layers.map((layer) => {
            const isSelected = layer.id === activeLayer.id;
            return (
              <button
                key={layer.id}
                type="button"
                role="tab"
                aria-selected={String(isSelected)}
                class={{
                  'kf-layer-card': true,
                  '--active': isSelected,
                  '--optional': !layer.recommended,
                }}
                onClick={() => {
                  this.activeLayerId = layer.id;
                  this.hoveredCutoutId = null;
                }}
              >
                <div class="kf-layer-card__top">
                  <strong>{layer.name}</strong>
                  <ds-badge type={layer.recommended ? 'success' : 'neutral'}>
                    {layer.recommended ? 'Recommended' : 'Optional'}
                  </ds-badge>
                </div>

                <div class="kf-layer-card__specs">
                  <span>{`${layer.thicknessMm.toFixed(1)} mm`}</span>
                  {layer.quantity > 1 && (
                    <ds-badge key={`${layer.id}-qty`} type="info">
                      {`×${layer.quantity}`}
                    </ds-badge>
                  )}
                  <span>{`${layer.cutouts.length} cutouts`}</span>
                  <span>{`${(layer.areaMm2 / 100).toFixed(1)} cm²`}</span>
                </div>

                <div class="kf-layer-card__material">{layer.materialHint}</div>
              </button>
            );
          })}
        </div>

        <div class="kf-plate-stack__footer">
          <span>{`${recommendedLayers.length} recommended`}</span>
          <strong>{`${stack.summary.totalThicknessMm.toFixed(1)} mm total`}</strong>
        </div>
      </aside>
    );
  }

  private renderCadCutout(
    cutout: PlateCutout,
    strokeColor: string,
    strokeWidthMm: number,
    isHovered: boolean,
    labelFontMm: number,
  ) {
    const activeStroke = isHovered ? '#facc15' : strokeColor;
    const activeWidth = isHovered ? strokeWidthMm * 2.1 : strokeWidthMm;
    const hoverFill = isHovered ? 'rgb(250 204 21 / 18%)' : 'transparent';

    const shape = cutout.circle ? (
      <circle
        cx={cutout.circle.cx}
        cy={cutout.circle.cy}
        r={cutout.circle.radius}
        fill={hoverFill}
        stroke={activeStroke}
        stroke-width={activeWidth}
      />
    ) : (
      <path
        d={polygonToSvgPath(cutout.polygon)}
        fill={hoverFill}
        stroke={activeStroke}
        stroke-width={activeWidth}
        stroke-linejoin="round"
      />
    );

    let labelEl = null;
    if (this.showCutoutLabels) {
      const bounds = polygonBounds(cutout.polygon);
      if (bounds.widthMm >= 7 && bounds.heightMm >= 5) {
        const cx = bounds.minX + bounds.widthMm * 0.5;
        const cy = bounds.minY + bounds.heightMm * 0.5;
        const shortText = cutout.label
          ? cutout.label.length > 18
            ? `${cutout.label.slice(0, 16)}…`
            : cutout.label
          : cutout.id;
        labelEl = (
          <text
            x={cx}
            y={cy}
            text-anchor="middle"
            dominant-baseline="central"
            font-size={labelFontMm}
            class="kf-cad-cutout-label"
            pointer-events="none"
          >
            {shortText}
          </text>
        );
      }
    }

    return (
      <g key={cutout.id} data-cutout-id={cutout.id} class="kf-cad-cutout">
        {shape}
        {labelEl}
      </g>
    );
  }

  private renderDimensionsMm(layer: PlateLayer, scale: number) {
    if (!this.showDimensions) {
      return null;
    }

    const offsetMm = 18 / scale;
    const tickOvershootMm = 4 / scale;
    const fontSizeMm = 11 / scale;
    const strokeMm = 1 / scale;
    const pillW = 64 / scale;
    const pillH = 18 / scale;
    const pillR = 4 / scale;

    const minX = layer.bounds.minX;
    const maxX = layer.bounds.maxX;
    const minY = layer.bounds.minY;
    const maxY = layer.bounds.maxY;
    const midX = (minX + maxX) * 0.5;
    const midY = (minY + maxY) * 0.5;
    const topY = minY - offsetMm;
    const rightX = maxX + offsetMm;

    return (
      <g class="kf-cad-dims" pointer-events="none">
        {/* Width along top */}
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
          {`${layer.widthMm.toFixed(1)} mm`}
        </text>

        {/* Height along right */}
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
            {`${layer.heightMm.toFixed(1)} mm`}
          </text>
        </g>
      </g>
    );
  }

  private renderViewport(activeLayer: PlateLayer) {
    const theme = appState.theme;
    const scale = this.zoom * BASE_PX_PER_MM;
    const strokeWidthMm = (this.viewMode === 'laser' ? 1.05 : 1.35) / scale;
    const outlineStrokeWidthMm = (this.viewMode === 'laser' ? 1.25 : 1.6) / scale;
    const labelFontMm = Math.max(1.5, Math.min(3.5, 9.5 / scale));
    const gridStrokeMm = 0.85 / scale;
    const gridAxisStrokeMm = 1.1 / scale;

    const hoveredCutout = this.hoveredCutoutId
      ? (activeLayer.cutouts.find((c) => c.id === this.hoveredCutoutId) ?? null)
      : null;

    const outlineStroke = getCutoutStrokeColor('outline', this.viewMode, theme);
    const bodyFillColor = theme === 'dark' ? '#1e293b' : '#cbd5e1';

    return (
      <section class="kf-plate-viewport-col" aria-label="2D CAD plate viewport">
        {/* Top floating control bar */}
        <div class="kf-cad-toolbar">
          <fieldset class="kf-cad-pill-group" aria-label="Viewport render mode">
            <button
              type="button"
              class={{ 'kf-cad-pill': true, '--active': this.viewMode === 'preview' }}
              onClick={() => {
                this.viewMode = 'preview';
              }}
            >
              Preview
            </button>
            <button
              type="button"
              class={{ 'kf-cad-pill': true, '--active': this.viewMode === 'laser' }}
              onClick={() => {
                this.viewMode = 'laser';
              }}
            >
              Laser
            </button>
          </fieldset>

          <div class="kf-cad-toggles">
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
              aria-pressed={String(this.showCutoutLabels)}
              class={{ 'kf-cad-chip': true, '--active': this.showCutoutLabels }}
              onClick={() => {
                this.showCutoutLabels = !this.showCutoutLabels;
              }}
            >
              Cutout Labels
            </button>
          </div>

          <div class="kf-cad-zoom">
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              label="Zoom out"
              onClick={() => this.handleZoomButton(1 / 1.18)}
            >
              <ds-icon type="minus" />
            </ds-trigger>
            <span class="kf-cad-zoom__pct">{`${Math.round(this.zoom * 100)}%`}</span>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              label="Zoom in"
              onClick={() => this.handleZoomButton(1.18)}
            >
              <ds-icon type="plus" />
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              label="Fit plate to view"
              onClick={() => this.handleFitClick(activeLayer)}
            >
              <ds-icon type="refresh" />
              <span>Fit</span>
            </ds-trigger>
          </div>
        </div>

        {/* Interactive SVG Canvas */}
        <div
          ref={(el) => {
            this.viewportEl = el;
          }}
          class={{
            'kf-cad-canvas': true,
            '--laser': this.viewMode === 'laser',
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
            onDblClick={() => this.handleFitClick(activeLayer)}
          >
            <title>{`${activeLayer.name} 2D CAD Preview`}</title>
            <defs>
              <pattern id="kf-plate-grid-10mm" width={10} height={10} patternUnits="userSpaceOnUse">
                <path
                  d="M 10 0 L 0 0 0 10"
                  fill="none"
                  class="kf-cad-grid-line"
                  stroke-width={gridStrokeMm}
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
                    fill="url(#kf-plate-grid-10mm)"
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

              {this.viewMode === 'preview' && (
                <path
                  d={buildLayerBodyEvenOddPath(activeLayer)}
                  fill={bodyFillColor}
                  fill-rule="evenodd"
                  stroke="none"
                  pointer-events="none"
                />
              )}

              <path
                d={polygonToSvgPath(activeLayer.outerContour)}
                fill="none"
                stroke={outlineStroke}
                stroke-width={outlineStrokeWidthMm}
                stroke-linejoin="round"
                pointer-events="none"
              />

              <g class="kf-cad-cutouts-layer">
                {activeLayer.cutouts.map((cutout) => {
                  const group = getCutoutSemanticGroup(cutout.kind);
                  const strokeColor = getCutoutStrokeColor(group, this.viewMode, theme);
                  return this.renderCadCutout(
                    cutout,
                    strokeColor,
                    strokeWidthMm,
                    this.hoveredCutoutId === cutout.id,
                    labelFontMm,
                  );
                })}
              </g>

              {this.renderDimensionsMm(activeLayer, scale)}
            </g>
          </svg>

          {hoveredCutout && (
            <div key="cutout-hud" class="kf-cad-hud" aria-live="polite">
              <span class="kf-cad-hud__kind">{hoveredCutout.kind}</span>
              <strong>{formatCutoutHudText(hoveredCutout)}</strong>
            </div>
          )}
        </div>

        {/* Bottom Legend Strip */}
        <section class="kf-cad-legend" aria-label="Cutout color legend">
          {PLATE_LEGEND_ITEMS.map((item) => (
            <span key={item.group} class="kf-cad-legend__item">
              <span
                class="kf-cad-legend__dot"
                style={{
                  backgroundColor: this.viewMode === 'laser' ? item.laserColor : item.previewColor,
                }}
              />
              <span>{item.label}</span>
            </span>
          ))}
        </section>
      </section>
    );
  }

  private renderInspector() {
    const plate = projectState.project.plate;

    return (
      <aside class="kf-plate-inspector" aria-label="Parametric plate configuration">
        <div class="kf-plate-panel-head">
          <span>Parametric Inspector</span>
          <span class="kf-plate-panel-head__sub">{plate.material.toUpperCase()}</span>
        </div>

        <div class="kf-plate-inspector__scroll">
          <ds-panel-group type="collapsible" label="Plate parameters" mods="kf-plate-panels">
            {/* Section 1: Plate Geometry & Mount */}
            <ds-panel expanded={true} level={3} mods="kf-plate-panel">
              <span slot="title">Plate Geometry &amp; Mount</span>
              <div class="kf-plate-section">
                <ds-field label="Mount Style">
                  <ds-select
                    key={`mount-${plate.mountStyle}`}
                    label="Mount style"
                    defaultValue={plate.mountStyle}
                    onValueChange={(e) => {
                      const val = readSelectValue(e) as PlateMountStyle;
                      if (val) updatePlateConfig({ mountStyle: val });
                    }}
                  >
                    {MOUNT_STYLE_OPTIONS.map((opt) => (
                      <option
                        key={opt.value}
                        value={opt.value}
                        selected={plate.mountStyle === opt.value}
                      >
                        {opt.label}
                      </option>
                    ))}
                  </ds-select>
                </ds-field>

                <ds-field label="Cutout Standard">
                  <ds-select
                    key={`cutout-${plate.cutoutStandard}`}
                    label="Cutout standard"
                    defaultValue={plate.cutoutStandard}
                    onValueChange={(e) => {
                      const val = readSelectValue(e) as PlateCutoutStandard;
                      if (val) updatePlateConfig({ cutoutStandard: val });
                    }}
                  >
                    {CUTOUT_STANDARD_OPTIONS.map((opt) => (
                      <option
                        key={opt.value}
                        value={opt.value}
                        selected={plate.cutoutStandard === opt.value}
                      >
                        {opt.label}
                      </option>
                    ))}
                  </ds-select>
                </ds-field>

                <ds-field label="Material">
                  <ds-select
                    key={`mat-${plate.material}`}
                    label="Plate material"
                    defaultValue={plate.material}
                    onValueChange={(e) => {
                      const val = readSelectValue(e) as PlateMaterial;
                      if (val) updatePlateConfig({ material: val });
                    }}
                  >
                    {PLATE_MATERIAL_OPTIONS.map((opt) => (
                      <option
                        key={opt.value}
                        value={opt.value}
                        selected={plate.material === opt.value}
                      >
                        {opt.label}
                      </option>
                    ))}
                  </ds-select>
                </ds-field>

                <div class="kf-plate-slider-field">
                  <div class="kf-plate-slider-field__head">
                    <label htmlFor="kf-plate-thickness">Switch Plate Thickness</label>
                    <div class="kf-plate-num-wrap">
                      <input
                        type="number"
                        class="kf-input kf-plate-num"
                        aria-label="Switch plate thickness (mm)"
                        min="0.5"
                        max="8"
                        step="0.1"
                        value={String(plate.thicknessMm)}
                        onInput={(e) =>
                          this.handleRangeNumberInput(
                            e,
                            (v) => updatePlateConfig({ thicknessMm: v }),
                            0.5,
                            8,
                          )
                        }
                      />
                      <span>mm</span>
                    </div>
                  </div>
                  <ds-range>
                    <input
                      id="kf-plate-thickness"
                      type="range"
                      min="1.0"
                      max="5.0"
                      step="0.1"
                      value={String(Math.min(5, Math.max(1, plate.thicknessMm)))}
                      onInput={(e) =>
                        this.handleRangeNumberInput(
                          e,
                          (v) => updatePlateConfig({ thicknessMm: v }),
                          0.5,
                        )
                      }
                    />
                  </ds-range>
                  <div class="kf-plate-chips">
                    {THICKNESS_PRESETS_MM.map((presetMm) => (
                      <button
                        key={`thk-${presetMm}`}
                        type="button"
                        class={{
                          'kf-plate-chip': true,
                          '--active': Math.abs(plate.thicknessMm - presetMm) < 0.01,
                        }}
                        onClick={() => updatePlateConfig({ thicknessMm: presetMm })}
                      >
                        {`${presetMm.toFixed(1)} mm`}
                      </button>
                    ))}
                  </div>
                </div>

                {plate.mountStyle === 'gasket' && (
                  <div key="gasket-tabs-field" class="kf-plate-slider-field">
                    <div class="kf-plate-slider-field__head">
                      <label htmlFor="kf-plate-gasket-tabs">Gasket Tabs</label>
                      <div class="kf-plate-num-wrap">
                        <input
                          type="number"
                          class="kf-input kf-plate-num"
                          aria-label="Gasket tab count"
                          min="0"
                          max="16"
                          step="2"
                          value={String(plate.gasketTabCount)}
                          onInput={(e) =>
                            this.handleRangeNumberInput(
                              e,
                              (v) => updatePlateConfig({ gasketTabCount: v }),
                              0,
                              24,
                            )
                          }
                        />
                        <span>tabs</span>
                      </div>
                    </div>
                    <ds-range>
                      <input
                        id="kf-plate-gasket-tabs"
                        type="range"
                        min="0"
                        max="16"
                        step="2"
                        value={String(Math.min(16, Math.max(0, plate.gasketTabCount)))}
                        onInput={(e) =>
                          this.handleRangeNumberInput(
                            e,
                            (v) => updatePlateConfig({ gasketTabCount: v }),
                            0,
                            24,
                          )
                        }
                      />
                    </ds-range>
                  </div>
                )}
              </div>
            </ds-panel>

            {/* Section 2: Precision & Tolerances */}
            <ds-panel expanded={true} level={3} mods="kf-plate-panel">
              <span slot="title">Precision &amp; Tolerances</span>
              <div class="kf-plate-section">
                <div class="kf-plate-slider-field">
                  <div class="kf-plate-slider-field__head">
                    <label htmlFor="kf-plate-kerf">Kerf Compensation</label>
                    <div class="kf-plate-num-wrap">
                      <input
                        type="number"
                        class="kf-input kf-plate-num"
                        aria-label="Kerf compensation (mm)"
                        min="-0.5"
                        max="0.5"
                        step="0.02"
                        value={String(plate.kerfCompensationMm)}
                        onInput={(e) =>
                          this.handleRangeNumberInput(
                            e,
                            (v) => updatePlateConfig({ kerfCompensationMm: v }),
                            -0.5,
                            0.5,
                          )
                        }
                      />
                      <span>mm</span>
                    </div>
                  </div>
                  <ds-range>
                    <input
                      id="kf-plate-kerf"
                      type="range"
                      min="-0.50"
                      max="0.50"
                      step="0.02"
                      value={String(plate.kerfCompensationMm)}
                      onInput={(e) =>
                        this.handleRangeNumberInput(
                          e,
                          (v) => updatePlateConfig({ kerfCompensationMm: v }),
                          -0.5,
                          0.5,
                        )
                      }
                    />
                  </ds-range>
                  <div class="kf-plate-hint">{formatKerfHint(plate.kerfCompensationMm)}</div>
                </div>

                <div class="kf-plate-slider-field">
                  <div class="kf-plate-slider-field__head">
                    <label htmlFor="kf-plate-margin">Edge Margin</label>
                    <div class="kf-plate-num-wrap">
                      <input
                        type="number"
                        class="kf-input kf-plate-num"
                        aria-label="Edge margin (mm)"
                        min="0"
                        max="25"
                        step="0.5"
                        value={String(plate.edgeMarginMm)}
                        onInput={(e) =>
                          this.handleRangeNumberInput(
                            e,
                            (v) => updatePlateConfig({ edgeMarginMm: v }),
                            0,
                            25,
                          )
                        }
                      />
                      <span>mm</span>
                    </div>
                  </div>
                  <ds-range>
                    <input
                      id="kf-plate-margin"
                      type="range"
                      min="2.0"
                      max="15.0"
                      step="0.5"
                      value={String(Math.min(15, Math.max(2, plate.edgeMarginMm)))}
                      onInput={(e) =>
                        this.handleRangeNumberInput(
                          e,
                          (v) => updatePlateConfig({ edgeMarginMm: v }),
                          0,
                        )
                      }
                    />
                  </ds-range>
                </div>

                <div class="kf-plate-slider-field">
                  <div class="kf-plate-slider-field__head">
                    <label htmlFor="kf-plate-radius">Corner Radius</label>
                    <div class="kf-plate-num-wrap">
                      <input
                        type="number"
                        class="kf-input kf-plate-num"
                        aria-label="Corner radius (mm)"
                        min="0"
                        max="15"
                        step="0.5"
                        value={String(plate.cornerRadiusMm)}
                        onInput={(e) =>
                          this.handleRangeNumberInput(
                            e,
                            (v) => updatePlateConfig({ cornerRadiusMm: v }),
                            0,
                            15,
                          )
                        }
                      />
                      <span>mm</span>
                    </div>
                  </div>
                  <ds-range>
                    <input
                      id="kf-plate-radius"
                      type="range"
                      min="0"
                      max="10"
                      step="0.5"
                      value={String(Math.min(10, Math.max(0, plate.cornerRadiusMm)))}
                      onInput={(e) =>
                        this.handleRangeNumberInput(
                          e,
                          (v) => updatePlateConfig({ cornerRadiusMm: v }),
                          0,
                        )
                      }
                    />
                  </ds-range>
                </div>

                <div class="kf-plate-slider-field">
                  <div class="kf-plate-slider-field__head">
                    <label htmlFor="kf-plate-hole">Mounting Hole Ø</label>
                    <div class="kf-plate-num-wrap">
                      <input
                        type="number"
                        class="kf-input kf-plate-num"
                        aria-label="Mounting hole diameter (mm)"
                        min="1"
                        max="6"
                        step="0.1"
                        value={String(plate.mountingHoleDiameterMm)}
                        onInput={(e) =>
                          this.handleRangeNumberInput(
                            e,
                            (v) => updatePlateConfig({ mountingHoleDiameterMm: v }),
                            1,
                            6,
                          )
                        }
                      />
                      <span>mm</span>
                    </div>
                  </div>
                  <ds-range>
                    <input
                      id="kf-plate-hole"
                      type="range"
                      min="1.8"
                      max="4.0"
                      step="0.1"
                      value={String(Math.min(4, Math.max(1.8, plate.mountingHoleDiameterMm)))}
                      onInput={(e) =>
                        this.handleRangeNumberInput(
                          e,
                          (v) => updatePlateConfig({ mountingHoleDiameterMm: v }),
                          1,
                        )
                      }
                    />
                  </ds-range>
                  <div class="kf-plate-chips">
                    {MOUNTING_HOLE_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        class={{
                          'kf-plate-chip': true,
                          '--active':
                            Math.abs(plate.mountingHoleDiameterMm - preset.diameterMm) < 0.05,
                        }}
                        onClick={() =>
                          updatePlateConfig({ mountingHoleDiameterMm: preset.diameterMm })
                        }
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </ds-panel>

            {/* Section 3: Stack & Acoustics */}
            <ds-panel expanded={true} level={3} mods="kf-plate-panel">
              <span slot="title">Stack &amp; Acoustics</span>
              <div class="kf-plate-section">
                <div class="kf-plate-toggle-row">
                  <div>
                    <strong>Switch Plate Enabled</strong>
                    <span>Include primary switch plate in recommended bundle.</span>
                  </div>
                  <ds-toggle
                    type="switch"
                    label="Switch plate enabled"
                    checked={plate.enabled}
                    onToggle={(e) => updatePlateConfig({ enabled: readToggleChecked(e) })}
                  />
                </div>

                <div class="kf-plate-toggle-row">
                  <div>
                    <strong>Bottom Plate Enabled</strong>
                    <span>Include bottom closure plate in recommended bundle.</span>
                  </div>
                  <ds-toggle
                    type="switch"
                    label="Bottom plate enabled"
                    checked={plate.bottomPlateEnabled}
                    onToggle={(e) =>
                      updatePlateConfig({ bottomPlateEnabled: readToggleChecked(e) })
                    }
                  />
                </div>

                {plate.bottomPlateEnabled && (
                  <div key="bottom-thickness-field" class="kf-plate-slider-field">
                    <div class="kf-plate-slider-field__head">
                      <label htmlFor="kf-plate-bottom-thickness">Bottom Plate Thickness</label>
                      <div class="kf-plate-num-wrap">
                        <input
                          type="number"
                          class="kf-input kf-plate-num"
                          aria-label="Bottom plate thickness (mm)"
                          min="0.5"
                          max="8"
                          step="0.1"
                          value={String(plate.bottomPlateThicknessMm)}
                          onInput={(e) =>
                            this.handleRangeNumberInput(
                              e,
                              (v) => updatePlateConfig({ bottomPlateThicknessMm: v }),
                              0.5,
                              8,
                            )
                          }
                        />
                        <span>mm</span>
                      </div>
                    </div>
                    <ds-range>
                      <input
                        id="kf-plate-bottom-thickness"
                        type="range"
                        min="1.0"
                        max="5.0"
                        step="0.1"
                        value={String(Math.min(5, Math.max(1, plate.bottomPlateThicknessMm)))}
                        onInput={(e) =>
                          this.handleRangeNumberInput(
                            e,
                            (v) => updatePlateConfig({ bottomPlateThicknessMm: v }),
                            0.5,
                          )
                        }
                      />
                    </ds-range>
                  </div>
                )}

                <div class="kf-plate-toggle-row">
                  <div>
                    <strong>Acoustic Relief Cuts</strong>
                    <span>Add flex-cut slots between switch rows.</span>
                  </div>
                  <ds-toggle
                    type="switch"
                    label="Acoustic relief cuts"
                    checked={plate.acousticReliefCuts}
                    onToggle={(e) =>
                      updatePlateConfig({ acousticReliefCuts: readToggleChecked(e) })
                    }
                  />
                </div>

                <div class="kf-plate-toggle-row">
                  <div>
                    <strong>ZIP Export Scope</strong>
                    <span>
                      {this.zipOnlyRecommended
                        ? 'Recommended layers only'
                        : 'All 6 layers included'}
                    </span>
                  </div>
                  <ds-toggle
                    type="switch"
                    label="ZIP export recommended layers only"
                    checked={this.zipOnlyRecommended}
                    onToggle={(e) => {
                      this.zipOnlyRecommended = readToggleChecked(e);
                    }}
                  />
                </div>

                <div class="kf-plate-reset-row">
                  <ds-trigger
                    type="button"
                    mods="sm,stl-2"
                    onClick={() => {
                      resetPlateConfig();
                    }}
                  >
                    Reset Plate Defaults
                  </ds-trigger>
                </div>
              </div>
            </ds-panel>
          </ds-panel-group>
        </div>
      </aside>
    );
  }

  render() {
    const plainProject = toPlainProjectForPlates(projectState.project);
    const stack = generatePlateStack(plainProject);
    const activeLayer =
      stack.layers.find((layer) => layer.id === this.activeLayerId) ?? stack.layers[0];
    this.latestActiveLayer = activeLayer ?? null;

    if (!activeLayer) {
      return (
        <Host class="kf-plate-studio">
          <div class="kf-plate-empty">Unable to generate plate layers.</div>
        </Host>
      );
    }

    return (
      <Host class="kf-plate-studio">
        {this.renderHeaderStrip(plainProject, stack, activeLayer)}
        {this.renderWarningsDrawer(stack)}

        <div class="kf-plate-workspace">
          {this.renderStackSidebar(stack, activeLayer)}
          {this.renderViewport(activeLayer)}
          {this.renderInspector()}
        </div>
      </Host>
    );
  }
}
