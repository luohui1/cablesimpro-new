// Surface finishes are illustrative. The OCCT positions, dimensions and STEP never change.
import { Color, DataTexture, MeshPhysicalMaterial, SRGBColorSpace, type Plane, type Texture, Vector3 } from 'three';
import type { CadLayer } from '@shared/cad';
import { cadTextureKeys, type CadTextureKey, type CadTextureSet } from './cad-textures';

type Identity = Pick<CadLayer, 'role' | 'material'>;
type Finish = {
  srgb: [number, number, number]; metal: number; rough: number;
  texture: CadTextureKey; scale: [number, number, number]; bump: number; variation: number; brushing?: number;
};

const copper: Finish = { texture: 'copper', srgb: [.97, .77, .65], metal: 1, rough: .21, scale: [36, 33, 2.5], bump: .0022, variation: .045, brushing: .48 };
const aluminium: Finish = { texture: 'aluminium', srgb: [.92, .93, .94], metal: .99, rough: .26, scale: [33, 32, 2.8], bump: .0019, variation: .050, brushing: .49 };
const lead: Finish = { texture: 'lead', srgb: [.62, .64, .67], metal: .82, rough: .47, scale: [18, 18, 5], bump: .0009, variation: .025 };
const steel: Finish = { texture: 'steel', srgb: [.69, .71, .73], metal: .99, rough: .29, scale: [24, 24, 3], bump: .0025, variation: .058, brushing: .4 };
const neutralMetal: Finish = { texture: 'metal', srgb: [.71, .73, .76], metal: .98, rough: .30, scale: [20, 18, 4], bump: .0023, variation: .050, brushing: .35 };
const xlpe: Finish = { texture: 'xlpe', srgb: [.88, .85, .79], metal: 0, rough: .39, scale: [15, 18, 10], bump: .0034, variation: .08 };
const pe: Finish = { texture: 'pe', srgb: [.19, .2, .21], metal: 0, rough: .48, scale: [12, 17, 9], bump: .0013, variation: .043 };
const pvc: Finish = { texture: 'pvc', srgb: [.15, .16, .18], metal: 0, rough: .58, scale: [12, 15, 13], bump: .0016, variation: .045 };
const semicon: Finish = { texture: 'semicon', srgb: [.19, .19, .195], metal: 0, rough: .64, scale: [16, 16, 15], bump: .004, variation: .08 };
const packing: Finish = { texture: 'packing', srgb: [.72, .71, .66], metal: 0, rough: .67, scale: [12, 12, 14], bump: .006, variation: .105 };

const binder: Finish = { ...packing, texture: 'binder', rough: .54, bump: .0032 };

function finishFor(layer: Identity, label?: string): Finish {
  const name = [layer.material, label].filter(Boolean).join(' ').toLowerCase();
  if (/copper|铜|(?:^|[^a-z])cu(?:$|[^a-z])/.test(name)) return copper;
  if (/alumin|铝|(?:^|[^a-z])al(?:$|[^a-z])/.test(name)) return aluminium;
  if (/steel|钢|galv/.test(name)) return steel;
  if (/lead|铅|(?:^|[^a-z])pb(?:$|[^a-z])/.test(name)) return lead;
  if (/xlpe|cross.linked|交联聚乙烯/.test(name)) return xlpe;
  if (/pvc|聚氯乙烯/.test(name)) return pvc;
  if (/semicon|半导电|(?:^|[^a-z])semi(?:$|[^a-z])/.test(name)) return semicon;
  if (/polyethylene|聚乙烯|(?:^|[^a-z])(?:pe|hdpe|ldpe|mdpe)(?:$|[^a-z])/.test(name)) return pe;
  if (layer.role === 'insulation') return xlpe; // Generic off-white insulating finish, not a material assertion.
  if (layer.role === 'conductor_screen' || layer.role === 'insulation_screen') return semicon;
  if (layer.role === 'conductor' || layer.role === 'metallic_screen' || layer.role === 'metallic_sheath' || layer.role === 'armour') return neutralMetal;
  if (layer.role === 'binder') return binder;
  if (layer.role === 'oversheath' || layer.role === 'bedding') return pvc;
  return packing;
}

const surfaceFunctions = /* glsl */`
  varying vec3 vCadSurfaceMm;
  uniform vec3 cadGrainScale;
  uniform float cadGrainBump;
  uniform float cadGrainVariation;

  // Keep each microfinish band below the screen sampling limit independently.
  // Compute slope analytically so no derivative ever samples a footprint-dependent value.
  void cadSurfaceGrain(vec3 q, out float height, out vec2 slope){
    vec3 bands = vec3(dot(q, vec3(.83, .71, .24)),
                      dot(q, vec3(.57, -.68, .89)),
                      dot(q, vec3(.49, .31, -1.03)));
    vec3 modDepth = vec3(.32, .26, .28);
    vec3 phase = bands + modDepth * sin(bands.zxy * .41);
    vec3 dx = dFdx(bands);
    vec3 dy = dFdy(bands);
    vec3 modulation = modDepth * .41 * cos(bands.zxy * .41);
    dx += modulation * dx.zxy;
    dy += modulation * dy.zxy;
    vec3 footprint = abs(dx) + abs(dy);
    vec3 weight = vec3(.5, .29, .21) * (1.0 - smoothstep(vec3(.65), vec3(2.4), footprint));
    height = dot(weight, sin(phase));
    vec3 derivative = weight * cos(phase);
    slope = vec2(dot(derivative, dx), dot(derivative, dy));
  }

  // Surface gradient in view space; does not read or alter the OCCT tessellation.
  vec3 cadPerturbNormal(vec3 position, vec3 n, vec2 slope, float strength, float side){
    vec3 x = dFdx(position);
    vec3 y = dFdy(position);
    vec3 r1 = cross(y, n);
    vec3 r2 = cross(n, x);
    float det = dot(x, r1) * side;
    vec3 gradient = slope.x * r1 + slope.y * r2;
    return normalize(max(abs(det), 1e-8) * n - sign(det) * gradient * strength);
  }
`;

const textureFunctions = /* glsl */`
  uniform float cadTexEnabled;
  uniform sampler2D cadFinishMap;
  uniform vec3 cadTileMm;
  uniform float cadNormalWeight;
  uniform float cadRoughWeight;
  uniform float cadRoughCenter;
  uniform float cadCap;

  vec2 normalSlope(vec2 packedXY){
    vec2 xy = packedXY * 2.0 - 1.0;
    // Packed RGB data is linear. Rebuild OpenGL +Z and cap near-grazing micro slopes.
    return xy / sqrt(max(.16, 1.0 - dot(xy, xy)));
  }

  void cadSampleFinish(vec3 normalWorld, out float mappedRoughness, out vec3 slopeWorld){
    vec3 q = vCadSurfaceMm / cadTileMm;
    // Cross-section uses real XY millimetres, with a single sample for explicit cut planes.
    if (cadCap > .5) {
      vec3 cap = texture2D(cadFinishMap, q.xy).rgb;
      mappedRoughness = cap.b;
      slopeWorld = vec3(normalSlope(cap.rg), 0);
      return;
    }
    // The remaining surfaces blend projection planes without seams or view swimming.
    vec3 weight = abs(normalWorld);
    weight *= weight;
    weight *= weight;
    weight /= max(dot(weight, vec3(1)), 1e-5);
    vec3 px = texture2D(cadFinishMap, q.zy).rgb;
    vec3 py = texture2D(cadFinishMap, q.zx).rgb;
    vec3 pz = texture2D(cadFinishMap, q.xy).rgb;
    mappedRoughness = dot(vec3(px.b, py.b, pz.b), weight);
    vec2 sx = normalSlope(px.rg);
    vec2 sy = normalSlope(py.rg);
    vec2 sz = normalSlope(pz.rg);
    slopeWorld = weight.x * vec3(0, sx.y, sx.x) + weight.y * vec3(sy.y, 0, sy.x)
      + weight.z * vec3(sz.x, sz.y, 0);
  }
`;

const roughnessCenter = (texture?: Texture) => {
  const value: unknown = texture?.userData.cadRoughnessCenter;
  return typeof value === 'number' && value >= 0 && value <= 1 ? value : .5;
};

type Assignment = { key: CadTextureKey; material: MeshPhysicalMaterial; choose: (set: CadTextureSet) => Texture | undefined; change: (value?: Texture) => void };

const texSettings = (finish: Finish) => {
  const candidates = cadTextureKeys(finish.texture);
  const choose = (set: CadTextureSet) => candidates.map(key => set[key]).find(Boolean);
  // Same material-family scan, scaled to the size of the manufactured surface, not the whole cable.
  const mm = finish === copper ? 12 : finish === steel || finish === neutralMetal ? 10 : finish === packing ? 8 : finish === semicon ? 14 : 16;
  return { choose, mm, axial: finish === steel || finish === neutralMetal ? 3 : 1,
    normalWeight: finish === steel ? .12 : finish === lead ? .16 : finish.metal ? .31 : finish === xlpe || finish === packing ? .24 : .39,
    roughWeight: finish.metal ? .34 : .55 };
};

export function createCadMaterials({ textures = {} }: { textures?: CadTextureSet } = {}) {
  const assignments = new Set<Assignment>();
  // Always bind a sampler, even in the fallback branch. A stable program layout keeps cached
  // uniform bindings valid when a viewer toggles textures or a role gets a more specific map.
  const neutral = new DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  neutral.needsUpdate = true;
  let current = textures;
  return {
    // A label from model.material_sources can distinguish the generic material/jacket ID as PVC/PE.
    material(layer: Identity, plane?: Plane, label?: string, orientation: 'surface' | 'cap' = 'surface') {
      const finish = finishFor(layer, label);
      const settings = texSettings(finish);
      const cap = orientation === 'cap';
      const initial = settings.choose(current);
      const activeMap = { value: initial ?? neutral };
      const activeCenter = { value: roughnessCenter(initial) };
      const enabled = { value: Number(Boolean(initial)) };
      const material = new MeshPhysicalMaterial({
        color: new Color().setRGB(...finish.srgb, SRGBColorSpace), roughness: cap ? Math.min(.9, finish.rough + .09) : finish.rough, metalness: finish.metal,
        clippingPlanes: plane ? [plane] : [], envMapIntensity: finish.metal ? 1 : .57, anisotropy: cap ? 0 : finish.brushing ?? 0,
      });
      material.customProgramCacheKey = () => 'cable-cad-finish-v2';
      material.onBeforeCompile = shader => {
        shader.uniforms.cadTexEnabled = enabled;
        shader.uniforms.cadFinishMap = activeMap;
        shader.uniforms.cadTileMm = { value: new Vector3(settings.mm, settings.mm, settings.mm * settings.axial) };
        shader.uniforms.cadNormalWeight = { value: settings.normalWeight * (cap ? .56 : 1) };
        shader.uniforms.cadRoughWeight = { value: settings.roughWeight * (cap ? .74 : 1) };
        shader.uniforms.cadRoughCenter = activeCenter;
        shader.uniforms.cadCap = { value: Number(cap) };
        shader.uniforms.cadGrainScale = { value: new Vector3(...finish.scale) };
        shader.uniforms.cadGrainBump = { value: finish.bump * (cap ? .5 : 1) };
        shader.uniforms.cadGrainVariation = { value: finish.variation * (cap ? .6 : 1) };
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vCadSurfaceMm;')
          .replace('#include <project_vertex>', /* glsl */`
            #include <project_vertex>
            vec4 cadPos = vec4(transformed, 1.0);
            #ifdef USE_INSTANCING
              cadPos = instanceMatrix * cadPos;
            #endif
            vCadSurfaceMm = (modelMatrix * cadPos).xyz;
          `);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>\n${surfaceFunctions}\n${textureFunctions}`)
          .replace('#include <roughnessmap_fragment>', /* glsl */`
            #include <roughnessmap_fragment>
            vec3 cadMappedSlope = vec3(0);
            vec2 cadSlope = vec2(0);
            if (cadTexEnabled > .5) {
              #ifdef FLAT_SHADED
                vec3 cadNormalWorld = normalize(cross(dFdx(vCadSurfaceMm), dFdy(vCadSurfaceMm)));
              #else
                vec3 cadNormalWorld = transformNormalByInverseViewMatrix(vNormal, viewMatrix);
              #endif
              float cadRoughness;
              cadSampleFinish(cadNormalWorld, cadRoughness, cadMappedSlope);
              roughnessFactor = clamp(roughnessFactor + (cadRoughness - cadRoughCenter) * cadRoughWeight, .15, .99);
            } else {
              float cadGrain;
              cadSurfaceGrain(vCadSurfaceMm * cadGrainScale, cadGrain, cadSlope);
              roughnessFactor = clamp(roughnessFactor + cadGrain * cadGrainVariation, .15, .99);
            }
          `)
          .replace('#include <normal_fragment_maps>', /* glsl */`
            #include <normal_fragment_maps>
            if (cadTexEnabled > .5) {
              vec3 cadV = mat3(viewMatrix) * cadMappedSlope;
              normal = normalize(normal + (cadV - normal * dot(normal, cadV)) * cadNormalWeight);
            } else {
              normal = cadPerturbNormal(-vViewPosition, normal, cadSlope, cadGrainBump, faceDirection);
            }
            #ifdef USE_ANISOTROPY
              // Longitudinal drawing grain in millimetre space; don't infer UVs from the CAD mesh.
              vec3 axis = mat3(viewMatrix) * vec3(0.0, 0.0, 1.0);
              vec3 tangent = axis - normal * dot(axis, normal);
              if (dot(tangent, tangent) < .001) {
                axis = abs(normal.x) < .8 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
                tangent = axis - normal * dot(axis, normal);
              }
              tangent = normalize(tangent);
              tbn = mat3(tangent, normalize(cross(normal, tangent)), normal);
            #endif
          `);
      };
      assignments.add({ key: finish.texture, material, choose: settings.choose, change(value) {
        activeMap.value = value ?? neutral;
        activeCenter.value = roughnessCenter(value);
        enabled.value = Number(Boolean(value));
      } });
      return material;
    },
    textureKeys(): CadTextureKey[] {
      return [...new Set([...assignments].map(({ key }) => key))];
    },
    setTextures(next: CadTextureSet) {
      current = next;
      assignments.forEach(({ choose, change }) => change(choose(next)));
    },
    dispose() {
      assignments.forEach(({ material }) => material.dispose());
      assignments.clear();
      neutral.dispose();
    },
  };
}
