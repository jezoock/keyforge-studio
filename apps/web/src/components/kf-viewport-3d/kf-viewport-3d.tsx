import type { CaseInternalMockup, CaseModelResult, CasePartArtifact } from '@keyforge/case-engine';
import type { KeyboardProject } from '@keyforge/core-model';
import {
  Component,
  Event,
  type EventEmitter,
  Host,
  h,
  Method,
  Prop,
  State,
  Watch,
} from '@stencil/core';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  buildCasePartBufferGeometry,
  buildTaperedKeycapGeometry,
  type CameraPresetId,
  computeCameraPreset,
  computeExplodedOffsetMm,
  computeKeycap3DPlacements,
  computeSectionCutSpec,
  disposeObject3D,
  type ExplodableLayerId,
  getCaseMaterialPreset,
  getPcbMaskHex,
  getPlateMaterialPreset,
  type PrintBedSizeMm,
  resolveDeckFrameFromMockups,
  type SectionCutAxis,
  type ViewportMockupVisibility,
} from './viewport-3d-helpers';

interface ExplodableNode {
  object: THREE.Object3D;
  layerId: ExplodableLayerId;
  basePosition: THREE.Vector3;
  fallbackOffset: readonly [number, number, number];
}

interface PartVisualEntry {
  partId: string;
  mesh: THREE.Mesh;
  material: THREE.MeshPhysicalMaterial;
  edges?: THREE.LineSegments;
}

@Component({
  tag: 'kf-viewport-3d',
  styleUrl: 'kf-viewport-3d.scss',
  shadow: false,
})
export class KfViewport3d {
  @Prop() caseModel: CaseModelResult | null = null;
  @Prop() project?: KeyboardProject;
  @Prop() theme: 'dark' | 'light' = 'dark';
  @Prop() explodeFactor = 0;
  @Prop() sectionAxis: SectionCutAxis = 'off';
  @Prop() sectionOffsetPct = 0;
  @Prop() sectionFlip = false;
  @Prop() showSectionPlane = true;
  @Prop() showEdges = true;
  @Prop() showKeycaps = true;
  @Prop() showPlateAndFoam = true;
  @Prop() showPcb = true;
  @Prop() showBattery = true;
  @Prop() showSbc = true;
  @Prop() showPointers = true;
  @Prop() showPrintBed = true;
  @Prop() bedSizeMm: PrintBedSizeMm = 220;
  @Prop() hiddenPartIds: readonly string[] = [];
  @Prop() selectedPartId: string | null = null;

  @Event() partSelect!: EventEmitter<string | null>;
  @Event() partHover!: EventEmitter<string | null>;

  @State() private webglUnavailable = false;
  @State() private webglMessage = '';

  private containerEl?: HTMLDivElement;
  private renderer?: THREE.WebGLRenderer;
  private scene?: THREE.Scene;
  private camera?: THREE.PerspectiveCamera;
  private controls?: OrbitControls;
  private pmremGenerator?: THREE.PMREMGenerator;
  private envRenderTarget?: THREE.WebGLRenderTarget;
  private hemiLight?: THREE.HemisphereLight;
  private keyLight?: THREE.DirectionalLight;
  private rimLight?: THREE.DirectionalLight;
  private gridHelper?: THREE.GridHelper;
  private shadowFloor?: THREE.Mesh;

  private cadGroup = new THREE.Group();
  private partsGroup = new THREE.Group();
  private mockupsGroup = new THREE.Group();
  private printBedGroup = new THREE.Group();
  private sectionGuideMesh?: THREE.Mesh;

  private partEntries = new Map<string, PartVisualEntry>();
  private explodableNodes: ExplodableNode[] = [];
  private clippableMaterials = new Set<THREE.Material>();
  private pointerTargets: THREE.Mesh[] = [];
  private mockupLayerGroups = new Map<string, THREE.Object3D[]>();

  private resizeObserver?: ResizeObserver;
  private rafId?: number;
  private lastFrameTime = 0;
  private currentExplode = 0;
  private activePreset: CameraPresetId = 'iso';
  private hasFittedOnce = false;
  private hoveredPartId: string | null = null;

  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private pointerDownPos: { x: number; y: number } | null = null;
  private contextLostHandler?: (event: globalThis.Event) => void;

  @Watch('caseModel')
  protected onCaseModelChange(): void {
    this.rebuildModel();
  }

  @Watch('project')
  protected onProjectChange(): void {
    this.updateCaseMaterials();
    this.rebuildMockupsOnly();
  }

  @Watch('theme')
  protected onThemeChange(): void {
    this.applyTheme();
  }

  @Watch('explodeFactor')
  protected onExplodeChange(): void {
    this.applySectionCut();
  }

  @Watch('sectionAxis')
  @Watch('sectionOffsetPct')
  @Watch('sectionFlip')
  @Watch('showSectionPlane')
  protected onSectionChange(): void {
    this.applySectionCut();
  }

  @Watch('showEdges')
  @Watch('showKeycaps')
  @Watch('showPlateAndFoam')
  @Watch('showPcb')
  @Watch('showBattery')
  @Watch('showSbc')
  @Watch('showPointers')
  @Watch('hiddenPartIds')
  @Watch('selectedPartId')
  protected onVisibilityOrSelectionChange(): void {
    this.applyVisibilityAndSelection();
  }

  @Watch('showPrintBed')
  @Watch('bedSizeMm')
  protected onPrintBedChange(): void {
    this.rebuildPrintBed();
  }

  @Method()
  async setCameraView(preset: CameraPresetId): Promise<void> {
    this.activePreset = preset;
    this.positionCameraForPreset(preset);
  }

  @Method()
  async fitCameraToModel(): Promise<void> {
    this.positionCameraForPreset(this.activePreset);
  }

  componentDidLoad(): void {
    this.initScene();
  }

  disconnectedCallback(): void {
    this.cleanup();
  }

  private getVisibilityState(): ViewportMockupVisibility {
    return {
      keycaps: this.showKeycaps,
      plateAndFoam: this.showPlateAndFoam,
      pcb: this.showPcb,
      battery: this.showBattery,
      sbc: this.showSbc,
      pointers: this.showPointers,
      edges: this.showEdges,
      printBed: this.showPrintBed,
    };
  }

  private initScene(): void {
    const container = this.containerEl;
    if (!container) {
      return;
    }

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 240);

    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.92;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.localClippingEnabled = true;

      this.contextLostHandler = (ev) => {
        ev.preventDefault();
        this.webglUnavailable = true;
        this.webglMessage = 'WebGL context was lost. Reload or rebuild to restore 3D preview.';
      };
      renderer.domElement.addEventListener('webglcontextlost', this.contextLostHandler, false);
      renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
      renderer.domElement.addEventListener('pointermove', this.handlePointerMove);
      renderer.domElement.addEventListener('pointerup', this.handlePointerUp);
      renderer.domElement.addEventListener('pointerleave', this.handlePointerLeave);

      container.appendChild(renderer.domElement);
      this.renderer = renderer;
    } catch (error) {
      this.webglUnavailable = true;
      this.webglMessage =
        error instanceof Error
          ? `3D WebGL preview is unavailable in this environment (${error.message}).`
          : '3D WebGL preview is unavailable in this environment.';
      return;
    }

    const scene = new THREE.Scene();
    this.scene = scene;

    // Studio IBL environment without any external HDR network fetch.
    if (this.renderer) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const roomEnv = new RoomEnvironment();
      this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = this.envRenderTarget.texture;
      scene.environmentIntensity = 0.42;
      roomEnv.dispose();
      this.pmremGenerator = pmrem;
    }

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.5, 4000);
    camera.position.set(280, 260, 310);
    this.camera = camera;

    if (this.renderer) {
      const controls = new OrbitControls(camera, this.renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.maxDistance = 1800;
      controls.minDistance = 40;
      controls.target.set(0, 12, 0);
      controls.update();
      this.controls = controls;
    }

    // Studio lighting rig with high key-to-fill contrast so sculpted chamfers pop
    const hemi = new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, 0.42);
    scene.add(hemi);
    this.hemiLight = hemi;

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.18);
    keyLight.position.set(220, 380, 260);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 20;
    keyLight.shadow.camera.far = 1400;
    const shadowBound = 280;
    keyLight.shadow.camera.left = -shadowBound;
    keyLight.shadow.camera.right = shadowBound;
    keyLight.shadow.camera.top = shadowBound;
    keyLight.shadow.camera.bottom = -shadowBound;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);
    this.keyLight = keyLight;

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.28);
    fillLight.position.set(-260, 140, 180);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xbae6fd, 0.36);
    rimLight.position.set(-140, 220, -320);
    scene.add(rimLight);
    this.rimLight = rimLight;

    // Ground shadow catcher on Y = 0
    const floorGeom = new THREE.PlaneGeometry(1600, 1600);
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.28 });
    const shadowFloor = new THREE.Mesh(floorGeom, floorMat);
    shadowFloor.rotation.x = -Math.PI / 2;
    shadowFloor.position.y = -0.05;
    shadowFloor.receiveShadow = true;
    scene.add(shadowFloor);
    this.shadowFloor = shadowFloor;

    // Root CAD group maps Z-up CAD coords (+X right, +Y rear, +Z up) to Three.js Y-up.
    this.cadGroup.rotation.x = -Math.PI / 2;
    this.cadGroup.add(this.partsGroup);
    this.cadGroup.add(this.mockupsGroup);
    scene.add(this.cadGroup);
    scene.add(this.printBedGroup);

    // Translucent cyan section-cut guide plane
    const guideGeom = new THREE.PlaneGeometry(1, 1);
    const guideMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const guideBorderGeom = new THREE.EdgesGeometry(guideGeom);
    const guideBorderMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.82,
    });
    const guideMesh = new THREE.Mesh(guideGeom, guideMat);
    guideMesh.add(new THREE.LineSegments(guideBorderGeom, guideBorderMat));
    guideMesh.visible = false;
    scene.add(guideMesh);
    this.sectionGuideMesh = guideMesh;

    this.currentExplode = Math.min(1, Math.max(0, this.explodeFactor));
    this.applyTheme();
    this.rebuildModel();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.lastFrameTime = performance.now();
    this.startAnimationLoop();
  }

  private applyTheme(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }

    const isDark = this.theme === 'dark';
    scene.background = new THREE.Color(isDark ? 0x0b0f17 : 0xeef2f7);

    if (this.hemiLight) {
      this.hemiLight.color.setHex(isDark ? 0xdbeafe : 0xf8fafc);
      this.hemiLight.groundColor.setHex(isDark ? 0x0f172a : 0x64748b);
      this.hemiLight.intensity = isDark ? 0.38 : 0.46;
    }
    if (this.keyLight) {
      this.keyLight.intensity = isDark ? 1.18 : 1.05;
    }
    if (this.rimLight) {
      this.rimLight.intensity = isDark ? 0.42 : 0.28;
    }
    if (this.scene) {
      this.scene.environmentIntensity = isDark ? 0.42 : 0.34;
    }
    if (this.shadowFloor) {
      const mat = this.shadowFloor.material as THREE.ShadowMaterial;
      mat.opacity = isDark ? 0.34 : 0.16;
    }

    if (this.gridHelper) {
      scene.remove(this.gridHelper);
      disposeObject3D(this.gridHelper);
      this.gridHelper = undefined;
    }

    const grid = new THREE.GridHelper(
      760,
      38,
      isDark ? 0x26334a : 0x94a3b8,
      isDark ? 0x172033 : 0xcbd5e1,
    );
    grid.position.y = 0;
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    for (const gm of gridMats) {
      gm.transparent = true;
      gm.opacity = isDark ? 0.55 : 0.45;
    }
    scene.add(grid);
    this.gridHelper = grid;

    const edgeColor = isDark ? 0x94a3b8 : 0x334155;
    for (const entry of this.partEntries.values()) {
      if (entry.edges) {
        const edgeMat = entry.edges.material as THREE.LineBasicMaterial;
        edgeMat.color.setHex(edgeColor);
      }
    }
  }

  private clearPartsAndMockups(): void {
    disposeObject3D(this.partsGroup);
    disposeObject3D(this.mockupsGroup);
    this.partsGroup.clear();
    this.mockupsGroup.clear();
    this.partEntries.clear();
    this.explodableNodes = [];
    this.clippableMaterials.clear();
    this.pointerTargets = [];
    this.mockupLayerGroups.clear();
  }

  private clearMockupsOnly(): void {
    disposeObject3D(this.mockupsGroup);
    this.mockupsGroup.clear();
    this.explodableNodes = this.explodableNodes.filter((n) =>
      this.partsGroup.children.includes(n.object),
    );
    this.mockupLayerGroups.clear();
    const keepMats = new Set<THREE.Material>();
    for (const entry of this.partEntries.values()) {
      keepMats.add(entry.material);
      if (entry.edges) {
        keepMats.add(entry.edges.material as THREE.Material);
      }
    }
    this.clippableMaterials = keepMats;
  }

  private rebuildModel(): void {
    if (!this.scene) {
      return;
    }

    this.clearPartsAndMockups();
    const model = this.caseModel;
    if (!model) {
      this.rebuildPrintBed();
      this.applySectionCut();
      return;
    }

    const materialPreset = this.resolveActiveCaseMaterialPreset(model);
    const edgeColor = this.theme === 'dark' ? 0x94a3b8 : 0x334155;

    for (const part of model.parts) {
      this.addCadPart(part, materialPreset, edgeColor);
    }

    this.buildMockups(model);
    this.rebuildPrintBed();
    this.applyExplodePositions(this.currentExplode);
    this.applyVisibilityAndSelection();
    this.applySectionCut();

    if (!this.hasFittedOnce) {
      this.hasFittedOnce = true;
      this.positionCameraForPreset(this.activePreset);
    }
  }

  private rebuildMockupsOnly(): void {
    const model = this.caseModel;
    if (!this.scene || !model) {
      return;
    }
    this.clearMockupsOnly();
    this.buildMockups(model);
    this.applyExplodePositions(this.currentExplode);
    this.applyVisibilityAndSelection();
    this.applySectionCut();
  }

  private resolveActiveCaseMaterialPreset(model: CaseModelResult) {
    const material = this.project?.case.material ?? 'pla';
    const fallbackColor = model.parts.find((p) => p.role === 'shell-bottom')?.colorHex ?? '#24292e';
    const colorHex = this.project?.case.colorHex ?? fallbackColor;
    return getCaseMaterialPreset(material, colorHex);
  }

  private addCadPart(
    part: CasePartArtifact,
    basePreset: ReturnType<typeof getCaseMaterialPreset>,
    edgeColor: number,
  ): void {
    const geom = buildCasePartBufferGeometry(part.mesh);
    const isCoverOrRetainer =
      part.id === 'sbc-access-cover' ||
      part.id === 'spacer-frame' ||
      part.id === 'trackball-cup' ||
      part.id === 'trackball-ring';

    const color = isCoverOrRetainer ? part.colorHex : basePreset.colorHex;
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(color),
      roughness: isCoverOrRetainer ? 0.44 : basePreset.roughness,
      metalness: isCoverOrRetainer ? 0.14 : basePreset.metalness,
      clearcoat: isCoverOrRetainer ? 0.12 : basePreset.clearcoat,
      clearcoatRoughness: isCoverOrRetainer ? 0.4 : basePreset.clearcoatRoughness,
      transparent: isCoverOrRetainer ? false : basePreset.transparent,
      opacity: isCoverOrRetainer ? 1 : basePreset.opacity,
      side: THREE.FrontSide,
    });
    this.clippableMaterials.add(mat);

    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = !mat.transparent;
    mesh.receiveShadow = true;
    mesh.name = part.id;
    mesh.userData = { partId: part.id };

    const group = new THREE.Group();
    group.name = `part-group-${part.id}`;
    group.add(mesh);

    let edges: THREE.LineSegments | undefined;
    if (part.mesh.edgeLines.length >= 6) {
      const edgeGeom = new THREE.BufferGeometry();
      edgeGeom.setAttribute('position', new THREE.BufferAttribute(part.mesh.edgeLines.slice(), 3));
      const edgeMat = new THREE.LineBasicMaterial({
        color: edgeColor,
        transparent: true,
        opacity: isCoverOrRetainer ? 0.42 : 0.34,
      });
      this.clippableMaterials.add(edgeMat);
      edges = new THREE.LineSegments(edgeGeom, edgeMat);
      edges.renderOrder = 2;
      group.add(edges);
    }

    this.partsGroup.add(group);
    this.pointerTargets.push(mesh);
    this.partEntries.set(
      part.id,
      edges
        ? { partId: part.id, mesh, material: mat, edges }
        : { partId: part.id, mesh, material: mat },
    );
    this.explodableNodes.push({
      object: group,
      layerId: part.id,
      basePosition: new THREE.Vector3(0, 0, 0),
      fallbackOffset: part.explodedOffsetMm,
    });
  }

  private updateCaseMaterials(): void {
    const model = this.caseModel;
    if (!model) {
      return;
    }
    const preset = this.resolveActiveCaseMaterialPreset(model);
    for (const part of model.parts) {
      const entry = this.partEntries.get(part.id);
      if (!entry) {
        continue;
      }
      const isSecondary =
        part.id === 'sbc-access-cover' ||
        part.id === 'spacer-frame' ||
        part.id === 'trackball-cup' ||
        part.id === 'trackball-ring';
      if (isSecondary) {
        continue;
      }
      entry.material.color.set(preset.colorHex);
      entry.material.roughness = preset.roughness;
      entry.material.metalness = preset.metalness;
      entry.material.clearcoat = preset.clearcoat;
      entry.material.clearcoatRoughness = preset.clearcoatRoughness;
      entry.material.transparent = preset.transparent;
      entry.material.opacity = preset.opacity;
      entry.mesh.castShadow = !preset.transparent;
      entry.material.needsUpdate = true;
    }
    this.applyVisibilityAndSelection();
  }

  private registerMockupObject(
    category: string,
    obj: THREE.Object3D,
    layerId: ExplodableLayerId,
  ): void {
    this.mockupsGroup.add(obj);
    const list = this.mockupLayerGroups.get(category) ?? [];
    list.push(obj);
    this.mockupLayerGroups.set(category, list);
    this.explodableNodes.push({
      object: obj,
      layerId,
      basePosition: obj.position.clone(),
      fallbackOffset: [0, 0, 0],
    });
  }

  private registerClippable(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      const withMat = child as { material?: THREE.Material | THREE.Material[] };
      if (!withMat.material) {
        return;
      }
      const mats = Array.isArray(withMat.material) ? withMat.material : [withMat.material];
      for (const m of mats) {
        this.clippableMaterials.add(m);
      }
    });
  }

  private buildMockups(model: CaseModelResult): void {
    const project = this.project;

    for (const mockup of model.internalMockups) {
      this.buildSingleMockup(mockup, project);
    }

    if (!project) {
      return;
    }

    const deckFrame = resolveDeckFrameFromMockups(project, model.internalMockups);
    const tiltRad = (deckFrame.typingAngleDeg * Math.PI) / 180;

    // Synthetic Poron acoustic plate foam nestled between PCB and Switch Plate
    const foamThickness = Math.max(1.2, Math.min(3.5, deckFrame.switchToPcbGapMm - 1.2));
    const foamGroup = new THREE.Group();
    foamGroup.position.set(
      0,
      deckFrame.deckCenterY,
      deckFrame.deckPlateBottomZ - deckFrame.switchToPcbGapMm * 0.5,
    );
    foamGroup.rotation.x = tiltRad;
    const foamMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.94,
      metalness: 0.02,
      transparent: true,
      opacity: 0.88,
    });
    const foamMesh = new THREE.Mesh(
      new THREE.BoxGeometry(
        Math.max(20, deckFrame.plateWidthMm - 4),
        Math.max(20, deckFrame.plateDepthMm - 4),
        foamThickness,
      ),
      foamMat,
    );
    foamMesh.receiveShadow = true;
    foamGroup.add(foamMesh);
    this.registerClippable(foamGroup);
    this.registerMockupObject('plateAndFoam', foamGroup, 'plate-foam');

    // Switches & KLE-colored 3D sculpted keycaps aligned onto the tilted deck
    const placements = computeKeycap3DPlacements(project, deckFrame);
    if (placements.length === 0) {
      return;
    }

    const switchesGroup = new THREE.Group();
    switchesGroup.position.set(0, deckFrame.deckCenterY, deckFrame.deckPlateTopZ);
    switchesGroup.rotation.x = tiltRad;

    const keycapsGroup = new THREE.Group();
    keycapsGroup.position.set(0, deckFrame.deckCenterY, deckFrame.deckPlateTopZ);
    keycapsGroup.rotation.x = tiltRad;

    const isChoc = project.hardware.switchType.startsWith('choc');
    const housingGeom = new THREE.BoxGeometry(
      isChoc ? 13.8 : 13.9,
      isChoc ? 13.8 : 13.9,
      isChoc ? 3.0 : 5.6,
    );
    const stemGeom = new THREE.BoxGeometry(
      isChoc ? 6.2 : 4.1,
      isChoc ? 3.0 : 4.1,
      isChoc ? 2.6 : 3.8,
    );
    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.65,
      metalness: 0.08,
    });
    const stemMat = new THREE.MeshStandardMaterial({
      color: isChoc ? 0xf97316 : 0x38bdf8,
      roughness: 0.45,
      metalness: 0.05,
    });
    const keycapMats = new Map<string, THREE.MeshPhysicalMaterial>();
    const capEdgeMat = new THREE.LineBasicMaterial({
      color: 0x334155,
      transparent: true,
      opacity: 0.24,
    });
    const keycapBaseZ = isChoc ? 2.2 : 5.2;

    for (const kp of placements) {
      const swNode = new THREE.Group();
      swNode.position.set(kp.deckX, kp.deckY, isChoc ? 1.5 : 2.8);
      swNode.rotation.z = kp.rotationZRad;

      const housing = new THREE.Mesh(housingGeom, housingMat);
      housing.castShadow = true;
      swNode.add(housing);

      const stem = new THREE.Mesh(stemGeom, stemMat);
      stem.position.z = isChoc ? 2.2 : 4.2;
      swNode.add(stem);
      switchesGroup.add(swNode);

      let kcMat = keycapMats.get(kp.colorHex);
      if (!kcMat) {
        kcMat = new THREE.MeshPhysicalMaterial({
          color: new THREE.Color(kp.colorHex),
          roughness: 0.56,
          metalness: 0.02,
          clearcoat: 0.06,
          clearcoatRoughness: 0.48,
        });
        keycapMats.set(kp.colorHex, kcMat);
      }

      const capGeom = buildTaperedKeycapGeometry(kp.widthMm, kp.depthMm, kp.heightMm, kp.isChoc);
      const capMesh = new THREE.Mesh(capGeom, kcMat);
      capMesh.position.set(kp.deckX, kp.deckY, keycapBaseZ);
      capMesh.rotation.z = kp.rotationZRad;
      capMesh.castShadow = true;
      capMesh.receiveShadow = true;
      capMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(capGeom, 25), capEdgeMat));
      keycapsGroup.add(capMesh);

      if (kp.secondary) {
        const secGeom = buildTaperedKeycapGeometry(
          kp.secondary.widthMm,
          kp.secondary.depthMm,
          kp.heightMm,
          kp.isChoc,
        );
        const secMesh = new THREE.Mesh(secGeom, kcMat);
        secMesh.position.set(kp.secondary.offsetX, kp.secondary.offsetY, 0);
        secMesh.castShadow = true;
        secMesh.receiveShadow = true;
        secMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(secGeom, 25), capEdgeMat));
        capMesh.add(secMesh);
      }
    }

    this.registerClippable(switchesGroup);
    this.registerClippable(keycapsGroup);
    this.registerMockupObject('keycaps', switchesGroup, 'switches');
    this.registerMockupObject('keycaps', keycapsGroup, 'keycaps');
  }

  private buildSingleMockup(mockup: CaseInternalMockup, project?: KeyboardProject): void {
    const group = new THREE.Group();
    group.name = mockup.id;
    group.position.set(mockup.centerMm[0], mockup.centerMm[1], mockup.centerMm[2]);
    group.rotation.order = 'XYZ';
    group.rotation.x = (mockup.tiltAngleDeg * Math.PI) / 180;
    if (mockup.rotationZDeg) {
      group.rotation.z = (-mockup.rotationZDeg * Math.PI) / 180;
    }

    const [sx, sy, sz] = mockup.sizeMm;
    let category = 'pointers';
    let layerId: ExplodableLayerId = 'plate';

    if (mockup.kind === 'pcb') {
      category = 'pcb';
      layerId = 'pcb';
      const maskHex = project ? getPcbMaskHex(project.pcb.solderMaskColor) : mockup.colorHex;
      const pcbMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(maskHex),
        roughness: 0.42,
        metalness: 0.14,
        clearcoat: 0.25,
        clearcoatRoughness: 0.3,
      });
      const board = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), pcbMat);
      board.castShadow = true;
      board.receiveShadow = true;
      group.add(board);

      // Subtle MCU block + metallic USB-C port detail
      const mcuMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        roughness: 0.4,
        metalness: 0.2,
      });
      const mcu = new THREE.Mesh(new THREE.BoxGeometry(18, 33, 2.2), mcuMat);
      const usbOffsetX =
        project?.pcb.controllerPlacement === 'top-left'
          ? -sx * 0.32
          : project?.pcb.controllerPlacement === 'top-right'
            ? sx * 0.32
            : 0;
      mcu.position.set(usbOffsetX, sy * 0.5 - 18, sz * 0.5 + 1.1);
      group.add(mcu);

      const usbMat = new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        roughness: 0.22,
        metalness: 0.9,
      });
      const usb = new THREE.Mesh(new THREE.BoxGeometry(9.0, 6.8, 3.2), usbMat);
      usb.position.set(usbOffsetX, sy * 0.5 - 1.5, sz * 0.5 + 1.6);
      group.add(usb);
    } else if (mockup.kind === 'plate') {
      category = 'plateAndFoam';
      layerId = 'plate';
      const preset = project
        ? getPlateMaterialPreset(project.plate.material)
        : getPlateMaterialPreset('fr4');
      const plateMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(preset.colorHex),
        roughness: preset.roughness,
        metalness: preset.metalness,
        clearcoat: preset.clearcoat,
        clearcoatRoughness: preset.clearcoatRoughness,
        transparent: preset.transparent,
        opacity: preset.opacity,
      });
      const plateMesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), plateMat);
      plateMesh.castShadow = !preset.transparent;
      plateMesh.receiveShadow = true;
      group.add(plateMesh);
    } else if (mockup.kind === 'battery') {
      category = 'battery';
      layerId = 'battery';
      if (mockup.shape === 'cylinder') {
        const radius = mockup.radiusMm ?? sz * 0.5;
        const cellMat = new THREE.MeshStandardMaterial({
          color: 0x0284c7,
          roughness: 0.32,
          metalness: 0.6,
        });
        const cell = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, sx, 24), cellMat);
        cell.rotation.z = Math.PI / 2;
        cell.castShadow = true;
        group.add(cell);

        const capMat = new THREE.MeshStandardMaterial({
          color: 0xe2e8f0,
          roughness: 0.2,
          metalness: 0.92,
        });
        const capA = new THREE.Mesh(
          new THREE.CylinderGeometry(radius * 0.88, radius * 0.88, 1.2, 20),
          capMat,
        );
        capA.rotation.z = Math.PI / 2;
        capA.position.x = sx * 0.5 + 0.3;
        group.add(capA);
      } else {
        // Metallic LiPo pouch + yellow Kapton tape protection tab
        const pouchMat = new THREE.MeshStandardMaterial({
          color: 0x94a3b8,
          roughness: 0.28,
          metalness: 0.84,
        });
        const pouch = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), pouchMat);
        pouch.castShadow = true;
        group.add(pouch);

        const kaptonMat = new THREE.MeshStandardMaterial({
          color: 0xeab308,
          roughness: 0.35,
          metalness: 0.15,
          transparent: true,
          opacity: 0.92,
        });
        const tape = new THREE.Mesh(
          new THREE.BoxGeometry(Math.min(14, sx * 0.22), sy + 0.3, sz + 0.3),
          kaptonMat,
        );
        tape.position.x = -sx * 0.5 + Math.min(7, sx * 0.11);
        group.add(tape);
      }
    } else if (mockup.kind === 'sbc') {
      category = 'sbc';
      layerId = 'sbc';
      const sbcMat = new THREE.MeshStandardMaterial({
        color: 0x15803d,
        roughness: 0.45,
        metalness: 0.12,
      });
      const board = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), sbcMat);
      board.castShadow = true;
      group.add(board);

      const ioMat = new THREE.MeshStandardMaterial({
        color: 0xcbd5e1,
        roughness: 0.24,
        metalness: 0.88,
      });
      const ioBlock = new THREE.Mesh(new THREE.BoxGeometry(Math.min(16, sx * 0.28), 14, 11), ioMat);
      ioBlock.position.set(sx * 0.28, sy * 0.5 - 7, sz * 0.5 + 5.5);
      group.add(ioBlock);

      const ioBlock2 = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(14, sx * 0.24), 14, 11),
        ioMat,
      );
      ioBlock2.position.set(-sx * 0.1, sy * 0.5 - 7, sz * 0.5 + 5.5);
      group.add(ioBlock2);
    } else if (mockup.kind === 'sbc-cooling') {
      category = 'sbc';
      layerId = 'sbc-cooling';
      const metalMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        roughness: 0.36,
        metalness: 0.72,
      });
      if (mockup.shape === 'cylinder') {
        const radius = mockup.radiusMm ?? sx * 0.5;
        const shroud = new THREE.Mesh(new THREE.BoxGeometry(radius * 2, radius * 2, sz), metalMat);
        shroud.castShadow = true;
        group.add(shroud);

        const hub = new THREE.Mesh(
          new THREE.CylinderGeometry(radius * 0.82, radius * 0.82, sz + 0.6, 24),
          new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5, metalness: 0.2 }),
        );
        hub.rotation.x = Math.PI / 2;
        group.add(hub);

        const rotor = new THREE.Mesh(
          new THREE.CylinderGeometry(radius * 0.32, radius * 0.32, sz + 1.0, 16),
          new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.35, metalness: 0.4 }),
        );
        rotor.rotation.x = Math.PI / 2;
        group.add(rotor);
      } else {
        // Finned black anodized heatsink
        const base = new THREE.Mesh(
          new THREE.BoxGeometry(sx, sy, Math.max(1.4, sz * 0.35)),
          metalMat,
        );
        base.position.z = -sz * 0.3;
        group.add(base);
        const finCount = 7;
        const finSpacing = sx / finCount;
        for (let i = 0; i < finCount; i += 1) {
          const fin = new THREE.Mesh(new THREE.BoxGeometry(1.4, sy, sz * 0.75), metalMat);
          fin.position.set(-sx * 0.5 + finSpacing * (i + 0.5), 0, sz * 0.1);
          group.add(fin);
        }
      }
    } else if (mockup.kind === 'trackpad') {
      category = 'pointers';
      layerId = 'trackpad';
      const tpMat = new THREE.MeshPhysicalMaterial({
        color: 0x111827,
        roughness: 0.68,
        metalness: 0.08,
        clearcoat: 0.06,
      });
      if (mockup.shape === 'cylinder') {
        const radius = mockup.radiusMm ?? sx * 0.5;
        const disk = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, sz, 36), tpMat);
        disk.rotation.x = Math.PI / 2;
        disk.castShadow = true;
        group.add(disk);
      } else {
        const pad = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), tpMat);
        pad.castShadow = true;
        group.add(pad);
      }
    } else if (mockup.kind === 'trackball') {
      category = 'pointers';
      layerId = 'trackball';
      const radius = mockup.radiusMm ?? sx * 0.5;
      const ballMat = new THREE.MeshPhysicalMaterial({
        color: 0xdc2626,
        roughness: 0.08,
        metalness: 0.18,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
      });
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(radius, 36, 28), ballMat);
      sphere.castShadow = true;
      sphere.receiveShadow = true;
      group.add(sphere);
    } else if (mockup.kind === 'display') {
      category = 'pointers';
      layerId = 'display';
      const bezelMat = new THREE.MeshStandardMaterial({
        color: 0x090d16,
        roughness: 0.25,
        metalness: 0.35,
      });
      const bezel = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), bezelMat);
      bezel.castShadow = true;
      group.add(bezel);

      const screenMat = new THREE.MeshStandardMaterial({
        color: 0x082f49,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.72,
        roughness: 0.14,
        metalness: 0.1,
      });
      const screen = new THREE.Mesh(new THREE.BoxGeometry(sx * 0.78, sy * 0.72, 0.4), screenMat);
      screen.position.z = sz * 0.5 + 0.18;
      group.add(screen);
    } else if (mockup.kind === 'encoder') {
      category = 'pointers';
      layerId = 'encoder';
      const radius = mockup.radiusMm ?? 7;
      const knobMat = new THREE.MeshStandardMaterial({
        color: 0x64748b,
        roughness: 0.28,
        metalness: 0.88,
      });
      const knob = new THREE.Mesh(
        new THREE.CylinderGeometry(radius, radius * 1.04, sz, 18),
        knobMat,
      );
      knob.rotation.x = Math.PI / 2;
      knob.castShadow = true;
      group.add(knob);

      const indicatorMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.35,
        roughness: 0.3,
      });
      const indicator = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, radius * 0.65, 0.5),
        indicatorMat,
      );
      indicator.position.set(0, radius * 0.32, sz * 0.5 + 0.2);
      group.add(indicator);
    }

    this.registerClippable(group);
    this.registerMockupObject(category, group, layerId);
  }

  private rebuildPrintBed(): void {
    disposeObject3D(this.printBedGroup);
    this.printBedGroup.clear();

    if (!this.showPrintBed) {
      return;
    }

    const size = this.bedSizeMm;
    const half = size * 0.5;
    const y = 0.08;

    const fits = this.computeCurrentBedFits();
    const borderColor = fits ? 0x22c55e : 0xf59e0b;

    const borderPoints = [
      new THREE.Vector3(-half, y, -half),
      new THREE.Vector3(half, y, -half),
      new THREE.Vector3(half, y, half),
      new THREE.Vector3(-half, y, half),
      new THREE.Vector3(-half, y, -half),
    ];
    const borderGeom = new THREE.BufferGeometry().setFromPoints(borderPoints);
    const borderMat = new THREE.LineBasicMaterial({
      color: borderColor,
      transparent: true,
      opacity: 0.92,
    });
    this.printBedGroup.add(new THREE.Line(borderGeom, borderMat));

    const fillGeom = new THREE.PlaneGeometry(size, size);
    const fillMat = new THREE.MeshBasicMaterial({
      color: borderColor,
      transparent: true,
      opacity: this.theme === 'dark' ? 0.05 : 0.07,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const fillMesh = new THREE.Mesh(fillGeom, fillMat);
    fillMesh.rotation.x = -Math.PI / 2;
    fillMesh.position.y = y - 0.01;
    this.printBedGroup.add(fillMesh);
  }

  private computeCurrentBedFits(): boolean {
    const model = this.caseModel;
    if (!model) {
      return true;
    }
    if (this.bedSizeMm === 220) {
      return model.printBed.fits220;
    }
    if (this.bedSizeMm === 256) {
      return model.printBed.fits256;
    }
    return model.printBed.fits300;
  }

  private applyExplodePositions(factor: number): void {
    for (const node of this.explodableNodes) {
      const [ox, oy, oz] = computeExplodedOffsetMm(node.layerId, factor, node.fallbackOffset);
      node.object.position.set(
        node.basePosition.x + ox,
        node.basePosition.y + oy,
        node.basePosition.z + oz,
      );
    }
  }

  private applyVisibilityAndSelection(): void {
    const hiddenSet = new Set(this.hiddenPartIds);
    const vis = this.getVisibilityState();

    for (const [partId, entry] of this.partEntries.entries()) {
      const isVisible = !hiddenSet.has(partId);
      const group = entry.mesh.parent;
      if (group) {
        group.visible = isVisible;
      }
      if (entry.edges) {
        entry.edges.visible = isVisible && vis.edges;
      }

      const isSelected = partId === this.selectedPartId;
      const isHovered = partId === this.hoveredPartId;
      if (isSelected) {
        entry.material.emissive.setHex(0x0ea5e9);
        entry.material.emissiveIntensity = 0.24;
      } else if (isHovered) {
        entry.material.emissive.setHex(0x38bdf8);
        entry.material.emissiveIntensity = 0.12;
      } else {
        entry.material.emissive.setHex(0x000000);
        entry.material.emissiveIntensity = 0;
      }
    }

    const categoryFlags: Record<string, boolean> = {
      keycaps: vis.keycaps,
      plateAndFoam: vis.plateAndFoam,
      pcb: vis.pcb,
      battery: vis.battery,
      sbc: vis.sbc,
      pointers: vis.pointers,
    };

    for (const [category, objects] of this.mockupLayerGroups.entries()) {
      const flag = categoryFlags[category] ?? true;
      for (const obj of objects) {
        obj.visible = flag;
      }
    }
  }

  private applySectionCut(): void {
    const model = this.caseModel;
    const guide = this.sectionGuideMesh;

    if (!model || this.sectionAxis === 'off') {
      for (const mat of this.clippableMaterials) {
        if (mat.clippingPlanes && mat.clippingPlanes.length > 0) {
          mat.clippingPlanes = [];
          if (
            mat instanceof THREE.MeshStandardMaterial ||
            mat instanceof THREE.MeshPhysicalMaterial
          ) {
            mat.side = THREE.FrontSide;
          }
          mat.needsUpdate = true;
        }
      }
      if (guide) {
        guide.visible = false;
      }
      return;
    }

    const expandedBounds = {
      ...model.outerBounds,
      maxZ: model.outerBounds.maxZ + this.currentExplode * 120,
      minZ: model.outerBounds.minZ - this.currentExplode * 48,
      heightMm: model.outerBounds.heightMm + this.currentExplode * 168,
    };
    const spec = computeSectionCutSpec(
      expandedBounds,
      this.sectionAxis,
      this.sectionOffsetPct,
      this.sectionFlip,
    );
    if (!spec) {
      return;
    }

    for (const mat of this.clippableMaterials) {
      mat.clippingPlanes = [spec.plane];
      if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
        mat.side = THREE.DoubleSide;
      }
      mat.needsUpdate = true;
    }

    if (guide) {
      guide.visible = this.showSectionPlane;
      guide.position.set(
        spec.guidePositionWorld[0],
        spec.guidePositionWorld[1],
        spec.guidePositionWorld[2],
      );
      guide.rotation.set(
        spec.guideRotationEuler[0],
        spec.guideRotationEuler[1],
        spec.guideRotationEuler[2],
      );
      guide.scale.set(spec.guideSize[0], spec.guideSize[1], 1);
    }
  }

  private positionCameraForPreset(preset: CameraPresetId): void {
    const camera = this.camera;
    const controls = this.controls;
    if (!camera || !controls) {
      return;
    }

    const bounds = this.caseModel?.outerBounds;
    const centerCadX = bounds ? (bounds.minX + bounds.maxX) * 0.5 : 0;
    const centerCadY = bounds ? (bounds.minY + bounds.maxY) * 0.5 : 0;
    const centerCadZ = bounds ? (bounds.minZ + bounds.maxZ) * 0.5 : 16;

    const width = bounds ? Math.max(80, bounds.widthMm) : 320;
    const depth = bounds ? Math.max(80, bounds.depthMm) : 130;
    const height = bounds ? Math.max(25, bounds.heightMm) : 32;
    const radius = Math.hypot(width, depth, height) * 0.5;

    const explodeLiftY = this.explodeFactor * 52;
    const worldCenter: [number, number, number] = [
      centerCadX,
      centerCadZ + explodeLiftY,
      -centerCadY,
    ];
    const presetTarget = computeCameraPreset(preset, worldCenter, radius, camera.fov);
    camera.position.set(
      presetTarget.position[0],
      presetTarget.position[1],
      presetTarget.position[2],
    );
    controls.target.set(presetTarget.target[0], presetTarget.target[1], presetTarget.target[2]);
    controls.update();
  }

  private handleResize(): void {
    const container = this.containerEl;
    const renderer = this.renderer;
    const camera = this.camera;
    if (!container || !renderer || !camera) {
      return;
    }
    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  }

  private updatePointerNdc(event: PointerEvent): boolean {
    const dom = this.renderer?.domElement;
    if (!dom) {
      return false;
    }
    const rect = dom.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    return true;
  }

  private pickPartAtEvent(event: PointerEvent): string | null {
    const camera = this.camera;
    if (!camera || this.pointerTargets.length === 0 || !this.updatePointerNdc(event)) {
      return null;
    }
    this.raycaster.setFromCamera(this.pointerNdc, camera);
    const visibleTargets = this.pointerTargets.filter((mesh) => mesh.parent?.visible !== false);
    const hits = this.raycaster.intersectObjects(visibleTargets, false);
    const first = hits[0];
    if (!first) {
      return null;
    }
    const partId = first.object.userData?.partId;
    return typeof partId === 'string' ? partId : null;
  }

  private handlePointerDown = (event: PointerEvent): void => {
    this.pointerDownPos = { x: event.clientX, y: event.clientY };
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (event.buttons !== 0) {
      return;
    }
    const picked = this.pickPartAtEvent(event);
    if (picked !== this.hoveredPartId) {
      this.hoveredPartId = picked;
      this.applyVisibilityAndSelection();
      this.partHover.emit(picked);
    }
  };

  private handlePointerUp = (event: PointerEvent): void => {
    const start = this.pointerDownPos;
    this.pointerDownPos = null;
    if (!start || event.button !== 0) {
      return;
    }
    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (moved < 5) {
      const picked = this.pickPartAtEvent(event);
      this.partSelect.emit(picked);
    }
  };

  private handlePointerLeave = (): void => {
    if (this.hoveredPartId !== null) {
      this.hoveredPartId = null;
      this.applyVisibilityAndSelection();
      this.partHover.emit(null);
    }
  };

  private startAnimationLoop(): void {
    const tick = (now: number): void => {
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
      this.lastFrameTime = now;

      const targetExplode = Number.isFinite(this.explodeFactor)
        ? Math.min(1, Math.max(0, this.explodeFactor))
        : 0;
      const diff = targetExplode - this.currentExplode;
      if (Math.abs(diff) > 0.001) {
        this.currentExplode += diff * Math.min(1, dt * 11);
        this.applyExplodePositions(this.currentExplode);
        if (this.sectionAxis !== 'off') {
          this.applySectionCut();
        }
      } else if (diff !== 0) {
        this.currentExplode = targetExplode;
        this.applyExplodePositions(this.currentExplode);
        if (this.sectionAxis !== 'off') {
          this.applySectionCut();
        }
      }

      this.controls?.update();
      if (this.renderer && this.scene && this.camera) {
        this.renderer.render(this.scene, this.camera);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private cleanup(): void {
    if (this.rafId !== undefined) {
      cancelAnimationFrame(this.rafId);
      this.rafId = undefined;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;

    this.clearPartsAndMockups();
    disposeObject3D(this.printBedGroup);
    this.printBedGroup.clear();

    if (this.sectionGuideMesh) {
      disposeObject3D(this.sectionGuideMesh);
      this.scene?.remove(this.sectionGuideMesh);
      this.sectionGuideMesh = undefined;
    }
    if (this.gridHelper) {
      disposeObject3D(this.gridHelper);
      this.scene?.remove(this.gridHelper);
      this.gridHelper = undefined;
    }
    if (this.shadowFloor) {
      disposeObject3D(this.shadowFloor);
      this.scene?.remove(this.shadowFloor);
      this.shadowFloor = undefined;
    }

    this.envRenderTarget?.dispose();
    this.envRenderTarget = undefined;
    this.pmremGenerator?.dispose();
    this.pmremGenerator = undefined;
    this.controls?.dispose();
    this.controls = undefined;

    const renderer = this.renderer;
    if (renderer) {
      const dom = renderer.domElement;
      if (this.contextLostHandler) {
        dom.removeEventListener('webglcontextlost', this.contextLostHandler);
      }
      dom.removeEventListener('pointerdown', this.handlePointerDown);
      dom.removeEventListener('pointermove', this.handlePointerMove);
      dom.removeEventListener('pointerup', this.handlePointerUp);
      dom.removeEventListener('pointerleave', this.handlePointerLeave);
      renderer.dispose();
      dom.remove();
      this.renderer = undefined;
    }
    this.scene = undefined;
    this.camera = undefined;
  }

  render() {
    return (
      <Host class="kf-viewport-3d">
        {this.webglUnavailable ? (
          <div class="kf-viewport-3d__fallback" role="alert">
            <strong>3D Viewport Unavailable</strong>
            <p>{this.webglMessage}</p>
          </div>
        ) : (
          <div
            class="kf-viewport-3d__canvas-host"
            ref={(el) => {
              this.containerEl = el;
            }}
          />
        )}
      </Host>
    );
  }
}
