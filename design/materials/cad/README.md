# CAD display microfinish maps

The three first-batch assets and their packed bytes are unchanged. All sources are freely published as **CC0 1.0 Universal**. None is a measured cable specimen. The provenance below distinguishes procedural textures from a felt approximation and from published reference maps with no asserted capture method. They illustrate surface finishes only: no albedo, displacement, metalness, measured optical constants, workpiece measurements, mesh changes, or STEP changes are shipped here.

## Sampling

256×256 or 512×512 lossless RGB WebP: **R/G = tangent-space normal X/Y** (OpenGL +Y, unchanged), **B = source roughness**. Decode as linear/non-color data, reconstruct positive Z, and use B minus its neutral median as detail around the material's explicitly selected base roughness. Use repeat + mipmaps. The tile sizes below are recommended visual mapping scales in CAD millimetres (U × V), **not calibrated physical surface scales**. None of these stationary textures depicts wire paths or actual polymer embossing.

| File | Source | Tile U × V (mm) | Neutral roughness B | Size |
|---|---|---:|---:|---:|
| `metal-fine-nr.webp` | [Metal009](https://ambientcg.com/view?id=Metal009) | 30 × 10 | 0.4667 | 220,476 B |
| `polymer-matte-nr.webp` | [Plastic011](https://ambientcg.com/view?id=Plastic011) | 16 × 16 | 0.3647 | 217,964 B |
| `copper-fine-nr.webp` | [Metal057A](https://ambientcg.com/view?id=Metal057A) | 12 × 12 | 0.0510 | 121,778 B |

## Provenance and reproducibility

Downloaded each official 1K PNG ZIP. Used only the OpenGL normal and roughness members. Decoded display RGB normal to 8-bit channels, kept roughness as data, box-averaged each 2×2 pixel block in channel space, rounded to the nearest 8-bit value, and encoded in lossless WebP without a color profile. No crop, procedural additions, normalization, or channel inversion. Verified the WebPs decode byte-for-byte to the packed channel arrays.

### Metal009

Fine bare straight-brushed metal; texture U follows CAD cable axis Z.

- [Original ZIP](https://ambientcg.com/get?file=Metal009_1K-PNG.zip): `ec44086a3bee042418ac2b38a74c8cedfa8313d942bf08c1c91be4ef63c8a97f` (SHA-256).
- `Metal009_1K-PNG_NormalGL.png`: `faa2530947b54f2bb0c2b5bfc654e2c075f4bd7ca2d603640cb2188f5d8668e5`.
- `Metal009_1K-PNG_Roughness.png`: `d3307a704f1708d6643c263983469827ea13818ba366083c4e93a1cec27c7317`.
- `metal-fine-nr.webp`: `6215ec794903e2ef27eeae4f78c0e5841a7f02091c7b50076e182f9d8f5216f3`.

### Plastic011

Smooth grey polymer microfinish; use relative roughness around the selected PVC/PE material baseline.

- [Original ZIP](https://ambientcg.com/get?file=Plastic011_1K-PNG.zip): `fbce226c7716e8a58a48c57f546ed61ee827a9ecd8adbca231ba9f3c6cdc8737` (SHA-256).
- `Plastic011_1K-PNG_NormalGL.png`: `0be0f6cdf6147a054671ebe13ce51a03b96002b34e3f2c6b90d68dbbf7eac973`.
- `Plastic011_1K-PNG_Roughness.png`: `8e2ad7200cf9501d8a99f652be227d9e1d25abb8dc6d49cab8d2fe0ff0819c08`.
- `polymer-matte-nr.webp`: `2b7bd8bb3e54b45fc4ddff8293b88ac93f788a45ae8707e1d279d6930b125d2d`.

### Metal057A

Clean smooth copper; separate source for copper conductor and copper screen.

- [Original ZIP](https://ambientcg.com/get?file=Metal057A_1K-PNG.zip): `bc59edea55049322c9682fd5b79b897e493d762cbd2495d88c0d44141366ac43` (SHA-256).
- `Metal057A_1K-PNG_NormalGL.png`: `c2c57996790bdba516af713b5d03d37f23167f1c0613eb4904a47a6cf00d986e`.
- `Metal057A_1K-PNG_Roughness.png`: `2ea35c8c2b88aba7679251af4da388a8a4011975a7ca35a09ea034a0c0052d0a`.
- `copper-fine-nr.webp`: `cd49b84546ebf0484eeec13ac0fcfb60a22e397d4550d44daec000ef04522a75`.

The Meshy polished copper preview redistributes ambientCG Metal057A, according to its bundled LICENSE; the packed copper map above was made from the direct ambientCG PNG archive, not Meshy's JPEG redistribution.


## Expanded role coverage

Only independently sourced maps were added. Existing `polymer-matte-nr.webp` remains the smooth PVC-family appearance reference; it is not a certified PVC formulation. `xlpe-matte-nr.webp` can also be reused honestly for smooth PE. Binder tape has no verified independent texture here; keep a smooth material finish rather than borrow felt or invent a weave. Use the steel reference for galvanized components only *as a visual analogue*, not as evidence of the actual coating.

| File | Public source | Tile U × V (mm) | Output | Neutral roughness B | Size |
|---|---|---:|---:|---:|---:|
| `aluminium-fine-nr.webp` | [Metal050A](https://ambientcg.com/view?id=Metal050A) | 16 × 16 | 256² | 0.0549 | 32,250 B |
| `steel-fine-nr.webp` | [GenPBR Steel](https://genpbr.com/materials/brushed-steel) | 30 × 10 | 512² | 0.3451 | 223,672 B |
| `lead-matte-nr.webp` | [Metal031](https://ambientcg.com/view?id=Metal031) | 16 × 16 | 256² | 0.2667 | 35,156 B |
| `xlpe-matte-nr.webp` | [Plastic013A](https://ambientcg.com/view?id=Plastic013A) | 16 × 16 | 256² | 0.4000 | 54,166 B |
| `semicon-matte-nr.webp` | [Plastic012A](https://ambientcg.com/view?id=Plastic012A) | 14 × 14 | 256² | 0.3922 | 53,596 B |
| `packing-matte-nr.webp` | [Fabric034](https://ambientcg.com/view?id=Fabric034) | 8 × 8 | 256² | 0.8000 | 108,966 B |

For the new outputs the same 8-bit packing is used: box-average 2×2 or 4×4 input blocks by channel and encode straight RGB as lossless WebP. Unmodified source B is a data channel; as on the previous assets use B minus its source centre to perturb the locally selected roughness, not to replace it. All hashes are SHA-256.

### Metal050A

Clean smooth aluminium (ambientCG); not a measurement of the aluminium armour strand alloy.

- [Official 1K PNG ZIP](https://ambientcg.com/get?file=Metal050A_1K-PNG.zip): `98a9b7b81a50237c4019f59ebb42b37831e1c5bbc7a7f03b9e547ce8a992be31`.
- `NormalGL.png`: `6eb1a9c0eb21f720e2504045fc53b7a9ffbd68f70b48852a7bd55a9d06f9d9e1`.
- `Roughness.png`: `6a825b6657262733dc943b6425f8c0b8190f4798d9fc1957508b7eaaedaaa7a7`.
- License: [ambientCG CC0](https://docs.ambientcg.com/license/); creation method: procedural.
- Packed `aluminium-fine-nr.webp`: `81ed012bb231c43d64e0fee78fae0fb6663683677cf15d571d183827652896aa`.

### GenPBR Steel

Brushed steel by GenPBR; use as a generic steel visual reference. It is not measured zinc coating or a galvanized spangle pattern. Texture U follows longitudinal CAD Z.

- [Official OpenGL normal image](https://genpbr.com/materials/brushed-steel/normal.webp): `94212bbe243b86868f25ed176f888612c6998f8ffdeeca79d29687dca9266d94`.
- [Official roughness image](https://genpbr.com/materials/brushed-steel/roughness.webp): `56c7d218dfbf772a59c256ce68885401dd757a828b37c707c9e14af9236bdaf5`.
- License: [GenPBR Licensing](https://genpbr.com/licensing) and asset page CC0 mark. The publisher served the source channels as WebP; the derived packed image is lossless. No photo origin asserted.
- Packed `steel-fine-nr.webp`: `9c61145f27414eafe9e5fecaf63e4ac33b956482b045efa54ab00f0d66cb3ba6`.

### Metal031

Smooth neutral-grey metal visual analogue for a lead sheath. It is not a source labelled lead or measured lead roughness.

- [Official 1K PNG ZIP](https://ambientcg.com/get?file=Metal031_1K-PNG.zip): `7704911110c45286e25ae16f4cc032dde2b1017e6c4efe9f6b2ed3a037bfca35`.
- `NormalGL.png`: `7f39f085b6dc4c97c398be3234caa2e22470157f19fb5ed8487e84d422dbb57b`.
- `Roughness.png`: `21d72596b56d0d91c984bf25bc38646f1866427bad8d24fffae6db868856645d`.
- License: [ambientCG CC0](https://docs.ambientcg.com/license/); creation method: procedural.
- Packed `lead-matte-nr.webp`: `70a6606cacb54e083d9bfc9c9700b9535863701940d91ad3dd4fd1b12527f306`.

### Plastic013A

Clean white plastic visual analogue for XLPE or PE insulation; its resin chemistry is not identified.

- [Official 1K PNG ZIP](https://ambientcg.com/get?file=Plastic013A_1K-PNG.zip): `0fac90b85a4b58dad30bcfb444c93b212eb24a87a800622d85155809bd5ace80`.
- `NormalGL.png`: `0649c3d12d7349894435331fa6bcacb7bb809edbee30be8b87f1e28afcf332f0`.
- `Roughness.png`: `716af3827ef40025a5a4b145d27f0c25cc6742a45952f4417bde3f60dd798ff6`.
- License: [ambientCG CC0](https://docs.ambientcg.com/license/); creation method: procedural.
- Packed `xlpe-matte-nr.webp`: `68c4637ee6b8df74242ed73de61b75fd56b33e0510989708b508b4e39e9b5859`.

### Plastic012A

Black plastic visual analogue for semiconductive shields. No carbon loading or optical property is measured.

- [Official 1K PNG ZIP](https://ambientcg.com/get?file=Plastic012A_1K-PNG.zip): `52d42182a3a4babb39d495bc2c5c43333bbb836c4e0671e30ded4085e736592b`.
- `NormalGL.png`: `862122254d681a222c3486f97ab81f06f77e18100643c31c2c3706ee5623d56b`.
- `Roughness.png`: `3d19734bec27341e2729803cb049e4ca718645ce33d5139dcb2a3a7108b67acb`.
- License: [ambientCG CC0](https://docs.ambientcg.com/license/); creation method: procedural.
- Packed `semicon-matte-nr.webp`: `e1382d4e58ee970c38f43c71b2942e8c7c570f6f7851d7443396cce3f3021e81`.

### Fabric034

Nonwoven felt visual analogue only for fibre-like exposed packing. This is not a measured filler; do not apply it to any host role declared as solid polymer or to binder tape.

- [Official 1K PNG ZIP](https://ambientcg.com/get?file=Fabric034_1K-PNG.zip): `bbadf952f8f294f226822ec1b1ca71831657fd723450f89cb6404d94f80da427`.
- `NormalGL.png`: `81513290a232a3e036dcbc28f46c209d2b70ad64d230284a84e85c92ad575118`.
- `Roughness.png`: `b754bae76494e58354f847eb27b1e45b062a6cc23f547a5fc8a1b937e507a783`.
- License: [ambientCG CC0](https://docs.ambientcg.com/license/); creation method: [approximation from a colour map](https://docs.ambientcg.com/creation-methods/), no depth scan claim.
- Packed `packing-matte-nr.webp`: `1ebfd93179a4649628e8b5b66da9733ea725ff6f155d930ca4cfb313be80049f`.

**Rejected for this edition:** [Poly Haven Galvanized Sheet Metal](https://polyhaven.com/a/galvanized_sheet_metal) is marked vaulted on its public asset page and was not used; Meshy’s “Galvanised steel” redistribution identifies upstream [Metal061B](https://ambientcg.com/view?id=Metal061B), which ambientCG tags cobalt, so it was not included. [Rubber Tiles](https://polyhaven.com/a/rubber_tiles) has tile-joint relief inconsistent with smooth cable jackets and was not included.
