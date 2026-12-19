import type { CaseBuildOptions, CaseModelResult, CasePartId } from '@keyforge/case-engine';
import type {
  CaseMaterial,
  CaseMountStyle,
  CaseProfile,
  HeatSetInsertSize,
  KeyboardProject,
} from '@keyforge/core-model';
import { Component, Element, Host, h, State } from '@stencil/core';
import { state as appState } from '../../global/app-store';
import { projectState, resetCaseConfig, updateCaseConfig } from '../../global/project-store';
import { generateCaseModelWorker } from '../../workers/case-cad.worker';
import type {
  CameraPresetId,
  PrintBedSizeMm,
  SectionCutAxis,
} from '../kf-viewport-3d/viewport-3d-helpers';
import {
  exportCase3mf,
  exportCaseSinglePartStl,
  exportCaseStep,
  exportCaseStlZip,
} from './case-export-helpers';
import {
  buildCaseGeometryKey,
  CAMERA_PRESETS,
  CASE_COLOR_SWATCHES,
  CASE_INSPECTOR_TABS,
  CASE_MATERIAL_OPTIONS,
  CASE_MOUNT_STYLE_OPTIONS,
  CASE_PROFILE_OPTIONS,
  type CaseInspectorTabId,
  computeTotalVolumeMm3,
  EXPLODED_LAYER_LEGEND,
  formatEnvelopeMm,
  formatVolumeCm3,
  getPrintBedFitForSize,
  HEAT_SET_INSERT_OPTIONS,
  PRINT_BED_OPTIONS,
  readSelectValue,
  readToggleChecked,
  toPlainProjectForCase,
} from './case-studio-helpers';

interface StatusBanner {
  kind: 'success' | 'error' | 'info';
  text: string;
}

const REBUILD_DEBOUNCE_MS = 450;

@Component({
  tag: 'kf-case-studio',
  styleUrl: 'kf-case-studio.scss',
  shadow: false,
})
export class KfCaseStudio {
  @Element() hostEl!: HTMLElement;

  @State() private activeTab: CaseInspectorTabId = 'enclosure';
  @State() private showDiagnosticsDrawer = false;
  @State() private caseModel: CaseModelResult | null = null;
  @State() private isBuilding = false;
  @State() private isExporting = false;
  @State() private buildError: string | null = null;
  @State() private statusBanner: StatusBanner | null = null;

  @State() private explodeFactor = 0;
  @State() private sectionAxis: SectionCutAxis = 'off';
  @State() private sectionOffsetPct = 0;
  @State() private sectionFlip = false;
  @State() private showSectionPlane = true;
  @State() private activeCameraPreset: CameraPresetId = 'iso';

  @State() private showKeycaps = true;
  @State() private showPlateAndFoam = true;
  @State() private showPcb = true;
  @State() private showBattery = true;
  @State() private showSbc = true;
  @State() private showPointers = true;
  @State() private showEdges = true;
  @State() private showPrintBed = true;

  @State() private bedSizeMm: PrintBedSizeMm = 220;
  @State() private splitEnabled = false;
  @State() private hiddenPartIds: string[] = [];
  @State() private selectedPartId: string | null = null;
  @State() private hoveredPartId: string | null = null;

  private viewportRef?: HTMLKfViewport3dElement;
  private rebuildTimer?: ReturnType<typeof setTimeout>;
  private statusTimer?: ReturnType<typeof setTimeout>;
  private buildRunId = 0;
  private lastScheduledGeomKey = '';

  componentDidLoad(): void {
    const plain = toPlainProjectForCase(projectState.project);
    this.lastScheduledGeomKey = buildCaseGeometryKey(plain, this.splitEnabled, this.bedSizeMm);
    void this.runCaseBuild(plain);
  }

  componentDidUpdate(): void {
    const ranges = this.hostEl.querySelectorAll('ds-range');
    for (const rangeEl of Array.from(ranges)) {
      const refreshable = rangeEl as HTMLDsRangeElement;
      if (typeof refreshable.refresh === 'function') {
        void refreshable.refresh();
      }
    }

    const plain = toPlainProjectForCase(projectState.project);
    const geomKey = buildCaseGeometryKey(plain, this.splitEnabled, this.bedSizeMm);
    if (geomKey !== this.lastScheduledGeomKey) {
      this.lastScheduledGeomKey = geomKey;
      this.scheduleRebuild(plain);
    }
  }

  disconnectedCallback(): void {
    this.buildRunId += 1;
    if (this.rebuildTimer) {
      clearTimeout(this.rebuildTimer);
      this.rebuildTimer = undefined;
    }
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
      this.statusTimer = undefined;
    }
  }

  private getBuildOptions(overrides?: Partial<CaseBuildOptions>): CaseBuildOptions {
    let wasmUrl: string | undefined;
    if (typeof document !== 'undefined' && document.baseURI) {
      try {
        wasmUrl = new URL('assets/wasm/replicad_single.wasm', document.baseURI).href;
      } catch {
        wasmUrl = undefined;
      }
    }
    return {
      ...(wasmUrl ? { wasmUrl } : {}),
      includeStl: false,
      include3mf: false,
      includeStep: false,
      ...(this.splitEnabled
        ? {
            splitForPrintBed: {
              enabled: true,
              bedWidthMm: this.bedSizeMm,
              bedDepthMm: this.bedSizeMm,
            },
          }
        : {}),
      ...overrides,
    };
  }

  private scheduleRebuild(plainProject: KeyboardProject): void {
    if (this.rebuildTimer) {
      clearTimeout(this.rebuildTimer);
    }
    this.rebuildTimer = setTimeout(() => {
      this.rebuildTimer = undefined;
      void this.runCaseBuild(plainProject);
    }, REBUILD_DEBOUNCE_MS);
  }

  private async runCaseBuild(plainProject: KeyboardProject): Promise<void> {
    const runId = ++this.buildRunId;
    this.isBuilding = true;
    this.buildError = null;

    try {
      const result = await generateCaseModelWorker(plainProject, this.getBuildOptions());
      if (runId !== this.buildRunId) {
        return;
      }
      this.caseModel = result;
      this.isBuilding = false;
      const validIds = new Set(result.parts.map((p) => p.id));
      this.hiddenPartIds = this.hiddenPartIds.filter((id) => validIds.has(id as CasePartId));
      if (this.selectedPartId && !validIds.has(this.selectedPartId as CasePartId)) {
        this.selectedPartId = null;
      }
    } catch (error) {
      if (runId !== this.buildRunId) {
        return;
      }
      this.isBuilding = false;
      const detail = error instanceof Error ? error.message : String(error);
      this.buildError = detail;
      this.setTransientStatus('error', `CAD build failed: ${detail}`);
    }
  }

  private handleManualRebuild = (): void => {
    if (this.rebuildTimer) {
      clearTimeout(this.rebuildTimer);
      this.rebuildTimer = undefined;
    }
    const plain = toPlainProjectForCase(projectState.project);
    this.lastScheduledGeomKey = buildCaseGeometryKey(plain, this.splitEnabled, this.bedSizeMm);
    void this.runCaseBuild(plain);
  };

  private setTransientStatus(kind: StatusBanner['kind'], text: string): void {
    this.statusBanner = { kind, text };
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
    }
    this.statusTimer = setTimeout(() => {
      this.statusBanner = null;
      this.statusTimer = undefined;
    }, 6500);
  }

  private async runExport(
    label: string,
    task: () => Promise<{ saved: boolean; filename: string }>,
  ): Promise<void> {
    if (this.isExporting) {
      return;
    }
    this.isExporting = true;
    this.setTransientStatus('info', `Generating ${label}...`);
    try {
      const res = await task();
      if (res.saved) {
        this.setTransientStatus('success', `Saved ${res.filename}`);
      } else {
        this.statusBanner = null;
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.setTransientStatus('error', `${label} export failed: ${detail}`);
    } finally {
      this.isExporting = false;
    }
  }

  private handleExportStlZip = (): void => {
    const plain = toPlainProjectForCase(projectState.project);
    const opts = this.getBuildOptions();
    void this.runExport('STL ZIP', () => exportCaseStlZip(plain, opts));
  };

  private handleExportPartStl = (partId: CasePartId): void => {
    const plain = toPlainProjectForCase(projectState.project);
    const opts = this.getBuildOptions();
    void this.runExport(`${partId} STL`, () => exportCaseSinglePartStl(plain, partId, opts));
  };

  private handleExport3mf = (): void => {
    const plain = toPlainProjectForCase(projectState.project);
    const opts = this.getBuildOptions();
    void this.runExport('3MF', () => exportCase3mf(plain, opts));
  };

  private handleExportStep = (): void => {
    const plain = toPlainProjectForCase(projectState.project);
    const opts = this.getBuildOptions();
    void this.runExport('STEP', () => exportCaseStep(plain, opts));
  };

  private handleCameraPreset = (preset: CameraPresetId): void => {
    this.activeCameraPreset = preset;
    void this.viewportRef?.setCameraView(preset);
  };

  private handleFitCamera = (): void => {
    void this.viewportRef?.fitCameraToModel();
  };

  private togglePartVisibility = (partId: string): void => {
    if (this.hiddenPartIds.includes(partId)) {
      this.hiddenPartIds = this.hiddenPartIds.filter((id) => id !== partId);
    } else {
      this.hiddenPartIds = [...this.hiddenPartIds, partId];
    }
  };

  private handleRangeNumberInput(
    event: Event,
    apply: (val: number) => void,
    min: number,
    max: number,
  ): void {
    const raw = (event.target as HTMLInputElement).value.trim();
    if (raw === '' || raw === '-' || raw === '.') {
      return;
    }
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) {
      return;
    }
    apply(Math.min(max, Math.max(min, parsed)));
  }

  private renderSliderControl(opts: {
    id: string;
    label: string;
    value: number;
    min: number;
    max: number;
    step: number;
    unit: string;
    onChange: (val: number) => void;
  }) {
    return (
      <div class="kf-case-slider-field">
        <div class="kf-case-slider-field__head">
          <label htmlFor={opts.id}>{opts.label}</label>
          <div class="kf-case-num-wrap">
            <input
              type="number"
              class="kf-input kf-case-num"
              aria-label={`${opts.label} (${opts.unit})`}
              min={String(opts.min)}
              max={String(opts.max)}
              step={String(opts.step)}
              value={String(opts.value)}
              onInput={(e) => this.handleRangeNumberInput(e, opts.onChange, opts.min, opts.max)}
            />
            <span>{opts.unit}</span>
          </div>
        </div>
        <ds-range>
          <input
            id={opts.id}
            type="range"
            min={String(opts.min)}
            max={String(opts.max)}
            step={String(opts.step)}
            value={String(Math.min(opts.max, Math.max(opts.min, opts.value)))}
            onInput={(e) => this.handleRangeNumberInput(e, opts.onChange, opts.min, opts.max)}
          />
        </ds-range>
      </div>
    );
  }

  private renderHeaderStrip() {
    const model = this.caseModel;
    const envelopeText = model ? formatEnvelopeMm(model.outerBounds) : '—';
    const partsCount = model ? model.parts.length : 0;
    const totalVol = model ? formatVolumeCm3(computeTotalVolumeMm3(model.parts)) : '—';
    const fitsBed = model ? getPrintBedFitForSize(model.printBed, this.bedSizeMm) : true;
    const issueCount = model ? model.collisions.length + model.warnings.length : 0;
    const errorCount = model
      ? model.collisions.filter((c) => c.severity === 'error').length +
        model.warnings.filter((w) => w.severity === 'error').length
      : 0;
    const checkBadgeType = errorCount > 0 ? 'error' : issueCount > 0 ? 'warning' : 'success';
    const checkBadgeText = issueCount === 0 ? '0 Issues' : `${issueCount} Alerts`;

    return (
      <section class="kf-case-header" aria-label="3D Case summary and export actions">
        <div class="kf-case-header__stats">
          <div class="kf-case-stat">
            <span class="kf-case-stat__label">Envelope</span>
            <strong>{envelopeText}</strong>
          </div>

          <div class="kf-case-stat">
            <span class="kf-case-stat__label">Parts</span>
            <strong>{`${partsCount} ${partsCount === 1 ? 'part' : 'parts'}`}</strong>
          </div>

          <div class="kf-case-stat">
            <span class="kf-case-stat__label">Volume</span>
            <strong>{totalVol}</strong>
          </div>

          <div class="kf-case-stat">
            <span class="kf-case-stat__label">Print Bed</span>
            <div class="kf-case-stat__val-row">
              <ds-badge type={fitsBed ? 'success' : 'warning'}>
                {fitsBed ? `${this.bedSizeMm} OK` : `> ${this.bedSizeMm} Split`}
              </ds-badge>
            </div>
          </div>

          <div class="kf-case-stat">
            <span class="kf-case-stat__label">Checks</span>
            <div class="kf-case-stat__val-row">
              <button
                type="button"
                class="kf-case-badge-btn"
                aria-expanded={String(this.showDiagnosticsDrawer)}
                onClick={() => {
                  this.showDiagnosticsDrawer = !this.showDiagnosticsDrawer;
                }}
              >
                <ds-badge type={checkBadgeType}>{checkBadgeText}</ds-badge>
              </button>
            </div>
          </div>
        </div>

        <div class="kf-case-header__actions">
          {this.statusBanner && (
            <span key="case-status-banner" role="status" aria-live="polite">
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

          <div class="kf-case-action-btns">
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              disabled={this.isBuilding}
              onClick={this.handleManualRebuild}
            >
              <ds-icon type={this.isBuilding ? 'loading' : 'refresh'} />
              <span>Rebuild</span>
            </ds-trigger>

            <ds-trigger
              type="button"
              mods="xs,stl-2"
              disabled={this.isExporting}
              onClick={this.handleExportStlZip}
            >
              STL
            </ds-trigger>

            <ds-trigger
              type="button"
              mods="xs,stl-2"
              disabled={this.isExporting}
              onClick={this.handleExport3mf}
            >
              3MF
            </ds-trigger>

            <ds-trigger
              type="button"
              mods="xs,stl-1"
              disabled={this.isExporting}
              onClick={this.handleExportStep}
            >
              STEP
            </ds-trigger>
          </div>
        </div>
      </section>
    );
  }

  private renderDiagnosticsDrawer() {
    if (!this.showDiagnosticsDrawer) {
      return null;
    }

    const model = this.caseModel;
    const collisions = model?.collisions ?? [];
    const warnings = model?.warnings ?? [];

    return (
      <section class="kf-case-diag-drawer" aria-label="Case diagnostics and collisions report">
        <div class="kf-case-diag-drawer__head">
          <div class="kf-case-diag-drawer__summary">
            <strong>CAD Diagnostics</strong>
            <ds-badge type={collisions.length > 0 ? 'error' : 'success'}>
              {`${collisions.length} Collisions`}
            </ds-badge>
            <ds-badge type={warnings.length > 0 ? 'warning' : 'neutral'}>
              {`${warnings.length} Warnings`}
            </ds-badge>
            {model && <ds-badge type="info">{`Built in ${model.buildTimeMs} ms`}</ds-badge>}
          </div>

          <ds-trigger
            type="button"
            mods="xs,stl-2"
            label="Close diagnostics drawer"
            onClick={() => {
              this.showDiagnosticsDrawer = false;
            }}
          >
            <ds-icon type="cancel" />
          </ds-trigger>
        </div>

        <div class="kf-case-diag-drawer__grid">
          <div class="kf-case-diag-col">
            <h4>{`Collisions (${collisions.length})`}</h4>
            {collisions.length === 0 ? (
              <p class="kf-case-muted">No internal subsystem collisions detected.</p>
            ) : (
              collisions.map((col, idx) => (
                <ds-alert
                  key={`col-${col.code}-${idx}`}
                  type={col.severity === 'error' ? 'error' : 'warning'}
                  mods="kf-case-alert"
                >
                  <p class="kf-case-alert__msg">
                    <strong>{`${col.partA} ↔ ${col.partB}`}</strong>
                    {col.overlapMm !== undefined
                      ? ` (${col.overlapMm.toFixed(1)} mm overlap): `
                      : ': '}
                    {col.message}
                  </p>
                </ds-alert>
              ))
            )}
          </div>

          <div class="kf-case-diag-col">
            <h4>{`Warnings (${warnings.length})`}</h4>
            {warnings.length === 0 ? (
              <p class="kf-case-muted">No geometry warnings reported.</p>
            ) : (
              warnings.map((warn, idx) => (
                <ds-alert
                  key={`warn-${warn.code}-${idx}`}
                  type={
                    warn.severity === 'error'
                      ? 'error'
                      : warn.severity === 'warning'
                        ? 'warning'
                        : 'info'
                  }
                  mods="kf-case-alert"
                >
                  <p class="kf-case-alert__msg">{warn.message}</p>
                </ds-alert>
              ))
            )}
          </div>
        </div>
      </section>
    );
  }

  private renderSidebar() {
    const model = this.caseModel;
    const parts = model?.parts ?? [];
    const fitsBed = model ? getPrintBedFitForSize(model.printBed, this.bedSizeMm) : true;

    const mockupChips: Array<{
      id: string;
      label: string;
      active: boolean;
      toggle: () => void;
    }> = [
      {
        id: 'keycaps',
        label: 'Keycaps',
        active: this.showKeycaps,
        toggle: () => {
          this.showKeycaps = !this.showKeycaps;
        },
      },
      {
        id: 'plate-foam',
        label: 'Plate & Foam',
        active: this.showPlateAndFoam,
        toggle: () => {
          this.showPlateAndFoam = !this.showPlateAndFoam;
        },
      },
      {
        id: 'pcb',
        label: 'PCB',
        active: this.showPcb,
        toggle: () => {
          this.showPcb = !this.showPcb;
        },
      },
      {
        id: 'battery',
        label: 'Battery',
        active: this.showBattery,
        toggle: () => {
          this.showBattery = !this.showBattery;
        },
      },
      {
        id: 'sbc',
        label: 'SBC & Cooling',
        active: this.showSbc,
        toggle: () => {
          this.showSbc = !this.showSbc;
        },
      },
      {
        id: 'pointers',
        label: 'Pointers',
        active: this.showPointers,
        toggle: () => {
          this.showPointers = !this.showPointers;
        },
      },
      {
        id: 'edges',
        label: 'CAD Edges',
        active: this.showEdges,
        toggle: () => {
          this.showEdges = !this.showEdges;
        },
      },
      {
        id: 'bed',
        label: 'Print Bed',
        active: this.showPrintBed,
        toggle: () => {
          this.showPrintBed = !this.showPrintBed;
        },
      },
    ];

    return (
      <aside class="kf-case-sidebar" aria-label="CAD parts, layers and print bed">
        <div class="kf-case-panel-head">
          <span>Parts &amp; Layers</span>
          <span class="kf-case-panel-head__sub">{`${parts.length} B-Rep`}</span>
        </div>

        <div class="kf-case-sidebar__scroll">
          <div>
            <div class="kf-case-subhead">
              <span>Generated B-Rep Parts</span>
            </div>
            {parts.length === 0 ? (
              <p class="kf-case-muted">
                {this.isBuilding ? 'Building OpenCASCADE solids...' : 'No parts generated yet.'}
              </p>
            ) : (
              <div class="kf-case-part-list">
                {parts.map((part) => {
                  const isHidden = this.hiddenPartIds.includes(part.id);
                  const isSelected = this.selectedPartId === part.id;
                  return (
                    <div
                      key={part.id}
                      class={{
                        'kf-case-part-row': true,
                        '--selected': isSelected,
                        '--hidden': isHidden,
                      }}
                    >
                      <button
                        type="button"
                        class="kf-case-part-main"
                        onClick={() => {
                          this.selectedPartId = isSelected ? null : part.id;
                        }}
                      >
                        <span
                          class="kf-case-part-dot"
                          style={{ backgroundColor: part.colorHex }}
                          aria-hidden="true"
                        />
                        <span class="kf-case-part-text">
                          <strong>{part.name}</strong>
                          <span>
                            {`${part.boundingBox.widthMm.toFixed(0)}×${part.boundingBox.depthMm.toFixed(0)} mm · ${formatVolumeCm3(part.volumeMm3)}`}
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        class="kf-case-vis-btn"
                        aria-label={`${isHidden ? 'Show' : 'Hide'} ${part.name}`}
                        aria-pressed={String(!isHidden)}
                        onClick={() => this.togglePartVisibility(part.id)}
                      >
                        <ds-icon type={isHidden ? 'hide' : 'show'} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <div class="kf-case-subhead">
              <span>Internal Mockups &amp; Helpers</span>
            </div>
            <div class="kf-case-chip-grid">
              {mockupChips.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  class={{
                    'kf-case-chip': true,
                    '--active': chip.active,
                  }}
                  aria-pressed={String(chip.active)}
                  onClick={chip.toggle}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div class="kf-case-subhead">
              <span>Print Bed Quick Card</span>
            </div>
            <div class="kf-case-bed-card">
              <div class="kf-case-bed-card__top">
                <strong>{`${this.bedSizeMm} × ${this.bedSizeMm} mm`}</strong>
                <ds-badge type={fitsBed ? 'success' : 'warning'}>
                  {fitsBed ? 'Fits' : 'Oversized'}
                </ds-badge>
              </div>
              <div class="kf-case-chip-grid">
                {PRINT_BED_OPTIONS.map((opt) => (
                  <button
                    key={`bed-${opt.sizeMm}`}
                    type="button"
                    class={{
                      'kf-case-chip': true,
                      '--active': this.bedSizeMm === opt.sizeMm,
                    }}
                    onClick={() => {
                      this.bedSizeMm = opt.sizeMm;
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {model && (
                <p class="kf-case-bed-card__dims">
                  {`Max part: ${model.printBed.maxPartWidthMm.toFixed(1)} × ${model.printBed.maxPartDepthMm.toFixed(1)} × ${model.printBed.maxPartHeightMm.toFixed(1)} mm`}
                </p>
              )}
              <div class="kf-case-toggle-inline">
                <span>Split Case (2 Halves)</span>
                <ds-toggle
                  type="switch"
                  name="case-split-bed-quick"
                  label="Split oversized case into 2 halves"
                  checked={this.splitEnabled}
                  onToggle={(e) => {
                    this.splitEnabled = readToggleChecked(e);
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      </aside>
    );
  }

  private renderViewportColumn() {
    const activePartId = this.hoveredPartId ?? this.selectedPartId;
    const activePart = activePartId
      ? (this.caseModel?.parts.find((p) => p.id === activePartId) ?? null)
      : null;
    const plainProject = toPlainProjectForCase(projectState.project);
    const explodePct = Math.round(this.explodeFactor * 100);

    return (
      <div class="kf-case-viewport-col">
        <div class="kf-case-canvas-wrap">
          <div class="kf-case-cam-bar">
            <div class="kf-case-cam-pills" role="toolbar" aria-label="Camera views">
              {CAMERA_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  class={{
                    'kf-case-cam-btn': true,
                    '--active': this.activeCameraPreset === preset.id,
                  }}
                  onClick={() => this.handleCameraPreset(preset.id)}
                >
                  {preset.label}
                </button>
              ))}
              <button type="button" class="kf-case-cam-btn" onClick={this.handleFitCamera}>
                Fit
              </button>
            </div>

            {this.isBuilding && (
              <div key="case-building-pill" class="kf-case-build-pill" role="status">
                <ds-icon type="loading" />
                <span>Building OpenCASCADE B-Rep...</span>
              </div>
            )}
          </div>

          {this.isBuilding && !this.caseModel && (
            <div key="case-first-build-overlay" class="kf-case-build-overlay">
              <ds-icon type="loading" />
              <span>Initializing OpenCASCADE WASM kernel...</span>
            </div>
          )}

          {this.buildError && !this.caseModel && (
            <div key="case-build-error-overlay" class="kf-case-build-overlay" role="alert">
              <span>{`Build failed: ${this.buildError}`}</span>
            </div>
          )}

          <kf-viewport-3d
            ref={(el) => {
              this.viewportRef = el;
            }}
            caseModel={this.caseModel}
            project={plainProject}
            theme={appState.theme}
            explodeFactor={this.explodeFactor}
            sectionAxis={this.sectionAxis}
            sectionOffsetPct={this.sectionOffsetPct}
            sectionFlip={this.sectionFlip}
            showSectionPlane={this.showSectionPlane}
            showEdges={this.showEdges}
            showKeycaps={this.showKeycaps}
            showPlateAndFoam={this.showPlateAndFoam}
            showPcb={this.showPcb}
            showBattery={this.showBattery}
            showSbc={this.showSbc}
            showPointers={this.showPointers}
            showPrintBed={this.showPrintBed}
            bedSizeMm={this.bedSizeMm}
            hiddenPartIds={this.hiddenPartIds}
            selectedPartId={this.selectedPartId}
            onPartSelect={(e: CustomEvent<string | null>) => {
              this.selectedPartId = e.detail;
            }}
            onPartHover={(e: CustomEvent<string | null>) => {
              this.hoveredPartId = e.detail;
            }}
          />

          {activePart && (
            <div key="case-part-hud" class="kf-case-hud-pill">
              <span class="kf-case-hud-pill__tag">{this.hoveredPartId ? 'Hover' : 'Selected'}</span>
              <strong>
                {`${activePart.name} · ${activePart.boundingBox.widthMm.toFixed(1)} × ${activePart.boundingBox.depthMm.toFixed(1)} × ${activePart.boundingBox.heightMm.toFixed(1)} mm · ${formatVolumeCm3(activePart.volumeMm3)}`}
              </strong>
            </div>
          )}
        </div>

        <div class="kf-case-inspect-bar">
          <div class="kf-case-inspect-group">
            <span class="kf-case-inspect-label">Exploded</span>
            <div class="kf-case-inspect-slider">
              <ds-range>
                <input
                  id="kf-case-explode-bar"
                  aria-label="Exploded view percentage"
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  value={String(explodePct)}
                  onInput={(e) =>
                    this.handleRangeNumberInput(
                      e,
                      (val) => {
                        this.explodeFactor = val / 100;
                      },
                      0,
                      100,
                    )
                  }
                />
              </ds-range>
            </div>
            <span class="kf-case-inspect-val">{`${explodePct}%`}</span>
            {[0, 50, 100].map((pct) => (
              <button
                key={`exp-${pct}`}
                type="button"
                class={{
                  'kf-case-chip': true,
                  '--active': explodePct === pct,
                }}
                onClick={() => {
                  this.explodeFactor = pct / 100;
                }}
              >
                {`${pct}%`}
              </button>
            ))}
          </div>

          <div class="kf-case-inspect-group">
            <span class="kf-case-inspect-label">Section Cut</span>
            {(['off', 'x', 'y', 'z'] as const).map((axis) => (
              <button
                key={`sec-${axis}`}
                type="button"
                class={{
                  'kf-case-chip': true,
                  '--active': this.sectionAxis === axis,
                }}
                onClick={() => {
                  this.sectionAxis = axis;
                }}
              >
                {axis === 'off' ? 'Off' : axis.toUpperCase()}
              </button>
            ))}

            {this.sectionAxis !== 'off' && (
              <div key="case-sec-offset-wrap" class="kf-case-inspect-group">
                <div class="kf-case-inspect-slider">
                  <ds-range>
                    <input
                      id="kf-case-sec-bar"
                      aria-label="Section cut offset"
                      type="range"
                      min="-100"
                      max="100"
                      step="1"
                      value={String(this.sectionOffsetPct)}
                      onInput={(e) =>
                        this.handleRangeNumberInput(
                          e,
                          (val) => {
                            this.sectionOffsetPct = val;
                          },
                          -100,
                          100,
                        )
                      }
                    />
                  </ds-range>
                </div>
                <button
                  type="button"
                  class={{
                    'kf-case-chip': true,
                    '--active': this.sectionFlip,
                  }}
                  onClick={() => {
                    this.sectionFlip = !this.sectionFlip;
                  }}
                >
                  Flip
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  private renderEnclosureTab() {
    const cfg = projectState.project.case;
    return (
      <div key="case-tab-enclosure" class="kf-case-tab-body">
        <div class="kf-case-group">
          <h4>Structure &amp; Process</h4>

          <div class="kf-case-field-row">
            <span class="kf-case-field-lbl">Mount Style</span>
            <ds-select
              key={`case-mount-${cfg.mountStyle}`}
              label="Mount style"
              defaultValue={cfg.mountStyle}
              onValueChange={(e) => {
                const val = readSelectValue(e) as CaseMountStyle;
                if (val) updateCaseConfig({ mountStyle: val });
              }}
            >
              {CASE_MOUNT_STYLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} selected={opt.value === cfg.mountStyle}>
                  {opt.label}
                </option>
              ))}
            </ds-select>
          </div>

          <div class="kf-case-field-row">
            <span class="kf-case-field-lbl">Case Profile</span>
            <ds-select
              key={`case-profile-${cfg.profile}`}
              label="Case profile"
              defaultValue={cfg.profile}
              onValueChange={(e) => {
                const val = readSelectValue(e) as CaseProfile;
                if (val) updateCaseConfig({ profile: val });
              }}
            >
              {CASE_PROFILE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} selected={opt.value === cfg.profile}>
                  {opt.label}
                </option>
              ))}
            </ds-select>
          </div>

          <div class="kf-case-field-row">
            <span class="kf-case-field-lbl">Material &amp; PBR Finish</span>
            <ds-select
              key={`case-mat-${cfg.material}`}
              label="Case material"
              defaultValue={cfg.material}
              onValueChange={(e) => {
                const val = readSelectValue(e) as CaseMaterial;
                if (val) updateCaseConfig({ material: val });
              }}
            >
              {CASE_MATERIAL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} selected={opt.value === cfg.material}>
                  {opt.label}
                </option>
              ))}
            </ds-select>
          </div>

          <div class="kf-case-field-row">
            <span class="kf-case-field-lbl">Surface Color</span>
            <div class="kf-case-swatches">
              {CASE_COLOR_SWATCHES.map((swatch) => (
                <button
                  key={swatch.hex}
                  type="button"
                  title={swatch.label}
                  aria-label={`Set case color to ${swatch.label}`}
                  class={{
                    'kf-case-swatch': true,
                    '--active': cfg.colorHex.toLowerCase() === swatch.hex.toLowerCase(),
                  }}
                  style={{ backgroundColor: swatch.hex }}
                  onClick={() => updateCaseConfig({ colorHex: swatch.hex })}
                />
              ))}
            </div>
            <div class="kf-case-color-row">
              <input
                type="color"
                class="kf-input"
                aria-label="Custom case color"
                value={cfg.colorHex}
                onInput={(e) =>
                  updateCaseConfig({ colorHex: (e.target as HTMLInputElement).value })
                }
              />
              <code>{cfg.colorHex.toUpperCase()}</code>
            </div>
          </div>
        </div>

        <div class="kf-case-group">
          <h4>Parametric Dimensions</h4>

          {this.renderSliderControl({
            id: 'kf-case-angle',
            label: 'Typing Angle',
            value: cfg.typingAngleDeg,
            min: 0,
            max: 15,
            step: 0.5,
            unit: 'deg',
            onChange: (v) => updateCaseConfig({ typingAngleDeg: v }),
          })}

          {this.renderSliderControl({
            id: 'kf-case-front-h',
            label: 'Front Height',
            value: cfg.frontHeightMm,
            min: 8,
            max: 45,
            step: 0.5,
            unit: 'mm',
            onChange: (v) => updateCaseConfig({ frontHeightMm: v }),
          })}

          {this.renderSliderControl({
            id: 'kf-case-wall',
            label: 'Wall Thickness',
            value: cfg.wallThicknessMm,
            min: 1.5,
            max: 12,
            step: 0.5,
            unit: 'mm',
            onChange: (v) => updateCaseConfig({ wallThicknessMm: v }),
          })}

          {this.renderSliderControl({
            id: 'kf-case-bezel',
            label: 'Bezel Width',
            value: cfg.bezelWidthMm,
            min: 0,
            max: 25,
            step: 0.5,
            unit: 'mm',
            onChange: (v) => updateCaseConfig({ bezelWidthMm: v }),
          })}

          {this.renderSliderControl({
            id: 'kf-case-bottom',
            label: 'Bottom Thickness',
            value: cfg.bottomThicknessMm,
            min: 1.5,
            max: 12,
            step: 0.5,
            unit: 'mm',
            onChange: (v) => updateCaseConfig({ bottomThicknessMm: v }),
          })}

          {this.renderSliderControl({
            id: 'kf-case-clearance',
            label: 'Internal Clearance',
            value: cfg.internalClearanceMm,
            min: 2,
            max: 40,
            step: 0.5,
            unit: 'mm',
            onChange: (v) => updateCaseConfig({ internalClearanceMm: v }),
          })}

          {this.renderSliderControl({
            id: 'kf-case-radius',
            label: 'Corner Radius',
            value: cfg.cornerRadiusMm,
            min: 0,
            max: 15,
            step: 0.5,
            unit: 'mm',
            onChange: (v) => updateCaseConfig({ cornerRadiusMm: v }),
          })}
        </div>

        <div class="kf-case-group">
          <h4>Fasteners &amp; Ergonomics</h4>

          <div class="kf-case-field-row">
            <span class="kf-case-field-lbl">Heat-Set Insert</span>
            <ds-select
              key={`case-insert-${cfg.heatSetInsertSize}`}
              label="Heat-set insert size"
              defaultValue={cfg.heatSetInsertSize}
              onValueChange={(e) => {
                const val = readSelectValue(e) as HeatSetInsertSize;
                if (val) updateCaseConfig({ heatSetInsertSize: val });
              }}
            >
              {HEAT_SET_INSERT_OPTIONS.map((opt) => (
                <option
                  key={opt.value}
                  value={opt.value}
                  selected={opt.value === cfg.heatSetInsertSize}
                >
                  {opt.label}
                </option>
              ))}
            </ds-select>
          </div>

          <div class="kf-case-toggle-row">
            <div>
              <strong>Integrated Wrist Rest</strong>
              <span>Adds matching sloped ergonomic palm rest.</span>
            </div>
            <ds-toggle
              type="switch"
              name="case-wrist-rest"
              label="Include integrated wrist rest"
              checked={cfg.includeWristRest}
              onToggle={(e) => updateCaseConfig({ includeWristRest: readToggleChecked(e) })}
            />
          </div>

          {cfg.includeWristRest &&
            this.renderSliderControl({
              id: 'kf-case-wrist-depth',
              label: 'Wrist Rest Depth',
              value: cfg.wristRestDepthMm,
              min: 40,
              max: 120,
              step: 1,
              unit: 'mm',
              onChange: (v) => updateCaseConfig({ wristRestDepthMm: v }),
            })}

          <div class="kf-case-reset-row">
            <ds-trigger type="button" mods="xs,stl-2" onClick={resetCaseConfig}>
              Reset Case Defaults
            </ds-trigger>
          </div>
        </div>
      </div>
    );
  }

  private renderViewTab() {
    const explodePct = Math.round(this.explodeFactor * 100);
    const bounds = this.caseModel?.outerBounds;
    const approxMm =
      bounds && this.sectionAxis !== 'off'
        ? this.sectionAxis === 'x'
          ? (bounds.minX + bounds.maxX) * 0.5 +
            (this.sectionOffsetPct / 100) * bounds.widthMm * 0.55
          : this.sectionAxis === 'y'
            ? (bounds.minY + bounds.maxY) * 0.5 +
              (this.sectionOffsetPct / 100) * bounds.depthMm * 0.55
            : (bounds.minZ + bounds.maxZ) * 0.5 +
              (this.sectionOffsetPct / 100) * (bounds.heightMm + this.explodeFactor * 120) * 0.55
        : null;

    return (
      <div key="case-tab-view" class="kf-case-tab-body">
        <div class="kf-case-group">
          <h4>Exploded Assembly</h4>
          {this.renderSliderControl({
            id: 'kf-case-explode-insp',
            label: 'Separation Factor',
            value: explodePct,
            min: 0,
            max: 100,
            step: 1,
            unit: '%',
            onChange: (v) => {
              this.explodeFactor = v / 100;
            },
          })}

          <div class="kf-case-chip-grid">
            {[0, 25, 50, 75, 100].map((pct) => (
              <button
                key={`insp-exp-${pct}`}
                type="button"
                class={{
                  'kf-case-chip': true,
                  '--active': explodePct === pct,
                }}
                onClick={() => {
                  this.explodeFactor = pct / 100;
                }}
              >
                {`${pct}%`}
              </button>
            ))}
          </div>

          <div class="kf-case-legend">
            {EXPLODED_LAYER_LEGEND.map((item) => (
              <div key={item.label} class="kf-case-legend-row">
                <span class="kf-case-legend-left">
                  <span
                    class="kf-case-part-dot"
                    style={{ backgroundColor: item.color }}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                </span>
                <code>{item.offsetHint}</code>
              </div>
            ))}
          </div>
        </div>

        <div class="kf-case-group">
          <h4>Section Cut Plane</h4>
          <div class="kf-case-chip-grid">
            {(['off', 'x', 'y', 'z'] as const).map((axis) => (
              <button
                key={`insp-sec-${axis}`}
                type="button"
                class={{
                  'kf-case-chip': true,
                  '--active': this.sectionAxis === axis,
                }}
                onClick={() => {
                  this.sectionAxis = axis;
                }}
              >
                {axis === 'off' ? 'Off' : `Axis ${axis.toUpperCase()}`}
              </button>
            ))}
          </div>

          {this.sectionAxis !== 'off' &&
            this.renderSliderControl({
              id: 'kf-case-sec-offset',
              label: approxMm !== null ? `Slice (${approxMm.toFixed(1)} mm)` : 'Slice Position',
              value: this.sectionOffsetPct,
              min: -100,
              max: 100,
              step: 1,
              unit: '%',
              onChange: (v) => {
                this.sectionOffsetPct = v;
              },
            })}

          <div class="kf-case-toggle-row">
            <div>
              <strong>Flip Slice Side</strong>
              <span>Reverse kept half-space of active cut.</span>
            </div>
            <ds-toggle
              type="switch"
              name="case-sec-flip"
              label="Flip section cut side"
              checked={this.sectionFlip}
              onToggle={(e) => {
                this.sectionFlip = readToggleChecked(e);
              }}
            />
          </div>

          <div class="kf-case-toggle-row">
            <div>
              <strong>Show Guide Plane</strong>
              <span>Display translucent cyan slice rectangle.</span>
            </div>
            <ds-toggle
              type="switch"
              name="case-sec-guide"
              label="Show section guide plane"
              checked={this.showSectionPlane}
              onToggle={(e) => {
                this.showSectionPlane = readToggleChecked(e);
              }}
            />
          </div>
        </div>

        <div class="kf-case-group">
          <h4>Camera Presets</h4>
          <div class="kf-case-chip-grid">
            {CAMERA_PRESETS.map((preset) => (
              <button
                key={`insp-cam-${preset.id}`}
                type="button"
                class={{
                  'kf-case-chip': true,
                  '--active': this.activeCameraPreset === preset.id,
                }}
                onClick={() => this.handleCameraPreset(preset.id)}
              >
                {preset.label}
              </button>
            ))}
            <button type="button" class="kf-case-chip" onClick={this.handleFitCamera}>
              Fit Model
            </button>
          </div>
        </div>
      </div>
    );
  }

  private renderExportTab() {
    const model = this.caseModel;
    const parts = model?.parts ?? [];
    const printBed = model?.printBed;

    return (
      <div key="case-tab-export" class="kf-case-tab-body">
        <div class="kf-case-group">
          <h4>Print Bed Analysis</h4>
          <div class="kf-case-bed-matrix">
            <div class="kf-case-bed-stat">
              <span>220×220</span>
              <ds-badge type={printBed?.fits220 ? 'success' : 'warning'}>
                {printBed ? (printBed.fits220 ? 'Fits' : 'Split') : '—'}
              </ds-badge>
            </div>
            <div class="kf-case-bed-stat">
              <span>256×256</span>
              <ds-badge type={printBed?.fits256 ? 'success' : 'warning'}>
                {printBed ? (printBed.fits256 ? 'Fits' : 'Split') : '—'}
              </ds-badge>
            </div>
            <div class="kf-case-bed-stat">
              <span>300×300</span>
              <ds-badge type={printBed?.fits300 ? 'success' : 'warning'}>
                {printBed ? (printBed.fits300 ? 'Fits' : 'Split') : '—'}
              </ds-badge>
            </div>
          </div>

          <div class="kf-case-toggle-row">
            <div>
              <strong>Split Oversized Case</strong>
              <span>Bisect shells with joiner pins for active bed.</span>
            </div>
            <ds-toggle
              type="switch"
              name="case-split-oversized"
              label="Split oversized case for print bed"
              checked={this.splitEnabled}
              onToggle={(e) => {
                this.splitEnabled = readToggleChecked(e);
              }}
            />
          </div>
        </div>

        <div class="kf-case-group">
          <h4>Individual Part STLs</h4>
          {parts.length === 0 ? (
            <p class="kf-case-muted">Generate the case model to download individual STLs.</p>
          ) : (
            <div class="kf-case-export-list">
              {parts.map((part) => (
                <div key={`exp-stl-${part.id}`} class="kf-case-export-item">
                  <div>
                    <strong>{part.name}</strong>
                    <span>
                      {`${part.boundingBox.widthMm.toFixed(1)}×${part.boundingBox.depthMm.toFixed(1)}×${part.boundingBox.heightMm.toFixed(1)} mm · ${formatVolumeCm3(part.volumeMm3)}`}
                    </span>
                  </div>
                  <ds-trigger
                    type="button"
                    mods="xs,stl-2"
                    disabled={this.isExporting}
                    onClick={() => this.handleExportPartStl(part.id)}
                  >
                    STL
                  </ds-trigger>
                </div>
              ))}
            </div>
          )}
        </div>

        <div class="kf-case-group">
          <h4>Full Assembly Bundles</h4>
          <div class="kf-case-export-stack">
            <ds-trigger
              type="button"
              mods="sm,stl-2"
              disabled={this.isExporting}
              onClick={this.handleExportStlZip}
            >
              Export STL Pack (ZIP)
            </ds-trigger>

            <ds-trigger
              type="button"
              mods="sm,stl-2"
              disabled={this.isExporting}
              onClick={this.handleExport3mf}
            >
              Export Multi-Body 3MF
            </ds-trigger>

            <ds-trigger
              type="button"
              mods="sm,stl-1"
              disabled={this.isExporting}
              onClick={this.handleExportStep}
            >
              Export Native STEP (B-Rep)
            </ds-trigger>
          </div>
          <p class="kf-case-muted">
            Interactive 3D previews skip binary serialization for instant rebuilds. STEP, 3MF, and
            STL files are compiled on demand via OpenCASCADE WASM.
          </p>
        </div>
      </div>
    );
  }

  private renderInspector() {
    return (
      <aside class="kf-case-inspector" aria-label="Case studio inspector">
        <div class="kf-case-tabs" role="tablist" aria-label="Inspector sections">
          {CASE_INSPECTOR_TABS.map((tab, idx) => {
            const active = this.activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={String(active)}
                class={{
                  'kf-case-tab': true,
                  '--active': active,
                }}
                onClick={() => {
                  this.activeTab = tab.id;
                }}
              >
                <span class="kf-case-tab__num">{idx + 1}</span>
                <span class="kf-case-tab__lbl">{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div class="kf-case-inspector__scroll">
          {this.activeTab === 'enclosure'
            ? this.renderEnclosureTab()
            : this.activeTab === 'view'
              ? this.renderViewTab()
              : this.renderExportTab()}
        </div>
      </aside>
    );
  }

  render() {
    return (
      <Host class="kf-case-studio">
        {this.renderHeaderStrip()}
        {this.renderDiagnosticsDrawer()}
        <div class="kf-case-workspace">
          {this.renderSidebar()}
          {this.renderViewportColumn()}
          {this.renderInspector()}
        </div>
      </Host>
    );
  }
}
