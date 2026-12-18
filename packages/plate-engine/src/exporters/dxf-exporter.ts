import type { DxfExportOptions, PlateCutoutKind, PlateLayer, Point2D } from '../types.js';

interface DxfLayerDef {
  name: string;
  color: number;
}

const DXF_LAYERS: readonly DxfLayerDef[] = [
  { name: 'OUTLINE', color: 7 },
  { name: 'SWITCHES', color: 1 },
  { name: 'STABILIZERS', color: 30 },
  { name: 'PERIPHERALS', color: 4 },
  { name: 'MOUNTING', color: 5 },
  { name: 'RELIEF_CUTS', color: 6 },
  { name: 'CAVITIES', color: 3 },
];

function getDxfLayerName(kind: PlateCutoutKind): string {
  switch (kind) {
    case 'switch':
      return 'SWITCHES';
    case 'stabilizer':
      return 'STABILIZERS';
    case 'encoder':
    case 'display':
    case 'trackpad':
    case 'trackball':
    case 'ffc-slot':
      return 'PERIPHERALS';
    case 'mounting-hole':
    case 'sbc-mounting-hole':
    case 'reset-hole':
      return 'MOUNTING';
    case 'relief-cut':
      return 'RELIEF_CUTS';
    case 'bezel-window':
    case 'spacer-cavity':
    case 'io-slot':
      return 'CAVITIES';
  }
}

function fmt(value: number, decimals: number): string {
  const normalized = Object.is(value, -0) || Math.abs(value) < 1e-10 ? 0 : value;
  return normalized.toFixed(decimals);
}

class HandleCounter {
  private next = 0x10;

  take(): string {
    const value = this.next.toString(16).toUpperCase();
    this.next += 1;
    return value;
  }
}

function pushPair(lines: string[], code: number, value: string | number): void {
  lines.push(String(code), String(value));
}

function emitLwPolyline(
  lines: string[],
  handles: HandleCounter,
  layerName: string,
  points: readonly Point2D[],
  heightMm: number,
  decimals: number,
): void {
  pushPair(lines, 0, 'LWPOLYLINE');
  pushPair(lines, 5, handles.take());
  pushPair(lines, 100, 'AcDbEntity');
  pushPair(lines, 8, layerName);
  pushPair(lines, 100, 'AcDbPolyline');
  pushPair(lines, 90, points.length);
  pushPair(lines, 70, 1); // Closed polyline flag
  pushPair(lines, 43, '0.0');
  for (const pt of points) {
    // Convert internal Y-down coordinates to right-handed mathematical Y-up coordinates.
    const yUp = heightMm - pt.y;
    pushPair(lines, 10, fmt(pt.x, decimals));
    pushPair(lines, 20, fmt(yUp, decimals));
  }
}

function emitCircle(
  lines: string[],
  handles: HandleCounter,
  layerName: string,
  cx: number,
  cy: number,
  radius: number,
  heightMm: number,
  decimals: number,
): void {
  pushPair(lines, 0, 'CIRCLE');
  pushPair(lines, 5, handles.take());
  pushPair(lines, 100, 'AcDbEntity');
  pushPair(lines, 8, layerName);
  pushPair(lines, 100, 'AcDbCircle');
  pushPair(lines, 10, fmt(cx, decimals));
  pushPair(lines, 20, fmt(heightMm - cy, decimals));
  pushPair(lines, 30, fmt(0, decimals));
  pushPair(lines, 40, fmt(radius, decimals));
}

/**
 * Exports a plate layer as AutoCAD DXF R2000 (AC1015) in millimeter Y-up coordinates.
 */
export function exportPlateLayerToDxf(layer: PlateLayer, options: DxfExportOptions = {}): string {
  const decimals = Math.max(2, Math.min(8, options.decimalPlaces ?? 4));
  const handles = new HandleCounter();
  const lines: string[] = [];

  // HEADER section
  pushPair(lines, 0, 'SECTION');
  pushPair(lines, 2, 'HEADER');
  pushPair(lines, 9, '$ACADVER');
  pushPair(lines, 1, 'AC1015');
  pushPair(lines, 9, '$INSUNITS');
  pushPair(lines, 70, 4); // Millimeters
  pushPair(lines, 9, '$MEASUREMENT');
  pushPair(lines, 70, 1); // Metric
  pushPair(lines, 9, '$EXTMIN');
  pushPair(lines, 10, fmt(0, decimals));
  pushPair(lines, 20, fmt(0, decimals));
  pushPair(lines, 30, fmt(0, decimals));
  pushPair(lines, 9, '$EXTMAX');
  pushPair(lines, 10, fmt(layer.widthMm, decimals));
  pushPair(lines, 20, fmt(layer.heightMm, decimals));
  pushPair(lines, 30, fmt(layer.thicknessMm, decimals));
  pushPair(lines, 0, 'ENDSEC');

  // TABLES section
  pushPair(lines, 0, 'SECTION');
  pushPair(lines, 2, 'TABLES');

  // LTYPE table (CONTINUOUS)
  pushPair(lines, 0, 'TABLE');
  pushPair(lines, 2, 'LTYPE');
  pushPair(lines, 5, handles.take());
  pushPair(lines, 100, 'AcDbSymbolTable');
  pushPair(lines, 70, 1);
  pushPair(lines, 0, 'LTYPE');
  pushPair(lines, 5, handles.take());
  pushPair(lines, 100, 'AcDbSymbolTableRecord');
  pushPair(lines, 100, 'AcDbLinetypeTableRecord');
  pushPair(lines, 2, 'CONTINUOUS');
  pushPair(lines, 70, 0);
  pushPair(lines, 3, 'Solid line');
  pushPair(lines, 72, 65);
  pushPair(lines, 73, 0);
  pushPair(lines, 40, '0.0');
  pushPair(lines, 0, 'ENDTAB');

  // LAYER table
  pushPair(lines, 0, 'TABLE');
  pushPair(lines, 2, 'LAYER');
  pushPair(lines, 5, handles.take());
  pushPair(lines, 100, 'AcDbSymbolTable');
  pushPair(lines, 70, DXF_LAYERS.length + 1);

  const emitLayerRecord = (name: string, color: number): void => {
    pushPair(lines, 0, 'LAYER');
    pushPair(lines, 5, handles.take());
    pushPair(lines, 100, 'AcDbSymbolTableRecord');
    pushPair(lines, 100, 'AcDbLayerTableRecord');
    pushPair(lines, 2, name);
    pushPair(lines, 70, 0);
    pushPair(lines, 62, color);
    pushPair(lines, 6, 'CONTINUOUS');
  };

  emitLayerRecord('0', 7);
  for (const def of DXF_LAYERS) {
    emitLayerRecord(def.name, def.color);
  }
  pushPair(lines, 0, 'ENDTAB');

  pushPair(lines, 0, 'ENDSEC');

  // ENTITIES section
  pushPair(lines, 0, 'SECTION');
  pushPair(lines, 2, 'ENTITIES');

  emitLwPolyline(lines, handles, 'OUTLINE', layer.outerContour, layer.heightMm, decimals);

  for (const cutout of layer.cutouts) {
    const layerName = getDxfLayerName(cutout.kind);
    if (cutout.circle) {
      emitCircle(
        lines,
        handles,
        layerName,
        cutout.circle.cx,
        cutout.circle.cy,
        cutout.circle.radius,
        layer.heightMm,
        decimals,
      );
    } else {
      emitLwPolyline(lines, handles, layerName, cutout.polygon, layer.heightMm, decimals);
    }
  }

  pushPair(lines, 0, 'ENDSEC');
  pushPair(lines, 0, 'EOF');

  return `${lines.join('\n')}\n`;
}
