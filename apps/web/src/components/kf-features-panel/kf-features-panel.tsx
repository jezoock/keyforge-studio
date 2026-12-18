import {
  BATTERY_SPECS,
  type BatteryConnector,
  type BatteryModel,
  CHARGER_SPECS,
  type ChargerCircuit,
  CONTROLLERS,
  type ControllerPinAssignment,
  type DiodePackage,
  type DisplayModel,
  getBatterySpec,
  getSbcSpec,
  type HardwarePlanResult,
  type MatrixDirection,
  type MatrixMode,
  type MatrixTopology,
  type PhysicalKey,
  SBC_SPECS,
  type SbcCooling,
  type SbcKeyboardLink,
  type SbcModel,
  type SbcPlacement,
  type SolvedSwitchEntry,
  type StabilizerType,
  type SwitchType,
  solveHardwarePlan,
  type TrackballBearingType,
  type TrackballModel,
  type TrackpadModel,
} from '@keyforge/core-model';
import { Component, Host, h, State } from '@stencil/core';
import {
  applyDiagnosticQuickFix,
  applySolvedMatrix,
  projectState,
  setKeyMatrixCoord,
  setMatrixMode,
  setMatrixTopology,
  updateHardware,
  updatePeripheralsConfig,
  updatePowerConfig,
  updateSbcConfig,
} from '../../global/project-store';
import {
  BATTERY_CONNECTOR_OPTIONS,
  BEARING_OPTIONS,
  COL_TRACE_PALETTE,
  DIODE_PACKAGE_OPTIONS,
  DISPLAY_MODEL_OPTIONS,
  FEATURES_TABS,
  type FeaturesTabId,
  formatRuntimeLabel,
  MATRIX_DIRECTION_OPTIONS,
  MATRIX_MODE_OPTIONS,
  MATRIX_TOPOLOGY_OPTIONS,
  PIN_LEGEND_ITEMS,
  PIN_ROLE_COLORS,
  ROW_TRACE_PALETTE,
  readSelectValue,
  readToggleChecked,
  SBC_COOLING_OPTIONS,
  SBC_LINK_OPTIONS,
  SBC_PLACEMENT_OPTIONS,
  STABILIZER_TYPE_OPTIONS,
  SWITCH_TYPE_OPTIONS,
  TRACKBALL_MODEL_OPTIONS,
  TRACKPAD_MODEL_OPTIONS,
} from './features-helpers';

@Component({
  tag: 'kf-features-panel',
  styleUrl: 'kf-features-panel.scss',
  shadow: false,
})
export class KfFeaturesPanel {
  @State() private activeTab: FeaturesTabId = 'controller';
  @State() private selectedMatrixKeyId: string | null = null;
  @State() private showDiagnostics = true;

  private getKeysByRole(role: PhysicalKey['role']): PhysicalKey[] {
    return projectState.project.layout.keys.filter((k) => k.role === role);
  }

  private getKeyOptionLabel(key: PhysicalKey): string {
    const primary = key.labels.find((l) => l.trim().length > 0)?.replace(/\n/g, ' ') ?? key.id;
    return `${primary} (${key.x.toFixed(1)}u, ${key.y.toFixed(1)}u)`;
  }

  private handleNumberInput(event: Event, apply: (value: number) => void, min = 0): void {
    const raw = (event.target as HTMLInputElement).value.trim();
    if (raw === '' || raw === '-') {
      return;
    }
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed) || parsed < min) {
      return;
    }
    apply(parsed);
  }

  private handleAddEncoder = (): void => {
    const existing = projectState.project.hardware.peripherals.encoders;
    const nextIdx = existing.length + 1;
    const encoderKeys = this.getKeysByRole('encoder');
    const usedIds = new Set(existing.map((e) => e.keyId).filter(Boolean));
    const availableKey = encoderKeys.find((k) => !usedIds.has(k.id));
    updatePeripheralsConfig({
      encoders: [
        ...existing,
        {
          id: `encoder-${nextIdx}`,
          model: 'ec11',
          pushSwitch: true,
          ...(availableKey ? { keyId: availableKey.id } : {}),
        },
      ],
    });
  };

  private handleRemoveEncoder = (index: number): void => {
    const existing = projectState.project.hardware.peripherals.encoders;
    updatePeripheralsConfig({
      encoders: existing.filter((_, idx) => idx !== index),
    });
  };

  private handleUpdateEncoder = (
    index: number,
    patch: { pushSwitch?: boolean; keyId?: string | undefined },
  ): void => {
    const existing = projectState.project.hardware.peripherals.encoders;
    const next = existing.map((enc, idx) => {
      if (idx !== index) {
        return enc;
      }
      const updated = { ...enc };
      if (patch.pushSwitch !== undefined) {
        updated.pushSwitch = patch.pushSwitch;
      }
      if ('keyId' in patch) {
        if (patch.keyId) {
          updated.keyId = patch.keyId;
        } else {
          delete updated.keyId;
        }
      }
      return updated;
    });
    updatePeripheralsConfig({ encoders: next });
  };

  private renderSummaryStrip(plan: HardwarePlanResult) {
    const { availableGpio, usedGpio, overflow } = plan.pins;
    const ratio =
      availableGpio > 0 ? Math.min(100, Math.round((usedGpio / availableGpio) * 100)) : 100;
    const budgetState = overflow > 0 ? '--error' : ratio >= 90 ? '--warning' : '--ok';

    const runtimeValue =
      projectState.project.hardware.sbc.enabled && plan.sbc
        ? `SBC ${plan.power.totalAvgW.toFixed(1)} W${plan.power.estimatedHours !== null ? ` · ~${plan.power.estimatedHours.toFixed(1)} h` : ''}`
        : formatRuntimeLabel(plan.power.estimatedHours, plan.power.estimatedWorkdays);

    return (
      <section class="kf-feat-summary" aria-label="Live hardware summary">
        <div class="kf-feat-summary__item">
          <span class="kf-feat-summary__label">Controller</span>
          <div class="kf-feat-summary__value-row">
            <strong>{plan.controller.shortName}</strong>
            <ds-badge type={plan.controller.supportsBle ? 'info' : 'neutral'}>
              {plan.controller.defaultFirmware}
            </ds-badge>
          </div>
        </div>

        <div class="kf-feat-summary__item kf-feat-summary__item--budget">
          <div class="kf-feat-summary__budget-head">
            <span class="kf-feat-summary__label">GPIO Pin Budget</span>
            <strong class={`kf-budget-num ${budgetState}`}>
              {`${usedGpio} / ${availableGpio} GPIO${overflow > 0 ? ` (+${overflow})` : ''}`}
            </strong>
          </div>
          <div class="kf-budget-bar" aria-hidden="true">
            <div class={`kf-budget-bar__fill ${budgetState}`} style={{ width: `${ratio}%` }} />
          </div>
        </div>

        <div class="kf-feat-summary__item">
          <span class="kf-feat-summary__label">Power / Autonomy</span>
          <div class="kf-feat-summary__value-row">
            <strong>{runtimeValue}</strong>
            {plan.matrix.topology === 'duplex' && <ds-badge type="info">Duplex 2×</ds-badge>}
          </div>
        </div>

        <div class="kf-feat-summary__item kf-feat-summary__item--diag">
          <span class="kf-feat-summary__label">Diagnostics</span>
          <div class="kf-feat-summary__badges">
            <ds-badge type={plan.errorCount > 0 ? 'error' : 'success'}>
              {`${plan.errorCount} Error${plan.errorCount === 1 ? '' : 's'}`}
            </ds-badge>
            <ds-badge type={plan.warningCount > 0 ? 'warning' : 'neutral'}>
              {`${plan.warningCount} Warn`}
            </ds-badge>
            {plan.diagnostics.length > 0 && (
              <ds-trigger
                type="button"
                mods="xs,stl-2"
                onClick={() => {
                  this.showDiagnostics = !this.showDiagnostics;
                }}
              >
                {this.showDiagnostics ? 'Hide' : 'Show'}
              </ds-trigger>
            )}
          </div>
        </div>
      </section>
    );
  }

  private renderDiagnostics(plan: HardwarePlanResult) {
    if (!this.showDiagnostics || plan.diagnostics.length === 0) {
      return null;
    }

    return (
      <section class="kf-feat-diags" aria-label="Hardware diagnostics">
        {plan.diagnostics.map((diag, idx) => (
          <ds-alert
            key={`${diag.code}-${idx}`}
            type={diag.severity}
            heading={diag.title}
            mods="kf-feat-alert"
          >
            <div class="kf-feat-alert__body">
              <span>{diag.message}</span>
              {diag.quickFix && (
                <ds-trigger
                  type="button"
                  mods={diag.severity === 'error' ? 'xs,stl-1' : 'xs,stl-2'}
                  onClick={() => {
                    if (diag.quickFix) {
                      applyDiagnosticQuickFix(diag.quickFix.code);
                    }
                  }}
                >
                  {diag.quickFix.label}
                </ds-trigger>
              )}
            </div>
          </ds-alert>
        ))}
      </section>
    );
  }

  private renderControllerTab(plan: HardwarePlanResult) {
    const hw = projectState.project.hardware;
    const isBle = hw.connectivity === 'wireless-ble';

    return (
      <div key="tab-controller" class="kf-feat-grid">
        <ds-block section label="Connectivity & Controller" mods="kf-feat-card">
          <div class="kf-feat-card__head">
            <h3>Connectivity &amp; Microcontroller</h3>
            <p>
              Select wired USB-C or BLE wireless architecture and a V1 modular controller footprint.
            </p>
          </div>

          <div class="kf-seg-row" role="radiogroup" aria-label="Connectivity mode">
            <button
              type="button"
              class={{ 'kf-seg-btn': true, '--active': !isBle }}
              onClick={() => updateHardware({ connectivity: 'wired' })}
            >
              <strong>Wired USB-C</strong>
              <span>QMK / VIA / VIAL · High scan rate</span>
            </button>
            <button
              type="button"
              class={{ 'kf-seg-btn': true, '--active': isBle }}
              onClick={() => updateHardware({ connectivity: 'wireless-ble' })}
            >
              <strong>Wireless BLE 5.0</strong>
              <span>ZMK · Battery powered</span>
            </button>
          </div>

          <div class="kf-mcu-grid">
            {CONTROLLERS.map((mcu) => {
              const selected = hw.controller === mcu.id;
              return (
                <button
                  key={mcu.id}
                  type="button"
                  class={{ 'kf-mcu-card': true, '--selected': selected }}
                  onClick={() => updateHardware({ controller: mcu.id })}
                >
                  <div class="kf-mcu-card__top">
                    <strong>{mcu.shortName}</strong>
                    <ds-badge type={selected ? 'info' : 'neutral'}>
                      {`${mcu.usableGpioCount} GPIO`}
                    </ds-badge>
                  </div>
                  <div class="kf-mcu-card__meta">
                    <span>{`${mcu.footprintName} · ${mcu.widthMm}×${mcu.lengthMm} mm`}</span>
                    <span>{mcu.mcu}</span>
                  </div>
                  <div class="kf-mcu-card__tags">
                    <ds-badge type={mcu.supportsBle ? 'success' : 'neutral'}>
                      {mcu.supportsBle ? 'BLE 5.0' : 'USB-C Only'}
                    </ds-badge>
                    <ds-badge type={mcu.hasIntegratedCharger ? 'success' : 'neutral'}>
                      {mcu.hasIntegratedCharger ? 'LiPo Charger' : 'No Charger'}
                    </ds-badge>
                    <ds-badge type="neutral">{mcu.defaultFirmware}</ds-badge>
                  </div>
                </button>
              );
            })}
          </div>
        </ds-block>

        <ds-block section label="Switches & Matrix Electricals" mods="kf-feat-card">
          <div class="kf-feat-card__head">
            <h3>Switches, Stabilizers &amp; Diodes</h3>
            <p>
              Drives plate cutout pitch, KiCad PCB footprints, and BOM counts across all workshops.
            </p>
          </div>

          <div class="kf-form-stack">
            <ds-field label="Switch Type">
              <ds-select
                key={`switch-${hw.switchType}`}
                label="Switch type"
                defaultValue={hw.switchType}
                onValueChange={(e) => {
                  const val = readSelectValue(e) as SwitchType;
                  if (val) updateHardware({ switchType: val });
                }}
              >
                {SWITCH_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value} selected={hw.switchType === opt.value}>
                    {opt.label}
                  </option>
                ))}
              </ds-select>
            </ds-field>

            <ds-field label="Stabilizer Type">
              <ds-select
                key={`stab-${hw.stabilizerType}`}
                label="Stabilizer type"
                defaultValue={hw.stabilizerType}
                onValueChange={(e) => {
                  const val = readSelectValue(e) as StabilizerType;
                  if (val) updateHardware({ stabilizerType: val });
                }}
              >
                {STABILIZER_TYPE_OPTIONS.map((opt) => (
                  <option
                    key={opt.value}
                    value={opt.value}
                    selected={hw.stabilizerType === opt.value}
                  >
                    {opt.label}
                  </option>
                ))}
              </ds-select>
            </ds-field>

            <ds-field label="Diode Package">
              <ds-select
                key={`diode-${hw.diodePackage}`}
                label="Diode package"
                defaultValue={hw.diodePackage}
                onValueChange={(e) => {
                  const val = readSelectValue(e) as DiodePackage;
                  if (val) updateHardware({ diodePackage: val });
                }}
              >
                {DIODE_PACKAGE_OPTIONS.map((opt) => (
                  <option
                    key={opt.value}
                    value={opt.value}
                    selected={hw.diodePackage === opt.value}
                  >
                    {opt.label}
                  </option>
                ))}
              </ds-select>
            </ds-field>

            <ds-field label="Diode / Matrix Direction">
              <ds-select
                key={`dir-${hw.matrixDirection}`}
                label="Matrix direction"
                defaultValue={hw.matrixDirection}
                onValueChange={(e) => {
                  const val = readSelectValue(e) as MatrixDirection;
                  if (val) updateHardware({ matrixDirection: val });
                }}
              >
                {MATRIX_DIRECTION_OPTIONS.map((opt) => (
                  <option
                    key={opt.value}
                    value={opt.value}
                    selected={hw.matrixDirection === opt.value}
                  >
                    {opt.label}
                  </option>
                ))}
              </ds-select>
            </ds-field>
          </div>

          <div class="kf-info-strip">
            <div>
              <span class="kf-info-strip__k">Active Switches</span>
              <strong>{plan.matrix.switchCount}</strong>
            </div>
            <div>
              <span class="kf-info-strip__k">Encoder Push</span>
              <strong>{plan.matrix.encoderPushCount}</strong>
            </div>
            <div>
              <span class="kf-info-strip__k">Free GPIO</span>
              <strong>{plan.pins.freeGpio}</strong>
            </div>
          </div>
        </ds-block>
      </div>
    );
  }

  private renderPowerTab(plan: HardwarePlanResult) {
    const pwr = projectState.project.hardware.power;
    const activeBattery = getBatterySpec(pwr.batteryModel, pwr.batteryDimensionsMm);
    const activeCharger = CHARGER_SPECS.find((c) => c.circuit === pwr.chargerCircuit);

    return (
      <div key="tab-power" class="kf-feat-grid">
        <ds-block section label="Battery & Charging" mods="kf-feat-card">
          <div class="kf-feat-card__head kf-feat-card__head--split">
            <div>
              <h3>Battery &amp; Charging System</h3>
              <p>Configure cell envelope for CAD bays, charging IC, protection, and telemetry.</p>
            </div>
            <div class="kf-toggle-pill">
              <span>{pwr.enabled ? 'Enabled' : 'Disabled'}</span>
              <ds-toggle
                type="switch"
                label="Enable battery and charging"
                checked={pwr.enabled}
                onToggle={(e) => updatePowerConfig({ enabled: readToggleChecked(e) })}
              />
            </div>
          </div>

          <div class={{ 'kf-form-stack': true, '--dimmed': !pwr.enabled }}>
            <ds-field label="Battery Model">
              <ds-select
                key={`bat-${pwr.batteryModel}`}
                label="Battery model"
                disabled={!pwr.enabled}
                defaultValue={pwr.batteryModel}
                onValueChange={(e) => {
                  const val = readSelectValue(e) as BatteryModel;
                  if (val) {
                    updatePowerConfig({
                      batteryModel: val,
                      ...(val === 'custom' && !pwr.batteryDimensionsMm
                        ? {
                            batteryDimensionsMm: {
                              length: 40,
                              width: 25,
                              height: 5,
                              capacityMah: 500,
                            },
                          }
                        : {}),
                    });
                  }
                }}
              >
                {BATTERY_SPECS.map((bat) => (
                  <option
                    key={bat.model}
                    value={bat.model}
                    selected={pwr.batteryModel === bat.model}
                  >
                    {`${bat.name} (${bat.lengthMm}×${bat.widthMm}×${bat.heightMm} mm)`}
                  </option>
                ))}
              </ds-select>
            </ds-field>

            {pwr.enabled && pwr.batteryModel === 'custom' && (
              <div class="kf-num-grid4">
                <ds-field label="Length (mm)">
                  <input
                    class="kf-input"
                    type="number"
                    min="5"
                    step="0.5"
                    value={String(pwr.batteryDimensionsMm?.length ?? activeBattery.lengthMm)}
                    onInput={(e) =>
                      this.handleNumberInput(
                        e,
                        (v) =>
                          updatePowerConfig({
                            batteryDimensionsMm: {
                              length: v,
                              width: pwr.batteryDimensionsMm?.width ?? activeBattery.widthMm,
                              height: pwr.batteryDimensionsMm?.height ?? activeBattery.heightMm,
                              capacityMah:
                                pwr.batteryDimensionsMm?.capacityMah ?? activeBattery.capacityMah,
                            },
                          }),
                        1,
                      )
                    }
                  />
                </ds-field>
                <ds-field label="Width (mm)">
                  <input
                    class="kf-input"
                    type="number"
                    min="5"
                    step="0.5"
                    value={String(pwr.batteryDimensionsMm?.width ?? activeBattery.widthMm)}
                    onInput={(e) =>
                      this.handleNumberInput(
                        e,
                        (v) =>
                          updatePowerConfig({
                            batteryDimensionsMm: {
                              length: pwr.batteryDimensionsMm?.length ?? activeBattery.lengthMm,
                              width: v,
                              height: pwr.batteryDimensionsMm?.height ?? activeBattery.heightMm,
                              capacityMah:
                                pwr.batteryDimensionsMm?.capacityMah ?? activeBattery.capacityMah,
                            },
                          }),
                        1,
                      )
                    }
                  />
                </ds-field>
                <ds-field label="Height (mm)">
                  <input
                    class="kf-input"
                    type="number"
                    min="1"
                    step="0.5"
                    value={String(pwr.batteryDimensionsMm?.height ?? activeBattery.heightMm)}
                    onInput={(e) =>
                      this.handleNumberInput(
                        e,
                        (v) =>
                          updatePowerConfig({
                            batteryDimensionsMm: {
                              length: pwr.batteryDimensionsMm?.length ?? activeBattery.lengthMm,
                              width: pwr.batteryDimensionsMm?.width ?? activeBattery.widthMm,
                              height: v,
                              capacityMah:
                                pwr.batteryDimensionsMm?.capacityMah ?? activeBattery.capacityMah,
                            },
                          }),
                        1,
                      )
                    }
                  />
                </ds-field>
                <ds-field label="Capacity (mAh)">
                  <input
                    class="kf-input"
                    type="number"
                    min="50"
                    step="50"
                    value={String(
                      pwr.batteryDimensionsMm?.capacityMah ?? activeBattery.capacityMah,
                    )}
                    onInput={(e) =>
                      this.handleNumberInput(
                        e,
                        (v) =>
                          updatePowerConfig({
                            batteryDimensionsMm: {
                              length: pwr.batteryDimensionsMm?.length ?? activeBattery.lengthMm,
                              width: pwr.batteryDimensionsMm?.width ?? activeBattery.widthMm,
                              height: pwr.batteryDimensionsMm?.height ?? activeBattery.heightMm,
                              capacityMah: v,
                            },
                          }),
                        50,
                      )
                    }
                  />
                </ds-field>
              </div>
            )}

            <ds-field label="Charger Circuit">
              <ds-select
                key={`chg-${pwr.chargerCircuit}`}
                label="Charger circuit"
                disabled={!pwr.enabled}
                defaultValue={pwr.chargerCircuit}
                onValueChange={(e) => {
                  const val = readSelectValue(e) as ChargerCircuit;
                  if (val) updatePowerConfig({ chargerCircuit: val });
                }}
              >
                {CHARGER_SPECS.map((chg) => (
                  <option
                    key={chg.circuit}
                    value={chg.circuit}
                    selected={pwr.chargerCircuit === chg.circuit}
                  >
                    {`${chg.shortName} (${chg.chargeCurrentMa} mA)`}
                  </option>
                ))}
              </ds-select>
            </ds-field>
            {activeCharger && <p class="kf-field-note">{activeCharger.description}</p>}

            <ds-field label="Battery Connector">
              <ds-select
                key={`conn-${pwr.batteryConnector}`}
                label="Battery connector"
                disabled={!pwr.enabled}
                defaultValue={pwr.batteryConnector}
                onValueChange={(e) => {
                  const val = readSelectValue(e) as BatteryConnector;
                  if (val) updatePowerConfig({ batteryConnector: val });
                }}
              >
                {BATTERY_CONNECTOR_OPTIONS.map((opt) => (
                  <option
                    key={opt.value}
                    value={opt.value}
                    selected={pwr.batteryConnector === opt.value}
                  >
                    {opt.label}
                  </option>
                ))}
              </ds-select>
            </ds-field>

            <div class="kf-toggle-list">
              <div class="kf-toggle-row">
                <div>
                  <strong>BMS Protection (DW01A + FS8205A)</strong>
                  <span>Over-charge, over-discharge, and short-circuit cutoff.</span>
                </div>
                <ds-toggle
                  type="switch"
                  disabled={!pwr.enabled}
                  label="Toggle BMS protection"
                  checked={pwr.bmsProtection}
                  onToggle={(e) => updatePowerConfig({ bmsProtection: readToggleChecked(e) })}
                />
              </div>
              <div class="kf-toggle-row">
                <div>
                  <strong>Fuel Gauge (MAX17048, I2C 0x36)</strong>
                  <span>Accurate state-of-charge % over the shared I2C bus.</span>
                </div>
                <ds-toggle
                  type="switch"
                  disabled={!pwr.enabled}
                  label="Toggle MAX17048 fuel gauge"
                  checked={pwr.fuelGauge}
                  onToggle={(e) => updatePowerConfig({ fuelGauge: readToggleChecked(e) })}
                />
              </div>
              <div class="kf-toggle-row">
                <div>
                  <strong>Hardware Power Switch (SPDT)</strong>
                  <span>Physical battery disconnect slide switch.</span>
                </div>
                <ds-toggle
                  type="switch"
                  disabled={!pwr.enabled}
                  label="Toggle SPDT power switch"
                  checked={pwr.powerSwitch}
                  onToggle={(e) => updatePowerConfig({ powerSwitch: readToggleChecked(e) })}
                />
              </div>
            </div>
          </div>
        </ds-block>

        <ds-block section label="Power Consumption & Runtime Breakdown" mods="kf-feat-card">
          <div class="kf-feat-card__head">
            <h3>Power Consumption &amp; Autonomy</h3>
            <p>Live draw estimate across MCU, peripherals, RGB LEDs, and integrated SBC.</p>
          </div>

          <div class="kf-kpi-grid">
            <div class="kf-kpi">
              <span>Keyboard Avg</span>
              <strong>{`${plan.power.keyboardAvgMa.toFixed(1)} mA`}</strong>
            </div>
            <div class="kf-kpi">
              <span>Keyboard Peak</span>
              <strong>{`${plan.power.keyboardPeakMa.toFixed(0)} mA`}</strong>
            </div>
            <div class="kf-kpi">
              <span>SBC Avg / Peak</span>
              <strong>
                {plan.sbc
                  ? `${plan.power.sbcTypicalW.toFixed(1)} / ${plan.power.sbcPeakW.toFixed(1)} W`
                  : 'Off'}
              </strong>
            </div>
            <div class="kf-kpi">
              <span>Est. Runtime</span>
              <strong>
                {formatRuntimeLabel(plan.power.estimatedHours, plan.power.estimatedWorkdays)}
              </strong>
            </div>
          </div>

          {plan.battery && (
            <div class="kf-info-strip">
              <div>
                <span class="kf-info-strip__k">Envelope</span>
                <strong>{`${plan.battery.lengthMm}×${plan.battery.widthMm}×${plan.battery.heightMm} mm`}</strong>
              </div>
              <div>
                <span class="kf-info-strip__k">Energy</span>
                <strong>{`${plan.power.batteryWh.toFixed(2)} Wh (${plan.battery.nominalVoltageV}V)`}</strong>
              </div>
              <div>
                <span class="kf-info-strip__k">Max Discharge</span>
                <strong>{`${plan.battery.maxContinuousCurrentMa} mA`}</strong>
              </div>
            </div>
          )}

          <table class="kf-table">
            <thead>
              <tr>
                <th>Consumer</th>
                <th class="num">Avg (mA)</th>
                <th class="num">Peak (mA)</th>
              </tr>
            </thead>
            <tbody>
              {plan.power.breakdown.map((row) => (
                <tr key={row.label}>
                  <td>
                    <div>{row.label}</div>
                    {row.notes && <small class="kf-muted">{row.notes}</small>}
                  </td>
                  <td class="num">{row.avgMa.toFixed(2)}</td>
                  <td class="num">{row.peakMa.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ds-block>
      </div>
    );
  }

  private renderPeripheralsTab() {
    const p = projectState.project.hardware.peripherals;
    const encoderKeys = this.getKeysByRole('encoder');
    const oledKeys = this.getKeysByRole('oled');
    const trackpadKeys = this.getKeysByRole('trackpad');
    const trackballKeys = this.getKeysByRole('trackball');

    return (
      <div key="tab-peripherals" class="kf-feat-panel-stack">
        <ds-panel-group type="collapsible" label="Peripherals configuration">
          <ds-panel expanded={true} level={3}>
            <span slot="title">{`Rotary Encoders (EC11) — ${p.encoders.length}`}</span>
            <div class="kf-acc-body">
              <div class="kf-acc-actions">
                <span class="kf-muted">
                  Each EC11 consumes 2 GPIO (A/B quadrature). Optional push switch enters the key
                  matrix.
                </span>
                <ds-trigger type="button" mods="xs,stl-1" onClick={this.handleAddEncoder}>
                  <ds-icon type="plus" />
                  <span>Add EC11</span>
                </ds-trigger>
              </div>
              {p.encoders.length === 0 ? (
                <p class="kf-empty-inline">No rotary encoders configured.</p>
              ) : (
                <div class="kf-enc-list">
                  {p.encoders.map((enc, idx) => (
                    <div key={enc.id} class="kf-enc-row">
                      <ds-badge type="info">{`#${idx + 1} ${enc.id}`}</ds-badge>
                      <div class="kf-toggle-pill">
                        <span>Push switch</span>
                        <ds-toggle
                          type="switch"
                          label={`Encoder ${idx + 1} push switch`}
                          checked={enc.pushSwitch}
                          onToggle={(e) =>
                            this.handleUpdateEncoder(idx, { pushSwitch: readToggleChecked(e) })
                          }
                        />
                      </div>
                      <ds-select
                        key={`enc-key-${enc.id}-${enc.keyId ?? ''}`}
                        label={`Link encoder ${idx + 1} to layout key`}
                        defaultValue={enc.keyId ?? ''}
                        onValueChange={(e) => {
                          const val = readSelectValue(e);
                          this.handleUpdateEncoder(idx, { keyId: val || undefined });
                        }}
                      >
                        <option value="" selected={!enc.keyId}>
                          Unlinked
                        </option>
                        {encoderKeys.map((k) => (
                          <option key={k.id} value={k.id} selected={enc.keyId === k.id}>
                            {this.getKeyOptionLabel(k)}
                          </option>
                        ))}
                      </ds-select>
                      <ds-trigger
                        type="button"
                        mods="xs,stl-2"
                        label={`Remove encoder ${idx + 1}`}
                        onClick={() => this.handleRemoveEncoder(idx)}
                      >
                        <ds-icon type="delete" />
                      </ds-trigger>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </ds-panel>

          <ds-panel expanded={true} level={3}>
            <span slot="title">Display (OLED SSD1306 / nice!view)</span>
            <div class="kf-acc-body">
              <div class="kf-toggle-row">
                <div>
                  <strong>Enable Display Module</strong>
                  <span>Shares I2C bus (0x3C) or SPI bus (+1 CS pin for nice!view).</span>
                </div>
                <ds-toggle
                  type="switch"
                  label="Enable display"
                  checked={p.display !== null}
                  onToggle={(e) => {
                    const on = readToggleChecked(e);
                    updatePeripheralsConfig({
                      display: on
                        ? {
                            model: 'ssd1306-091',
                            bus: 'i2c',
                            ...(oledKeys[0] ? { keyId: oledKeys[0].id } : {}),
                          }
                        : null,
                    });
                  }}
                />
              </div>

              {p.display && (
                <div class="kf-num-grid3">
                  <ds-field label="Model">
                    <ds-select
                      key={`disp-m-${p.display.model}`}
                      label="Display model"
                      defaultValue={p.display.model}
                      onValueChange={(e) => {
                        const model = readSelectValue(e) as DisplayModel;
                        const meta = DISPLAY_MODEL_OPTIONS.find((o) => o.value === model);
                        if (model && p.display) {
                          updatePeripheralsConfig({
                            display: {
                              ...p.display,
                              model,
                              bus: meta?.defaultBus ?? p.display.bus,
                            },
                          });
                        }
                      }}
                    >
                      {DISPLAY_MODEL_OPTIONS.map((opt) => (
                        <option
                          key={opt.value}
                          value={opt.value}
                          selected={p.display?.model === opt.value}
                        >
                          {opt.label}
                        </option>
                      ))}
                    </ds-select>
                  </ds-field>
                  <ds-field label="Bus">
                    <ds-select
                      key={`disp-b-${p.display.bus}`}
                      label="Display bus"
                      defaultValue={p.display.bus}
                      onValueChange={(e) => {
                        const bus = readSelectValue(e) as 'i2c' | 'spi';
                        if (bus && p.display) {
                          updatePeripheralsConfig({ display: { ...p.display, bus } });
                        }
                      }}
                    >
                      <option value="i2c" selected={p.display.bus === 'i2c'}>
                        I2C (0x3C)
                      </option>
                      <option value="spi" selected={p.display.bus === 'spi'}>
                        SPI (+CS)
                      </option>
                    </ds-select>
                  </ds-field>
                  <ds-field label="Linked Layout Key">
                    <ds-select
                      key={`disp-k-${p.display.keyId ?? ''}`}
                      label="Display layout key"
                      defaultValue={p.display.keyId ?? ''}
                      onValueChange={(e) => {
                        const keyId = readSelectValue(e);
                        if (p.display) {
                          const next = { ...p.display };
                          if (keyId) next.keyId = keyId;
                          else delete next.keyId;
                          updatePeripheralsConfig({ display: next });
                        }
                      }}
                    >
                      <option value="" selected={!p.display.keyId}>
                        Unlinked
                      </option>
                      {oledKeys.map((k) => (
                        <option key={k.id} value={k.id} selected={p.display?.keyId === k.id}>
                          {this.getKeyOptionLabel(k)}
                        </option>
                      ))}
                    </ds-select>
                  </ds-field>
                </div>
              )}
            </div>
          </ds-panel>

          <ds-panel expanded={true} level={3}>
            <span slot="title">Trackpad (Azoteq TPS43/TPS65 / Cirque GlidePoint)</span>
            <div class="kf-acc-body">
              <div class="kf-toggle-row">
                <div>
                  <strong>Enable Trackpad</strong>
                  <span>Azoteq IQS5xx (0x74 + RDY) or Cirque (I2C 0x2A / SPI + DR).</span>
                </div>
                <ds-toggle
                  type="switch"
                  label="Enable trackpad"
                  checked={p.trackpad !== null}
                  onToggle={(e) => {
                    const on = readToggleChecked(e);
                    updatePeripheralsConfig({
                      trackpad: on
                        ? {
                            model: 'azoteq-tps43',
                            bus: 'i2c',
                            ...(trackpadKeys[0] ? { keyId: trackpadKeys[0].id } : {}),
                          }
                        : null,
                    });
                  }}
                />
              </div>

              {p.trackpad && (
                <div class="kf-num-grid3">
                  <ds-field label="Model">
                    <ds-select
                      key={`tp-m-${p.trackpad.model}`}
                      label="Trackpad model"
                      defaultValue={p.trackpad.model}
                      onValueChange={(e) => {
                        const model = readSelectValue(e) as TrackpadModel;
                        const meta = TRACKPAD_MODEL_OPTIONS.find((o) => o.value === model);
                        if (model && p.trackpad) {
                          updatePeripheralsConfig({
                            trackpad: {
                              ...p.trackpad,
                              model,
                              bus: meta?.defaultBus ?? p.trackpad.bus,
                            },
                          });
                        }
                      }}
                    >
                      {TRACKPAD_MODEL_OPTIONS.map((opt) => (
                        <option
                          key={opt.value}
                          value={opt.value}
                          selected={p.trackpad?.model === opt.value}
                        >
                          {opt.label}
                        </option>
                      ))}
                    </ds-select>
                  </ds-field>
                  <ds-field label="Bus">
                    <ds-select
                      key={`tp-b-${p.trackpad.bus}`}
                      label="Trackpad bus"
                      defaultValue={p.trackpad.bus}
                      onValueChange={(e) => {
                        const bus = readSelectValue(e) as 'i2c' | 'spi';
                        if (bus && p.trackpad) {
                          updatePeripheralsConfig({ trackpad: { ...p.trackpad, bus } });
                        }
                      }}
                    >
                      <option value="i2c" selected={p.trackpad.bus === 'i2c'}>
                        I2C
                      </option>
                      <option value="spi" selected={p.trackpad.bus === 'spi'}>
                        SPI
                      </option>
                    </ds-select>
                  </ds-field>
                  <ds-field label="Linked Layout Key">
                    <ds-select
                      key={`tp-k-${p.trackpad.keyId ?? ''}`}
                      label="Trackpad layout key"
                      defaultValue={p.trackpad.keyId ?? ''}
                      onValueChange={(e) => {
                        const keyId = readSelectValue(e);
                        if (p.trackpad) {
                          const next = { ...p.trackpad };
                          if (keyId) next.keyId = keyId;
                          else delete next.keyId;
                          updatePeripheralsConfig({ trackpad: next });
                        }
                      }}
                    >
                      <option value="" selected={!p.trackpad.keyId}>
                        Unlinked
                      </option>
                      {trackpadKeys.map((k) => (
                        <option key={k.id} value={k.id} selected={p.trackpad?.keyId === k.id}>
                          {this.getKeyOptionLabel(k)}
                        </option>
                      ))}
                    </ds-select>
                  </ds-field>
                </div>
              )}
            </div>
          </ds-panel>

          <ds-panel expanded={true} level={3}>
            <span slot="title">Trackball (PMW3360 / PMW3389 / Pimoroni I2C)</span>
            <div class="kf-acc-body">
              <div class="kf-toggle-row">
                <div>
                  <strong>Enable Trackball</strong>
                  <span>Optical SPI sensor (+MISO, CS, MOTION) or Pimoroni I2C (0x0A + INT).</span>
                </div>
                <ds-toggle
                  type="switch"
                  label="Enable trackball"
                  checked={p.trackball !== null}
                  onToggle={(e) => {
                    const on = readToggleChecked(e);
                    updatePeripheralsConfig({
                      trackball: on
                        ? {
                            model: 'pmw3360-34',
                            bus: 'spi',
                            bearingType: 'ceramic-2.5mm',
                            ...(trackballKeys[0] ? { keyId: trackballKeys[0].id } : {}),
                          }
                        : null,
                    });
                  }}
                />
              </div>

              {p.trackball && (
                <div class="kf-num-grid3">
                  <ds-field label="Model">
                    <ds-select
                      key={`tb-m-${p.trackball.model}`}
                      label="Trackball model"
                      defaultValue={p.trackball.model}
                      onValueChange={(e) => {
                        const model = readSelectValue(e) as TrackballModel;
                        const meta = TRACKBALL_MODEL_OPTIONS.find((o) => o.value === model);
                        if (model && p.trackball) {
                          updatePeripheralsConfig({
                            trackball: {
                              ...p.trackball,
                              model,
                              bus: meta?.defaultBus ?? p.trackball.bus,
                            },
                          });
                        }
                      }}
                    >
                      {TRACKBALL_MODEL_OPTIONS.map((opt) => (
                        <option
                          key={opt.value}
                          value={opt.value}
                          selected={p.trackball?.model === opt.value}
                        >
                          {opt.label}
                        </option>
                      ))}
                    </ds-select>
                  </ds-field>
                  <ds-field label="Bearing Type">
                    <ds-select
                      key={`tb-br-${p.trackball.bearingType}`}
                      label="Trackball bearing type"
                      defaultValue={p.trackball.bearingType}
                      onValueChange={(e) => {
                        const bearingType = readSelectValue(e) as TrackballBearingType;
                        if (bearingType && p.trackball) {
                          updatePeripheralsConfig({
                            trackball: { ...p.trackball, bearingType },
                          });
                        }
                      }}
                    >
                      {BEARING_OPTIONS.map((opt) => (
                        <option
                          key={opt.value}
                          value={opt.value}
                          selected={p.trackball?.bearingType === opt.value}
                        >
                          {opt.label}
                        </option>
                      ))}
                    </ds-select>
                  </ds-field>
                  <ds-field label="Linked Layout Key">
                    <ds-select
                      key={`tb-k-${p.trackball.keyId ?? ''}`}
                      label="Trackball layout key"
                      defaultValue={p.trackball.keyId ?? ''}
                      onValueChange={(e) => {
                        const keyId = readSelectValue(e);
                        if (p.trackball) {
                          const next = { ...p.trackball };
                          if (keyId) next.keyId = keyId;
                          else delete next.keyId;
                          updatePeripheralsConfig({ trackball: next });
                        }
                      }}
                    >
                      <option value="" selected={!p.trackball.keyId}>
                        Unlinked
                      </option>
                      {trackballKeys.map((k) => (
                        <option key={k.id} value={k.id} selected={p.trackball?.keyId === k.id}>
                          {this.getKeyOptionLabel(k)}
                        </option>
                      ))}
                    </ds-select>
                  </ds-field>
                </div>
              )}
            </div>
          </ds-panel>

          <ds-panel expanded={true} level={3}>
            <span slot="title">RGB Lighting &amp; Reset Switch</span>
            <div class="kf-acc-body">
              <div class="kf-toggle-list">
                <div class="kf-toggle-row">
                  <div>
                    <strong>Per-Key RGB (SK6812 MINI-E)</strong>
                    <span>
                      Reverse-mount addressable LED under every switch (1 shared data GPIO).
                    </span>
                  </div>
                  <ds-toggle
                    type="switch"
                    label="Toggle per-key RGB"
                    checked={p.rgbPerKey}
                    onToggle={(e) => updatePeripheralsConfig({ rgbPerKey: readToggleChecked(e) })}
                  />
                </div>
                <div class="kf-toggle-row">
                  <div>
                    <strong>Underglow LEDs (WS2812B)</strong>
                    <span>Case ambient strip LEDs (0 to 64).</span>
                  </div>
                  <div class="kf-inline-num">
                    <input
                      class="kf-input"
                      type="number"
                      min="0"
                      max="64"
                      step="1"
                      aria-label="RGB underglow LED count"
                      value={String(p.rgbUnderglow)}
                      onInput={(e) =>
                        this.handleNumberInput(
                          e,
                          (v) =>
                            updatePeripheralsConfig({
                              rgbUnderglow: Math.min(64, Math.max(0, Math.round(v))),
                            }),
                          0,
                        )
                      }
                    />
                  </div>
                </div>
                <div class="kf-toggle-row">
                  <div>
                    <strong>Hardware Reset Switch</strong>
                    <span>Tactile reset button for bootloader flashing.</span>
                  </div>
                  <ds-toggle
                    type="switch"
                    label="Toggle hardware reset switch"
                    checked={p.resetSwitch}
                    onToggle={(e) => updatePeripheralsConfig({ resetSwitch: readToggleChecked(e) })}
                  />
                </div>
              </div>
            </div>
          </ds-panel>
        </ds-panel-group>
      </div>
    );
  }

  private renderSbcTab() {
    const sbcCfg = projectState.project.hardware.sbc;
    const spec = getSbcSpec(sbcCfg.model, sbcCfg.customDimensions);

    return (
      <div key="tab-sbc" class="kf-feat-grid">
        <ds-block section label="SBC Cyberdeck Integration" mods="kf-feat-card">
          <div class="kf-feat-card__head kf-feat-card__head--split">
            <div>
              <h3>Integrated Single-Board Computer</h3>
              <p>
                Mount a Raspberry Pi or Radxa SBC inside the enclosure for an all-in-one cyberdeck.
              </p>
            </div>
            <div class="kf-toggle-pill">
              <span>{sbcCfg.enabled ? 'Enabled' : 'Disabled'}</span>
              <ds-toggle
                type="switch"
                label="Enable integrated SBC"
                checked={sbcCfg.enabled}
                onToggle={(e) => updateSbcConfig({ enabled: readToggleChecked(e) })}
              />
            </div>
          </div>

          <div class={{ 'kf-form-stack': true, '--dimmed': !sbcCfg.enabled }}>
            <ds-field label="SBC Model">
              <ds-select
                key={`sbc-m-${sbcCfg.model}`}
                label="SBC model"
                disabled={!sbcCfg.enabled}
                defaultValue={sbcCfg.model}
                onValueChange={(e) => {
                  const val = readSelectValue(e) as SbcModel;
                  if (val) {
                    updateSbcConfig({
                      model: val,
                      ...(val === 'custom' && !sbcCfg.customDimensions
                        ? {
                            customDimensions: {
                              widthMm: spec.mechanical.widthMm,
                              lengthMm: spec.mechanical.lengthMm,
                              pcbThicknessMm: 1.6,
                              maxComponentHeightMm: 16,
                              mountingHoleSpacingMm: {
                                x: spec.mechanical.mountingHoleSpacingMm.x,
                                y: spec.mechanical.mountingHoleSpacingMm.y,
                              },
                              mountingHoleDiameterMm: 2.75,
                              ports: [...spec.mechanical.ports],
                            },
                          }
                        : {}),
                    });
                  }
                }}
              >
                {SBC_SPECS.map((item) => (
                  <option
                    key={item.model}
                    value={item.model}
                    selected={sbcCfg.model === item.model}
                  >
                    {`${item.name} (${item.mechanical.widthMm}×${item.mechanical.lengthMm} mm · ${item.typicalWatts}W)`}
                  </option>
                ))}
              </ds-select>
            </ds-field>

            {sbcCfg.enabled && sbcCfg.model === 'custom' && (
              <div class="kf-num-grid4">
                <ds-field label="Width (mm)">
                  <input
                    class="kf-input"
                    type="number"
                    min="20"
                    step="1"
                    value={String(sbcCfg.customDimensions?.widthMm ?? spec.mechanical.widthMm)}
                    onInput={(e) =>
                      this.handleNumberInput(
                        e,
                        (v) =>
                          updateSbcConfig({
                            customDimensions: {
                              ...spec.mechanical,
                              ...(sbcCfg.customDimensions ?? {}),
                              widthMm: v,
                            },
                          }),
                        10,
                      )
                    }
                  />
                </ds-field>
                <ds-field label="Length (mm)">
                  <input
                    class="kf-input"
                    type="number"
                    min="20"
                    step="1"
                    value={String(sbcCfg.customDimensions?.lengthMm ?? spec.mechanical.lengthMm)}
                    onInput={(e) =>
                      this.handleNumberInput(
                        e,
                        (v) =>
                          updateSbcConfig({
                            customDimensions: {
                              ...spec.mechanical,
                              ...(sbcCfg.customDimensions ?? {}),
                              lengthMm: v,
                            },
                          }),
                        10,
                      )
                    }
                  />
                </ds-field>
                <ds-field label="Hole X (mm)">
                  <input
                    class="kf-input"
                    type="number"
                    min="10"
                    step="0.5"
                    value={String(
                      sbcCfg.customDimensions?.mountingHoleSpacingMm.x ??
                        spec.mechanical.mountingHoleSpacingMm.x,
                    )}
                    onInput={(e) =>
                      this.handleNumberInput(
                        e,
                        (v) =>
                          updateSbcConfig({
                            customDimensions: {
                              ...spec.mechanical,
                              ...(sbcCfg.customDimensions ?? {}),
                              mountingHoleSpacingMm: {
                                x: v,
                                y:
                                  sbcCfg.customDimensions?.mountingHoleSpacingMm.y ??
                                  spec.mechanical.mountingHoleSpacingMm.y,
                              },
                            },
                          }),
                        5,
                      )
                    }
                  />
                </ds-field>
                <ds-field label="Hole Y (mm)">
                  <input
                    class="kf-input"
                    type="number"
                    min="10"
                    step="0.5"
                    value={String(
                      sbcCfg.customDimensions?.mountingHoleSpacingMm.y ??
                        spec.mechanical.mountingHoleSpacingMm.y,
                    )}
                    onInput={(e) =>
                      this.handleNumberInput(
                        e,
                        (v) =>
                          updateSbcConfig({
                            customDimensions: {
                              ...spec.mechanical,
                              ...(sbcCfg.customDimensions ?? {}),
                              mountingHoleSpacingMm: {
                                x:
                                  sbcCfg.customDimensions?.mountingHoleSpacingMm.x ??
                                  spec.mechanical.mountingHoleSpacingMm.x,
                                y: v,
                              },
                            },
                          }),
                        5,
                      )
                    }
                  />
                </ds-field>
              </div>
            )}

            <div class="kf-num-grid3">
              <ds-field label="Placement">
                <ds-select
                  key={`sbc-pl-${sbcCfg.placement}`}
                  label="SBC placement"
                  disabled={!sbcCfg.enabled}
                  defaultValue={sbcCfg.placement}
                  onValueChange={(e) => {
                    const val = readSelectValue(e) as SbcPlacement;
                    if (val) updateSbcConfig({ placement: val });
                  }}
                >
                  {SBC_PLACEMENT_OPTIONS.map((opt) => (
                    <option
                      key={opt.value}
                      value={opt.value}
                      selected={sbcCfg.placement === opt.value}
                    >
                      {opt.label}
                    </option>
                  ))}
                </ds-select>
              </ds-field>

              <ds-field label="Keyboard Link">
                <ds-select
                  key={`sbc-lk-${sbcCfg.keyboardLink}`}
                  label="Keyboard to SBC link"
                  disabled={!sbcCfg.enabled}
                  defaultValue={sbcCfg.keyboardLink}
                  onValueChange={(e) => {
                    const val = readSelectValue(e) as SbcKeyboardLink;
                    if (val) updateSbcConfig({ keyboardLink: val });
                  }}
                >
                  {SBC_LINK_OPTIONS.map((opt) => (
                    <option
                      key={opt.value}
                      value={opt.value}
                      selected={sbcCfg.keyboardLink === opt.value}
                    >
                      {opt.label}
                    </option>
                  ))}
                </ds-select>
              </ds-field>

              <ds-field label="Cooling">
                <ds-select
                  key={`sbc-cl-${sbcCfg.cooling}`}
                  label="SBC cooling"
                  disabled={!sbcCfg.enabled}
                  defaultValue={sbcCfg.cooling}
                  onValueChange={(e) => {
                    const val = readSelectValue(e) as SbcCooling;
                    if (val) updateSbcConfig({ cooling: val });
                  }}
                >
                  {SBC_COOLING_OPTIONS.map((opt) => (
                    <option
                      key={opt.value}
                      value={opt.value}
                      selected={sbcCfg.cooling === opt.value}
                    >
                      {opt.label}
                    </option>
                  ))}
                </ds-select>
              </ds-field>
            </div>

            <div class="kf-toggle-list">
              <div class="kf-toggle-row">
                <div>
                  <strong>External USB-C Pass-Through</strong>
                  <span>Expose keyboard MCU flashing port on rear enclosure panel.</span>
                </div>
                <ds-toggle
                  type="switch"
                  disabled={!sbcCfg.enabled}
                  label="Toggle external USB pass-through"
                  checked={sbcCfg.externalUsbPassThrough}
                  onToggle={(e) =>
                    updateSbcConfig({ externalUsbPassThrough: readToggleChecked(e) })
                  }
                />
              </div>
              <div class="kf-toggle-row">
                <div>
                  <strong>Expose 40-Pin GPIO Slot</strong>
                  <span>Cut an external access slot in the 3D CAD case for ribbon headers.</span>
                </div>
                <ds-toggle
                  type="switch"
                  disabled={!sbcCfg.enabled}
                  label="Toggle 40-pin GPIO slot"
                  checked={sbcCfg.exposeGpioSlot}
                  onToggle={(e) => updateSbcConfig({ exposeGpioSlot: readToggleChecked(e) })}
                />
              </div>
            </div>
          </div>
        </ds-block>

        <ds-block section label="SBC Mechanical & I/O Reference" mods="kf-feat-card">
          <div class="kf-feat-card__head">
            <h3>{`${spec.name} — Mechanical & I/O`}</h3>
            <p>{spec.notes}</p>
          </div>

          <div class="kf-kpi-grid">
            <div class="kf-kpi">
              <span>PCB Size</span>
              <strong>{`${spec.mechanical.widthMm} × ${spec.mechanical.lengthMm} mm`}</strong>
            </div>
            <div class="kf-kpi">
              <span>M2.5 Holes</span>
              <strong>{`${spec.mechanical.mountingHoleSpacingMm.x} × ${spec.mechanical.mountingHoleSpacingMm.y} mm`}</strong>
            </div>
            <div class="kf-kpi">
              <span>Max Height</span>
              <strong>{`${spec.mechanical.maxComponentHeightMm} mm`}</strong>
            </div>
            <div class="kf-kpi">
              <span>Supply / Thermal</span>
              <strong>{`${spec.typicalWatts}/${spec.peakWatts}W · ${spec.recommendedSupply}`}</strong>
            </div>
          </div>

          <table class="kf-table">
            <thead>
              <tr>
                <th>Port</th>
                <th>Type</th>
                <th>Side</th>
                <th class="num">Offset</th>
                <th class="num">Cutout (W×H)</th>
              </tr>
            </thead>
            <tbody>
              {spec.mechanical.ports.map((port) => (
                <tr key={port.id}>
                  <td>
                    <code>{port.id}</code>
                  </td>
                  <td>{port.type}</td>
                  <td>{port.side}</td>
                  <td class="num">{`${port.offsetMm} mm`}</td>
                  <td class="num">{`${port.widthMm}×${port.heightMm} mm`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ds-block>
      </div>
    );
  }

  private renderMatrixSvg(plan: HardwarePlanResult) {
    const entries = plan.matrix.entries;
    if (entries.length === 0) {
      return <p class="kf-empty-inline">No switches in the layout to solve.</p>;
    }

    const UNIT = 46;
    const PAD = 28;
    const keyById = new Map<string, PhysicalKey>(
      projectState.project.layout.keys.map((k) => [k.id, k]),
    );

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const entry of entries) {
      const k = keyById.get(entry.keyId);
      const x1 = k ? k.x * UNIT : (entry.centerX - 0.5) * UNIT;
      const y1 = k ? k.y * UNIT : (entry.centerY - 0.5) * UNIT;
      const x2 = k ? (k.x + k.w) * UNIT : (entry.centerX + 0.5) * UNIT;
      const y2 = k ? (k.y + k.h) * UNIT : (entry.centerY + 0.5) * UNIT;
      if (x1 < minX) minX = x1;
      if (y1 < minY) minY = y1;
      if (x2 > maxX) maxX = x2;
      if (y2 > maxY) maxY = y2;
    }

    const vbX = minX - PAD;
    const vbY = minY - PAD;
    const vbW = Math.max(200, maxX - minX + PAD * 2);
    const vbH = Math.max(120, maxY - minY + PAD * 2);

    const rowGroups = new Map<number, SolvedSwitchEntry[]>();
    const colGroups = new Map<number, SolvedSwitchEntry[]>();
    for (const entry of entries) {
      const rList = rowGroups.get(entry.row) ?? [];
      rList.push(entry);
      rowGroups.set(entry.row, rList);
      const cList = colGroups.get(entry.col) ?? [];
      cList.push(entry);
      colGroups.set(entry.col, cList);
    }

    const isManual = plan.matrix.mode === 'manual';

    return (
      <div class="kf-matrix-svg-wrap">
        <svg
          class="kf-matrix-svg"
          viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
          role="img"
          aria-label="Solved switch matrix wiring preview"
        >
          <title>Switch matrix row and column wiring preview</title>

          {/* Column traces */}
          {Array.from(colGroups.entries()).map(([colIdx, list]) => {
            const sorted = [...list].sort((a, b) => a.centerY - b.centerY || a.centerX - b.centerX);
            if (sorted.length < 2) return null;
            const d = sorted
              .map(
                (item, i) => `${i === 0 ? 'M' : 'L'} ${item.centerX * UNIT} ${item.centerY * UNIT}`,
              )
              .join(' ');
            const color = COL_TRACE_PALETTE[colIdx % COL_TRACE_PALETTE.length];
            return (
              <path
                key={`col-${colIdx}`}
                d={d}
                fill="none"
                stroke={color}
                stroke-width={2}
                stroke-dasharray="4 3"
                opacity={0.55}
              />
            );
          })}

          {/* Row traces */}
          {Array.from(rowGroups.entries()).map(([rowIdx, list]) => {
            const sorted = [...list].sort((a, b) => a.centerX - b.centerX || a.centerY - b.centerY);
            if (sorted.length < 2) return null;
            const d = sorted
              .map(
                (item, i) => `${i === 0 ? 'M' : 'L'} ${item.centerX * UNIT} ${item.centerY * UNIT}`,
              )
              .join(' ');
            const color = ROW_TRACE_PALETTE[rowIdx % ROW_TRACE_PALETTE.length];
            return (
              <path
                key={`row-${rowIdx}`}
                d={d}
                fill="none"
                stroke={color}
                stroke-width={2.2}
                opacity={0.68}
              />
            );
          })}

          {/* Keys & coordinates */}
          {entries.map((entry) => {
            const k = keyById.get(entry.keyId);
            const x = k ? k.x * UNIT + 2 : (entry.centerX - 0.45) * UNIT;
            const y = k ? k.y * UNIT + 2 : (entry.centerY - 0.45) * UNIT;
            const keyW = k ? k.w * UNIT - 4 : 0.9 * UNIT;
            const keyH = k ? k.h * UNIT - 4 : 0.9 * UNIT;
            const rowColor = ROW_TRACE_PALETTE[entry.row % ROW_TRACE_PALETTE.length];
            const isSelected = this.selectedMatrixKeyId === entry.keyId;
            const coordText =
              entry.duplexHalf !== undefined
                ? `${entry.row},${entry.col}·${entry.duplexHalf}`
                : `${entry.row},${entry.col}`;

            const keyContent = [
              <rect
                key="box"
                x={x}
                y={y}
                width={Math.max(18, keyW)}
                height={Math.max(18, keyH)}
                rx={5}
                fill={entry.source === 'encoder-push' ? '#1e293b' : '#0f172a'}
                stroke={isSelected ? '#facc15' : rowColor}
                stroke-width={isSelected ? 2.5 : 1.3}
              />,
              <text
                key="coord"
                x={x + Math.max(18, keyW) / 2}
                y={y + Math.max(18, keyH) / 2 - 4}
                text-anchor="middle"
                dominant-baseline="central"
                class="kf-mx-key__coord"
              >
                {coordText}
              </text>,
              <text
                key="lbl"
                x={x + Math.max(18, keyW) / 2}
                y={y + Math.max(18, keyH) / 2 + 10}
                text-anchor="middle"
                dominant-baseline="central"
                class="kf-mx-key__label"
              >
                {entry.label.slice(0, 6)}
              </text>,
            ];

            if (!isManual) {
              return (
                <g key={entry.keyId} class="kf-mx-key">
                  {keyContent}
                </g>
              );
            }

            return (
              // biome-ignore lint/a11y/useSemanticElements: SVG <g> cannot be replaced with HTML <button>
              <g
                key={entry.keyId}
                role="button"
                tabindex={0}
                aria-label={`Edit matrix coordinate for ${entry.label}`}
                class={{
                  'kf-mx-key': true,
                  '--clickable': true,
                  '--selected': isSelected,
                }}
                onClick={() => {
                  this.selectedMatrixKeyId = entry.keyId;
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    this.selectedMatrixKeyId = entry.keyId;
                  }
                }}
              >
                {keyContent}
              </g>
            );
          })}
        </svg>
      </div>
    );
  }

  private renderControllerPinoutSvg(plan: HardwarePlanResult) {
    const leftPins = plan.pins.assignments
      .filter((p) => p.side === 'left')
      .sort((a, b) => a.position - b.position);
    const rightPins = plan.pins.assignments
      .filter((p) => p.side === 'right')
      .sort((a, b) => a.position - b.position);

    const rowCount = Math.max(leftPins.length, rightPins.length);
    const ROW_H = 26;
    const TOP_Y = 48;
    const BODY_X = 165;
    const BODY_W = 150;
    const BODY_H = rowCount * ROW_H + 22;
    const SVG_W = BODY_X * 2 + BODY_W;
    const SVG_H = TOP_Y + BODY_H + 16;

    const renderEdgePin = (pin: ControllerPinAssignment, idx: number, side: 'left' | 'right') => {
      const cy = TOP_Y + 18 + idx * ROW_H;
      const style = PIN_ROLE_COLORS[pin.role];
      const padX = side === 'left' ? BODY_X + 10 : BODY_X + BODY_W - 10;
      const chipX = side === 'left' ? 12 : BODY_X + BODY_W + 18;
      const chipW = 134;

      return (
        <g key={`${side}-${pin.position}`}>
          <line
            x1={side === 'left' ? chipX + chipW : chipX}
            y1={cy}
            x2={padX}
            y2={cy}
            stroke={style.stroke}
            stroke-width={1.5}
          />
          <circle
            cx={padX}
            cy={cy}
            r={5}
            fill={style.fill}
            stroke={style.stroke}
            stroke-width={1.4}
          />
          <text
            x={side === 'left' ? padX + 10 : padX - 10}
            y={cy}
            text-anchor={side === 'left' ? 'start' : 'end'}
            dominant-baseline="central"
            class="kf-pinout-pcb-label"
          >
            {pin.mcuPin ?? pin.label}
          </text>
          <rect
            x={chipX}
            y={cy - 10}
            width={chipW}
            height={20}
            rx={4}
            fill={style.fill}
            stroke={style.stroke}
            stroke-width={1.1}
          />
          <text
            x={chipX + chipW / 2}
            y={cy}
            text-anchor="middle"
            dominant-baseline="central"
            fill={style.text}
            class="kf-pinout-sig"
          >
            {pin.signal}
          </text>
          <title>{`${pin.label}${pin.owner ? ` — ${pin.owner}` : ''}`}</title>
        </g>
      );
    };

    return (
      <div class="kf-pinout-wrap">
        <svg
          class="kf-pinout-svg"
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          role="img"
          aria-label={`${plan.controller.name} pinout allocation diagram`}
        >
          <title>{`${plan.controller.name} physical pinout`}</title>

          {/* USB-C shell */}
          <rect
            x={BODY_X + BODY_W / 2 - 28}
            y={TOP_Y - 12}
            width={56}
            height={20}
            rx={3}
            fill="#475569"
            stroke="#94a3b8"
            stroke-width={1.2}
          />
          <text
            x={BODY_X + BODY_W / 2}
            y={TOP_Y - 2}
            text-anchor="middle"
            dominant-baseline="central"
            class="kf-pinout-usb"
          >
            USB-C
          </text>

          {/* Controller PCB body */}
          <rect
            x={BODY_X}
            y={TOP_Y}
            width={BODY_W}
            height={BODY_H}
            rx={8}
            fill="#0b1220"
            stroke="#38bdf8"
            stroke-width={1.4}
          />
          <text x={BODY_X + BODY_W / 2} y={TOP_Y - 26} text-anchor="middle" class="kf-pinout-title">
            {`${plan.controller.shortName} (${plan.pins.usedGpio}/${plan.pins.availableGpio} GPIO)`}
          </text>

          {leftPins.map((pin, idx) => renderEdgePin(pin, idx, 'left'))}
          {rightPins.map((pin, idx) => renderEdgePin(pin, idx, 'right'))}
        </svg>

        <div class="kf-pin-legend">
          {PIN_LEGEND_ITEMS.map((item) => (
            <span key={item.label} class="kf-pin-legend__item">
              <i style={{ backgroundColor: item.color }} />
              {item.label}
            </span>
          ))}
        </div>
      </div>
    );
  }

  private renderMatrixTab(plan: HardwarePlanResult) {
    const hw = projectState.project.hardware;
    const cmp = plan.matrix.geometricVsCompact;
    const selectedEntry = this.selectedMatrixKeyId
      ? plan.matrix.entries.find((e) => e.keyId === this.selectedMatrixKeyId)
      : undefined;

    return (
      <div key="tab-matrix" class="kf-feat-panel-stack">
        <ds-block section label="Matrix Solver Controls" mods="kf-feat-card">
          <div class="kf-matrix-controls">
            <div class="kf-matrix-controls__group">
              <span class="kf-ctrl-label">Mode</span>
              <div class="kf-pill-group" role="radiogroup" aria-label="Matrix mode">
                {MATRIX_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    class={{ 'kf-pill-btn': true, '--active': hw.matrix.mode === opt.value }}
                    title={opt.desc}
                    onClick={() => {
                      setMatrixMode(opt.value as MatrixMode);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div class="kf-matrix-controls__group">
              <span class="kf-ctrl-label">Topology</span>
              <div class="kf-pill-group" role="radiogroup" aria-label="Matrix topology">
                {MATRIX_TOPOLOGY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    class={{ 'kf-pill-btn': true, '--active': hw.matrix.topology === opt.value }}
                    title={opt.desc}
                    onClick={() => {
                      setMatrixTopology(opt.value as MatrixTopology);
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <ds-trigger type="button" mods="sm,stl-1" onClick={() => applySolvedMatrix()}>
              <ds-icon type="refresh" />
              <span>Apply Solved Matrix</span>
            </ds-trigger>
          </div>

          <div class="kf-cmp-callout">
            <ds-icon type="help" />
            <span>
              <strong>Geometric:</strong>
              {` ${cmp.geometricRows}×${cmp.geometricCols} (${cmp.geometricPins} pins)`}
              {' · '}
              <strong>Compact:</strong>
              {` ${cmp.compactRows}×${cmp.compactCols} (${cmp.compactPins} pins${cmp.savedPins > 0 ? `, saves ${cmp.savedPins}` : ''})`}
              {' · '}
              <strong>Duplex Compact:</strong>
              {` ${cmp.duplexCompactRows}×${cmp.duplexCompactCols} (${cmp.duplexCompactPins} pins${cmp.duplexSavedVsCompact > 0 ? `, saves ${cmp.duplexSavedVsCompact} more` : ''})`}
            </span>
          </div>

          {hw.matrix.mode === 'manual' && (
            <div class="kf-manual-editor">
              {selectedEntry ? (
                <div class="kf-manual-editor__bar">
                  <strong>{`Editing "${selectedEntry.label}"`}</strong>
                  <label class="kf-manual-field">
                    <span>Row</span>
                    <input
                      class="kf-input"
                      type="number"
                      min="0"
                      value={String(selectedEntry.row)}
                      onChange={(e) => {
                        const val = Number.parseInt((e.target as HTMLInputElement).value, 10);
                        if (Number.isInteger(val) && val >= 0) {
                          setKeyMatrixCoord(
                            selectedEntry.keyId,
                            val,
                            selectedEntry.col,
                            selectedEntry.duplexHalf,
                          );
                        }
                      }}
                    />
                  </label>
                  <label class="kf-manual-field">
                    <span>Col</span>
                    <input
                      class="kf-input"
                      type="number"
                      min="0"
                      value={String(selectedEntry.col)}
                      onChange={(e) => {
                        const val = Number.parseInt((e.target as HTMLInputElement).value, 10);
                        if (Number.isInteger(val) && val >= 0) {
                          setKeyMatrixCoord(
                            selectedEntry.keyId,
                            selectedEntry.row,
                            val,
                            selectedEntry.duplexHalf,
                          );
                        }
                      }}
                    />
                  </label>
                  {hw.matrix.topology === 'duplex' && (
                    <label class="kf-manual-field">
                      <span>Half</span>
                      <select
                        class="kf-input"
                        onChange={(e) => {
                          const half = (e.target as HTMLSelectElement).value === '1' ? 1 : 0;
                          setKeyMatrixCoord(
                            selectedEntry.keyId,
                            selectedEntry.row,
                            selectedEntry.col,
                            half,
                          );
                        }}
                      >
                        <option value="0" selected={selectedEntry.duplexHalf !== 1}>
                          0 (col→row)
                        </option>
                        <option value="1" selected={selectedEntry.duplexHalf === 1}>
                          1 (row→col)
                        </option>
                      </select>
                    </label>
                  )}
                </div>
              ) : (
                <p class="kf-muted">
                  Manual mode active — click any switch in the wiring diagram below to edit its Row
                  / Column coordinate (auto-swaps occupied slots).
                </p>
              )}
            </div>
          )}

          {this.renderMatrixSvg(plan)}
        </ds-block>

        <div class="kf-feat-grid">
          <ds-block section label="Controller Pinout Visualizer" mods="kf-feat-card">
            <div class="kf-feat-card__head">
              <h3>Controller Physical Pinout</h3>
              <p>
                {`${plan.controller.name} · ${plan.controller.footprintName} (${plan.controller.widthMm}×${plan.controller.lengthMm} mm)`}
              </p>
            </div>
            {this.renderControllerPinoutSvg(plan)}
          </ds-block>

          <ds-block section label="Pin Allocation & Buses" mods="kf-feat-card">
            <div class="kf-feat-card__head">
              <h3>GPIO Allocation Breakdown</h3>
              <p>
                Shared bus pins are allocated once and referenced by all compatible peripherals.
              </p>
            </div>
            <table class="kf-table">
              <thead>
                <tr>
                  <th>Subsystem</th>
                  <th class="num">Pins</th>
                  <th>Assigned MCU Pins</th>
                </tr>
              </thead>
              <tbody>
                {plan.pins.breakdown.map((row) => (
                  <tr key={row.category}>
                    <td>
                      <strong>{row.category}</strong>
                      <div class="kf-muted">{row.notes}</div>
                    </td>
                    <td class="num">{row.count}</td>
                    <td>
                      <code>{row.pins.join(', ')}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div class="kf-bus-tables">
              <div>
                <h4>{`I2C Bus ${plan.buses.i2c.enabled ? `(${plan.buses.i2c.sda} / ${plan.buses.i2c.scl})` : '(Unused)'}`}</h4>
                {plan.buses.i2c.devices.length === 0 ? (
                  <p class="kf-empty-inline">No I2C peripherals active.</p>
                ) : (
                  <table class="kf-table">
                    <thead>
                      <tr>
                        <th>Device</th>
                        <th>Addr</th>
                        <th>Extra Pin</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plan.buses.i2c.devices.map((dev) => (
                        <tr key={dev.id}>
                          <td>{dev.name}</td>
                          <td>
                            <code>{dev.address}</code>
                          </td>
                          <td>
                            {dev.extraPin
                              ? `${dev.extraPin.signal}: ${dev.extraPin.mcuPin ?? 'NONE'}`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div>
                <h4>
                  {`SPI Bus ${
                    plan.buses.spi.enabled
                      ? `(${plan.buses.spi.mosi}/${plan.buses.spi.sck}${plan.buses.spi.miso ? `/${plan.buses.spi.miso}` : ''})`
                      : '(Unused)'
                  }`}
                </h4>
                {plan.buses.spi.devices.length === 0 ? (
                  <p class="kf-empty-inline">No SPI peripherals active.</p>
                ) : (
                  <table class="kf-table">
                    <thead>
                      <tr>
                        <th>Device</th>
                        <th>CS</th>
                        <th>Extra Pin</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plan.buses.spi.devices.map((dev) => (
                        <tr key={dev.id}>
                          <td>{dev.name}</td>
                          <td>
                            <code>{dev.csPin ?? 'NONE'}</code>
                          </td>
                          <td>
                            {dev.extraPin
                              ? `${dev.extraPin.signal}: ${dev.extraPin.mcuPin ?? 'NONE'}`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </ds-block>
        </div>
      </div>
    );
  }

  render() {
    const plan = solveHardwarePlan(projectState.project.layout, projectState.project.hardware);

    return (
      <Host class="kf-features-panel">
        {this.renderSummaryStrip(plan)}

        <div class="kf-feat-tabs" role="tablist" aria-label="Hardware configuration sections">
          {FEATURES_TABS.map((tab, idx) => {
            const active = this.activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active ? 'true' : 'false'}
                class={{ 'kf-feat-tab': true, '--active': active }}
                onClick={() => {
                  this.activeTab = tab.id;
                }}
              >
                <span class="kf-feat-tab__num" aria-hidden="true">
                  {idx + 1}
                </span>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div class="kf-feat-scroll">
          {this.renderDiagnostics(plan)}

          {this.activeTab === 'controller' && this.renderControllerTab(plan)}
          {this.activeTab === 'power' && this.renderPowerTab(plan)}
          {this.activeTab === 'peripherals' && this.renderPeripheralsTab()}
          {this.activeTab === 'sbc' && this.renderSbcTab()}
          {this.activeTab === 'matrix' && this.renderMatrixTab(plan)}
        </div>
      </Host>
    );
  }
}
