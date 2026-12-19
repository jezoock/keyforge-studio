import {
  BomCategorySchema,
  createDefaultProject,
  createProjectFromPreset,
  PRESET_IDS,
} from '@keyforge/core-model';
import {
  buildPcbDesign,
  generateJlcpcbBomCsv,
  generateJlcpcbCplCsv,
  SYMBOL_LIBRARY,
} from '@keyforge/pcb-engine';
import { describe, expect, it } from 'vitest';
import {
  calculateBom,
  exportBomToCsv,
  exportBomToJlcpcbFiles,
  exportBomToJson,
  exportBomToMarkdown,
  findCatalogPartsBySupplier,
  getCatalogPart,
  getSupplierMeta,
  listCatalogParts,
  listSuppliers,
  PART_CATALOG,
  SUPPLIER_DIRECTORY,
  type SupplierId,
  searchCatalogParts,
} from '../index.js';

describe('@keyforge/bom-engine catalog integrity', () => {
  it('defines all 14 suppliers with valid Shopify storefront metadata and regions', () => {
    const expectedIds: SupplierId[] = [
      'lcsc',
      'mouser',
      'digikey',
      'tme',
      'jlcpcb',
      'splitkb',
      'keygem',
      'keycapsss',
      '42keebs',
      'oblotzky',
      'kubii',
      'thepihut',
      'pimoroni',
      'gotronic',
    ];
    expect(SUPPLIER_DIRECTORY).toHaveLength(14);
    for (const id of expectedIds) {
      const meta = getSupplierMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.baseUrl).toMatch(/^https:\/\//);
      expect(meta.estimatedShippingEur).toBeGreaterThan(0);
    }

    const shopifyExpected = new Set<SupplierId>([
      'splitkb',
      'keygem',
      'keycapsss',
      '42keebs',
      'oblotzky',
      'pimoroni',
      'thepihut',
    ]);
    for (const meta of SUPPLIER_DIRECTORY) {
      if (shopifyExpected.has(meta.id)) {
        expect(meta.supportsShopifyCart).toBe(true);
        expect(meta.shopifyDomain).toBeTruthy();
      } else {
        expect(meta.supportsShopifyCart).toBe(false);
      }
    }

    expect(listSuppliers('keyboard-shop')).toHaveLength(5);
    expect(listSuppliers('electronics')).toHaveLength(4);
    expect(listSuppliers('sbc-maker')).toHaveLength(4);
    expect(listSuppliers('fab')).toHaveLength(1);
  });

  it('has unique partKeys, valid categories, valid URLs, positive prices, and 100% LCSC parity with pcb-engine symbols', () => {
    const seenKeys = new Set<string>();
    const validCategories = new Set<string>(BomCategorySchema.options);
    const validSuppliers = new Set<string>(SUPPLIER_DIRECTORY.map((s) => s.id));

    for (const part of PART_CATALOG) {
      expect(seenKeys.has(part.partKey)).toBe(false);
      seenKeys.add(part.partKey);

      expect(validCategories.has(part.category)).toBe(true);
      expect(part.listings.length).toBeGreaterThanOrEqual(1);

      for (const listing of part.listings) {
        expect(validSuppliers.has(listing.supplier)).toBe(true);
        expect(listing.sku.trim().length).toBeGreaterThan(0);
        expect(listing.productUrl).toMatch(/^https:\/\//);
        expect(listing.packSize).toBeGreaterThanOrEqual(1);
        expect(listing.minOrderQty).toBeGreaterThanOrEqual(1);
        expect(listing.estimatedUnitPriceEur).toBeGreaterThan(0);
        expect(listing.estimatedUnitPriceUsd).toBeGreaterThan(0);
        if (listing.priceBreaks) {
          for (const pb of listing.priceBreaks) {
            expect(pb.minQty).toBeGreaterThanOrEqual(1);
            expect(pb.unitPriceEur).toBeGreaterThan(0);
            expect(pb.unitPriceUsd).toBeGreaterThan(0);
          }
        }
      }
    }

    // Check LCSC parity with every LCSC-tagged symbol in @keyforge/pcb-engine SYMBOL_LIBRARY.
    const catalogLcscCodes = new Set(
      PART_CATALOG.map((p) => p.lcsc).filter((code): code is string => Boolean(code)),
    );
    const symbolLcscCodes = SYMBOL_LIBRARY.map((s) => s.lcsc).filter((code): code is string =>
      Boolean(code),
    );
    expect(symbolLcscCodes.length).toBeGreaterThan(10);
    for (const code of symbolLcscCodes) {
      expect(catalogLcscCodes.has(code)).toBe(true);
    }

    expect(getCatalogPart('diode:1n4148w-sod123')?.lcsc).toBe('C81598');
    expect(listCatalogParts('diodes')).toHaveLength(2);
    expect(findCatalogPartsBySupplier('lcsc').length).toBeGreaterThan(10);
    expect(searchCatalogParts('MAX17048').map((p) => p.partKey)).toContain('ic:max17048');
  });
});

describe('@keyforge/bom-engine calculateBom across all 8 presets', () => {
  it.each(PRESET_IDS)(
    'calculates complete, deterministic BOM without duplicate partKeys for preset "%s"',
    (presetId) => {
      const project = createProjectFromPreset(presetId);
      const t0 = performance.now();
      const bom = calculateBom(project);
      const elapsedMs = performance.now() - t0;

      expect(elapsedMs).toBeLessThan(600);
      expect(bom.projectSlug).toBe(project.slug);
      expect(bom.currency).toBe('EUR');
      expect(bom.items.length).toBeGreaterThan(5);
      expect(bom.totals.partsSubtotalEur).toBeGreaterThan(0);
      expect(bom.totals.grandTotalEur).toBeGreaterThanOrEqual(bom.totals.partsSubtotalEur);

      // Zero duplicate partKeys across active + excluded
      const allKeys = [...bom.items, ...bom.excludedItems].map((i) => i.partKey);
      expect(new Set(allKeys).size).toBe(allKeys.length);

      // Line totals sum to exact partsSubtotal
      const sumEur = Math.round(bom.items.reduce((s, i) => s + i.lineTotalEur, 0) * 100) / 100;
      expect(sumEur).toBe(bom.totals.partsSubtotalEur);

      // Keycap breakdown quantities sum exactly to switchCount and are sorted ascending
      const keycapTotal = bom.keycapBreakdown.reduce((s, k) => s + k.quantity, 0);
      expect(keycapTotal).toBe(bom.stats.switchCount);
      for (let i = 1; i < bom.keycapBreakdown.length; i++) {
        const prev = bom.keycapBreakdown[i - 1];
        const curr = bom.keycapBreakdown[i];
        if (prev && curr) {
          expect(curr.widthU).toBeGreaterThanOrEqual(prev.widthU);
        }
      }

      // 100% deterministic across repeated calls
      const bom2 = calculateBom(project);
      expect(bom2).toEqual(bom);
    },
  );

  it('verifies exact BOM item counts for macropad-3x3-encoder, ortho-40, ansi-60, and iso-60-fr', () => {
    const macropad = calculateBom(createProjectFromPreset('macropad-3x3-encoder'));
    const byKey = (res: ReturnType<typeof calculateBom>, key: string) =>
      res.items.find((i) => i.partKey === key);

    expect(macropad.stats.switchCount).toBe(9);
    expect(macropad.stats.diodeCount).toBe(10); // 9 switches + 1 EC11 push switch
    expect(byKey(macropad, 'mcu:xiao-rp2040')?.requiredQty).toBe(1);
    expect(byKey(macropad, 'socket:mx-hotswap')?.requiredQty).toBe(9);
    expect(byKey(macropad, 'periph:ec11-encoder')?.requiredQty).toBe(1);
    expect(byKey(macropad, 'periph:ec11-knob-alu')?.requiredQty).toBe(1);
    expect(byKey(macropad, 'led:sk6812-mini-e')?.requiredQty).toBe(9);
    expect(byKey(macropad, 'led:ws2812b-underglow')?.requiredQty).toBe(4);
    expect(byKey(macropad, 'hw:screw-m2-16mm')?.requiredQty).toBeGreaterThanOrEqual(4);
    expect(byKey(macropad, 'hw:silicone-feet-8mm')?.requiredQty).toBe(4);

    const ortho = calculateBom(createProjectFromPreset('ortho-40'));
    expect(ortho.stats.switchCount).toBe(48);
    expect(ortho.stats.stabilizerCount).toBe(0);
    expect(byKey(ortho, 'switch:choc-v1-lowprofile')?.requiredQty).toBe(48);
    expect(byKey(ortho, 'socket:choc-v1-hotswap')?.requiredQty).toBe(48);
    expect(byKey(ortho, 'keycaps:choc-mbk-kit')?.requiredQty).toBe(1);

    const ansi60 = calculateBom(createProjectFromPreset('ansi-60'));
    expect(ansi60.stats.switchCount).toBe(61);
    expect(byKey(ansi60, 'stab:cherry-pcb-2u')?.requiredQty).toBe(4);
    expect(byKey(ansi60, 'stab:cherry-pcb-625u')?.requiredQty).toBe(1);
    expect(byKey(ansi60, 'hw:screw-m2-6mm')?.requiredQty).toBeGreaterThanOrEqual(4);
    expect(byKey(ansi60, 'hw:insert-m2-brass')?.requiredQty).toBeGreaterThanOrEqual(4);
    expect(byKey(ansi60, 'hw:silicone-feet-8mm')?.requiredQty).toBe(6);

    const iso60 = calculateBom(createProjectFromPreset('iso-60-fr'));
    expect(iso60.stats.switchCount).toBe(62);
    expect(byKey(iso60, 'stab:cherry-pcb-2u')?.requiredQty).toBe(3); // 2u Bksp, ISO Enter, 2.75u RShift
    expect(byKey(iso60, 'stab:cherry-pcb-625u')?.requiredQty).toBe(1);
    expect(iso60.keycapBreakdown.some((k) => k.label.includes('ISO Enter'))).toBe(true);
    expect(byKey(iso60, 'hw:poron-gasket-strips')?.requiredQty).toBe(10);
    expect(byKey(iso60, 'hw:screw-m25-6mm')?.requiredQty).toBeGreaterThanOrEqual(4);
    expect(byKey(iso60, 'hw:insert-m25-brass')?.requiredQty).toBeGreaterThanOrEqual(4);
  });

  it('verifies wireless-65-knob-oled, ergo-65-trackpad, pro-75-trackball, and cyberdeck-65-rpi5', () => {
    const byKey = (res: ReturnType<typeof calculateBom>, key: string) =>
      res.items.find((i) => i.partKey === key);

    const wireless = calculateBom(createProjectFromPreset('wireless-65-knob-oled'));
    expect(wireless.stats.switchCount).toBe(65);
    expect(wireless.stats.diodeCount).toBe(66);
    expect(byKey(wireless, 'mcu:nicenano-v2')?.requiredQty).toBe(1);
    expect(byKey(wireless, 'bat:lipo-402030-250')?.requiredQty).toBe(1);
    expect(byKey(wireless, 'ic:mcp73831')?.requiredQty).toBe(1);
    expect(byKey(wireless, 'ic:dw01a')?.requiredQty).toBe(1);
    expect(byKey(wireless, 'ic:fs8205a')?.requiredQty).toBe(1);
    expect(byKey(wireless, 'ic:max17048')?.requiredQty).toBe(1);
    expect(byKey(wireless, 'switch:spdt-slide')?.requiredQty).toBe(1);
    expect(byKey(wireless, 'conn:jst-ph-2pin')?.requiredQty).toBe(1);
    expect(byKey(wireless, 'periph:oled-ssd1306-091')?.requiredQty).toBe(1);
    expect(byKey(wireless, 'passive:r-4k7-0603')?.requiredQty).toBe(2);

    const ergo = calculateBom(createProjectFromPreset('ergo-65-trackpad'));
    expect(byKey(ergo, 'periph:azoteq-tps43')?.requiredQty).toBe(1);
    expect(byKey(ergo, 'conn:ffc-6pin-05mm')?.requiredQty).toBe(1);
    expect(byKey(ergo, 'cable:ffc-6pin-100mm')?.requiredQty).toBe(1);
    expect(byKey(ergo, 'led:ws2812b-underglow')?.requiredQty).toBe(6);

    const pro75 = calculateBom(createProjectFromPreset('pro-75-trackball'));
    expect(pro75.stats.switchCount).toBe(84);
    expect(byKey(pro75, 'periph:pmw3360-module')?.requiredQty).toBe(1);
    expect(byKey(pro75, 'periph:pmw-lens-lm19')?.requiredQty).toBe(1);
    expect(byKey(pro75, 'periph:trackball-sphere-34mm')?.requiredQty).toBe(1);
    expect(byKey(pro75, 'periph:bearing-ceramic-25mm')?.requiredQty).toBe(3);
    expect(byKey(pro75, 'fab:case-cnc-aluminum')?.requiredQty).toBe(1);
    // CNC aluminum case does not emit brass heat-set inserts
    expect(byKey(pro75, 'hw:insert-m3-brass')).toBeUndefined();
    expect(byKey(pro75, 'hw:screw-m25-6mm')?.requiredQty).toBe(4);
    expect(byKey(pro75, 'hw:screw-m2-6mm')?.requiredQty).toBe(2);

    const cyberdeck = calculateBom(createProjectFromPreset('cyberdeck-65-rpi5'));
    expect(byKey(cyberdeck, 'sbc:rpi-5')?.requiredQty).toBe(1);
    expect(byKey(cyberdeck, 'sbc:microsd-64gb-a2')?.requiredQty).toBe(1);
    expect(byKey(cyberdeck, 'sbc:fan-30mm-5v')?.requiredQty).toBe(1);
    expect(byKey(cyberdeck, 'sbc:psu-usbc-pd-27w')?.requiredQty).toBe(1);
    expect(byKey(cyberdeck, 'conn:jst-sh-4pin')?.requiredQty).toBe(1);
    expect(byKey(cyberdeck, 'sbc:cable-jst-sh-usb')?.requiredQty).toBe(1);
    expect(byKey(cyberdeck, 'bat:liion-18650-3500')?.requiredQty).toBe(1);
    expect(byKey(cyberdeck, 'bat:18650-holder')?.requiredQty).toBe(1);
    expect(byKey(cyberdeck, 'module:ups-5v-3a-sbc')?.requiredQty).toBe(1);
    expect(byKey(cyberdeck, 'periph:azoteq-tps65')?.requiredQty).toBe(1);
    // 4 SBC mounts + 4 sbc-access-cover = 8 M2.5 screws
    expect(byKey(cyberdeck, 'hw:screw-m25-6mm')?.requiredQty).toBe(8);
    expect(byKey(cyberdeck, 'hw:insert-m25-brass')?.requiredQty).toBe(4);
    // 4 M3 fan screws
    expect(byKey(cyberdeck, 'hw:screw-m3-14mm')?.requiredQty).toBe(4);
  });
});

describe('@keyforge/bom-engine feature options, overrides, pricing, and edge cases', () => {
  it('computes exact spare margins for 0%, 10%, and 25% without applying spares to non-spare parts', () => {
    const project = createProjectFromPreset('ansi-60'); // 61 switches/diodes/sockets

    const bom0 = calculateBom(project, { spareMarginPercent: 0 });
    const bom10 = calculateBom(project, { spareMarginPercent: 10 });
    const bom25 = calculateBom(project, { spareMarginPercent: 25 });

    const diode0 = bom0.items.find((i) => i.partKey === 'diode:1n4148w-sod123');
    const diode10 = bom10.items.find((i) => i.partKey === 'diode:1n4148w-sod123');
    const diode25 = bom25.items.find((i) => i.partKey === 'diode:1n4148w-sod123');
    const mcu25 = bom25.items.find((i) => i.partKey === 'mcu:promicro-rp2040');

    expect(diode0?.spareQty).toBe(0);
    expect(diode0?.orderQty).toBe(61);
    expect(diode10?.spareQty).toBe(7); // ceil(61 * 0.1) = 7
    expect(diode10?.orderQty).toBe(68);
    expect(diode25?.spareQty).toBe(16); // ceil(61 * 0.25) = 16
    expect(diode25?.orderQty).toBe(77);
    expect(mcu25?.spareQty).toBe(0);
    expect(mcu25?.orderQty).toBe(1);
  });

  it('applies BomOverride edits, exclusions, and custom line items cleanly', () => {
    const base = createProjectFromPreset('macropad-3x3-encoder');
    const withOverrides = {
      ...base,
      bomOverrides: [
        {
          id: 'ov-1',
          partKey: 'switch:mx-mechanical',
          label: 'Gateron Oil King Linear',
          supplier: 'KEYGEM',
          sku: 'KG-OIL-KING',
          url: 'https://keygem.com/products/gateron-oil-king',
          quantity: 12,
          unitPrice: 0.65,
          currency: 'EUR' as const,
          excluded: false,
          notes: 'Pre-lubed linear batch',
        },
        {
          id: 'ov-2',
          partKey: 'keycaps:mx-pbt-kit',
          excluded: true,
          notes: 'Already owned spare caps',
        },
        {
          id: 'ov-3',
          partKey: 'custom:usb-coiled-cable',
          category: 'other' as const,
          label: 'Aviator Coiled USB-C Cable',
          supplier: 'KEYGEM',
          sku: 'KG-CABLE-COIL',
          quantity: 1,
          unitPrice: 35.0,
          currency: 'EUR' as const,
          excluded: false,
          notes: 'Custom desk match',
        },
      ],
    };

    const bom = calculateBom(withOverrides);
    const sw = bom.items.find((i) => i.partKey === 'switch:mx-mechanical');
    expect(sw?.name).toBe('Gateron Oil King Linear');
    expect(sw?.orderQty).toBe(12);
    expect(sw?.unitPriceEur).toBe(0.65);
    expect(sw?.lineTotalEur).toBe(7.8);
    expect(sw?.overridden).toBe(true);
    expect(sw?.custom).toBe(false);

    expect(bom.items.find((i) => i.partKey === 'keycaps:mx-pbt-kit')).toBeUndefined();
    const excl = bom.excludedItems.find((i) => i.partKey === 'keycaps:mx-pbt-kit');
    expect(excl?.excluded).toBe(true);
    expect(excl?.notes).toBe('Already owned spare caps');

    const custom = bom.items.find((i) => i.partKey === 'custom:usb-coiled-cable');
    expect(custom?.custom).toBe(true);
    expect(custom?.lineTotalEur).toBe(35.0);
  });

  it('handles Cirque 35mm + 12-pin FFC, BTU bearings, Pimoroni trackball, fan-40mm, and UPS primary mode', () => {
    const ergoCirque = createProjectFromPreset('ergo-65-trackpad');
    ergoCirque.hardware.peripherals.trackpad = { model: 'cirque-35', bus: 'spi' };
    const bomCirque = calculateBom(ergoCirque);
    expect(bomCirque.items.find((i) => i.partKey === 'periph:cirque-35')).toBeDefined();
    expect(bomCirque.items.find((i) => i.partKey === 'conn:ffc-12pin-05mm')).toBeDefined();
    expect(bomCirque.items.find((i) => i.partKey === 'cable:ffc-12pin-100mm')).toBeDefined();

    const tbBtu = createProjectFromPreset('pro-75-trackball');
    if (tbBtu.hardware.peripherals.trackball) {
      tbBtu.hardware.peripherals.trackball.bearingType = 'btu';
    }
    const bomBtu = calculateBom(tbBtu);
    expect(bomBtu.items.find((i) => i.partKey === 'periph:bearing-btu-veichu')?.requiredQty).toBe(
      3,
    );
    expect(bomBtu.items.find((i) => i.partKey === 'periph:bearing-ceramic-25mm')).toBeUndefined();

    const tbPim = createProjectFromPreset('pro-75-trackball');
    tbPim.hardware.peripherals.trackball = {
      model: 'pimoroni-i2c',
      bus: 'i2c',
      bearingType: 'none',
    };
    const bomPim = calculateBom(tbPim);
    expect(
      bomPim.items.find((i) => i.partKey === 'periph:pimoroni-trackball-i2c')?.requiredQty,
    ).toBe(1);
    expect(bomPim.items.find((i) => i.partKey === 'hw:screw-m25-6mm')?.requiredQty).toBe(4);

    const cyber = createProjectFromPreset('cyberdeck-65-rpi5');
    cyber.hardware.sbc.cooling = 'fan-40mm';
    cyber.hardware.sbc.externalUsbPassThrough = false;
    const bomCyber = calculateBom(cyber);
    expect(bomCyber.items.find((i) => i.partKey === 'sbc:fan-40mm-5v')?.requiredQty).toBe(1);
    expect(bomCyber.items.find((i) => i.partKey === 'hw:screw-m3-14mm')?.requiredQty).toBe(4);
    // Battery UPS is primary and externalUsbPassThrough is false -> omits external PSU
    expect(bomCyber.items.find((i) => i.partKey === 'sbc:psu-usbc-pd-27w')).toBeUndefined();

    // Passive heatsink on RPi 5 emits cooling warning
    cyber.hardware.sbc.cooling = 'passive-heatsink';
    const bomPassive = calculateBom(cyber);
    expect(bomPassive.warnings.some((w) => w.code === 'sbc-active-cooling-recommended')).toBe(true);
  });

  it('respects preferredSuppliers priority, price breaks, includeOptionalFab, and empty layouts', () => {
    const pro75 = createProjectFromPreset('pro-75-trackball');
    // 84 switches + 10% spare = 93 orderQty; diodes orderQty = 93 (triggers 50+ break at LCSC, or Mouser if preferred)
    const bomLcsc = calculateBom(pro75, {
      preferredSuppliers: ['lcsc', 'keygem'],
      currency: 'USD',
      includeShippingEstimate: false,
    });
    const diodeLcsc = bomLcsc.items.find((i) => i.partKey === 'diode:1n4148w-sod123');
    expect(diodeLcsc?.selectedSupplierId).toBe('lcsc');
    expect(diodeLcsc?.unitPriceUsd).toBe(0.012); // price break minQty: 50
    expect(bomLcsc.currency).toBe('USD');
    expect(bomLcsc.totals.estimatedShipping).toBe(0);

    const bomMouser = calculateBom(pro75, {
      preferredSuppliers: ['Mouser Electronics', '42.keebs'],
      includeOptionalFab: false,
    });
    const diodeMouser = bomMouser.items.find((i) => i.partKey === 'diode:1n4148w-sod123');
    expect(diodeMouser?.selectedSupplierId).toBe('mouser');
    expect(bomMouser.items.some((i) => i.category === 'pcb')).toBe(false);
    expect(bomMouser.items.some((i) => i.category === 'case')).toBe(false);

    // Empty layout graceful fallback
    const empty = createDefaultProject({ name: 'Empty Board' });
    const emptyBom = calculateBom(empty);
    expect(emptyBom.stats.switchCount).toBe(0);
    expect(emptyBom.warnings.some((w) => w.code === 'empty-layout')).toBe(true);
  });
});

describe('@keyforge/bom-engine exporters (CSV, JLCPCB, Markdown, JSON)', () => {
  it('exports valid RFC-4180 CSV, JLCPCB BOM/CPL parity, GFM Markdown, and JSON round-trip', () => {
    const project = createProjectFromPreset('wireless-65-knob-oled');
    project.bomOverrides.push({
      id: 'ov-excl',
      partKey: 'keycaps:mx-pbt-kit',
      excluded: true,
      notes: 'Custom keycaps owned',
    });

    const bom = calculateBom(project);

    // 1. CSV
    const csv = exportBomToCsv(bom);
    const csvLines = csv.trim().split('\n');
    expect(csvLines[0]).toContain('Part Key,Category,Name,MPN,LCSC');
    expect(csvLines).toHaveLength(bom.items.length + 1);
    expect(csv).toContain('C81598');
    expect(csv).toContain('C424093');

    // 2. JLCPCB BOM/CPL parity
    const jlcpcb = exportBomToJlcpcbFiles(project);
    const design = buildPcbDesign(project);
    expect(jlcpcb.bomCsv).toBe(generateJlcpcbBomCsv(design));
    expect(jlcpcb.cplCsv).toBe(generateJlcpcbCplCsv(design));

    // 3. Markdown
    const md = exportBomToMarkdown(bom);
    expect(md).toContain(`# Bill of Materials — ${bom.projectName}`);
    expect(md).toContain('## Cost Summary');
    expect(md).toContain('## Keycap Width Breakdown');
    expect(md).toContain('## Excluded Items');
    expect(md).toContain('keycaps:mx-pbt-kit');
    expect(md).toContain('](https://');

    // 4. JSON round-trip
    const json = exportBomToJson(bom);
    const parsed = JSON.parse(json) as typeof bom;
    expect(parsed.projectSlug).toBe(bom.projectSlug);
    expect(parsed.items).toHaveLength(bom.items.length);
    expect(parsed.totals.grandTotalEur).toBe(bom.totals.grandTotalEur);
  });
});
