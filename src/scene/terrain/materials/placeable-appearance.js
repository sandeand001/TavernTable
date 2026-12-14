import {
  EXOTIC_BIOME_APPEARANCES,
  HEARTHFOLD_BIOME_APPEARANCES,
} from '../../../config/biome/ExoticBiomeAppearance.js';
import { hash32 } from '../../../terrain/flora/floraHelpers.js';
import { getBiomeSceneryAsset } from '../../../config/assets/BiomeSceneryAssets.js';
import {
  getHearthfoldShelfFinish,
  getHearthfoldClothPalette,
  getHearthfoldBeddingPalette,
  getHearthfoldBeddingPaintMasks,
  HEARTHFOLD_CLOTH_PAINT_MASKS,
  HEARTHFOLD_SHELF_PAINT_MASK,
  HEARTHFOLD_TAILOR_KIT,
  HEARTHFOLD_VILLAGE_SHOP_KIT,
} from '../../../config/assets/HearthfoldAssets.js';

// ── Appearance Selection ──────────────────────────────────────────

export function resolvePlaceableAppearance(biomeKey, placement = {}) {
  const modelKey = placement.modelKey || placement.variantKey || '';
  if (typeof modelKey !== 'string') throw new TypeError('The scenery model identifier is invalid');
  const shelfFinish = getHearthfoldShelfFinish(placement.variantKey);
  const clothPalette = getHearthfoldClothPalette(placement.variantKey);
  const beddingPalette = getHearthfoldBeddingPalette(placement.variantKey);
  const beddingMasks = beddingPalette && getHearthfoldBeddingPaintMasks(modelKey);
  if (beddingPalette && !beddingMasks)
    throw new Error('A Hearthfold bedding palette requires a supported bed model');
  if (shelfFinish && modelKey !== HEARTHFOLD_VILLAGE_SHOP_KIT.shelves)
    throw new Error('A Hearthfold shelf finish requires the standing shop shelf model');
  if (clothPalette && modelKey !== HEARTHFOLD_TAILOR_KIT.cloth)
    throw new Error('A Hearthfold cloth palette requires the cloth-bolt crate model');
  if (['surface', 'wall-surface'].includes(getBiomeSceneryAsset(modelKey)?.kind)) return null;
  const hearthfold = modelKey.startsWith('hearthfold-') && HEARTHFOLD_BIOME_APPEARANCES[biomeKey];
  const profile =
    hearthfold ||
    (Object.hasOwn(EXOTIC_BIOME_APPEARANCES, biomeKey) && EXOTIC_BIOME_APPEARANCES[biomeKey]);
  if (!profile && !shelfFinish && !clothPalette && !beddingPalette) return null;
  const seed = Number.isFinite(placement.biomeSeed) ? placement.biomeSeed >>> 0 : 0;
  const identity = [
    biomeKey,
    seed,
    placement.gridX ?? 0,
    placement.gridY ?? 0,
    placement.modelKey || placement.variantKey || '',
  ].join(':');
  const count = profile ? Math.max(profile.colors?.length || 0, profile.opacities.length) : 1;
  const variant = profile ? (placement.appearanceVariant ?? hash32(identity) % count) : 0;
  if (!Number.isInteger(variant) || variant < 0 || variant >= count)
    throw new Error('The scenery appearance variant is invalid');
  return {
    key: [
      profile && `exotic:${biomeKey}:${variant}`,
      shelfFinish?.variantKey,
      clothPalette?.variantKey,
      beddingPalette?.variantKey,
    ]
      .filter(Boolean)
      .join('|'),
    biomeKey,
    variant,
    tint: profile?.colors ? profile.colors[variant % profile.colors.length] : null,
    opacity: profile ? profile.opacities[variant % profile.opacities.length] : 1,
    glow: profile ? profile.glow : 0,
    shelfFinish,
    clothPalette,
    beddingPalette: beddingPalette && {
      ...beddingPalette,
      colors: beddingPalette.colors.slice(0, beddingMasks.length),
    },
    beddingMasks,
  };
}

// ── Material Ownership ────────────────────────────────────────────

export function preparePlaceableMaterials(three, source, appearance = null, groundOverlay = false) {
  const prepare = (original) => {
    if (!original) return original;
    const material = original.clone();
    material.onBeforeCompile = original.onBeforeCompile;
    material.customProgramCacheKey = original.customProgramCacheKey;
    if (groundOverlay) {
      const previousCompile = material.onBeforeCompile;
      const previousKey = material.customProgramCacheKey.bind(material);
      material.onBeforeCompile = function (shader, renderer) {
        previousCompile.call(this, shader, renderer);
        if (!shader.vertexShader.includes('#include <begin_vertex>'))
          throw new Error('Ground cladding requires the standard model vertex surface');
        // Keep the decorative skin clear of its support without changing saved or physical transforms.
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\ntransformed.y += 0.02;'
        );
      };
      material.customProgramCacheKey = () => `${previousKey()}|ground-overlay`;
    }
    if (!appearance) return material;

    material.opacity *= appearance.opacity;
    if (appearance.opacity < 1) {
      material.transparent = true;
      material.depthWrite = false;
    }
    // Alpha-test thresholds include opacity; scale them to retain the authored cutout.
    material.alphaTest *= appearance.opacity;
    material.userData.exoticAppearance = { ...appearance };
    if (appearance.tint !== null) {
      material.color.setHex(appearance.tint);
      if (material.emissive) {
        material.emissive.setHex(appearance.tint);
        material.emissiveIntensity = appearance.glow;
      }
    }
    const shelfPaint = appearance.shelfFinish?.color;
    if (
      shelfPaint != null ||
      appearance.clothPalette ||
      appearance.beddingPalette ||
      (appearance.tint !== null && material.map)
    )
      installTextureAppearance(three, material, appearance);
    material.needsUpdate = true;
    return material;
  };
  return Array.isArray(source) ? source.map(prepare) : prepare(source);
}

export function disposePlaceableMaterials(materials) {
  const list = Array.isArray(materials) ? materials : [materials];
  for (const material of list) material?.dispose?.();
}

export function compensateCrystalOpacity(three, materials) {
  // Match the combined opacity of the original front and back passes.
  for (const material of Array.isArray(materials) ? materials : [materials]) {
    if (material.side === three.DoubleSide && !material.forceSinglePass)
      material.opacity = 1 - (1 - material.opacity) ** 2;
  }
}

// ── Texture Detail Preservation ───────────────────────────────────

function installTextureAppearance(three, material, appearance) {
  const shelfPaint = appearance.shelfFinish?.color;
  const cloth = appearance.clothPalette || appearance.beddingPalette;
  const bedding = !!appearance.beddingPalette;
  const tint = appearance.tint !== null;
  const paint = shelfPaint != null;
  const masks = appearance.beddingMasks || HEARTHFOLD_CLOTH_PAINT_MASKS;
  if (cloth && cloth.colors.length !== masks.length)
    throw new Error('The cloth palette does not match its measured fabric regions');
  const marker = 'diffuseColor *= sampledDiffuseColor;';
  const source = three.ShaderChunk?.map_fragment;
  if (!source?.includes(marker)) {
    throw new Error('Placeable coloring requires the Three.js diffuse map shader chunk');
  }
  const paintChunk = paint
    ? `
    bool shelfUv = all(greaterThanEqual(vMapUv, uShelfPaintUv.xy))
      && all(lessThanEqual(vMapUv, uShelfPaintUv.zw));
    bool shelfFrame = abs(vShelfPaintPosition.x) >= uShelfPaintFrame.x
      || vShelfPaintPosition.y >= uShelfPaintFrame.y
      || vShelfPaintPosition.y <= uShelfPaintFrame.z;
    if (shelfUv && shelfFrame
      && sampledDiffuseColor.g > max(sampledDiffuseColor.r, sampledDiffuseColor.b) * 1.05) {
      float shade = dot(sampledDiffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))
        / uShelfPaintLuminance;
      sampledDiffuseColor.rgb = uShelfPaintColor * shade;
    }
    `
    : '';
  const clothChunk = cloth
    ? `
    for (int region = 0; region < ${masks.length}; region++) {
      if (all(greaterThanEqual(vMapUv, uClothPaintRects[region].xy))
        && all(lessThanEqual(vMapUv, uClothPaintRects[region].zw))
        ${
          bedding
            ? `&& all(greaterThanEqual(vClothPaintPosition, uClothPaintMin[region]))
        && all(lessThanEqual(vClothPaintPosition, uClothPaintMax[region]))`
            : ''
        }) {
        float clothShade = dot(sampledDiffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))
          / uClothPaintLuminance[region];
        sampledDiffuseColor.rgb = uClothPaintColors[region] * clothShade;
        break;
      }
    }
    `
    : '';
  // Keep texture brightness, UVs and alpha; biome tinting composes after shelf paint.
  const chunk = source.replace(
    marker,
    `${paintChunk}${clothChunk}${tint ? 'sampledDiffuseColor.rgb = vec3(dot(sampledDiffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)));' : ''}
    ${marker}`
  );
  const originalCompile = material.onBeforeCompile;
  const originalKey = material.customProgramCacheKey();
  material.onBeforeCompile = function (shader, renderer) {
    originalCompile.call(this, shader, renderer);
    if (!shader.fragmentShader.includes('#include <map_fragment>')) {
      throw new Error('Placeable material is missing its diffuse map shader seam');
    }
    if (cloth) {
      if (!this.map) throw new Error('Cloth recoloring requires its authored diffuse texture');
      shader.uniforms.uClothPaintColors = {
        value: cloth.colors.map((color) => new three.Color(color)),
      };
      shader.uniforms.uClothPaintRects = {
        value: masks.map((mask) => new three.Vector4(...mask.uvMin, ...mask.uvMax)),
      };
      shader.uniforms.uClothPaintLuminance = { value: masks.map((mask) => mask.luminance) };
      shader.fragmentShader = `
      uniform vec3 uClothPaintColors[${masks.length}];
      uniform vec4 uClothPaintRects[${masks.length}];
      uniform float uClothPaintLuminance[${masks.length}];
      ${shader.fragmentShader}`;
      if (bedding) {
        if (!shader.vertexShader.includes('#include <begin_vertex>'))
          throw new Error('Bedding recolouring requires the model-position shader seam');
        shader.uniforms.uClothPaintMin = {
          value: masks.map((mask) => new three.Vector3(...mask.min)),
        };
        shader.uniforms.uClothPaintMax = {
          value: masks.map((mask) => new three.Vector3(...mask.max)),
        };
        shader.vertexShader = `varying vec3 vClothPaintPosition;\n${shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvClothPaintPosition = position;'
        )}`;
        shader.fragmentShader = `
        varying vec3 vClothPaintPosition;
        uniform vec3 uClothPaintMin[${masks.length}];
        uniform vec3 uClothPaintMax[${masks.length}];
        ${shader.fragmentShader}`;
      }
    }
    if (paint) {
      if (!this.map) throw new Error('Shelf painting requires its authored diffuse texture');
      if (!shader.vertexShader.includes('#include <begin_vertex>'))
        throw new Error('Shelf painting requires the model-position shader seam');
      const mask = HEARTHFOLD_SHELF_PAINT_MASK;
      shader.uniforms.uShelfPaintColor = { value: new three.Color(shelfPaint) };
      shader.uniforms.uShelfPaintUv = { value: new three.Vector4(...mask.uvMin, ...mask.uvMax) };
      shader.uniforms.uShelfPaintFrame = {
        value: new three.Vector3(mask.sideX, mask.topY, mask.baseY),
      };
      shader.uniforms.uShelfPaintLuminance = { value: mask.referenceLuminance };
      shader.vertexShader = `varying vec3 vShelfPaintPosition;\n${shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvShelfPaintPosition = position;'
      )}`;
      shader.fragmentShader = `
      varying vec3 vShelfPaintPosition;
      uniform vec3 uShelfPaintColor;
      uniform vec4 uShelfPaintUv;
      uniform vec3 uShelfPaintFrame;
      uniform float uShelfPaintLuminance;
      ${shader.fragmentShader}`;
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', chunk);
  };
  material.customProgramCacheKey = () =>
    `${originalKey}${tint ? '|exotic-map-luma-v1' : ''}${paint ? '|hearthfold-shelf-paint-v1' : ''}${cloth ? `|hearthfold-cloth-palette-v1:${masks.length}` : ''}${bedding ? '|bedding-position-v1' : ''}`;
}
