import type { PlateMountStyle } from '@keyforge/core-model';
import {
  createCirclePolygon,
  createRoundedRectPolygon,
  ensureWinding,
  simplifyCollinearVertices,
} from '../geometry/polygon-2d.js';
import type { PlateCutout, PlateWarning, Point2D, Polygon2D } from '../types.js';

export const GASKET_TAB_WIDTH_MM = 12.0;
export const GASKET_TAB_PROTRUSION_MM = 3.5;

export interface GasketTabDistribution {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface OuterContourOptions {
  x: number;
  y: number;
  width: number;
  height: number;
  cornerRadiusMm: number;
  gasketTabCount?: number;
  arcSegments?: number;
}

function distributeTabIntervals(
  start: number,
  end: number,
  count: number,
  tabWidth: number,
  minGap: number,
): Array<{ start: number; end: number }> {
  if (count <= 0) {
    return [];
  }
  const span = end - start;
  if (span < tabWidth) {
    return [];
  }
  const usable = span - count * tabWidth;
  if (usable < minGap * (count + 1)) {
    return [];
  }
  const gap = usable / (count + 1);
  const intervals: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < count; i++) {
    const s = start + gap * (i + 1) + tabWidth * i;
    intervals.push({ start: s, end: s + tabWidth });
  }
  return intervals;
}

function fitTabCount(span: number, requested: number, tabWidth: number, minGap: number): number {
  if (requested <= 0 || span < tabWidth + minGap * 2) {
    return 0;
  }
  const maxFit = Math.floor((span - minGap) / (tabWidth + minGap));
  return Math.max(0, Math.min(requested, maxFit));
}

export function splitGasketTabCount(total: number): GasketTabDistribution {
  const clamped = Math.max(0, Math.floor(total));
  if (clamped === 0) {
    return { top: 0, bottom: 0, left: 0, right: 0 };
  }
  const hasSideTabs = clamped >= 6;
  const left = hasSideTabs ? 1 : 0;
  const right = hasSideTabs ? 1 : 0;
  const remaining = clamped - left - right;
  const top = Math.ceil(remaining / 2);
  const bottom = Math.floor(remaining / 2);
  return { top, bottom, left, right };
}

function pushArc(
  pts: Polygon2D,
  cx: number,
  cy: number,
  radius: number,
  startAngle: number,
  endAngle: number,
  segments: number,
): void {
  if (radius <= 1e-6) {
    return;
  }
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const angle = startAngle + (endAngle - startAngle) * t;
    pts.push({ x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius });
  }
}

/**
 * Creates a strictly simple rounded-rectangle contour (mathematical CCW / visual CW in Y-down),
 * optionally integrating symmetric protruding rectangular gasket tabs along edges as a single ring.
 */
export function createOuterContour(
  options: OuterContourOptions,
  warnings?: PlateWarning[],
): Polygon2D {
  const { x, y, width, height, cornerRadiusMm, gasketTabCount = 0, arcSegments = 8 } = options;
  const r = Math.max(0, Math.min(cornerRadiusMm, Math.min(width, height) * 0.5));

  if (gasketTabCount <= 0) {
    return createRoundedRectPolygon(x, y, width, height, r, arcSegments);
  }

  const dist = splitGasketTabCount(gasketTabCount);
  const cornerClearance = r + 2.0;
  const minGap = 4.0;
  const tabWidth = GASKET_TAB_WIDTH_MM;
  const protrusion = GASKET_TAB_PROTRUSION_MM;

  const topSpan = width - cornerClearance * 2;
  const sideSpan = height - cornerClearance * 2;

  const topCount = fitTabCount(topSpan, dist.top, tabWidth, minGap);
  const bottomCount = fitTabCount(topSpan, dist.bottom, tabWidth, minGap);
  const leftCount = fitTabCount(sideSpan, dist.left, tabWidth, minGap);
  const rightCount = fitTabCount(sideSpan, dist.right, tabWidth, minGap);
  const placedCount = topCount + bottomCount + leftCount + rightCount;

  if (placedCount < gasketTabCount && warnings) {
    warnings.push({
      code: 'gasket-tabs-reduced',
      severity: 'warning',
      layerId: 'switch-plate',
      message: `Reduced gasket tabs from ${gasketTabCount} to ${placedCount} to fit plate perimeter cleanly.`,
    });
  }

  const topTabs = distributeTabIntervals(
    x + cornerClearance,
    x + width - cornerClearance,
    topCount,
    tabWidth,
    minGap,
  );
  const rightTabs = distributeTabIntervals(
    y + cornerClearance,
    y + height - cornerClearance,
    rightCount,
    tabWidth,
    minGap,
  );
  const bottomTabs = distributeTabIntervals(
    x + cornerClearance,
    x + width - cornerClearance,
    bottomCount,
    tabWidth,
    minGap,
  ).reverse();
  const leftTabs = distributeTabIntervals(
    y + cornerClearance,
    y + height - cornerClearance,
    leftCount,
    tabWidth,
    minGap,
  ).reverse();

  const pts: Polygon2D = [];

  // Top edge (left -> right), tabs protrude upward (y - protrusion).
  pts.push({ x: x + r, y });
  for (const tab of topTabs) {
    pts.push({ x: tab.start, y });
    pts.push({ x: tab.start, y: y - protrusion });
    pts.push({ x: tab.end, y: y - protrusion });
    pts.push({ x: tab.end, y });
  }
  pts.push({ x: x + width - r, y });

  // Top-right corner arc.
  pushArc(pts, x + width - r, y + r, r, -Math.PI / 2, 0, arcSegments);

  // Right edge (top -> bottom), tabs protrude right (x + width + protrusion).
  for (const tab of rightTabs) {
    pts.push({ x: x + width, y: tab.start });
    pts.push({ x: x + width + protrusion, y: tab.start });
    pts.push({ x: x + width + protrusion, y: tab.end });
    pts.push({ x: x + width, y: tab.end });
  }
  pts.push({ x: x + width, y: y + height - r });

  // Bottom-right corner arc.
  pushArc(pts, x + width - r, y + height - r, r, 0, Math.PI / 2, arcSegments);

  // Bottom edge (right -> left), tabs protrude downward (y + height + protrusion).
  for (const tab of bottomTabs) {
    pts.push({ x: tab.end, y: y + height });
    pts.push({ x: tab.end, y: y + height + protrusion });
    pts.push({ x: tab.start, y: y + height + protrusion });
    pts.push({ x: tab.start, y: y + height });
  }
  pts.push({ x: x + r, y: y + height });

  // Bottom-left corner arc.
  pushArc(pts, x + r, y + height - r, r, Math.PI / 2, Math.PI, arcSegments);

  // Left edge (bottom -> top), tabs protrude left (x - protrusion).
  for (const tab of leftTabs) {
    pts.push({ x, y: tab.end });
    pts.push({ x: x - protrusion, y: tab.end });
    pts.push({ x: x - protrusion, y: tab.start });
    pts.push({ x, y: tab.start });
  }
  pts.push({ x, y: y + r });

  // Top-left corner arc.
  pushArc(pts, x + r, y + r, r, Math.PI, (3 * Math.PI) / 2, arcSegments);

  return ensureWinding(simplifyCollinearVertices(pts, 1e-7), true);
}

export interface MountingHoleCandidatesOptions {
  baseX: number;
  baseY: number;
  baseWidth: number;
  baseHeight: number;
  edgeMarginMm: number;
  cornerRadiusMm: number;
  mountStyle: PlateMountStyle;
  holeDiameterMm: number;
}

export function generateMountingHoleCandidates(
  options: MountingHoleCandidatesOptions,
): PlateCutout[] {
  const {
    baseX,
    baseY,
    baseWidth,
    baseHeight,
    edgeMarginMm,
    cornerRadiusMm,
    mountStyle,
    holeDiameterMm,
  } = options;

  const radius = Math.max(0.5, holeDiameterMm * 0.5);
  const minWall = 0.85;
  const railInset = Math.max(
    radius + minWall,
    Math.min(3.5, Math.max(edgeMarginMm * 0.55, radius + minWall)),
  );

  // Keep corner holes strictly inside rounded corners with at least `minWall` solid material.
  const effectiveCornerRadius = Math.min(cornerRadiusMm, Math.min(baseWidth, baseHeight) * 0.5);
  const cornerArcSafe =
    effectiveCornerRadius > radius + minWall
      ? effectiveCornerRadius - (effectiveCornerRadius - radius - minWall) / Math.SQRT2
      : railInset;
  const cornerOffset = Math.max(railInset, cornerArcSafe);

  const centers: Array<{ pt: Point2D; label: string }> = [];
  const addPoint = (px: number, py: number, label: string): void => {
    const duplicate = centers.some(
      (c) => Math.hypot(c.pt.x - px, c.pt.y - py) < holeDiameterMm * 1.6,
    );
    if (!duplicate) {
      centers.push({ pt: { x: px, y: py }, label });
    }
  };

  // Four perimeter corners apply cleanly across all mount styles (alignment/case mounting).
  addPoint(baseX + cornerOffset, baseY + cornerOffset, 'Mount corner TL');
  addPoint(baseX + baseWidth - cornerOffset, baseY + cornerOffset, 'Mount corner TR');
  addPoint(baseX + baseWidth - cornerOffset, baseY + baseHeight - cornerOffset, 'Mount corner BR');
  addPoint(baseX + cornerOffset, baseY + baseHeight - cornerOffset, 'Mount corner BL');

  const spanX = baseWidth - cornerOffset * 2;
  const spanY = baseHeight - cornerOffset * 2;

  if (mountStyle === 'sandwich' || mountStyle === 'top-mount' || mountStyle === 'integrated') {
    const extraX = spanX >= 140 ? Math.max(1, Math.round(spanX / 90) - 1) : 0;
    for (let i = 1; i <= extraX; i++) {
      const mx = baseX + cornerOffset + (spanX * i) / (extraX + 1);
      addPoint(mx, baseY + railInset, `Mount top ${i}`);
      addPoint(mx, baseY + baseHeight - railInset, `Mount bottom ${i}`);
    }
    if (mountStyle === 'sandwich' && spanY >= 80) {
      const extraY = Math.max(1, Math.round(spanY / 75) - 1);
      for (let i = 1; i <= extraY; i++) {
        const my = baseY + cornerOffset + (spanY * i) / (extraY + 1);
        addPoint(baseX + railInset, my, `Mount left ${i}`);
        addPoint(baseX + baseWidth - railInset, my, `Mount right ${i}`);
      }
    }
  } else if (mountStyle === 'tray') {
    // Classic internal tray-mount standoffs (candidates are filtered by collision sanitizer).
    const xFractions = [0.22, 0.5, 0.78];
    const yFractions = [0.28, 0.5, 0.72];
    for (const fx of xFractions) {
      for (const fy of yFractions) {
        addPoint(baseX + baseWidth * fx, baseY + baseHeight * fy, 'Tray standoff');
      }
    }
    if (spanX >= 180) {
      addPoint(baseX + baseWidth * 0.5, baseY + railInset, 'Mount top center');
      addPoint(baseX + baseWidth * 0.5, baseY + baseHeight - railInset, 'Mount bottom center');
    }
  }

  return centers.map((entry, idx) => ({
    id: `mnt-${idx}`,
    kind: 'mounting-hole' as const,
    label: entry.label,
    circle: { cx: entry.pt.x, cy: entry.pt.y, radius },
    polygon: ensureWinding(createCirclePolygon(entry.pt.x, entry.pt.y, radius, 32), true),
  }));
}
