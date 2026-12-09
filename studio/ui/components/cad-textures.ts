// Local PBR data maps: R/G = OpenGL tangent normal XY, B = linear roughness.
// Each viewer owns its loaded textures. The whitelist is asset data, not a model-provided path.
import { LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, TextureLoader, type Texture } from 'three';

const urls = import.meta.glob<string>('../../../design/materials/cad/*-nr.webp', { eager: true, query: '?url', import: 'default' });
const atlas = {
  metal: ['metal-fine-nr.webp', .4667],
  polymer: ['polymer-matte-nr.webp', .3647],
  copper: ['copper-fine-nr.webp', .051],
  aluminium: ['aluminium-fine-nr.webp', .0549],
  steel: ['steel-fine-nr.webp', .3451],
  lead: ['lead-matte-nr.webp', .2667],
  insulation: ['xlpe-matte-nr.webp', .4],
  xlpe: ['xlpe-specific-nr.webp', .5],
  pe: ['pe-matte-nr.webp', .5],
  pvc: ['pvc-matte-nr.webp', .5],
  semicon: ['semicon-matte-nr.webp', .3922],
  packing: ['packing-matte-nr.webp', .8],
  binder: ['binder-matte-nr.webp', .5],
} as const;

export type CadTextureKey = keyof typeof atlas;
export type CadTextureSet = Partial<Record<CadTextureKey, Texture>>;

const fallbacks: Partial<Record<CadTextureKey, CadTextureKey[]>> = {
  copper: ['metal'], aluminium: ['metal'], steel: ['metal'], lead: ['metal'],
  xlpe: ['insulation', 'polymer'], pe: ['insulation', 'polymer'], insulation: ['polymer'],
  pvc: ['polymer'], semicon: ['polymer'], packing: ['polymer'],
};

export const cadTextureKeys = (key: CadTextureKey): readonly CadTextureKey[] => [key, ...(fallbacks[key] ?? [])];

export async function loadCadTextureSet(keys?: Iterable<CadTextureKey>): Promise<CadTextureSet> {
  const loader = new TextureLoader();
  const pending = new Map<CadTextureKey, Promise<Texture | undefined>>();
  const result: CadTextureSet = {};
  const load = (key: CadTextureKey) => {
    const existing = pending.get(key);
    if (existing) return existing;
    const [asset, center] = atlas[key];
    const url = urls[`../../../design/materials/cad/${asset}`];
    const promise = url ? loader.loadAsync(url).then(texture => {
      texture.colorSpace = NoColorSpace;
      texture.userData.cadRoughnessCenter = center;
      texture.wrapS = texture.wrapT = RepeatWrapping;
      texture.minFilter = LinearMipmapLinearFilter;
      texture.magFilter = LinearFilter;
      texture.anisotropy = 4;
      texture.needsUpdate = true;
      return texture;
    }).catch(() => undefined) : Promise.resolve(undefined);
    pending.set(key, promise);
    return promise;
  };
  const requested = new Set(keys ?? (Object.keys(atlas) as CadTextureKey[]));
  await Promise.all([...requested].map(async key => {
    for (const candidate of cadTextureKeys(key)) {
      const texture = await load(candidate);
      if (texture) {
        result[candidate] = texture;
        break;
      }
    }
  }));
  return result;
}

export function disposeCadTextureSet(textures: CadTextureSet) {
  new Set(Object.values(textures)).forEach(texture => texture?.dispose());
}
