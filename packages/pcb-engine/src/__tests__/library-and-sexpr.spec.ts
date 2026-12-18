import { getControllerSpec } from '@keyforge/core-model';
import { describe, expect, it } from 'vitest';
import {
  FOOTPRINT_LIBRARY,
  getControllerPinNumber,
  getFootprintDef,
  getSymbolDef,
  SYMBOL_LIBRARY,
} from '../library/index.js';
import {
  findChildList,
  fmtNum,
  getChildAtomValue,
  getListTag,
  isList,
  parseSExpr,
  quoteStr,
  SExprParseError,
  uuidFromSeed,
} from '../sexpr.js';

describe('sexpr helpers and deterministic UUIDs', () => {
  it('generates deterministic RFC-4122 UUIDv4 strings', () => {
    const a1 = uuidFromSeed('macropad:SW1');
    const a2 = uuidFromSeed('macropad:SW1');
    const b = uuidFromSeed('macropad:SW2');

    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
    expect(a1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(b).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('formats numbers cleanly without -0 or trailing decimal zeros', () => {
    expect(fmtNum(-0)).toBe('0');
    expect(fmtNum(0.00001)).toBe('0');
    expect(fmtNum(2.54)).toBe('2.54');
    expect(fmtNum(19.0500001)).toBe('19.05');
    expect(fmtNum(-3.81)).toBe('-3.81');
  });

  it('quotes and escapes strings cleanly', () => {
    expect(quoteStr('hello "world"\nline\\2')).toBe('"hello \\"world\\"\\nline\\\\2"');
  });

  it('parses nested S-expressions with comments and escaped quotes', () => {
    const ast = parseSExpr(`
      ; leading comment
      (kicad_sch
        (version 20231120)
        (generator "keyforge \\"studio\\"")
        (note "line1\\nline2")
      )
    `);
    expect(ast).toHaveLength(1);
    const root = ast[0];
    expect(isList(root)).toBe(true);
    if (!isList(root)) return;
    expect(getListTag(root)).toBe('kicad_sch');
    expect(getChildAtomValue(root, 'version')).toBe('20231120');
    expect(getChildAtomValue(root, 'generator')).toBe('keyforge "studio"');
    expect(getChildAtomValue(root, 'note')).toBe('line1\nline2');
    expect(findChildList(root, 'missing')).toBeUndefined();
  });

  it('throws SExprParseError on unbalanced parens or unterminated strings', () => {
    expect(() => parseSExpr('(kicad_sch (version 20231120)')).toThrow(SExprParseError);
    expect(() => parseSExpr('(kicad_sch))')).toThrow(SExprParseError);
    expect(() => parseSExpr('(title "unterminated)')).toThrow(SExprParseError);
    expect(() => parseSExpr('(title "trailing\\')).toThrow(SExprParseError);
  });
});

describe('embedded KiCad symbol & footprint library parity', () => {
  it('maintains 1-to-1 electrical pin/pad parity for every on-board schematic symbol', () => {
    for (const sym of SYMBOL_LIBRARY) {
      if (!sym.onBoard) {
        expect(sym.isPower).toBe(true);
        continue;
      }

      const fp = getFootprintDef(sym.defaultFootprint);
      const symPins = sym.pins.map((p) => p.number).sort();
      const fpPads = fp.pads
        .filter((p) => p.number !== '')
        .map((p) => p.number)
        .sort();

      expect(
        fpPads,
        `Pin/pad mismatch between symbol ${sym.libId} and footprint ${fp.name}`,
      ).toEqual(symPins);
    }
  });

  it('matches @keyforge/core-model controller pinouts pin-for-pin', () => {
    const cases = [
      { id: 'promicro-rp2040', lib: 'KeyForge:ProMicro_RP2040' },
      { id: 'nicenano-v2', lib: 'KeyForge:NiceNano_v2' },
      { id: 'xiao-nrf52840', lib: 'KeyForge:Seeed_XIAO_nRF52840' },
      { id: 'xiao-rp2040', lib: 'KeyForge:Seeed_XIAO_RP2040' },
    ] as const;

    for (const { id, lib } of cases) {
      const spec = getControllerSpec(id);
      const sym = getSymbolDef(lib);
      const fp = getFootprintDef(sym.defaultFootprint);

      expect(sym.pins).toHaveLength(spec.pinCount);
      expect(fp.pads.filter((p) => p.number !== '')).toHaveLength(spec.pinCount);

      for (const phys of spec.pins) {
        const expectedNum = getControllerPinNumber(spec, phys.side, phys.position);
        const symPin = sym.pins.find((p) => p.number === expectedNum);
        const fpPad = fp.pads.find((p) => p.number === expectedNum);
        expect(symPin, `${lib} missing pin ${expectedNum}`).toBeDefined();
        expect(fpPad, `${fp.name} missing pad ${expectedNum}`).toBeDefined();
        if (phys.mcuPin) {
          expect(symPin?.name).toContain(phys.mcuPin);
        }
        // Left pins sit on negative X, right pins sit on positive X.
        if (phys.side === 'left') {
          expect(symPin?.x).toBeLessThan(0);
          expect(fpPad?.x).toBeLessThan(0);
        } else {
          expect(symPin?.x).toBeGreaterThan(0);
          expect(fpPad?.x).toBeGreaterThan(0);
        }
      }
    }
  });

  it('includes LCSC codes on core SMD and hotswap footprints', () => {
    const expectedLcsc: Record<string, string> = {
      'KeyForge:SW_MX_Hotswap': 'C2803347',
      'KeyForge:SW_Choc_v1_Hotswap': 'C5184526',
      'KeyForge:D_SOD-123': 'C81598',
      'KeyForge:D_DO-35_P7.62mm': 'C25794',
      'KeyForge:IC_MCP73831_SOT23-5': 'C424093',
      'KeyForge:IC_DW01A_SOT23-6': 'C351410',
      'KeyForge:IC_FS8205A_TSSOP-8': 'C16052',
      'KeyForge:IC_MAX17048_DFN-8': 'C2682616',
      'KeyForge:Conn_JST_PH_2Pin': 'C295747',
      'KeyForge:Conn_JST_SH_2Pin': 'C160402',
      'KeyForge:SW_SPDT_Slide': 'C431540',
      'KeyForge:R_0603': 'C25900',
      'KeyForge:C_0603': 'C15849',
      'KeyForge:LED_0603': 'C2286',
      'KeyForge:RotaryEncoder_EC11': 'C470667',
      'KeyForge:Conn_FFC_6Pin_0.5mm': 'C2856800',
      'KeyForge:Conn_FFC_12Pin_0.5mm': 'C2856806',
      'KeyForge:LED_SK6812_MINI_E': 'C5149201',
      'KeyForge:LED_WS2812B': 'C114586',
      'KeyForge:SW_Reset_Tactile': 'C318884',
      'KeyForge:Conn_JST_SH_4Pin_USB': 'C160404',
    };

    for (const [name, lcsc] of Object.entries(expectedLcsc)) {
      const fp = FOOTPRINT_LIBRARY.find((f) => f.name === name);
      expect(fp, `Missing footprint ${name}`).toBeDefined();
      expect(fp?.lcsc).toBe(lcsc);
    }
  });
});
