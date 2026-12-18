import {
  computeLayoutGeometry,
  getSwitchPitchForSwitchType,
  PRESET_IDS,
  PRESETS,
  type PresetId,
} from '@keyforge/core-model';
import { getPlatformBridge } from '@keyforge/platform';
import { Component, Host, h, State } from '@stencil/core';
import {
  createKeyAfterSelection,
  createKeyOnNewRow,
  createSpecialZoneKey,
  deleteKeys,
  duplicateKeys,
  type SpecialZoneKind,
} from '../../global/layout-actions';
import {
  exportKleRaw,
  GRID_STEP_OPTIONS,
  type GridStepU,
  importKleRaw,
  loadPreset,
  mutateLayout,
  type OverlayFlag,
  projectState,
  redo,
  selectKey,
  selectKeys,
  setGridStep,
  setOverlayFlag,
  setRawPanelOpen,
  setZoom,
  undo,
} from '../../global/project-store';

function isPresetId(value: string): value is PresetId {
  return (PRESET_IDS as readonly string[]).includes(value);
}

function readSelectValue(event: CustomEvent): string {
  const detail = event.detail as { selectedOption?: HTMLOptionElement } | undefined;
  return detail?.selectedOption?.value ?? '';
}

function readToggleChecked(event: Event): boolean {
  if ('detail' in event && event.detail && typeof event.detail === 'object') {
    const detail = event.detail as { checked?: boolean };
    return Boolean(detail.checked);
  }
  return false;
}

function formatStabilizerSummary(bySize: Record<string, number>): string {
  const entries = Object.entries(bySize).sort(
    ([a], [b]) => Number.parseFloat(a) - Number.parseFloat(b),
  );
  if (entries.length === 0) {
    return 'None';
  }
  return entries.map(([size, count]) => `${size}×${count}`).join(', ');
}

interface Notice {
  type: 'info' | 'success' | 'error';
  message: string;
}

interface KeyCanvasElement extends HTMLElement {
  fitToView?: () => Promise<void>;
}

@Component({
  tag: 'kf-layout-editor',
  styleUrl: 'kf-layout-editor.scss',
  shadow: false,
})
export class KfLayoutEditor {
  @State() private notice: Notice | null = null;

  private canvasRef?: KeyCanvasElement;
  private noticeTimer?: ReturnType<typeof setTimeout>;

  disconnectedCallback(): void {
    if (this.noticeTimer) {
      clearTimeout(this.noticeTimer);
    }
  }

  private showNotice(type: Notice['type'], message: string): void {
    this.notice = { type, message };
    if (this.noticeTimer) {
      clearTimeout(this.noticeTimer);
    }
    if (type !== 'error') {
      this.noticeTimer = setTimeout(() => {
        this.notice = null;
      }, 3000);
    }
  }

  private scheduleFitToView(): void {
    requestAnimationFrame(() => {
      void this.canvasRef?.fitToView?.();
    });
  }

  private handlePresetChange = (event: CustomEvent): void => {
    const value = readSelectValue(event);
    if (!isPresetId(value)) {
      return;
    }
    loadPreset(value);
    this.notice = null;
    this.scheduleFitToView();
  };

  private handleAddKey = (): void => {
    let createdId = '';
    mutateLayout((layout) => {
      const res = createKeyAfterSelection(layout.keys, projectState.selectedKeyIds);
      createdId = res.newKey.id;
      return { ...layout, keys: res.keys };
    });
    if (createdId) {
      selectKey(createdId, 'replace');
    }
  };

  private handleAddRow = (): void => {
    let createdId = '';
    mutateLayout((layout) => {
      const res = createKeyOnNewRow(layout.keys);
      createdId = res.newKey.id;
      return { ...layout, keys: res.keys };
    });
    if (createdId) {
      selectKey(createdId, 'replace');
    }
  };

  private handleAddSpecialZone = (kind: SpecialZoneKind): void => {
    let createdId = '';
    mutateLayout((layout) => {
      const res = createSpecialZoneKey(layout.keys, projectState.selectedKeyIds, kind);
      createdId = res.newKey.id;
      return { ...layout, keys: res.keys };
    });
    if (createdId) {
      selectKey(createdId, 'replace');
    }
  };

  private handleDuplicate = (): void => {
    if (projectState.selectedKeyIds.length === 0) {
      return;
    }
    let newIds: string[] = [];
    mutateLayout((layout) => {
      const res = duplicateKeys(layout.keys, projectState.selectedKeyIds);
      newIds = res.newIds;
      return { ...layout, keys: res.keys };
    });
    if (newIds.length > 0) {
      selectKeys(newIds);
    }
  };

  private handleDelete = (): void => {
    if (projectState.selectedKeyIds.length === 0) {
      return;
    }
    mutateLayout((layout) => ({
      ...layout,
      keys: deleteKeys(layout.keys, projectState.selectedKeyIds),
    }));
  };

  private handleUndo = (): void => {
    if (projectState.historyPast.length === 0) {
      return;
    }
    undo();
  };

  private handleRedo = (): void => {
    if (projectState.historyFuture.length === 0) {
      return;
    }
    redo();
  };

  private handleGridStepChange = (event: CustomEvent): void => {
    const parsed = Number.parseFloat(readSelectValue(event)) as GridStepU;
    if (GRID_STEP_OPTIONS.includes(parsed)) {
      setGridStep(parsed);
    }
  };

  private handleOverlayToggle = (flag: OverlayFlag, event: Event): void => {
    setOverlayFlag(flag, readToggleChecked(event));
  };

  private handleZoomStep = (delta: number): void => {
    setZoom(projectState.zoom + delta);
  };

  private handleFitToView = (): void => {
    void this.canvasRef?.fitToView?.();
  };

  private handleToggleRawPanel = (): void => {
    setRawPanelOpen(!projectState.rawPanelOpen);
  };

  private handleImportFile = async (): Promise<void> => {
    try {
      const bridge = getPlatformBridge();
      const picked = await bridge.pickTextFile({
        accept: '.json,.kle,.txt,application/json,text/plain',
        title: 'Import KLE Layout JSON',
      });
      if (!picked) {
        return;
      }
      const result = importKleRaw(picked.content);
      if (!result.ok) {
        this.showNotice('error', `Failed to import "${picked.name}": ${result.error}`);
        return;
      }
      this.showNotice('success', `Imported "${picked.name}"`);
      this.scheduleFitToView();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.showNotice('error', `Import failed: ${detail}`);
    }
  };

  private handleExportFile = async (): Promise<void> => {
    try {
      const bridge = getPlatformBridge();
      const content = exportKleRaw({
        includeMetadata: true,
        rawDataFormat: false,
        pretty: true,
      });
      const filename = `${projectState.project.slug || 'layout'}.kle.json`;
      const result = await bridge.saveFile({
        filename,
        content,
        mimeType: 'application/json',
      });
      if (result.saved) {
        this.showNotice('success', `Exported ${filename}`);
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.showNotice('error', `Export failed: ${detail}`);
    }
  };

  render() {
    const project = projectState.project;
    const pitch = getSwitchPitchForSwitchType(project.hardware.switchType);
    const geometry = computeLayoutGeometry(project.layout, pitch);
    const stabSummary = formatStabilizerSummary(geometry.stabilizerSummary.bySize);
    const hasSelection = projectState.selectedKeyIds.length > 0;
    const canUndo = projectState.historyPast.length > 0;
    const canRedo = projectState.historyFuture.length > 0;
    const zoomPercent = Math.round(projectState.zoom * 100);

    return (
      <Host class="kf-layout-editor">
        {/* Compact studio toolbar */}
        <div class="kf-editor-toolbar" role="toolbar" aria-label="Layout editor toolbar">
          <div class="kf-tb-group kf-tb-group--preset">
            <ds-select
              key={`preset-${projectState.activePresetId}`}
              label="Load preset layout"
              defaultValue={projectState.activePresetId}
              onValueChange={this.handlePresetChange}
            >
              {projectState.activePresetId === 'custom' && (
                <option value="custom" selected={true} disabled={true}>
                  Custom Layout
                </option>
              )}
              {PRESETS.map((preset) => (
                <option
                  key={preset.id}
                  value={preset.id}
                  selected={projectState.activePresetId === preset.id}
                >
                  {preset.name}
                </option>
              ))}
            </ds-select>
          </div>

          <span class="kf-tb-divider" aria-hidden="true" />

          <fieldset class="kf-tb-group" aria-label="Add keys and hardware zones">
            <ds-trigger type="button" mods="xs,stl-2" onClick={this.handleAddKey}>
              + Key
            </ds-trigger>
            <ds-trigger type="button" mods="xs,stl-2" onClick={this.handleAddRow}>
              + Row
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => this.handleAddSpecialZone('encoder')}
            >
              + Encoder
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => this.handleAddSpecialZone('oled')}
            >
              + OLED
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => this.handleAddSpecialZone('trackpad')}
            >
              + Trackpad
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => this.handleAddSpecialZone('trackball')}
            >
              + Trackball
            </ds-trigger>
          </fieldset>

          <span class="kf-tb-divider" aria-hidden="true" />

          <fieldset class="kf-tb-group" aria-label="Edit actions">
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              disabled={!hasSelection}
              onClick={this.handleDuplicate}
            >
              Duplicate
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              disabled={!hasSelection}
              onClick={this.handleDelete}
            >
              <ds-icon type="delete" />
              <span>Delete</span>
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              disabled={!canUndo}
              label="Undo"
              onClick={this.handleUndo}
            >
              Undo
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              disabled={!canRedo}
              label="Redo"
              onClick={this.handleRedo}
            >
              Redo
            </ds-trigger>
          </fieldset>

          <span class="kf-tb-divider" aria-hidden="true" />

          <div class="kf-tb-group kf-tb-group--grid">
            <span class="kf-tb-label">Grid</span>
            <ds-select
              key={`grid-${projectState.gridStepU}`}
              label="Grid snap step"
              defaultValue={String(projectState.gridStepU)}
              onValueChange={this.handleGridStepChange}
            >
              {GRID_STEP_OPTIONS.map((step) => (
                <option key={step} value={String(step)} selected={projectState.gridStepU === step}>
                  {`${step}u`}
                </option>
              ))}
            </ds-select>
          </div>

          <span class="kf-tb-divider" aria-hidden="true" />

          <fieldset class="kf-tb-group kf-tb-group--overlays" aria-label="Canvas overlays">
            <div class="kf-tb-toggle">
              <span class="kf-tb-label">Stabs</span>
              <ds-toggle
                type="switch"
                label="Toggle stabilizer overlay"
                checked={projectState.showStabilizers}
                onToggle={(e) => this.handleOverlayToggle('showStabilizers', e)}
              />
            </div>
            <div class="kf-tb-toggle">
              <span class="kf-tb-label">mm</span>
              <ds-toggle
                type="switch"
                label="Toggle millimeter dimensions overlay"
                checked={projectState.showDimensionsMm}
                onToggle={(e) => this.handleOverlayToggle('showDimensionsMm', e)}
              />
            </div>
            <div class="kf-tb-toggle">
              <span class="kf-tb-label">Origin</span>
              <ds-toggle
                type="switch"
                label="Toggle rotation origin crosshair overlay"
                checked={projectState.showRotationOrigins}
                onToggle={(e) => this.handleOverlayToggle('showRotationOrigins', e)}
              />
            </div>
            <div class="kf-tb-toggle">
              <span class="kf-tb-label">Matrix</span>
              <ds-toggle
                type="switch"
                label="Toggle switch matrix coordinate and routing overlay"
                checked={projectState.showMatrixOverlay}
                onToggle={(e) => this.handleOverlayToggle('showMatrixOverlay', e)}
              />
            </div>
          </fieldset>

          <span class="kf-tb-divider" aria-hidden="true" />

          <fieldset class="kf-tb-group kf-tb-group--zoom" aria-label="Canvas zoom">
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              label="Zoom out"
              onClick={() => this.handleZoomStep(-0.15)}
            >
              <ds-icon type="minus" />
            </ds-trigger>
            <span class="kf-zoom-readout">{`${zoomPercent}%`}</span>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              label="Zoom in"
              onClick={() => this.handleZoomStep(0.15)}
            >
              <ds-icon type="plus" />
            </ds-trigger>
            <ds-trigger type="button" mods="xs,stl-2" onClick={this.handleFitToView}>
              Fit
            </ds-trigger>
          </fieldset>

          <span class="kf-tb-divider" aria-hidden="true" />

          <fieldset class="kf-tb-group kf-tb-group--io" aria-label="KLE import and export">
            <ds-trigger
              type="button"
              mods={projectState.rawPanelOpen ? 'xs,stl-1' : 'xs,stl-2'}
              onClick={this.handleToggleRawPanel}
            >
              Raw KLE
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => {
                void this.handleImportFile();
              }}
            >
              Import .json
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => {
                void this.handleExportFile();
              }}
            >
              Export KLE
            </ds-trigger>
          </fieldset>
        </div>

        {this.notice && (
          <div class="kf-editor-notice">
            <ds-alert
              type={this.notice.type}
              dismissible={true}
              live={this.notice.type === 'error' ? 'assertive' : 'polite'}
              mods="kf-notice-alert"
              onAlertDismissed={() => {
                this.notice = null;
              }}
            >
              <p>{this.notice.message}</p>
            </ds-alert>
          </div>
        )}

        {/* Main responsive split area */}
        <div class="kf-editor-workspace">
          <div class="kf-editor-canvas-col">
            <kf-key-canvas
              ref={(el: HTMLElement | undefined) => {
                this.canvasRef = el as KeyCanvasElement | undefined;
              }}
            />

            <section class="kf-editor-statusbar" aria-label="Layout geometry summary">
              <div class="kf-status-item">
                <span class="kf-status-label">Keys</span>
                <strong>{geometry.keyCount}</strong>
              </div>
              <div class="kf-status-item">
                <span class="kf-status-label">Switches</span>
                <strong>{geometry.switchCount}</strong>
              </div>
              <div class="kf-status-item">
                <span class="kf-status-label">Stabs</span>
                <strong>{stabSummary}</strong>
              </div>
              <div class="kf-status-item">
                <span class="kf-status-label">Size</span>
                <strong>
                  {`${geometry.boundingBoxMm.widthMm.toFixed(1)} × ${geometry.boundingBoxMm.heightMm.toFixed(1)} mm`}
                </strong>
              </div>
              <div class="kf-status-item">
                <span class="kf-status-label">Pitch</span>
                <strong>{`${pitch.x}×${pitch.y}mm`}</strong>
              </div>
              <div class="kf-status-item kf-status-item--right">
                {hasSelection ? (
                  <ds-badge type="info">{`${projectState.selectedKeyIds.length} selected`}</ds-badge>
                ) : (
                  <span class="kf-status-muted">{`Snap ${projectState.gridStepU}u`}</span>
                )}
              </div>
            </section>
          </div>

          <kf-key-inspector />
        </div>

        {/* Collapsible bottom Raw KLE editor */}
        {projectState.rawPanelOpen && <kf-kle-raw-panel />}
      </Host>
    );
  }
}
