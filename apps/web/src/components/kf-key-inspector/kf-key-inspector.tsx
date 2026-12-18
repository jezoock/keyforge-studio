import {
  computeLayoutGeometry,
  getSwitchPitchForSwitchType,
  type KeyRole,
  type PhysicalKey,
  type StabilizerSpec,
} from '@keyforge/core-model';
import { Component, Host, h, State } from '@stencil/core';
import {
  applyQuickKeyShape,
  deleteKeys,
  duplicateKeys,
  type KeyPatch,
  patchKeys,
  type QuickKeyShape,
  setKeyLabel,
} from '../../global/layout-actions';
import {
  ALIGN_OPTIONS,
  KEY_ROLE_OPTIONS,
  KEYCAP_SWATCHES,
  KLE_SLOT_META,
  normalizeHexInput,
  PROFILE_OPTIONS,
  STABILIZER_OPTIONS,
} from '../../global/layout-visuals';
import { clearSelection, mutateLayout, projectState, selectKeys } from '../../global/project-store';

function getSharedValue<T>(
  items: readonly PhysicalKey[],
  getter: (key: PhysicalKey) => T,
): {
  mixed: boolean;
  value: T | undefined;
} {
  if (items.length === 0) {
    return { mixed: false, value: undefined };
  }
  const first = getter(items[0] as PhysicalKey);
  for (let i = 1; i < items.length; i++) {
    const item = items[i];
    if (item && getter(item) !== first) {
      return { mixed: true, value: undefined };
    }
  }
  return { mixed: false, value: first };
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

const QUICK_SHAPES: readonly { shape: QuickKeyShape; label: string }[] = [
  { shape: 'standard-1u', label: '1u' },
  { shape: 'iso-enter', label: 'ISO Enter' },
  { shape: 'stepped-caps', label: 'Stepped Caps' },
  { shape: 'space-625u', label: '6.25u Space' },
  { shape: 'space-7u', label: '7u Space' },
] as const;

const SHORTCUTS: readonly { keys: string; desc: string }[] = [
  { keys: 'Click / Drag', desc: 'Select or lasso keys' },
  { keys: 'Shift / Ctrl + Click', desc: 'Add or toggle key selection' },
  { keys: 'Drag Key', desc: 'Move snapped to grid step' },
  { keys: 'Space + Drag / Wheel', desc: 'Pan canvas' },
  { keys: 'Ctrl + Wheel', desc: 'Zoom at cursor' },
  { keys: 'Arrows', desc: 'Nudge selected by grid step' },
  { keys: 'Shift + Arrows', desc: 'Resize width / height' },
  { keys: 'Ctrl + D', desc: 'Duplicate selection' },
  { keys: 'Ctrl + A / Esc', desc: 'Select all / Clear' },
  { keys: 'Ctrl + Z / Shift + Z', desc: 'Undo / Redo' },
  { keys: 'Del / Backspace', desc: 'Delete selected keys' },
] as const;

@Component({
  tag: 'kf-key-inspector',
  styleUrl: 'kf-key-inspector.scss',
  shadow: false,
})
export class KfKeyInspector {
  @State() private activeLegendSlot = 0;

  private getSelectedKeys(): PhysicalKey[] {
    const selectedSet = new Set(projectState.selectedKeyIds);
    return projectState.project.layout.keys.filter((key) => selectedSet.has(key.id));
  }

  private applyPatch = (patch: KeyPatch): void => {
    if (projectState.selectedKeyIds.length === 0) {
      return;
    }
    mutateLayout((layout) => ({
      ...layout,
      keys: patchKeys(layout.keys, projectState.selectedKeyIds, patch),
    }));
  };

  private handleNumericInput(
    event: Event,
    field: keyof Pick<
      PhysicalKey,
      | 'x'
      | 'y'
      | 'w'
      | 'h'
      | 'x2'
      | 'y2'
      | 'w2'
      | 'h2'
      | 'rotationAngle'
      | 'rotationX'
      | 'rotationY'
      | 'defaultTextSize'
    >,
  ): void {
    const input = event.target as HTMLInputElement;
    const raw = input.value.trim();
    if (raw === '' || raw === '-') {
      return;
    }
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) {
      return;
    }
    if ((field === 'w' || field === 'h') && parsed < 0.5) {
      return;
    }
    if (field === 'defaultTextSize' && parsed <= 0) {
      return;
    }
    this.applyPatch({ [field]: parsed });
  }

  private handleSlotTextColorChange(slotIndex: number, value: string): void {
    if (projectState.selectedKeyIds.length === 0) {
      return;
    }
    const normalized = value.trim();
    mutateLayout((layout) => {
      const selectedSet = new Set(projectState.selectedKeyIds);
      const keys = layout.keys.map((key) => {
        if (!selectedSet.has(key.id)) {
          return key;
        }
        const nextTextColor = key.textColor.slice(0, 12);
        nextTextColor[slotIndex] = normalized.length > 0 ? normalized : undefined;
        return { ...key, textColor: nextTextColor };
      });
      return { ...layout, keys };
    });
  }

  private handleSlotTextSizeChange(slotIndex: number, raw: string): void {
    if (projectState.selectedKeyIds.length === 0) {
      return;
    }
    const trimmed = raw.trim();
    const parsed = trimmed === '' ? undefined : Number.parseFloat(trimmed);
    if (parsed !== undefined && (!Number.isFinite(parsed) || parsed <= 0)) {
      return;
    }
    mutateLayout((layout) => {
      const selectedSet = new Set(projectState.selectedKeyIds);
      const keys = layout.keys.map((key) => {
        if (!selectedSet.has(key.id)) {
          return key;
        }
        const nextTextSize = key.textSize.slice(0, 12);
        nextTextSize[slotIndex] = parsed;
        return { ...key, textSize: nextTextSize };
      });
      return { ...layout, keys };
    });
  }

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

  private handleQuickShape = (shape: QuickKeyShape): void => {
    if (projectState.selectedKeyIds.length === 0) {
      return;
    }
    mutateLayout((layout) => ({
      ...layout,
      keys: applyQuickKeyShape(layout.keys, projectState.selectedKeyIds, shape),
    }));
  };

  private renderEmptyState() {
    const layout = projectState.project.layout;
    const pitch = getSwitchPitchForSwitchType(projectState.project.hardware.switchType);
    const geom = computeLayoutGeometry(layout, pitch);

    return (
      <div class="kf-inspector__empty">
        <div class="kf-inspector__empty-head">
          <ds-icon type="help" />
          <span class="kf-inspector__empty-title">No Key Selected</span>
        </div>
        <p class="kf-inspector__hint">
          Click any key on the canvas or drag a marquee box to inspect and batch-edit legends,
          geometry, rotation, appearance, and hardware roles.
        </p>

        <div class="kf-summary-card">
          <div class="kf-summary-row">
            <span>Total objects</span>
            <strong>{geom.keyCount}</strong>
          </div>
          <div class="kf-summary-row">
            <span>Switches</span>
            <strong>{geom.switchCount}</strong>
          </div>
          <div class="kf-summary-row">
            <span>Stabilizers</span>
            <strong>{geom.stabilizerSummary.total}</strong>
          </div>
          <div class="kf-summary-row">
            <span>Dimensions</span>
            <strong>
              {geom.boundingBoxMm.widthMm.toFixed(1)} × {geom.boundingBoxMm.heightMm.toFixed(1)} mm
            </strong>
          </div>
          <div class="kf-summary-row">
            <span>Switch pitch</span>
            <strong>
              {pitch.x} × {pitch.y} mm
            </strong>
          </div>
        </div>

        <div class="kf-shortcuts">
          <div class="kf-shortcuts__title">Keyboard &amp; Mouse Shortcuts</div>
          <ul class="kf-shortcuts__list">
            {SHORTCUTS.map((sc) => (
              <li key={sc.keys} class="kf-shortcuts__item">
                <kbd>{sc.keys}</kbd>
                <span>{sc.desc}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

  private renderNumberField(
    label: string,
    selected: PhysicalKey[],
    field: keyof Pick<
      PhysicalKey,
      | 'x'
      | 'y'
      | 'w'
      | 'h'
      | 'x2'
      | 'y2'
      | 'w2'
      | 'h2'
      | 'rotationAngle'
      | 'rotationX'
      | 'rotationY'
      | 'defaultTextSize'
    >,
    step: number,
    min?: number,
  ) {
    const shared = getSharedValue(selected, (k) => k[field]);
    return (
      <label class="kf-prop-field">
        <span class="kf-prop-field__label">{label}</span>
        <input
          type="number"
          class="kf-input"
          step={String(step)}
          min={min !== undefined ? String(min) : undefined}
          placeholder={shared.mixed ? 'mixed' : undefined}
          value={shared.mixed || shared.value === undefined ? '' : String(shared.value)}
          onChange={(e) => this.handleNumericInput(e, field)}
        />
      </label>
    );
  }

  render() {
    const selected = this.getSelectedKeys();
    const selCount = selected.length;

    if (selCount === 0) {
      return (
        <Host class="kf-key-inspector">
          <div class="kf-inspector__header">
            <span class="kf-inspector__title">Inspector</span>
          </div>
          <div class="kf-inspector__scroll">{this.renderEmptyState()}</div>
        </Host>
      );
    }

    const firstKey = selected[0] as PhysicalKey;
    const isMulti = selCount > 1;
    const selectionSig = `${selected.map((k) => k.id).join(',')}:${selCount}`;

    const sharedAlign = getSharedValue(selected, (k) => k.align);
    const sharedColor = getSharedValue(selected, (k) => k.color);
    const sharedTextColor = getSharedValue(selected, (k) => k.defaultTextColor);
    const sharedProfile = getSharedValue(selected, (k) => k.profile);
    const sharedRole = getSharedValue(selected, (k) => k.role);
    const sharedStab = getSharedValue(selected, (k) => k.stabilizer);
    const sharedModuleId = getSharedValue(selected, (k) => k.moduleId ?? '');
    const sharedStepped = getSharedValue(selected, (k) => k.stepped);
    const sharedNub = getSharedValue(selected, (k) => k.nub);
    const sharedDecal = getSharedValue(selected, (k) => k.decal);
    const sharedGhost = getSharedValue(selected, (k) => k.ghost);

    const activeSlotMeta = KLE_SLOT_META[this.activeLegendSlot] ?? {
      index: 0,
      code: 'TL',
      label: 'Top Left',
      row: 'top' as const,
      col: 'left' as const,
    };
    const activeSlotColor = getSharedValue(
      selected,
      (k) => k.textColor[this.activeLegendSlot] ?? '',
    );
    const activeSlotSize = getSharedValue(selected, (k) =>
      k.textSize[this.activeLegendSlot] !== undefined
        ? String(k.textSize[this.activeLegendSlot])
        : '',
    );

    const colorValue = normalizeHexInput(sharedColor.value ?? firstKey.color, '#cccccc');
    const textColorValue = normalizeHexInput(
      sharedTextColor.value ?? firstKey.defaultTextColor,
      '#000000',
    );
    const slotColorPickerVal = normalizeHexInput(
      activeSlotColor.value || textColorValue,
      textColorValue,
    );

    return (
      <Host class="kf-key-inspector">
        <div class="kf-inspector__header">
          <div class="kf-inspector__head-left">
            <span class="kf-inspector__title">Inspector</span>
            <ds-badge type={isMulti ? 'info' : 'neutral'}>
              {isMulti ? `${selCount} keys selected` : firstKey.id}
            </ds-badge>
          </div>
          <div class="kf-inspector__head-actions">
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              label="Duplicate selected"
              onClick={this.handleDuplicate}
            >
              Dup
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              label="Delete selected"
              onClick={this.handleDelete}
            >
              <ds-icon type="delete" />
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              label="Clear selection"
              onClick={() => clearSelection()}
            >
              <ds-icon type="cancel" />
            </ds-trigger>
          </div>
        </div>

        <div class="kf-inspector__scroll">
          <ds-panel-group type="collapsible" label="Key properties" mods="kf-inspector-panels">
            {/* 1. Legends (12-Slot Grid) */}
            <ds-panel expanded={true} level={3} mods="kf-insp-panel">
              <span slot="title">Legends (12-Slot Grid)</span>
              <div class="kf-insp-section">
                <div class="kf-legend-grid-label">Top Face (Slots 0–8)</div>
                <div class="kf-legend-grid">
                  {KLE_SLOT_META.slice(0, 9).map((slot) => {
                    const shared = getSharedValue(selected, (k) => k.labels[slot.index] ?? '');
                    return (
                      <div
                        key={slot.index}
                        class={{
                          'kf-legend-cell': true,
                          '--active': this.activeLegendSlot === slot.index,
                        }}
                      >
                        <span class="kf-legend-cell__code">{slot.code}</span>
                        <input
                          type="text"
                          class="kf-input kf-legend-cell__input"
                          aria-label={`Legend ${slot.label}`}
                          placeholder={shared.mixed ? '—' : slot.code}
                          value={shared.mixed ? '' : (shared.value ?? '')}
                          onFocus={() => {
                            this.activeLegendSlot = slot.index;
                          }}
                          onInput={(e) => {
                            const val = (e.target as HTMLInputElement).value;
                            mutateLayout((layout) => ({
                              ...layout,
                              keys: setKeyLabel(
                                layout.keys,
                                projectState.selectedKeyIds,
                                slot.index,
                                val,
                              ),
                            }));
                          }}
                        />
                      </div>
                    );
                  })}
                </div>

                <div class="kf-legend-grid-label">Front Face (Slots 9–11)</div>
                <div class="kf-legend-grid">
                  {KLE_SLOT_META.slice(9, 12).map((slot) => {
                    const shared = getSharedValue(selected, (k) => k.labels[slot.index] ?? '');
                    return (
                      <div
                        key={slot.index}
                        class={{
                          'kf-legend-cell': true,
                          '--active': this.activeLegendSlot === slot.index,
                        }}
                      >
                        <span class="kf-legend-cell__code">{slot.code}</span>
                        <input
                          type="text"
                          class="kf-input kf-legend-cell__input"
                          aria-label={`Legend ${slot.label}`}
                          placeholder={shared.mixed ? '—' : slot.code}
                          value={shared.mixed ? '' : (shared.value ?? '')}
                          onFocus={() => {
                            this.activeLegendSlot = slot.index;
                          }}
                          onInput={(e) => {
                            const val = (e.target as HTMLInputElement).value;
                            mutateLayout((layout) => ({
                              ...layout,
                              keys: setKeyLabel(
                                layout.keys,
                                projectState.selectedKeyIds,
                                slot.index,
                                val,
                              ),
                            }));
                          }}
                        />
                      </div>
                    );
                  })}
                </div>

                <div class="kf-prop-row kf-prop-row--2">
                  <div class="kf-prop-field">
                    <span class="kf-prop-field__label">Alignment (a)</span>
                    <ds-select
                      key={`align-${selectionSig}-${sharedAlign.mixed ? 'm' : sharedAlign.value}`}
                      label="Legend alignment"
                      defaultValue={
                        sharedAlign.mixed || sharedAlign.value === undefined
                          ? ''
                          : String(sharedAlign.value)
                      }
                      onValueChange={(e) => {
                        const raw = readSelectValue(e);
                        const parsed = Number.parseInt(raw, 10);
                        if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 7) {
                          this.applyPatch({ align: parsed });
                        }
                      }}
                    >
                      {sharedAlign.mixed && (
                        <option value="" selected={true} disabled={true}>
                          Mixed
                        </option>
                      )}
                      {ALIGN_OPTIONS.map((opt) => (
                        <option
                          key={opt.value}
                          value={String(opt.value)}
                          selected={!sharedAlign.mixed && sharedAlign.value === opt.value}
                        >
                          {opt.label}
                        </option>
                      ))}
                    </ds-select>
                  </div>

                  {this.renderNumberField('Size (f)', selected, 'defaultTextSize', 0.5, 1)}
                </div>

                <div class="kf-prop-field">
                  <span class="kf-prop-field__label">Default Text Color (t)</span>
                  <div class="kf-color-row">
                    <input
                      type="color"
                      class="kf-input kf-color-picker"
                      aria-label="Default text color picker"
                      value={textColorValue}
                      onInput={(e) =>
                        this.applyPatch({
                          defaultTextColor: (e.target as HTMLInputElement).value,
                        })
                      }
                    />
                    <input
                      type="text"
                      class="kf-input"
                      aria-label="Default text color hex"
                      placeholder={sharedTextColor.mixed ? 'mixed' : '#000000'}
                      value={sharedTextColor.mixed ? '' : (sharedTextColor.value ?? '')}
                      onChange={(e) => {
                        const val = (e.target as HTMLInputElement).value.trim();
                        if (val) {
                          this.applyPatch({ defaultTextColor: val });
                        }
                      }}
                    />
                  </div>
                </div>

                <div class="kf-slot-override">
                  <div class="kf-slot-override__head">
                    <span>Slot {activeSlotMeta.code} override</span>
                    <span class="kf-slot-override__sub">{activeSlotMeta.label}</span>
                  </div>
                  <div class="kf-prop-row kf-prop-row--2">
                    <div class="kf-color-row">
                      <input
                        type="color"
                        class="kf-input kf-color-picker"
                        aria-label={`Slot ${activeSlotMeta.code} color`}
                        value={slotColorPickerVal}
                        onInput={(e) =>
                          this.handleSlotTextColorChange(
                            this.activeLegendSlot,
                            (e.target as HTMLInputElement).value,
                          )
                        }
                      />
                      <button
                        type="button"
                        class="kf-mini-reset"
                        onClick={() => this.handleSlotTextColorChange(this.activeLegendSlot, '')}
                        title="Reset slot text color"
                      >
                        Reset
                      </button>
                    </div>
                    <input
                      type="number"
                      class="kf-input"
                      step="0.5"
                      min="1"
                      aria-label={`Slot ${activeSlotMeta.code} font size`}
                      placeholder={activeSlotSize.mixed ? 'mixed' : 'default'}
                      value={activeSlotSize.mixed ? '' : (activeSlotSize.value ?? '')}
                      onChange={(e) =>
                        this.handleSlotTextSizeChange(
                          this.activeLegendSlot,
                          (e.target as HTMLInputElement).value,
                        )
                      }
                    />
                  </div>
                </div>
              </div>
            </ds-panel>

            {/* 2. Geometry & Rotation */}
            <ds-panel expanded={true} level={3} mods="kf-insp-panel">
              <span slot="title">Geometry &amp; Rotation</span>
              <div class="kf-insp-section">
                <div class="kf-legend-grid-label">Quick Shapes</div>
                <div class="kf-quick-shapes">
                  {QUICK_SHAPES.map((item) => (
                    <ds-trigger
                      key={item.shape}
                      type="button"
                      mods="xs,stl-2"
                      onClick={() => this.handleQuickShape(item.shape)}
                    >
                      {item.label}
                    </ds-trigger>
                  ))}
                </div>

                <div class="kf-prop-row kf-prop-row--4">
                  {this.renderNumberField('X', selected, 'x', projectState.gridStepU)}
                  {this.renderNumberField('Y', selected, 'y', projectState.gridStepU)}
                  {this.renderNumberField('W', selected, 'w', projectState.gridStepU, 0.5)}
                  {this.renderNumberField('H', selected, 'h', projectState.gridStepU, 0.5)}
                </div>

                <div class="kf-legend-grid-label">Secondary Rect (L-shape / Stepped)</div>
                <div class="kf-prop-row kf-prop-row--4">
                  {this.renderNumberField('X2', selected, 'x2', projectState.gridStepU)}
                  {this.renderNumberField('Y2', selected, 'y2', projectState.gridStepU)}
                  {this.renderNumberField('W2', selected, 'w2', projectState.gridStepU, 0)}
                  {this.renderNumberField('H2', selected, 'h2', projectState.gridStepU, 0)}
                </div>

                <div class="kf-legend-grid-label">Rotation Cluster</div>
                <div class="kf-prop-row kf-prop-row--3">
                  {this.renderNumberField('Angle (r°)', selected, 'rotationAngle', 1)}
                  {this.renderNumberField('Origin X', selected, 'rotationX', 0.25)}
                  {this.renderNumberField('Origin Y', selected, 'rotationY', 0.25)}
                </div>
              </div>
            </ds-panel>

            {/* 3. Appearance & Flags */}
            <ds-panel expanded={true} level={3} mods="kf-insp-panel">
              <span slot="title">Appearance &amp; Flags</span>
              <div class="kf-insp-section">
                <div class="kf-prop-field">
                  <span class="kf-prop-field__label">Keycap Color</span>
                  <div class="kf-color-row">
                    <input
                      type="color"
                      class="kf-input kf-color-picker"
                      aria-label="Keycap color picker"
                      value={colorValue}
                      onInput={(e) =>
                        this.applyPatch({ color: (e.target as HTMLInputElement).value })
                      }
                    />
                    <input
                      type="text"
                      class="kf-input"
                      aria-label="Keycap color hex"
                      placeholder={sharedColor.mixed ? 'mixed' : '#cccccc'}
                      value={sharedColor.mixed ? '' : (sharedColor.value ?? '')}
                      onChange={(e) => {
                        const val = (e.target as HTMLInputElement).value.trim();
                        if (val) {
                          this.applyPatch({ color: val });
                        }
                      }}
                    />
                  </div>
                </div>

                <fieldset class="kf-swatches" aria-label="Curated keycap color swatches">
                  {KEYCAP_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.name}
                      type="button"
                      class={{
                        'kf-swatch': true,
                        '--active':
                          !sharedColor.mixed &&
                          colorValue.toLowerCase() === swatch.color.toLowerCase(),
                      }}
                      style={{ backgroundColor: swatch.color }}
                      title={`${swatch.name} (${swatch.color})`}
                      aria-label={`Apply ${swatch.name} swatch`}
                      onClick={() =>
                        this.applyPatch({
                          color: swatch.color,
                          defaultTextColor: swatch.textColor,
                        })
                      }
                    />
                  ))}
                </fieldset>

                <label class="kf-prop-field">
                  <span class="kf-prop-field__label">Profile</span>
                  <input
                    type="text"
                    class="kf-input"
                    list="kf-profile-options"
                    placeholder={sharedProfile.mixed ? 'mixed' : 'Default'}
                    value={sharedProfile.mixed ? '' : (sharedProfile.value ?? '')}
                    onChange={(e) =>
                      this.applyPatch({ profile: (e.target as HTMLInputElement).value.trim() })
                    }
                  />
                  <datalist id="kf-profile-options">
                    {PROFILE_OPTIONS.filter(Boolean).map((p) => (
                      <option key={p} value={p} />
                    ))}
                  </datalist>
                </label>

                <div class="kf-flags-grid">
                  <div class="kf-flag-row">
                    <span>Stepped</span>
                    <ds-toggle
                      type="switch"
                      label="Stepped keycap"
                      checked={Boolean(!sharedStepped.mixed && sharedStepped.value)}
                      onToggle={(e) => this.applyPatch({ stepped: readToggleChecked(e) })}
                    />
                  </div>
                  <div class="kf-flag-row">
                    <span>Homing Nub</span>
                    <ds-toggle
                      type="switch"
                      label="Homing nub"
                      checked={Boolean(!sharedNub.mixed && sharedNub.value)}
                      onToggle={(e) => this.applyPatch({ nub: readToggleChecked(e) })}
                    />
                  </div>
                  <div class="kf-flag-row">
                    <span>Decal</span>
                    <ds-toggle
                      type="switch"
                      label="Decal key"
                      checked={Boolean(!sharedDecal.mixed && sharedDecal.value)}
                      onToggle={(e) => this.applyPatch({ decal: readToggleChecked(e) })}
                    />
                  </div>
                  <div class="kf-flag-row">
                    <span>Ghost</span>
                    <ds-toggle
                      type="switch"
                      label="Ghost key"
                      checked={Boolean(!sharedGhost.mixed && sharedGhost.value)}
                      onToggle={(e) => this.applyPatch({ ghost: readToggleChecked(e) })}
                    />
                  </div>
                </div>
              </div>
            </ds-panel>

            {/* 4. Hardware Role & Stabilizer */}
            <ds-panel expanded={true} level={3} mods="kf-insp-panel">
              <span slot="title">Hardware Role &amp; Stabilizer</span>
              <div class="kf-insp-section">
                <div class="kf-prop-field">
                  <span class="kf-prop-field__label">Role</span>
                  <ds-select
                    key={`role-${selectionSig}-${sharedRole.mixed ? 'm' : sharedRole.value}`}
                    label="Hardware role"
                    defaultValue={sharedRole.mixed ? '' : (sharedRole.value ?? 'switch')}
                    onValueChange={(e) => {
                      const val = readSelectValue(e) as KeyRole;
                      if (KEY_ROLE_OPTIONS.some((opt) => opt.value === val)) {
                        this.applyPatch({ role: val });
                      }
                    }}
                  >
                    {sharedRole.mixed && (
                      <option value="" selected={true} disabled={true}>
                        Mixed
                      </option>
                    )}
                    {KEY_ROLE_OPTIONS.map((opt) => (
                      <option
                        key={opt.value}
                        value={opt.value}
                        selected={!sharedRole.mixed && sharedRole.value === opt.value}
                      >
                        {opt.label}
                      </option>
                    ))}
                  </ds-select>
                </div>

                <div class="kf-prop-field">
                  <span class="kf-prop-field__label">Stabilizer</span>
                  <ds-select
                    key={`stab-${selectionSig}-${sharedStab.mixed ? 'm' : sharedStab.value}`}
                    label="Stabilizer specification"
                    defaultValue={sharedStab.mixed ? '' : (sharedStab.value ?? 'auto')}
                    onValueChange={(e) => {
                      const val = readSelectValue(e) as StabilizerSpec;
                      if (STABILIZER_OPTIONS.some((opt) => opt.value === val)) {
                        this.applyPatch({ stabilizer: val });
                      }
                    }}
                  >
                    {sharedStab.mixed && (
                      <option value="" selected={true} disabled={true}>
                        Mixed
                      </option>
                    )}
                    {STABILIZER_OPTIONS.map((opt) => (
                      <option
                        key={opt.value}
                        value={opt.value}
                        selected={!sharedStab.mixed && sharedStab.value === opt.value}
                      >
                        {opt.label}
                      </option>
                    ))}
                  </ds-select>
                </div>

                <label class="kf-prop-field">
                  <span class="kf-prop-field__label">Module ID</span>
                  <input
                    type="text"
                    class="kf-input"
                    placeholder={sharedModuleId.mixed ? 'mixed' : 'e.g. encoder-1, display-1'}
                    value={sharedModuleId.mixed ? '' : (sharedModuleId.value ?? '')}
                    onChange={(e) =>
                      this.applyPatch({ moduleId: (e.target as HTMLInputElement).value })
                    }
                  />
                </label>
              </div>
            </ds-panel>
          </ds-panel-group>
        </div>
      </Host>
    );
  }
}
