// biome-ignore-all lint/suspicious/noTemplateCurlyInString: GitHub Actions & shell variable literals
export interface BuildPcbWorkflowOptions {
  projectSlug?: string;
  useFastroute?: boolean;
}

/**
 * Generates a ready-to-commit `.github/workflows/build-pcb.yml` template for user repositories
 * using the official `kicad/kicad:9.0` Docker image to run ERC, DRC, Gerbers + Drill ZIP,
 * JLCPCB BOM/CPL artifacts, and top/bottom SVG renders.
 */
export function generateBuildPcbWorkflowYaml(options: BuildPcbWorkflowOptions = {}): string {
  const slug = options.projectSlug?.trim() || 'keyboard';
  const useFastroute = Boolean(options.useFastroute);

  const lines: string[] = [
    'name: Build PCB Fabrication Artifacts',
    '',
    'on:',
    '  push:',
    '    branches:',
    '      - main',
    '  pull_request:',
    '  workflow_dispatch:',
    '',
    'jobs:',
    '  build-pcb:',
    '    name: KiCad 9 ERC, DRC & Production Exports',
    '    runs-on: ubuntu-latest',
    '    container:',
    '      image: kicad/kicad:9.0',
    '    env:',
    `      PROJECT_SLUG: ${slug}`,
    '    steps:',
    '      - name: Checkout repository',
    '        uses: actions/checkout@v4',
    '',
  ];

  if (useFastroute) {
    lines.push(
      '      - name: Optional fastroute autorouting',
      '        run: |',
      '          if command -v fastroute >/dev/null 2>&1 && [ -f "pcb/${PROJECT_SLUG}.dsn" ]; then',
      '            fastroute "pcb/${PROJECT_SLUG}.dsn" "pcb/${PROJECT_SLUG}.ses"',
      '          else',
      '            echo "fastroute not installed or DSN missing; continuing with committed PCB"',
      '          fi',
      '',
    );
  }

  lines.push(
    '      - name: Prepare output directories',
    '        run: mkdir -p build/reports build/gerbers build/renders',
    '',
    '      - name: Run KiCad 9 ERC',
    '        run: |',
    '          kicad-cli sch erc \\',
    '            --format json \\',
    '            --severity-error \\',
    '            --exit-code-violations \\',
    '            -o "build/reports/${PROJECT_SLUG}-erc.json" \\',
    '            "pcb/${PROJECT_SLUG}.kicad_sch"',
    '',
    '      - name: Run KiCad 9 DRC',
    '        run: |',
    '          kicad-cli pcb drc \\',
    '            --format json \\',
    '            --severity-error \\',
    '            --refill-zones \\',
    '            --exit-code-violations \\',
    '            -o "build/reports/${PROJECT_SLUG}-drc.json" \\',
    '            "pcb/${PROJECT_SLUG}.kicad_pcb"',
    '',
    '      - name: Export JLCPCB Gerbers & Drill',
    '        run: |',
    '          kicad-cli pcb export gerbers \\',
    '            -o build/gerbers/ \\',
    '            --layers "F.Cu,B.Cu,In1.Cu,In2.Cu,F.Paste,B.Paste,F.SilkS,B.SilkS,F.Mask,B.Mask,Edge.Cuts" \\',
    '            "pcb/${PROJECT_SLUG}.kicad_pcb"',
    '          kicad-cli pcb export drill \\',
    '            -o build/gerbers/ \\',
    '            --format excellon \\',
    '            --excellon-units mm \\',
    '            "pcb/${PROJECT_SLUG}.kicad_pcb"',
    '          (cd build/gerbers && zip -r "../${PROJECT_SLUG}-gerbers.zip" .)',
    '',
    '      - name: Export Pick-and-Place CPL & copy JLCPCB BOM',
    '        run: |',
    '          kicad-cli pcb export pos \\',
    '            --format csv \\',
    '            --units mm \\',
    '            --side both \\',
    '            -o "build/${PROJECT_SLUG}-cpl.csv" \\',
    '            "pcb/${PROJECT_SLUG}.kicad_pcb"',
    '          if [ -f "pcb/jlcpcb-bom.csv" ]; then cp "pcb/jlcpcb-bom.csv" "build/${PROJECT_SLUG}-bom.csv"; fi',
    '          if [ -f "pcb/jlcpcb-cpl.csv" ]; then cp "pcb/jlcpcb-cpl.csv" "build/${PROJECT_SLUG}-jlcpcb-cpl.csv"; fi',
    '',
    '      - name: Export Top & Bottom SVG Renders',
    '        run: |',
    '          kicad-cli pcb export svg \\',
    '            --layers "F.Cu,F.SilkS,Edge.Cuts" \\',
    '            --fit-page-to-board \\',
    '            -o "build/renders/${PROJECT_SLUG}-top.svg" \\',
    '            "pcb/${PROJECT_SLUG}.kicad_pcb"',
    '          kicad-cli pcb export svg \\',
    '            --layers "B.Cu,B.SilkS,Edge.Cuts" \\',
    '            --mirror \\',
    '            --fit-page-to-board \\',
    '            -o "build/renders/${PROJECT_SLUG}-bottom.svg" \\',
    '            "pcb/${PROJECT_SLUG}.kicad_pcb"',
    '',
    '      - name: Upload fabrication artifacts',
    '        uses: actions/upload-artifact@v4',
    '        with:',
    '          name: pcb-fabrication-${{ env.PROJECT_SLUG }}',
    '          path: build/',
    '',
  );

  return lines.join('\n');
}
