// Surface finishes are illustrative. The OCCT positions, dimensions and STEP never change.
import { Color, MeshPhysicalMaterial, SRGBColorSpace, type Plane, Vector3 } from 'three';
import type { CadLayer } from '@shared/cad';

type Identity = Pick<CadLayer, 'role' | 'material'>;
type Finish = {
  srgb: [number, number, number]; metal: number; rough: number;
  scale: [number, number, number]; bump: number; variation: number; brushing?: number;
};

const copper: Finish = { srgb: [.97, .77, .65], metal: 1, rough: .21, scale: [36, 33, 2.5], bump: .0022, variation: .045, brushing: .48 };
const aluminium: Finish = { srgb: [.92, .93, .94], metal: .99, rough: .26, scale: [33, 32, 2.8], bump: .0019, variation: .050, brushing: .49 };
const lead: Finish = { srgb: [.62, .64, .67], metal: .82, rough: .47, scale: [18, 18, 5], bump: .0009, variation: .025 };
const steel: Finish = { srgb: [.69, .71, .73], metal: .99, rough: .29, scale: [24, 24, 3], bump: .0025, variation: .058, brushing: .4 };
const neutralMetal: Finish = { srgb: [.71, .73, .76], metal: .98, rough: .30, scale: [20, 18, 4], bump: .0023, variation: .050, brushing: .35 };
const xlpe: Finish = { srgb: [.88, .85, .79], metal: 0, rough: .39, scale: [15, 18, 10], bump: .0034, variation: .08 };
const pe: Finish = { srgb: [.19, .2, .21], metal: 0, rough: .48, scale: [12, 17, 9], bump: .0013, variation: .043 };
const pvc: Finish = { srgb: [.15, .16, .18], metal: 0, rough: .58, scale: [12, 15, 13], bump: .0016, variation: .045 };
const semicon: Finish = { srgb: [.19, .19, .195], metal: 0, rough: .64, scale: [16, 16, 15], bump: .004, variation: .08 };
const packing: Finish = { srgb: [.72, .71, .66], metal: 0, rough: .67, scale: [12, 12, 14], bump: .006, variation: .105 };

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

export function createCadMaterials() {
  const materials = new Set<MeshPhysicalMaterial>();
  return {
    // A label from model.material_sources can distinguish the generic material/jacket ID as PVC/PE.
    material(layer: Identity, plane: Plane, label?: string) {
      const finish = finishFor(layer, label);
      const material = new MeshPhysicalMaterial({
        color: new Color().setRGB(...finish.srgb, SRGBColorSpace), roughness: finish.rough, metalness: finish.metal,
        clippingPlanes: [plane], envMapIntensity: finish.metal ? 1 : .57, anisotropy: finish.brushing ?? 0,
      });
      material.customProgramCacheKey = () => 'cable-cad-surface-v3';
      material.onBeforeCompile = shader => {
        shader.uniforms.cadGrainScale = { value: new Vector3(...finish.scale) };
        shader.uniforms.cadGrainBump = { value: finish.bump };
        shader.uniforms.cadGrainVariation = { value: finish.variation };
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
          .replace('#include <common>', `#include <common>\n${surfaceFunctions}`)
          .replace('#include <roughnessmap_fragment>', /* glsl */`
            #include <roughnessmap_fragment>
            float cadGrain;
            vec2 cadSlope;
            cadSurfaceGrain(vCadSurfaceMm * cadGrainScale, cadGrain, cadSlope);
            roughnessFactor = clamp(roughnessFactor + cadGrain * cadGrainVariation, .15, .99);
          `)
          .replace('#include <normal_fragment_maps>', /* glsl */`
            #include <normal_fragment_maps>
            normal = cadPerturbNormal(-vViewPosition, normal, cadSlope, cadGrainBump, faceDirection);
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
      materials.add(material);
      return material;
    },
    dispose() {
      materials.forEach(material => material.dispose());
      materials.clear();
    },
  };
}
