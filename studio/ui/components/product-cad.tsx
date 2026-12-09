// The plugin-built solid shown with three.js: published display meshes only, never a locally invented shape.
import { Ruler, ZoomIn, ZoomOut } from 'lucide-react';
import { WorkspaceIcon } from '@/kit/icon';
import { animate } from 'motion';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import studioLight from '@/assets/cad-studio-small.hdr?url';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { CadLayer, CadPrototype, ProductCad } from '@shared/cad';
import { cadSection } from './cad-section';
import { createCadMaterials } from './cad-materials';
import { disposeCadTextureSet, loadCadTextureSet, type CadTextureSet } from './cad-textures';

function unpack(text: string, kind: 'positions' | 'triangles') {
  const bytes = Uint8Array.from(atob(text), char => char.charCodeAt(0));
  if (!bytes.length || bytes.length % 4) throw new Error('CAD 显示网格缓冲区无效。');
  return kind === 'positions' ? new Float32Array(bytes.buffer) : new Uint32Array(bytes.buffer);
}
function meshGeometry(prototype: CadPrototype) {
  const positions = unpack(prototype.positions_f32, 'positions');
  const indices = unpack(prototype.triangles_u32, 'triangles');
  if (positions.length % 3 || indices.length % 3 || !positions.every(Number.isFinite) || !indices.every(index => index < positions.length / 3)) throw new Error('CAD 显示网格索引或坐标无效。');
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}
const MATERIAL_COLORS: Record<string, string> = { conductor: '#c7884b', conductor_screen: '#3b4651', insulation: '#eee8db', insulation_screen: '#3b4651', metallic_screen: '#b5784f', filler: '#d0d6d2', binder: '#9aaba7', bedding: '#7e929b', armour: '#8797a6', oversheath: '#243548' };

const VIEWS = { iso: '斜视', end: '端面 +Z', front: '正视 +Y', side: '侧视 +X' } as const;
type CadView = keyof typeof VIEWS;
const CAD_NUMBER = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 });
const mm = (metres?: number | null) => typeof metres === 'number' && Number.isFinite(metres) ? CAD_NUMBER.format(metres * 1000) : undefined;

function CadDimensions({ model, view, selected, isolated, single, cutaway }: {
  model: ProductCad['model']; view: CadView; selected: string; isolated?: string; single: boolean; cutaway: boolean;
}) {
  const layers = isolated ? model.layers.filter(layer => layer.entity === isolated)
    : selected ? model.layers.filter(layer => layer.role === selected) : [];
  const mode = isolated ? (single ? '单丝筛选' : '隔离层') : cutaway ? '阶梯剖切' : '完整模型';
  const diameter = mm(model.outer_diameter_m);
  const length = mm(model.length_m);
  const rows = [
    { label: '显示模式', value: mode },
    { label: '相机投影', value: `${VIEWS[view]} · ${view === 'iso' ? '透视' : '正交'}` },
    { label: '整缆外径', value: diameter === undefined ? '未提供' : `${diameter} mm` },
    { label: '名义截取长度', value: length === undefined ? '未提供' : `${length} mm` },
  ];
  return <Popover>
    <PopoverTrigger render={<Button variant="ghost" size="sm" />}><WorkspaceIcon name="tool/dimension" data-icon="inline-start" fallback={<Ruler data-icon="inline-start" />} />检查数据</PopoverTrigger>
    <PopoverContent align="end" side="top" className="max-h-80 w-72 overflow-y-auto gap-3 p-4" aria-label="模型检查数据">
      <h2 className="m-0 text-sm font-medium text-ink">模型检查数据</h2>
      <dl className="m-0 grid gap-2 text-xs tabular-nums">
        {rows.map(({ label, value }) => <div key={label} className="flex items-start justify-between gap-3"><dt className="text-ink-2">{label}</dt><dd className="m-0 text-right text-ink">{value}</dd></div>)}
      </dl>
      {layers.map(layer => {
        const start = mm(layer.inner_radius_m);
        const end = mm(layer.outer_radius_m);
        const wire = mm(layer.construction?.wire_diameter);
        const lay = mm(layer.construction?.lay_length);
        const material = model.material_sources?.find(source => source.id === layer.material)?.label;
        const facts = [
          ...(material ? [{ label: '材料', value: material }] : []),
          ...(start !== undefined && end !== undefined ? [{ label: '局部径向边界', value: `${start} – ${end} mm` }] : []),
          ...(typeof layer.solid_count === 'number' ? [{ label: '原层实体', value: String(layer.solid_count) }] : []),
          ...(wire !== undefined ? [{ label: '单丝直径', value: `${wire} mm` }] : []),
          ...(lay !== undefined ? [{ label: '绞距', value: `${lay} mm` }] : []),
        ];
        return <section key={layer.entity} className="grid gap-2 border-t border-line pt-3">
          <h3 className="m-0 text-xs font-medium text-ink">{layer.label ?? layer.role}</h3>
          {facts.length ? <dl className="m-0 grid gap-2 text-xs tabular-nums">
            {facts.map(({ label, value }) => <div key={label} className="flex items-start justify-between gap-3"><dt className="text-ink-2">{label}</dt><dd className="m-0 max-w-40 text-right text-ink">{value}</dd></div>)}
          </dl> : <p className="m-0 text-xs text-ink-2">本层未附带尺寸明细。</p>}
        </section>;
      })}
      <p className="m-0 border-t border-line pt-3 text-xs text-ink-2">来自 CAD 工件，不是屏幕量测。名义长度不是 STEP 装配包围盒长度；视图操作不修改 STEP。</p>
    </PopoverContent>
  </Popover>;
}

// Match the chosen CSS viewport at rest, not the device's entire 2× or 3× backing buffer
// during camera motion. A fixed budget also protects the software WebGL fallback.
const INTERACTION_END_MS = 160;
const EMPTY_ENTITIES: string[] = [];
const REST_PIXEL_BUDGET = 3_000_000;
const MOTION_PIXEL_BUDGET = 480_000;
function renderRatio(width: number, height: number, moving: boolean, software: boolean) {
  const dpr = window.devicePixelRatio || 1;
  const budget = moving ? (software ? MOTION_PIXEL_BUDGET / 2 : MOTION_PIXEL_BUDGET) : REST_PIXEL_BUDGET;
  const ratio = Math.min(dpr * (moving ? .85 : 1), moving ? 1 : 2, Math.sqrt(budget / (width * height)));
  return Math.max(.5, Math.floor(ratio * 20) / 20);
}

/** `background` is the colour the view is cleared to; without it the view is transparent and the surface behind it shows.
 *  `className` replaces the default frame (`cad-viewport`, a fixed-height box) when the caller sizes the view itself. */
export function CadViewport({ data, cutaway, selected, background, navigation = false,
  isolatedEntity, singleWire = false, detail = false, hiddenEntities = EMPTY_ENTITIES, className = 'cad-viewport' }: {
  data: Pick<ProductCad, 'model'> & { presentation_meshes?: Record<string, CadLayer['display_mesh']> }; cutaway: boolean; selected: string; background?: string; navigation?: boolean;
  isolatedEntity?: string; singleWire?: boolean; detail?: boolean; hiddenEntities?: string[]; className?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<CadView>('iso');
  const [surfaceStatus, setSurfaceStatus] = useState<'loading' | 'textured' | 'untextured' | 'fallback'>('loading');
  const setSurface = useRef<((enabled: boolean) => void) | null>(null);
  const [sectionStatus, setSectionStatus] = useState<'none' | 'ready' | 'partial' | 'unavailable'>('none');
  const currentView = useRef<CadView>('iso');
  const lightStep = useRef(0);
  const relight = useRef<(() => void) | null>(null);
  const zoom = useRef<((factor: number) => void) | null>(null);
  const fit = useRef<((view: CadView) => void) | null>(null);
  const display = useRef<((cut: boolean, role: string, entity: string | undefined, single: boolean, close: boolean, hidden: string[]) => void) | null>(null);
  useEffect(() => {
    if (!container.current) return;
    const element = container.current;
    let renderer: THREE.WebGLRenderer | undefined;
    let observer: ResizeObserver | undefined;
    let controls: OrbitControls | undefined;
    let transition: { stop: () => void } | undefined;
    let frame: number | undefined;
    let settle: number | undefined;
    let sectionTimer: number | undefined;
    let width = 0;
    let height = 0;
    let activeDrag = false;
    let moving = false;
    let transitionActive = false;
    const instances: THREE.InstancedMesh[] = [];
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];
    const surface = createCadMaterials();
    let surfaceMaps: CadTextureSet | undefined;
    let reflections: THREE.WebGLRenderTarget | undefined;
    let studioHdr: THREE.DataTexture | undefined;
    let disposed = false;
    try {
      setSectionStatus('none');
      if (data.model.schema !== 'cablesim.cad-model/1' || data.model.axis !== '+Z' || !data.model.layers.length) throw new Error('几何工件版本或坐标轴不受支持。');
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: background === undefined, powerPreference: 'high-performance' });
      const gl = renderer.getContext();
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      const software = debug ? /swiftshader|llvmpipe|software rasterizer/i.test(String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL))) : false;
      if (background === undefined) renderer.setClearColor(0, 0); else renderer.setClearColor(background);
      renderer.localClippingEnabled = true;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      if (navigation) { renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .86; }
      element.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      if (navigation) {
        const studio = new RoomEnvironment();
        const pmrem = new THREE.PMREMGenerator(renderer);
        try {
          reflections = pmrem.fromScene(studio, .035, .1, 40, { size: 64 });
          scene.environment = reflections.texture;
        } finally { studio.dispose(); pmrem.dispose(); }
      }
      // In inspection the HDR softboxes own the specular highlights; direct light only lifts shadow details.
      scene.add(new THREE.HemisphereLight('#ffffff', '#8a99ab', navigation ? .85 : 2.5));
      const light = new THREE.DirectionalLight('#ffffff', navigation ? 1.25 : 3); light.position.set(250, 250, 400); scene.add(light);
      if (navigation) {
        // Keep section faces readable in the inspection view without bleaching the cylindrical side highlights.
        const fill = new THREE.DirectionalLight(0xffffff, .42);
        fill.position.set(-240, -145, 300);
        scene.add(fill);
      }
      const object = new THREE.Group(); scene.add(object);
      const sectionFaces = new THREE.Group(); scene.add(sectionFaces);
      const visibleBounds = new THREE.Box3();
      const length = data.model.length_m * 1000;
      const renderedLayers: { entity: string; assembly: THREE.Group; bounds: THREE.Box3; batches: { mesh: THREE.InstancedMesh; count: number }[]; role: string; fraction: number; plane: THREE.Plane; material: THREE.MeshStandardMaterial; section?: THREE.MeshStandardMaterial }[] = [];
      const sectionJobs: { geometry: THREE.BufferGeometry; matrix: THREE.Matrix4; z: number; material: THREE.MeshStandardMaterial }[] = [];
      for (const layer of data.model.layers) {
        const mesh = data.presentation_meshes?.[layer.entity] ?? layer.display_mesh;
        if (mesh?.schema !== 'cablesim.display-mesh/1' || mesh.unit !== 'mm' || mesh.byte_order !== 'little') throw new Error('此层未提供可用的 OCCT 显示网格；未生成替代形状。');
        const fraction = layer.peel_fraction ?? 1;
        const plane = new THREE.Plane(new THREE.Vector3(0, 0, -1), length);
        const source = data.model.material_sources?.find(material => material.id === layer.material);
        const material = navigation ? surface.material(layer, plane, source?.label)
          : new THREE.MeshStandardMaterial({ color: MATERIAL_COLORS[layer.role] ?? '#8a9bb0', roughness: .65, clippingPlanes: [plane] });
        // Desktop-sized interactive CAD only: keep previews cheap and do not change the CAD artifact.
        const section = navigation && fraction > 0 && fraction < 1
          ? surface.material(layer, undefined, source?.label, 'cap') : undefined;
        const assembly = new THREE.Group();
        object.add(assembly);
        const batches: { mesh: THREE.InstancedMesh; count: number }[] = [];
        if (!navigation) materials.push(material);
        for (const prototype of mesh.prototypes) {
          const geometry = meshGeometry(prototype); geometries.push(geometry);
          const list = prototype.instances.map(transform => {
            if (transform.length !== 12 || !transform.every(Number.isFinite)) throw new Error('CAD 实例变换无效。');
            // Plugin transforms are a row-major 3x4 affine matrix in mm.
            return new THREE.Matrix4().set(transform[0], transform[1], transform[2], transform[3], transform[4], transform[5], transform[6], transform[7], transform[8], transform[9], transform[10], transform[11], 0, 0, 0, 1);
          });
          if (section) for (const matrix of list) sectionJobs.push({ geometry, matrix, z: length * fraction, material: section });
          if (list.length > 1 && list.every(matrix => matrix.determinant() > 0)) {
            const batch = new THREE.InstancedMesh(geometry, material, list.length);
            list.forEach((matrix, i) => batch.setMatrixAt(i, matrix));
            batch.instanceMatrix.needsUpdate = true;
            batch.computeBoundingSphere(); // retain full-assembly culling after one-strand inspection
            instances.push(batch);
            assembly.add(batch);
            batches.push({ mesh: batch, count: list.length });
          } else {
            for (const matrix of list) {
              const body = new THREE.Mesh(geometry, material);
              body.applyMatrix4(matrix);
              assembly.add(body);
            }
          }
        }
        const bounds = new THREE.Box3().setFromObject(assembly);
        visibleBounds.union(bounds);
        renderedLayers.push({ entity: layer.entity, assembly, bounds, batches, role: layer.role, fraction, plane, material, section });
      }
      const span = visibleBounds.getSize(new THREE.Vector3()).length();
      let focusBounds = visibleBounds;
      let focusEntity: string | undefined;
      let focusClose = false;
      let focusSingle = false;
      if (!Number.isFinite(span) || span <= 0) throw new Error('CAD 实体范围无效。');
      const perspective = new THREE.PerspectiveCamera(35, 1, span / 1000, span * 20);
      const orthographic = new THREE.OrthographicCamera(-1, 1, 1, -1, span / 1000, span * 20);
      let camera: THREE.PerspectiveCamera | THREE.OrthographicCamera = perspective;
      let orbit: OrbitControls<THREE.PerspectiveCamera | THREE.OrthographicCamera> | undefined;
      let previousCut: boolean | undefined;
      let sectionCursor = 0, ambiguous = 0;
      let drawnWidth = 0, drawnHeight = 0;
      const draw = () => {
        if (frame !== undefined || !width || !height) return;
        frame = requestAnimationFrame(() => {
          frame = undefined;
          if (!renderer) return;
          const ratio = renderRatio(width, height, moving || transitionActive, software);
          const nextWidth = Math.floor(width * ratio), nextHeight = Math.floor(height * ratio);
          if (drawnWidth !== nextWidth || drawnHeight !== nextHeight) {
            // One buffer resize, not setPixelRatio() followed by another setSize().
            renderer.setDrawingBufferSize(width, height, ratio);
            drawnWidth = nextWidth; drawnHeight = nextHeight;
          }
          if (navigation) {
            // Publish the clipping planes and their caps in the same frame, including while orbiting.
            // Until every cap is ready, keep the original closed assembly rather than showing hollow shells.
            const finished = sectionCursor === sectionJobs.length;
            const capped = Boolean(finished && !ambiguous && sectionFaces.children.length);
            const showCut = Boolean(previousCut && capped);
            for (const layer of renderedLayers) {
              layer.plane.constant = showCut && layer.fraction < 1 ? length * layer.fraction : length + span / 1000;
            }
            sectionFaces.visible = showCut;
            element.dataset.cadRenderPhase = !previousCut ? 'solid' : showCut ? 'cut' : finished ? 'fallback' : 'preparing';
          }
          renderer.render(scene, camera);
        });
      };
      if (navigation) {
        const setFinish = (status: typeof surfaceStatus) => {
          element.dataset.cadSurface = status;
          setSurfaceStatus(status);
        };
        setFinish('loading');
        setSurface.current = enabled => {
          if (!surfaceMaps || !Object.values(surfaceMaps).some(Boolean)) return;
          surface.setTextures(enabled ? surfaceMaps : {});
          setFinish(enabled ? 'textured' : 'untextured');
          draw();
        };
        void loadCadTextureSet(surface.textureKeys()).then(maps => {
          if (disposed) {
            disposeCadTextureSet(maps);
            return;
          }
          surfaceMaps = maps;
          element.dataset.cadTextureCount = String(new Set(Object.values(maps).filter(Boolean)).size);
          if (Object.values(maps).some(Boolean)) setSurface.current?.(true);
          else setFinish('fallback');
        }).catch(() => { if (!disposed) setFinish('fallback'); });
        relight.current = () => {
          lightStep.current = (lightStep.current + 1) % 4;
          scene.environmentRotation.y = Math.PI / 3 + lightStep.current * Math.PI / 2;
          draw();
        };
        new HDRLoader().load(studioLight, hdr => {
          if (disposed) { hdr.dispose(); return; }
          studioHdr = hdr;
          hdr.mapping = THREE.EquirectangularReflectionMapping;
          scene.environment = hdr;
          scene.environmentIntensity = .72;
          scene.environmentRotation.y = Math.PI / 3 + lightStep.current * Math.PI / 2;
          element.dataset.cadLighting = 'hdr-studio';
          draw();
        }, undefined, () => { if (!disposed) element.dataset.cadLighting = 'local-fallback'; });
      }
      const queueSection = () => {
        if (sectionTimer !== undefined || !previousCut || moving || transitionActive || sectionCursor >= sectionJobs.length) return;
        sectionTimer = window.setTimeout(() => {
          sectionTimer = undefined;
          if (!previousCut || moving || transitionActive) return;
          const deadline = performance.now() + 4;
          do {
            const job = sectionJobs[sectionCursor++];
            try {
              const cap = cadSection(job.geometry, job.matrix, job.z);
              if (cap.geometry) { geometries.push(cap.geometry); sectionFaces.add(new THREE.Mesh(cap.geometry, job.material)); }
              if (cap.open) ambiguous++;
            } catch { ambiguous++; }
          } while (sectionCursor < sectionJobs.length && performance.now() < deadline);
          if (sectionCursor === sectionJobs.length) {
            const result = ambiguous ? 'partial' : sectionFaces.children.length ? 'ready' : 'unavailable';
            element.dataset.cadSection = result;
            setSectionStatus(result);
            element.dataset.cadSectionFaces = String(sectionFaces.children.length);
            draw();
          } else queueSection();
        }, 20);
      };
      const settleMotion = () => {
        if (settle !== undefined) window.clearTimeout(settle);
        if (activeDrag) return;
        settle = window.setTimeout(() => {
          settle = undefined;
          moving = false;
          queueSection();
          draw();
        }, INTERACTION_END_MS);
      };
      const orbitChange = () => { moving = true; settleMotion(); draw(); };
      // A reversible display-only peel: animate the plugin's own offsets, never edit source meshes or the STEP.
      display.current = (cut, role, entity, single, close, hiddenEntities) => {
        const hidden = new Set(hiddenEntities);
        const matching = entity ? renderedLayers.find(layer => layer.entity === entity) : undefined;
        const inspect = matching?.entity;
        const strand = single ? matching?.batches.at(-1)?.mesh : undefined;
        const focusChanged = inspect !== focusEntity || close !== focusClose || Boolean(strand) !== focusSingle;
        focusEntity = inspect;
        focusClose = close;
        focusSingle = Boolean(strand);
        if (focusChanged) {
          focusBounds = (matching?.bounds ?? visibleBounds).clone();
          if (strand) {
            // Fit the displayed strand's own vertices, not the bounding box of the hidden concentric layers.
            const matrix = new THREE.Matrix4();
            strand.getMatrixAt(0, matrix);
            strand.geometry.computeBoundingBox();
            if (strand.geometry.boundingBox) focusBounds.copy(strand.geometry.boundingBox).applyMatrix4(matrix);
          }
          if (close) focusBounds.min.z = Math.max(focusBounds.min.z, focusBounds.max.z - Math.max(12, (focusBounds.max.z - focusBounds.min.z) * .35));
        }
        for (const layer of renderedLayers) {
          layer.assembly.visible = !hidden.has(layer.entity) && (!inspect || layer.entity === inspect);
          // Only reuse one existing instanced outer strand. Never generate lines or change STEP.
          const chosen = layer.entity === inspect ? strand : undefined;
          for (const child of layer.assembly.children) child.visible = !chosen || child === chosen;
          for (const batch of layer.batches) batch.mesh.count = batch.mesh === chosen ? 1 : batch.count;
          const muted = Boolean(hidden.has(layer.entity) || (!inspect && role && layer.role !== role));
          // The isolated wire has no neighbouring coplanar shell, so inspect both sides of its original tessellation.
          const side = layer.entity === inspect ? THREE.DoubleSide : THREE.FrontSide;
          if (layer.material.transparent !== muted || layer.material.side !== side) layer.material.needsUpdate = true;
          layer.material.side = side;
          layer.material.transparent = muted;
          layer.material.depthWrite = !muted;
          layer.material.opacity = muted ? .20 : 1;
          if (layer.section) layer.section.visible = !muted;
        }
        cut = cut && !inspect;
        if (focusChanged) fit.current?.(currentView.current);
        if (previousCut === cut) { draw(); return; }
        const snap = previousCut === undefined || matchMedia('(prefers-reduced-motion: reduce)').matches;
        previousCut = cut;
        transition?.stop();
        if (navigation) {
          transitionActive = false;
          if (!sectionJobs.length) setSectionStatus('unavailable');
          queueSection();
          draw();
          return;
        }
        transitionActive = !snap;
        const from = renderedLayers.map(layer => layer.plane.constant);
        const update = (t: number) => {
          renderedLayers.forEach((layer, i) => {
            const end = cut && layer.fraction < 1 ? length * layer.fraction : length + span / 1000;
            layer.plane.constant = THREE.MathUtils.lerp(from[i], end, t);
          });
          draw();
        };
        if (snap) { update(1); queueSection(); }
        else transition = animate(0, 1, {
          duration: 0.22, ease: 'easeOut', onUpdate: update,
          onComplete: () => { transitionActive = false; queueSection(); draw(); },
        });
      };
      const resize = (requested?: CadView) => {
        if (!renderer) return;
        const nextWidth = element.clientWidth, nextHeight = element.clientHeight;
        if (!nextWidth || !nextHeight || (!requested && orbit && width === nextWidth && height === nextHeight)) return;
        width = nextWidth; height = nextHeight;
        renderer.domElement.style.width = `${width}px`;
        renderer.domElement.style.height = `${height}px`;
        const aspect = width / height;
        const bounds = focusBounds;
        const centre = bounds.getCenter(new THREE.Vector3());
        const preset = requested ?? (!orbit ? currentView.current : undefined);
        // Inspection sees more of the genuine layer end faces. A single helical strand instead gets more lateral view for pitch.
        const oblique = navigation ? (focusSingle ? new THREE.Vector3(1.08, .61, .83) : new THREE.Vector3(.91, .61, 1.24))
          : new THREE.Vector3(1.16, .82, .92);
        const direction = preset === 'end' ? new THREE.Vector3(0, 0, 1) : preset === 'front' ? new THREE.Vector3(0, 1, 0)
          : preset === 'side' ? new THREE.Vector3(1, 0, 0) : preset === 'iso' ? oblique.normalize()
            : camera.position.clone().sub(orbit?.target ?? centre).normalize();
        if (preset) {
          camera = preset === 'iso' ? perspective : orthographic;
          camera.up.set(0, preset === 'front' || preset === 'side' ? 0 : 1, preset === 'front' || preset === 'side' ? 1 : 0);
        }
        const right = new THREE.Vector3().crossVectors(camera.up, direction).normalize();
        const up = new THREE.Vector3().crossVectors(direction, right).normalize();
        const vertical = Math.tan(THREE.MathUtils.degToRad(perspective.fov / 2));
        let distance = 0, extent = 0;
        for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
          const corner = new THREE.Vector3(x, y, z).sub(centre);
          const halfHeight = Math.max(Math.abs(corner.dot(right)) / aspect, Math.abs(corner.dot(up)));
          distance = Math.max(distance, corner.dot(direction) + halfHeight / vertical);
          extent = Math.max(extent, halfHeight);
        }
        if (camera === perspective) {
          perspective.aspect = aspect;
          camera.position.copy(centre).addScaledVector(direction, Math.max(distance * 1.08, span / 100));
        } else {
          const half = Math.max(extent * 1.16, span / 1000);
          Object.assign(orthographic, { left: -half * aspect, right: half * aspect, top: half, bottom: -half, zoom: 1 });
          camera.position.copy(centre).addScaledVector(direction, span * 2);
        }
        if (preset) {
          orbit?.dispose();
          orbit = new OrbitControls(camera, renderer.domElement);
          controls = orbit;
          orbit.enableDamping = false;
          orbit.enableRotate = preset === 'iso';
          activeDrag = false; moving = false;
          orbit.addEventListener('start', () => { activeDrag = true; });
          orbit.addEventListener('end', () => { activeDrag = false; if (moving) settleMotion(); });
        }
        if (!orbit) return;
        orbit.target.copy(centre);
        camera.updateProjectionMatrix();
        // Fitting/resetting is not user camera motion.
        orbit.removeEventListener('change', orbitChange);
        orbit.update();
        orbit.addEventListener('change', orbitChange);
        draw();
      };
      zoom.current = factor => {
        if (!orbit) return;
        if (camera instanceof THREE.OrthographicCamera) {
          camera.zoom = THREE.MathUtils.clamp(camera.zoom * factor, .25, 24);
          camera.updateProjectionMatrix();
        } else {
          const offset = camera.position.clone().sub(orbit.target);
          const distance = THREE.MathUtils.clamp(offset.length() / factor, span / 100, span * 12);
          camera.position.copy(orbit.target).add(offset.setLength(distance));
        }
        orbit.update();
        draw();
      };
      fit.current = resize;
      observer = new ResizeObserver(() => resize()); observer.observe(element); resize(); setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    return () => {
      disposed = true;
      transition?.stop();
      if (frame !== undefined) cancelAnimationFrame(frame);
      if (settle !== undefined) window.clearTimeout(settle);
      if (sectionTimer !== undefined) window.clearTimeout(sectionTimer);
      delete element.dataset.cadSection; delete element.dataset.cadSectionFaces; delete element.dataset.cadRenderPhase; delete element.dataset.cadLighting; delete element.dataset.cadSurface; delete element.dataset.cadTextureCount;
      fit.current = null; zoom.current = null; display.current = null; relight.current = null; setSurface.current = null;
      observer?.disconnect(); controls?.dispose();
      instances.forEach(item => item.dispose());
      geometries.forEach(item => item.dispose()); materials.forEach(item => item.dispose());
      surface.dispose();
      if (surfaceMaps) disposeCadTextureSet(surfaceMaps);
      studioHdr?.dispose(); reflections?.dispose();
      renderer?.dispose(); renderer?.domElement.remove();
    };
  }, [data, background, navigation]);
  useEffect(() => { display.current?.(cutaway, selected, isolatedEntity, singleWire, detail, hiddenEntities); }, [data, background, navigation, cutaway, selected, isolatedEntity, singleWire, detail, hiddenEntities]);
  const setPreset = (next: CadView) => {
    currentView.current = next;
    setView(next);
    fit.current?.(next);
  };
  return <>
    <div className={className} ref={container} role="img" aria-label="CadQuery 生成的电缆 CAD 实体" data-cad-display={isolatedEntity ? (singleWire ? 'single-wire' : 'isolated') : cutaway ? 'peel' : 'solid'} data-cad-entity={isolatedEntity} />
    {navigation && !error && <div aria-label="三维检查工具" role="group" className="absolute inset-x-3 bottom-3 ml-auto flex w-fit max-w-full flex-wrap items-center justify-end gap-1 rounded-lg border border-line bg-surface p-1 shadow-menu" data-cad-view={view}>
      <ToggleGroup value={[view]} onValueChange={next => { if (next[0] && Object.hasOwn(VIEWS, next[0])) setPreset(next[0] as CadView); }} aria-label="三维相机方向">
        {Object.entries(VIEWS).map(([value, label]) => <ToggleGroupItem key={value} value={value}>{label}</ToggleGroupItem>)}
      </ToggleGroup>
      <Separator orientation="vertical" className="mx-1 hidden h-5 sm:block" />
      <div className="flex items-center">
        <Tooltip><TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="缩小模型" onClick={() => zoom.current?.(1 / 1.2)} />}><WorkspaceIcon name="tool/zoom-out" fallback={<ZoomOut />} /></TooltipTrigger>
          <TooltipContent>缩小模型</TooltipContent></Tooltip>
        <Tooltip><TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="放大模型" onClick={() => zoom.current?.(1.2)} />}><WorkspaceIcon name="tool/zoom-in" fallback={<ZoomIn />} /></TooltipTrigger>
          <TooltipContent>放大模型</TooltipContent></Tooltip>
        <Button variant="ghost" size="sm" onClick={() => setPreset(view)}>复位视角</Button>
      </div>
      <Button variant="ghost" size="sm" onClick={() => relight.current?.()} title="只旋转摄影棚光照，不移动模型">旋转灯光</Button>
      <Button variant="ghost" size="sm" aria-pressed={surfaceStatus === 'textured'} disabled={surfaceStatus === 'loading' || surfaceStatus === 'fallback'}
        onClick={() => setSurface.current?.(surfaceStatus !== 'textured')}
        title={surfaceStatus === 'loading' ? '正在读取本机贴图。' : surfaceStatus === 'fallback' ? '未读到本机贴图，当前显示基础材质。' : '只改变表面质感，不改变几何与 STEP。'}>表面贴图</Button>
      <CadDimensions model={data.model} view={view} selected={selected} isolated={isolatedEntity} single={singleWire} cutaway={cutaway && sectionStatus === 'ready'} />
      {!isolatedEntity && cutaway && <span className="px-2 text-xs text-ink-2" title={sectionStatus === 'ready'
        ? '封面从显示网格闭环生成；下载 STEP 不受影响。' : '未完成封面的剖切不会显示；下载 STEP 不受影响。'}>
        {sectionStatus === 'ready' ? '网格剖切封面' : sectionStatus === 'none' ? '正在准备剖切 · 先显示完整实体' : '无法完整封面 · 保留完整实体'}
      </span>}
    </div>}
    {error && <p role="alert" className="absolute inset-x-3 top-3 z-10 m-0 rounded-nav bg-error-fill px-3 py-2 text-sm text-error">三维显示不可用：{error}仍可下载原始 STEP 文件。</p>}
  </>;
}

export function download(text: string, filename: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const link = document.createElement('a'); link.href = url; link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

