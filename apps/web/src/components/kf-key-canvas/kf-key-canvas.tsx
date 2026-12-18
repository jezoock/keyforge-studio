import {
  computeLayoutGeometry,
  getSwitchPitchForSwitchType,
  type KeyGeometry,
  type KleLayout,
  type PhysicalKey,
  type SolvedSwitchEntry,
  solveHardwarePlan,
} from '@keyforge/core-model';
import { Component, Element, Host, h, Listen, Method, State } from '@stencil/core';
import {
  deleteKeys,
  duplicateKeys,
  moveKeys,
  resizeKeys,
  roundU,
} from '../../global/layout-actions';
import {
  CAP_INNER_RADIUS_PX,
  CAP_OUTER_RADIUS_PX,
  getInnerCapRect,
  getKeycapColors,
  getKeyRectsPx,
  getKeyWorldBoundsPx,
  getLegendPosition,
  getStabilizerSpanU,
  KEY_UNIT_PX,
  keyIntersectsRectPx,
  kleTextSizeToPx,
  type RectPx,
} from '../../global/layout-visuals';
import {
  clearSelection,
  cloneLayoutSnapshot,
  commitHistorySnapshot,
  mutateLayout,
  projectState,
  redo,
  selectAllKeys,
  selectKey,
  selectKeys,
  setPan,
  setZoom,
  undo,
} from '../../global/project-store';

type DragMode = 'none' | 'pan' | 'marquee' | 'move';

interface DragSession {
  mode: DragMode;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startPanX: number;
  startPanY: number;
  startWorldPxX: number;
  startWorldPxY: number;
  additive: boolean;
  hasMoved: boolean;
  preDragLayout: KleLayout | null;
  movingKeyIds: string[];
  lastSnappedDxU: number;
  lastSnappedDyU: number;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

function snapToStep(value: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) {
    return roundU(value);
  }
  return roundU(Math.round(value / step) * step);
}

@Component({
  tag: 'kf-key-canvas',
  styleUrl: 'kf-key-canvas.scss',
  shadow: false,
})
export class KfKeyCanvas {
  @Element() hostEl!: HTMLElement;

  @State() private marqueeRect: RectPx | null = null;
  @State() private spacePressed = false;
  @State() private isDragging = false;

  private svgEl?: SVGSVGElement;
  private resizeObserver?: ResizeObserver;
  private hasUserViewportInteraction = false;
  private fitRafId?: number;
  private dragSession: DragSession | null = null;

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
          this.hostEl.clientWidth > 40 &&
          this.hostEl.clientHeight > 40
        ) {
          void this.fitToView();
        }
      });
    };

    this.resizeObserver = new ResizeObserver(scheduleAutoFit);
    this.resizeObserver.observe(this.hostEl);
    scheduleAutoFit();
  }

  disconnectedCallback(): void {
    if (this.fitRafId !== undefined) {
      cancelAnimationFrame(this.fitRafId);
      this.fitRafId = undefined;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
  }

  @Method()
  async fitToView(): Promise<void> {
    const width = this.hostEl.clientWidth;
    const height = this.hostEl.clientHeight;
    if (width <= 0 || height <= 0) {
      return;
    }

    const keys = projectState.project.layout.keys;
    if (keys.length === 0) {
      setZoom(1);
      setPan(width / 2 - KEY_UNIT_PX * 2, height / 2 - KEY_UNIT_PX * 1.5);
      return;
    }

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const key of keys) {
      const b = getKeyWorldBoundsPx(key);
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    }

    const contentW = Math.max(KEY_UNIT_PX, maxX - minX);
    const contentH = Math.max(KEY_UNIT_PX, maxY - minY);
    const padLeft = projectState.showDimensionsMm ? 96 : 48;
    const padTop = projectState.showDimensionsMm ? 64 : 44;
    const padRight = 48;
    const padBottom = 44;

    const availW = Math.max(120, width - padLeft - padRight);
    const availH = Math.max(120, height - padTop - padBottom);
    const scaleX = availW / contentW;
    const scaleY = availH / contentH;
    const rawZoom = Math.min(scaleX, scaleY, 1.35);
    const clampedZoom = Math.max(0.4, Math.min(2.5, Math.round(rawZoom * 100) / 100));

    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const nextPanX = padLeft + availW / 2 - centerX * clampedZoom;
    const nextPanY = padTop + availH / 2 - centerY * clampedZoom;

    setZoom(clampedZoom);
    setPan(nextPanX, nextPanY);
  }

  private clientToWorldPx(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.svgEl?.getBoundingClientRect();
    const localX = rect ? clientX - rect.left : clientX;
    const localY = rect ? clientY - rect.top : clientY;
    return {
      x: (localX - projectState.panX) / projectState.zoom,
      y: (localY - projectState.panY) / projectState.zoom,
    };
  }

  private isShortcutContextActive(event: KeyboardEvent): boolean {
    if (isEditableElement(event.target) || isEditableElement(document.activeElement)) {
      return false;
    }
    const active = document.activeElement;
    if (!active || active === document.body || active === document.documentElement) {
      return true;
    }
    const editorRoot = this.hostEl.closest('kf-layout-editor');
    return Boolean(this.hostEl.contains(active) || editorRoot?.contains(active));
  }

  @Listen('keydown', { target: 'window' })
  handleKeyDown(event: KeyboardEvent): void {
    if (!this.isShortcutContextActive(event)) {
      return;
    }

    if (event.code === 'Space' && !event.repeat) {
      this.spacePressed = true;
      event.preventDefault();
      return;
    }

    const isMod = event.ctrlKey || event.metaKey;
    const lower = event.key.toLowerCase();

    if (isMod && lower === 'z') {
      event.preventDefault();
      if (event.shiftKey) {
        redo();
      } else {
        undo();
      }
      return;
    }

    if (isMod && lower === 'y') {
      event.preventDefault();
      redo();
      return;
    }

    if (isMod && lower === 'a') {
      event.preventDefault();
      selectAllKeys();
      return;
    }

    if (isMod && lower === 'd') {
      event.preventDefault();
      if (projectState.selectedKeyIds.length > 0) {
        let newIds: string[] = [];
        mutateLayout((layout) => {
          const result = duplicateKeys(layout.keys, projectState.selectedKeyIds);
          newIds = result.newIds;
          return { ...layout, keys: result.keys };
        });
        if (newIds.length > 0) {
          selectKeys(newIds);
        }
      }
      return;
    }

    if (event.key === 'Escape') {
      if (projectState.selectedKeyIds.length > 0) {
        event.preventDefault();
        clearSelection();
      }
      return;
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (projectState.selectedKeyIds.length > 0) {
        event.preventDefault();
        mutateLayout((layout) => ({
          ...layout,
          keys: deleteKeys(layout.keys, projectState.selectedKeyIds),
        }));
      }
      return;
    }

    const step = projectState.gridStepU;
    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') dx = -step;
    else if (event.key === 'ArrowRight') dx = step;
    else if (event.key === 'ArrowUp') dy = -step;
    else if (event.key === 'ArrowDown') dy = step;

    if ((dx !== 0 || dy !== 0) && projectState.selectedKeyIds.length > 0) {
      event.preventDefault();
      if (event.shiftKey) {
        mutateLayout((layout) => ({
          ...layout,
          keys: resizeKeys(layout.keys, projectState.selectedKeyIds, dx, dy),
        }));
      } else {
        mutateLayout((layout) => ({
          ...layout,
          keys: moveKeys(layout.keys, projectState.selectedKeyIds, dx, dy),
        }));
      }
    }
  }

  @Listen('keyup', { target: 'window' })
  handleKeyUp(event: KeyboardEvent): void {
    if (event.code === 'Space') {
      this.spacePressed = false;
    }
  }

  @Listen('blur', { target: 'window' })
  handleWindowBlur(): void {
    this.spacePressed = false;
    this.cancelDragSession();
  }

  private cancelDragSession(): void {
    if (this.dragSession) {
      this.dragSession = null;
      this.marqueeRect = null;
      this.isDragging = false;
    }
  }

  private startPanSession(event: PointerEvent): void {
    event.preventDefault();
    this.hostEl.focus({ preventScroll: true });
    this.svgEl?.setPointerCapture?.(event.pointerId);
    this.dragSession = {
      mode: 'pan',
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPanX: projectState.panX,
      startPanY: projectState.panY,
      startWorldPxX: 0,
      startWorldPxY: 0,
      additive: false,
      hasMoved: false,
      preDragLayout: null,
      movingKeyIds: [],
      lastSnappedDxU: 0,
      lastSnappedDyU: 0,
    };
    this.hasUserViewportInteraction = true;
    this.isDragging = true;
  }

  private handleCanvasPointerDown = (event: PointerEvent): void => {
    this.hostEl.focus({ preventScroll: true });

    if (event.button === 1 || (event.button === 0 && this.spacePressed)) {
      this.startPanSession(event);
      return;
    }

    if (event.button !== 0) {
      return;
    }

    // Marquee selection on empty canvas
    event.preventDefault();
    const world = this.clientToWorldPx(event.clientX, event.clientY);
    this.svgEl?.setPointerCapture?.(event.pointerId);
    this.dragSession = {
      mode: 'marquee',
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPanX: projectState.panX,
      startPanY: projectState.panY,
      startWorldPxX: world.x,
      startWorldPxY: world.y,
      additive: event.shiftKey || event.ctrlKey || event.metaKey,
      hasMoved: false,
      preDragLayout: null,
      movingKeyIds: [],
      lastSnappedDxU: 0,
      lastSnappedDyU: 0,
    };
    this.marqueeRect = { x: world.x, y: world.y, width: 0, height: 0 };
  };

  private handleKeyPointerDown = (event: PointerEvent, key: PhysicalKey): void => {
    this.hostEl.focus({ preventScroll: true });

    if (event.button === 1 || (event.button === 0 && this.spacePressed)) {
      event.stopPropagation();
      this.startPanSession(event);
      return;
    }

    if (event.button !== 0) {
      return;
    }

    event.stopPropagation();
    event.preventDefault();

    const isToggle = event.ctrlKey || event.metaKey;
    const isAdd = event.shiftKey;
    const alreadySelected = projectState.selectedKeyIds.includes(key.id);

    if (isToggle) {
      selectKey(key.id, 'toggle');
    } else if (isAdd) {
      selectKey(key.id, 'add');
    } else if (!alreadySelected) {
      selectKey(key.id, 'replace');
    }

    const movingKeyIds = projectState.selectedKeyIds.includes(key.id)
      ? [...projectState.selectedKeyIds]
      : [key.id];

    const world = this.clientToWorldPx(event.clientX, event.clientY);
    this.svgEl?.setPointerCapture?.(event.pointerId);

    this.dragSession = {
      mode: 'move',
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startPanX: projectState.panX,
      startPanY: projectState.panY,
      startWorldPxX: world.x,
      startWorldPxY: world.y,
      additive: false,
      hasMoved: false,
      preDragLayout: cloneLayoutSnapshot(projectState.project.layout),
      movingKeyIds,
      lastSnappedDxU: 0,
      lastSnappedDyU: 0,
    };
  };

  private handlePointerMove = (event: PointerEvent): void => {
    const session = this.dragSession;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }

    const dxClient = event.clientX - session.startClientX;
    const dyClient = event.clientY - session.startClientY;

    if (session.mode === 'pan') {
      setPan(session.startPanX + dxClient, session.startPanY + dyClient);
      session.hasMoved = true;
      return;
    }

    if (session.mode === 'marquee') {
      const world = this.clientToWorldPx(event.clientX, event.clientY);
      const x = Math.min(session.startWorldPxX, world.x);
      const y = Math.min(session.startWorldPxY, world.y);
      const width = Math.abs(world.x - session.startWorldPxX);
      const height = Math.abs(world.y - session.startWorldPxY);
      if (width > 3 || height > 3) {
        session.hasMoved = true;
      }
      this.marqueeRect = { x, y, width, height };
      return;
    }

    if (session.mode === 'move' && session.preDragLayout) {
      if (!session.hasMoved && Math.hypot(dxClient, dyClient) < 3) {
        return;
      }
      const world = this.clientToWorldPx(event.clientX, event.clientY);
      const rawDxU = (world.x - session.startWorldPxX) / KEY_UNIT_PX;
      const rawDyU = (world.y - session.startWorldPxY) / KEY_UNIT_PX;
      const snappedDxU = snapToStep(rawDxU, projectState.gridStepU);
      const snappedDyU = snapToStep(rawDyU, projectState.gridStepU);

      if (
        session.hasMoved &&
        snappedDxU === session.lastSnappedDxU &&
        snappedDyU === session.lastSnappedDyU
      ) {
        return;
      }

      session.hasMoved = true;
      this.isDragging = true;
      session.lastSnappedDxU = snappedDxU;
      session.lastSnappedDyU = snappedDyU;

      const base = session.preDragLayout;
      const movingSet = new Set(session.movingKeyIds);
      const nextKeys = base.keys.map((k) => {
        if (!movingSet.has(k.id)) {
          return k;
        }
        if (k.rotationAngle === 0) {
          return {
            ...k,
            x: roundU(k.x + snappedDxU),
            y: roundU(k.y + snappedDyU),
          };
        }
        const rad = (-k.rotationAngle * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const localDx = snapToStep(rawDxU * cos - rawDyU * sin, projectState.gridStepU);
        const localDy = snapToStep(rawDxU * sin + rawDyU * cos, projectState.gridStepU);
        return {
          ...k,
          x: roundU(k.x + localDx),
          y: roundU(k.y + localDy),
        };
      });

      mutateLayout(
        () => ({
          ...cloneLayoutSnapshot(base),
          keys: nextKeys,
        }),
        false,
      );
    }
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const session = this.dragSession;
    if (!session || session.pointerId !== event.pointerId) {
      return;
    }

    this.svgEl?.releasePointerCapture?.(event.pointerId);

    if (session.mode === 'marquee') {
      if (session.hasMoved && this.marqueeRect) {
        const hits = projectState.project.layout.keys
          .filter((key) => this.marqueeRect && keyIntersectsRectPx(key, this.marqueeRect))
          .map((key) => key.id);
        if (session.additive) {
          selectKeys([...projectState.selectedKeyIds, ...hits]);
        } else {
          selectKeys(hits);
        }
      } else if (!session.additive) {
        clearSelection();
      }
      this.marqueeRect = null;
    }

    if (session.mode === 'move' && session.hasMoved && session.preDragLayout) {
      const movedChanged =
        session.lastSnappedDxU !== 0 ||
        session.lastSnappedDyU !== 0 ||
        session.preDragLayout.keys.some((orig, idx) => {
          const curr = projectState.project.layout.keys[idx];
          return !curr || orig.x !== curr.x || orig.y !== curr.y;
        });
      if (movedChanged) {
        commitHistorySnapshot(session.preDragLayout);
      }
    }

    this.dragSession = null;
    this.isDragging = false;
  };

  private handleWheel = (event: WheelEvent): void => {
    this.hasUserViewportInteraction = true;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const rect = this.svgEl?.getBoundingClientRect();
      const cursorX = rect ? event.clientX - rect.left : event.clientX;
      const cursorY = rect ? event.clientY - rect.top : event.clientY;
      const oldZoom = projectState.zoom;
      const delta = event.deltaY < 0 ? 1.1 : 1 / 1.1;
      const nextZoom = Math.max(0.4, Math.min(2.5, Math.round(oldZoom * delta * 100) / 100));
      if (nextZoom === oldZoom) {
        return;
      }

      const worldX = (cursorX - projectState.panX) / oldZoom;
      const worldY = (cursorY - projectState.panY) / oldZoom;
      setZoom(nextZoom);
      setPan(cursorX - worldX * nextZoom, cursorY - worldY * nextZoom);
    } else {
      // Natural trackpad/wheel panning when not holding Ctrl/Meta
      setPan(projectState.panX - event.deltaX, projectState.panY - event.deltaY);
    }
  };

  private renderGrid() {
    const minorStep = KEY_UNIT_PX * 0.25;
    const majorStep = KEY_UNIT_PX;

    return (
      <g class="kf-canvas__grid" pointer-events="none">
        <rect
          x={-4000}
          y={-4000}
          width={8000}
          height={8000}
          fill="url(#kf-grid-minor)"
          data-minor={minorStep}
        />
        <rect
          x={-4000}
          y={-4000}
          width={8000}
          height={8000}
          fill="url(#kf-grid-major)"
          data-major={majorStep}
        />
        <line x1={-4000} y1={0} x2={4000} y2={0} class="kf-grid-axis" stroke-width={1} />
        <line x1={0} y1={-4000} x2={0} y2={4000} class="kf-grid-axis" stroke-width={1} />
      </g>
    );
  }

  private renderRoleGraphic(key: PhysicalKey, primary: RectPx, inner: RectPx) {
    const cx = primary.x + primary.width / 2;
    const cy = primary.y + primary.height / 2;

    if (key.role === 'encoder') {
      const r = Math.min(inner.width, inner.height) * 0.44;
      const tickAngles = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];
      return (
        <g class="kf-role-graphic" pointer-events="none">
          <circle cx={cx} cy={cy} r={r} fill="#1e293b" stroke="#94a3b8" stroke-width={1.5} />
          {tickAngles.map((deg) => {
            const rad = (deg * Math.PI) / 180;
            const x1 = cx + Math.cos(rad) * (r - 3.5);
            const y1 = cy + Math.sin(rad) * (r - 3.5);
            const x2 = cx + Math.cos(rad) * (r + 0.5);
            const y2 = cy + Math.sin(rad) * (r + 0.5);
            return (
              <line key={deg} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#cbd5e1" stroke-width={1.2} />
            );
          })}
          <circle cx={cx} cy={cy} r={r * 0.62} fill="#475569" stroke="#cbd5e1" stroke-width={0.9} />
          <circle cx={cx} cy={cy - r * 0.36} r={2} fill="#38bdf8" />
        </g>
      );
    }

    if (key.role === 'oled') {
      const pad = 4;
      const sx = inner.x + pad;
      const sy = inner.y + pad;
      const sw = Math.max(8, inner.width - pad * 2);
      const sh = Math.max(8, inner.height - pad * 2);
      return (
        <g class="kf-role-graphic" pointer-events="none">
          <rect
            x={sx}
            y={sy}
            width={sw}
            height={sh}
            rx={2}
            fill="#020617"
            stroke="#0284c7"
            stroke-width={1.1}
          />
          <rect
            x={sx + 4}
            y={sy + 4}
            width={Math.min(18, sw * 0.45)}
            height={2.2}
            rx={1}
            fill="#38bdf8"
            opacity={0.85}
          />
          <rect
            x={sx + 4}
            y={sy + 9}
            width={Math.min(28, sw * 0.65)}
            height={1.8}
            rx={0.9}
            fill="#38bdf8"
            opacity={0.45}
          />
          {sh > 26 && (
            <path
              d={`M ${sx + 4} ${sy + sh - 7} Q ${sx + sw * 0.3} ${sy + sh - 16}, ${sx + sw * 0.55} ${sy + sh - 9} T ${sx + sw - 4} ${sy + sh - 12}`}
              fill="none"
              stroke="#38bdf8"
              stroke-width={1.2}
              opacity={0.75}
            />
          )}
        </g>
      );
    }

    if (key.role === 'trackpad') {
      const isCircular = Boolean(key.moduleId?.toLowerCase().includes('cirque'));
      if (isCircular) {
        const r = Math.min(inner.width, inner.height) * 0.44;
        return (
          <g class="kf-role-graphic" pointer-events="none">
            <circle cx={cx} cy={cy} r={r} fill="#0f172a" stroke="#38bdf8" stroke-width={1.3} />
            <circle
              cx={cx}
              cy={cy}
              r={r * 0.72}
              fill="none"
              stroke="#38bdf8"
              stroke-width={0.7}
              stroke-dasharray="3 3"
              opacity={0.5}
            />
          </g>
        );
      }
      const pad = 6;
      return (
        <g class="kf-role-graphic" pointer-events="none">
          <rect
            x={inner.x + pad}
            y={inner.y + pad}
            width={Math.max(10, inner.width - pad * 2)}
            height={Math.max(10, inner.height - pad * 2)}
            rx={6}
            fill="#0f172a"
            stroke="#38bdf8"
            stroke-width={1.1}
            stroke-dasharray="4 2"
            opacity={0.9}
          />
          <circle
            cx={cx}
            cy={cy}
            r={10}
            fill="none"
            stroke="#38bdf8"
            stroke-width={0.8}
            opacity={0.35}
          />
          <line
            x1={cx - 14}
            y1={cy}
            x2={cx + 14}
            y2={cy}
            stroke="#38bdf8"
            stroke-width={0.7}
            opacity={0.35}
          />
          <line
            x1={cx}
            y1={cy - 14}
            x2={cx}
            y2={cy + 14}
            stroke="#38bdf8"
            stroke-width={0.7}
            opacity={0.35}
          />
        </g>
      );
    }

    if (key.role === 'trackball') {
      const r = Math.min(inner.width, inner.height) * 0.45;
      return (
        <g class="kf-role-graphic" pointer-events="none">
          <circle cx={cx} cy={cy} r={r + 2.5} fill="#111827" stroke="#64748b" stroke-width={1.4} />
          <circle cx={cx} cy={cy} r={r} fill="url(#kf-trackball-grad)" />
          <ellipse
            cx={cx - r * 0.28}
            cy={cy - r * 0.3}
            rx={r * 0.22}
            ry={r * 0.14}
            fill="#ffffff"
            opacity={0.32}
            transform={`rotate(-25 ${cx - r * 0.28} ${cy - r * 0.3})`}
          />
        </g>
      );
    }

    return null;
  }

  private renderStabilizer(key: PhysicalKey, geom: KeyGeometry) {
    const stab = geom.resolvedStabilizer;
    if (!stab) {
      return null;
    }

    const { primary } = getKeyRectsPx(key);
    const cx = primary.x + primary.width / 2;
    const cy = primary.y + primary.height / 2;
    const halfSpan = (getStabilizerSpanU(stab.size) * KEY_UNIT_PX) / 2;
    const ox = key.rotationX * KEY_UNIT_PX;
    const oy = key.rotationY * KEY_UNIT_PX;
    const transform =
      key.rotationAngle !== 0 ? `rotate(${key.rotationAngle} ${ox} ${oy})` : undefined;

    if (stab.orientation === 'horizontal') {
      const wy = cy + 6;
      return (
        <g
          key={`stab-${key.id}`}
          transform={transform}
          class="kf-stab-overlay"
          pointer-events="none"
        >
          <line x1={cx - halfSpan} y1={wy} x2={cx + halfSpan} y2={wy} class="kf-stab-wire" />
          <rect
            x={cx - halfSpan - 4}
            y={wy - 6}
            width={8}
            height={12}
            rx={1.5}
            class="kf-stab-housing"
          />
          <rect
            x={cx + halfSpan - 4}
            y={wy - 6}
            width={8}
            height={12}
            rx={1.5}
            class="kf-stab-housing"
          />
          <circle cx={cx - halfSpan} cy={wy} r={1.8} class="kf-stab-stem" />
          <circle cx={cx + halfSpan} cy={wy} r={1.8} class="kf-stab-stem" />
          <circle cx={cx} cy={cy} r={2} class="kf-stab-center" />
        </g>
      );
    }

    const wx = cx + 6;
    return (
      <g key={`stab-${key.id}`} transform={transform} class="kf-stab-overlay" pointer-events="none">
        <line x1={wx} y1={cy - halfSpan} x2={wx} y2={cy + halfSpan} class="kf-stab-wire" />
        <rect
          x={wx - 6}
          y={cy - halfSpan - 4}
          width={12}
          height={8}
          rx={1.5}
          class="kf-stab-housing"
        />
        <rect
          x={wx - 6}
          y={cy + halfSpan - 4}
          width={12}
          height={8}
          rx={1.5}
          class="kf-stab-housing"
        />
        <circle cx={wx} cy={cy - halfSpan} r={1.8} class="kf-stab-stem" />
        <circle cx={wx} cy={cy + halfSpan} r={1.8} class="kf-stab-stem" />
        <circle cx={cx} cy={cy} r={2} class="kf-stab-center" />
      </g>
    );
  }

  private renderKey(key: PhysicalKey, isSelected: boolean) {
    const { primary, secondary } = getKeyRectsPx(key);
    const rects = secondary ? [primary, secondary] : [primary];
    const colors = getKeycapColors(key.color);
    const ox = key.rotationX * KEY_UNIT_PX;
    const oy = key.rotationY * KEY_UNIT_PX;
    const transform =
      key.rotationAngle !== 0 ? `rotate(${key.rotationAngle} ${ox} ${oy})` : undefined;

    const isBlocker = key.role === 'blocker';
    const isDashed = key.decal || key.ghost;
    const legendOuter =
      secondary && secondary.width >= primary.width && secondary.y <= primary.y
        ? secondary
        : primary;
    const legendInner = getInnerCapRect(legendOuter);

    const strokeColor = isSelected ? '#38bdf8' : key.decal ? '#94a3b8' : colors.border;
    const strokeWidth = isSelected ? 2.6 : 1.1;

    return (
      <g
        key={key.id}
        class={{
          'kf-key': true,
          '--selected': isSelected,
          '--ghost': key.ghost,
          '--decal': key.decal,
        }}
        transform={transform}
        opacity={key.ghost ? 0.5 : 1}
        onPointerDown={(event) => this.handleKeyPointerDown(event, key)}
      >
        <title>{`${key.labels.find(Boolean) || key.id} (${key.w}×${key.h}u — ${key.role})`}</title>

        {/* Outer bevel silhouette: stroke layer behind fill layer eliminates internal seams on L-shaped keys */}
        {!key.decal &&
          rects.map((r, idx) => (
            <rect
              key={`halo-${idx}`}
              x={r.x}
              y={r.y}
              width={r.width}
              height={r.height}
              rx={CAP_OUTER_RADIUS_PX}
              ry={CAP_OUTER_RADIUS_PX}
              fill={colors.outer}
              stroke={strokeColor}
              stroke-width={strokeWidth * 2}
              stroke-dasharray={isDashed ? '5 3' : undefined}
              stroke-linejoin="round"
            />
          ))}

        {!key.decal &&
          rects.map((r, idx) => (
            <rect
              key={`outer-${idx}`}
              x={r.x}
              y={r.y}
              width={r.width}
              height={r.height}
              rx={CAP_OUTER_RADIUS_PX}
              ry={CAP_OUTER_RADIUS_PX}
              fill={colors.outer}
              stroke="none"
            />
          ))}

        {key.decal &&
          rects.map((r, idx) => (
            <rect
              key={`decal-${idx}`}
              x={r.x}
              y={r.y}
              width={r.width}
              height={r.height}
              rx={CAP_OUTER_RADIUS_PX}
              ry={CAP_OUTER_RADIUS_PX}
              fill="rgba(148, 163, 184, 0.08)"
              stroke={strokeColor}
              stroke-width={isSelected ? 2 : 1.1}
              stroke-dasharray="4 3"
            />
          ))}

        {/* Sculpted inner top-dish surface */}
        {!key.decal &&
          rects.map((r, idx) => {
            const inner = getInnerCapRect(r);
            return (
              <rect
                key={`inner-${idx}`}
                x={inner.x}
                y={inner.y}
                width={inner.width}
                height={inner.height}
                rx={CAP_INNER_RADIUS_PX}
                ry={CAP_INNER_RADIUS_PX}
                fill={isBlocker ? 'url(#kf-blocker-hatch)' : colors.inner}
              />
            );
          })}

        {/* Stepped keycap shelf line */}
        {key.stepped && !key.decal && (
          <line
            x1={primary.x + primary.width - 1}
            y1={primary.y + 3}
            x2={primary.x + primary.width - 1}
            y2={primary.y + primary.height - 3}
            stroke={colors.stepLine}
            stroke-width={1.6}
            stroke-dasharray="2.5 1.5"
            pointer-events="none"
          />
        )}

        {/* Role-specific hardware artwork */}
        {this.renderRoleGraphic(key, legendOuter, legendInner)}

        {/* Homing bar / nub */}
        {key.nub && !key.decal && (
          <rect
            x={legendInner.x + legendInner.width / 2 - 7}
            y={legendInner.y + legendInner.height - 5.5}
            width={14}
            height={2.2}
            rx={1.1}
            fill={key.defaultTextColor}
            opacity={0.72}
            pointer-events="none"
          />
        )}

        {/* All 12 KLE legends */}
        {key.labels.map((text, slotIndex) => {
          if (!text) {
            return null;
          }
          const pos = getLegendPosition(slotIndex, legendOuter, legendInner);
          const color = key.textColor[slotIndex] ?? key.defaultTextColor;
          const kleSize = key.textSize[slotIndex] ?? key.defaultTextSize;
          const baseFontSize = pos.isFront
            ? Math.max(7, Math.min(11, kleTextSizeToPx(kleSize) - 2.5))
            : kleTextSizeToPx(kleSize);
          const availableWidth = Math.max(12, legendInner.width - 6);
          const estimatedWidth = text.length * baseFontSize * 0.62;
          const fontSize =
            estimatedWidth > availableWidth
              ? Math.max(
                  6.2,
                  Math.round((baseFontSize * availableWidth * 10) / estimatedWidth) / 10,
                )
              : baseFontSize;
          return (
            <text
              key={`lbl-${slotIndex}`}
              x={pos.x}
              y={pos.y}
              fill={color}
              font-size={fontSize}
              font-weight={key.role !== 'switch' ? 700 : pos.isFront ? 500 : 600}
              text-anchor={pos.anchor}
              dominant-baseline={pos.baseline}
              class="kf-key-legend"
              pointer-events="none"
            >
              {text}
            </text>
          );
        })}

        {/* Selection highlight crisp corner ring */}
        {isSelected &&
          rects.map((r, idx) => (
            <rect
              key={`sel-${idx}`}
              x={r.x - 1.5}
              y={r.y - 1.5}
              width={r.width + 3}
              height={r.height + 3}
              rx={CAP_OUTER_RADIUS_PX + 1.5}
              ry={CAP_OUTER_RADIUS_PX + 1.5}
              fill="none"
              stroke="#38bdf8"
              stroke-width={1.5}
              pointer-events="none"
              opacity={0.9}
            />
          ))}
      </g>
    );
  }

  private renderDimensionsOverlay(
    geometry: ReturnType<typeof computeLayoutGeometry>,
    pitch: { x: number; y: number },
  ) {
    if (geometry.keys.length === 0) {
      return null;
    }

    const bbox = geometry.boundingBoxMm;
    const minX = (bbox.minX / pitch.x) * KEY_UNIT_PX;
    const maxX = (bbox.maxX / pitch.x) * KEY_UNIT_PX;
    const minY = (bbox.minY / pitch.y) * KEY_UNIT_PX;
    const maxY = (bbox.maxY / pitch.y) * KEY_UNIT_PX;
    const topLineY = minY - 24;
    const leftLineX = minX - 24;
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    const widthLabel = `${bbox.widthMm.toFixed(1)} mm`;
    const heightLabel = `${bbox.heightMm.toFixed(1)} mm`;

    return (
      <g class="kf-dim-overlay" pointer-events="none">
        {/* Width dimension */}
        <line x1={minX} y1={minY - 4} x2={minX} y2={topLineY - 4} class="kf-dim-tick" />
        <line x1={maxX} y1={minY - 4} x2={maxX} y2={topLineY - 4} class="kf-dim-tick" />
        <line x1={minX} y1={topLineY} x2={maxX} y2={topLineY} class="kf-dim-line" />
        <rect x={midX - 38} y={topLineY - 10} width={76} height={19} rx={4} class="kf-dim-pill" />
        <text
          x={midX}
          y={topLineY}
          text-anchor="middle"
          dominant-baseline="central"
          class="kf-dim-text"
        >
          {widthLabel}
        </text>

        {/* Height dimension */}
        <line x1={minX - 4} y1={minY} x2={leftLineX - 4} y2={minY} class="kf-dim-tick" />
        <line x1={minX - 4} y1={maxY} x2={leftLineX - 4} y2={maxY} class="kf-dim-tick" />
        <line x1={leftLineX} y1={minY} x2={leftLineX} y2={maxY} class="kf-dim-line" />
        <g transform={`rotate(-90 ${leftLineX} ${midY})`}>
          <rect
            x={leftLineX - 38}
            y={midY - 10}
            width={76}
            height={19}
            rx={4}
            class="kf-dim-pill"
          />
          <text
            x={leftLineX}
            y={midY}
            text-anchor="middle"
            dominant-baseline="central"
            class="kf-dim-text"
          >
            {heightLabel}
          </text>
        </g>
      </g>
    );
  }

  private renderRotationOrigins(selectedKeys: PhysicalKey[]) {
    const rotated = selectedKeys.filter((k) => k.rotationAngle !== 0);
    if (rotated.length === 0) {
      return null;
    }

    const drawnOrigins = new Set<string>();
    return (
      <g class="kf-origin-overlay" pointer-events="none">
        {rotated.map((key) => {
          const ox = key.rotationX * KEY_UNIT_PX;
          const oy = key.rotationY * KEY_UNIT_PX;
          const bounds = getKeyWorldBoundsPx(key);
          const cx = (bounds.minX + bounds.maxX) / 2;
          const cy = (bounds.minY + bounds.maxY) / 2;
          const originKey = `${key.rotationX}:${key.rotationY}`;
          const drawPivot = !drawnOrigins.has(originKey);
          drawnOrigins.add(originKey);

          return (
            <g key={`rot-${key.id}`}>
              <line x1={ox} y1={oy} x2={cx} y2={cy} class="kf-origin-leader" />
              {drawPivot && (
                <g>
                  <circle cx={ox} cy={oy} r={7} class="kf-origin-ring" />
                  <line x1={ox - 11} y1={oy} x2={ox + 11} y2={oy} class="kf-origin-cross" />
                  <line x1={ox} y1={oy - 11} x2={ox} y2={oy + 11} class="kf-origin-cross" />
                  <circle cx={ox} cy={oy} r={2} class="kf-origin-dot" />
                  <text x={ox + 12} y={oy - 8} class="kf-origin-label">
                    {`(${key.rotationX}, ${key.rotationY}) ${key.rotationAngle}°`}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </g>
    );
  }

  private renderMatrixOverlay(
    layout: KleLayout,
    geometry: ReturnType<typeof computeLayoutGeometry>,
  ) {
    const plan = solveHardwarePlan(layout, projectState.project.hardware);
    const entries = plan.matrix.entries.filter((entry) => entry.source === 'switch');
    if (entries.length === 0) {
      return null;
    }

    const pitch = getSwitchPitchForSwitchType(projectState.project.hardware.switchType);
    const geomById = new Map<string, KeyGeometry>(geometry.keys.map((g) => [g.id, g]));
    const centerPx = (entry: SolvedSwitchEntry): { x: number; y: number } => {
      const geom = geomById.get(entry.keyId);
      if (geom) {
        return {
          x: (geom.centerMm.x / pitch.x) * KEY_UNIT_PX,
          y: (geom.centerMm.y / pitch.y) * KEY_UNIT_PX,
        };
      }
      return {
        x: entry.centerX * KEY_UNIT_PX,
        y: entry.centerY * KEY_UNIT_PX,
      };
    };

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

    return (
      <g class="kf-matrix-overlay" pointer-events="none">
        {Array.from(colGroups.entries()).map(([colIdx, list]) => {
          const sorted = [...list].sort((a, b) => a.centerY - b.centerY || a.centerX - b.centerX);
          if (sorted.length < 2) return null;
          const d = sorted
            .map((entry, idx) => {
              const pt = centerPx(entry);
              return `${idx === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`;
            })
            .join(' ');
          return <path key={`mx-col-${colIdx}`} d={d} class="kf-matrix-col-line" />;
        })}

        {Array.from(rowGroups.entries()).map(([rowIdx, list]) => {
          const sorted = [...list].sort((a, b) => a.centerX - b.centerX || a.centerY - b.centerY);
          if (sorted.length < 2) return null;
          const d = sorted
            .map((entry, idx) => {
              const pt = centerPx(entry);
              return `${idx === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`;
            })
            .join(' ');
          return <path key={`mx-row-${rowIdx}`} d={d} class="kf-matrix-row-line" />;
        })}

        {entries.map((entry) => {
          const pt = centerPx(entry);
          const label =
            entry.duplexHalf !== undefined
              ? `${entry.row},${entry.col}·${entry.duplexHalf}`
              : `${entry.row},${entry.col}`;
          const pillW = entry.duplexHalf !== undefined ? 34 : 26;
          const badgeY = pt.y - 2;
          return (
            <g key={`mx-badge-${entry.keyId}`}>
              <rect
                x={pt.x - pillW / 2}
                y={badgeY - 7}
                width={pillW}
                height={14}
                rx={3.5}
                class="kf-matrix-badge-bg"
              />
              <text
                x={pt.x}
                y={badgeY}
                text-anchor="middle"
                dominant-baseline="central"
                class="kf-matrix-badge-text"
              >
                {label}
              </text>
            </g>
          );
        })}
      </g>
    );
  }

  render() {
    const layout = projectState.project.layout;
    const pitch = getSwitchPitchForSwitchType(projectState.project.hardware.switchType);
    const geometry = computeLayoutGeometry(layout, pitch);
    const selectedSet = new Set(projectState.selectedKeyIds);

    const unselectedKeys: PhysicalKey[] = [];
    const selectedKeys: PhysicalKey[] = [];
    for (const key of layout.keys) {
      if (selectedSet.has(key.id)) {
        selectedKeys.push(key);
      } else {
        unselectedKeys.push(key);
      }
    }

    const minorStep = KEY_UNIT_PX * 0.25;
    const majorStep = KEY_UNIT_PX;

    return (
      <Host
        class={{
          'kf-key-canvas': true,
          '--pan-ready': this.spacePressed,
          '--dragging': this.isDragging,
        }}
        tabindex="0"
        aria-label="Keyboard layout editor canvas"
      >
        <svg
          ref={(el) => {
            this.svgEl = el as SVGSVGElement | undefined;
          }}
          class="kf-canvas__svg"
          onPointerDown={this.handleCanvasPointerDown}
          onPointerMove={this.handlePointerMove}
          onPointerUp={this.handlePointerUp}
          onPointerCancel={this.handlePointerUp}
          onWheel={this.handleWheel}
        >
          <title>Keyboard layout canvas</title>
          <defs>
            <pattern
              id="kf-grid-minor"
              width={minorStep}
              height={minorStep}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${minorStep} 0 L 0 0 0 ${minorStep}`}
                fill="none"
                class="kf-grid-line-minor"
                stroke-width={0.6}
              />
            </pattern>
            <pattern
              id="kf-grid-major"
              width={majorStep}
              height={majorStep}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${majorStep} 0 L 0 0 0 ${majorStep}`}
                fill="none"
                class="kf-grid-line-major"
                stroke-width={0.9}
              />
            </pattern>
            <pattern
              id="kf-blocker-hatch"
              width={8}
              height={8}
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width={8} height={8} fill="#1e293b" />
              <line x1={0} y1={0} x2={0} y2={8} stroke="#475569" stroke-width={2} />
            </pattern>
            <radialGradient id="kf-trackball-grad" cx="35%" cy="30%" r="65%">
              <stop offset="0%" stop-color="#f87171" />
              <stop offset="55%" stop-color="#b91c1c" />
              <stop offset="100%" stop-color="#450a0a" />
            </radialGradient>
          </defs>

          <g
            transform={`translate(${projectState.panX}, ${projectState.panY}) scale(${projectState.zoom})`}
          >
            {this.renderGrid()}

            <g class="kf-keys-layer">
              {unselectedKeys.map((key) => this.renderKey(key, false))}
              {selectedKeys.map((key) => this.renderKey(key, true))}
            </g>

            {projectState.showStabilizers && (
              <g class="kf-stabs-layer" pointer-events="none">
                {layout.keys.map((key, idx) => {
                  const geom = geometry.keys[idx];
                  return geom ? this.renderStabilizer(key, geom) : null;
                })}
              </g>
            )}

            {projectState.showMatrixOverlay && this.renderMatrixOverlay(layout, geometry)}

            {projectState.showDimensionsMm && this.renderDimensionsOverlay(geometry, pitch)}

            {projectState.showRotationOrigins && this.renderRotationOrigins(selectedKeys)}

            {this.marqueeRect && this.marqueeRect.width > 0 && this.marqueeRect.height > 0 && (
              <rect
                x={this.marqueeRect.x}
                y={this.marqueeRect.y}
                width={this.marqueeRect.width}
                height={this.marqueeRect.height}
                class="kf-marquee"
                pointer-events="none"
              />
            )}
          </g>
        </svg>
      </Host>
    );
  }
}
