// Surface finishes are illustrative. The OCCT positions, dimensions and STEP never change.
import { Color, MeshStandardMaterial, SRGBColorSpace, type Plane, Vector3 } from 'three';
import type { CadLayer } from '@shared/cad';

type Identity = Pick<CadLayer, 'role' | 'material'>;
type Finish = {
  srgb: [number, number, number]; metal: number; rough: number;
  scale: [number, number, number]; bump: number; variation: number;
};

const copper: Finish = { srgb: [.73, .46, .31], metal: .86, rough: .29, scale: [29, 25, 5], bump: .0026, variation: .105 };
const aluminium: Finish = { srgb: [.72, .74, .77], metal: .92, rough: .37, scale: [28, 31, 4], bump: .0021, variation: .11 };
const steel: Finish = { srgb: [.53, .54, .57], metal: .87, rough: .42, scale: [25, 24, 3], bump: .0028, variation: .12 };
const neutralMetal: Finish = { srgb: [.63, .64, .67], metal: .8, rough: .39, scale: [20, 18, 4], bump: .0023, variation: .09 };
const xlpe: Finish = { srgb: [.88, .85, .79], metal: 0, rough: .39, scale: [15, 18, 10], bump: .0034, variation: .08 };
const pe: Finish = { srgb: [.19, .2, .21], metal: 0, rough: .48, scale: [12, 17, 9], bump: .0037, variation: .09 };
const pvc: Finish = { srgb: [.15, .16, .18], metal: 0, rough: .58, scale: [12, 15, 13], bump: .005, variation: .095 };
const semicon: Finish = { srgb: [.19, .19, .195], metal: 0, rough: .64, scale: [16, 16, 15], bump: .004, variation: .08 };
const packing: Finish = { srgb: [.72, .71, .66], metal: 0, rough: .67, scale: [12, 12, 14], bump: .006, variation: .105 };

function finishFor(layer: Identity, label?: string): Finish {
  const name = [layer.material, label].filter(Boolean).join(' ').toLowerCase();
  if (/copper|铜|(?:^|[^a-z])cu(?:$|[^a-z])/.test(name)) return copper;
  if (/alumin|铝|(?:^|[^a-z])al(?:$|[^a-z])/.test(name)) return aluminium;
  if (/steel|钢|galv/.test(name)) return steel;
  if (/xlpe|cross.linked|交联聚乙烯/.test(name)) return xlpe;
  if (/pvc|聚氯乙烯/.test(name)) return pvc;
  if (/semicon|半导电|(?:^|[^a-z])semi(?:$|[^a-z])/.test(name)) return semicon;
  if (/polyethylene|聚乙烯|(?:^|[^a-z])(?:pe|hdpe|ldpe|mdpe)(?:$|[^a-z])/.test(name)) return pe;
  if (layer.role === 'insulation') return xlpe; // Generic off-white insulating finish, not a material assertion.
  if (layer.role === 'conductor_screen' || layer.role === 'insulation_screen') return semicon;
  if (layer.role === 'conductor' || layer.role === 'metallic_screen' || layer.role === 'armour') return neutralMetal;
  if (layer.role === 'oversheath' || layer.role === 'bedding') return pvc;
  return packing;
}

const surfaceFunctions = /* glsl */`
  varying vec3 vCadSurfaceMm;
  uniform vec3 cadGrainScale;
  uniform float cadGrainBump;
  uniform float cadGrainVariation;

  // Coherent 3D micro-height, no UV seams and no painted wear or geometry.
  // Analytic screen footprint suppresses frequencies above the pixel sampling limit.
  float cadSurfaceGrain(vec3 q, out float keep){
    vec3 waves = vec3(dot(q, vec3(.83, .71, .24)),
                      dot(q, vec3(.57, -.68, .89)),
                      dot(q, vec3(.49, .31, -1.03)));
    vec3 footprint = fwidth(waves);
    vec3 weight = 1.0 - smoothstep(vec3(.65), vec3(2.4), footprint);
    keep = dot(weight, vec3(.5, .29, .21));
    vec3 grain = sin(waves + vec3(.32, .26, .28) * sin(waves.zxy * .41));
    return dot(grain, vec3(.5, .29, .21));
  }

  // Surface gradient in view space; does not read or alter the OCCT tessellation.
  vec3 cadPerturbNormal(vec3 position, vec3 n, float height, float strength, float side){
    vec3 x = dFdx(position);
    vec3 y = dFdy(position);
    vec3 r1 = cross(y, n);
    vec3 r2 = cross(n, x);
    float det = dot(x, r1) * side;
    vec3 gradient = dFdx(height) * r1 + dFdy(height) * r2;
    return normalize(max(abs(det), 1e-8) * n - sign(det) * gradient * strength);
  }
`;

export function createCadMaterials() {
  const materials = new Set<MeshStandardMaterial>();
  return {
    // A label from model.material_sources can distinguish the generic material/jacket ID as PVC/PE.
    material(layer: Identity, plane: Plane, label?: string) {
      const finish = finishFor(layer, label);
      const material = new MeshStandardMaterial({
        color: new Color().setRGB(...finish.srgb, SRGBColorSpace), roughness: finish.rough, metalness: finish.metal,
        clippingPlanes: [plane], envMapIntensity: finish.metal ? 1 : .64,
      });
      material.customProgramCacheKey = () => 'cable-cad-surface-v1';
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
            float cadKeep;
            vec3 cadQ = vCadSurfaceMm * cadGrainScale;
            // Different packing directions break the repeating specular bands on coiled wires.
            float cadGrain = cadSurfaceGrain(cadQ, cadKeep);
            roughnessFactor = clamp(roughnessFactor + cadGrain * cadGrainVariation * cadKeep, .15, .99);
          `)
          .replace('#include <normal_fragment_maps>', /* glsl */`
            #include <normal_fragment_maps>
            normal = cadPerturbNormal(-vViewPosition, normal, cadGrain, cadGrainBump * cadKeep, faceDirection);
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
