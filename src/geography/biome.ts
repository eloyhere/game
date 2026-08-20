/**
 * 周期数学 · 纬度生物群落（geography/biome.ts）—— 纬度/海拔/干湿 → 群落映射。
 *
 * 群落由 |纬度| 决定：北极（>66°）苔原、寒温带（50°~66°）针叶林、温带（23°~50°）阔叶林、
 * 亚热带（10°~23°）混交林、热带（0°~10°）雨林；高山带（海拔 > 26）压过纬度取苔原；
 * 干旱带（中纬度且癸·雨概率饱和 < 0.25）取荒漠灌丛。
 * 群落只决定形态与色板（无贴图、Cylinder/Cone/Sphere/Torus、低分段平直法线）；
 * 荣枯与密度仍由四柱干支评分驱动（甲·树/乙·草/丁·花）——评分变化经 Task 缓慢重绘。
 */
export type BiomeName = 'Arctic' | 'Boreal' | 'Temperate' | 'Subtropical' | 'Tropical' | 'Arid';

export interface BiomeProfile {
  name: BiomeName;
  /** 树高比例（相对 4.0 基准干高） */
  treeScale: number;
  crownKind: 'cone' | 'coneStack' | 'sphere' | 'umbrella' | 'sphereStack' | 'shrub';
  trunkColor: [number, number, number];
  crownColor: [number, number, number];
  grassColor: [number, number, number];
  grassHeightMinimum: number;
  grassHeightMaximum: number;
  flowerColor: [number, number, number];
  flowerScaleMinimum: number;
  flowerScaleMaximum: number;
}

export const BIOME_PROFILES: Record<BiomeName, BiomeProfile> = {
  Arctic: {
    name: 'Arctic', treeScale: 0.55, crownKind: 'cone',
    trunkColor: [0.42, 0.36, 0.24], crownColor: [0.42, 0.54, 0.35],
    grassColor: [0.42, 0.54, 0.35], grassHeightMinimum: 0.35, grassHeightMaximum: 0.65,
    flowerColor: [0.55, 0.44, 0.23], flowerScaleMinimum: 0.5, flowerScaleMaximum: 0.8,
  },
  Boreal: {
    name: 'Boreal', treeScale: 0.85, crownKind: 'coneStack',
    trunkColor: [0.54, 0.42, 0.21], crownColor: [0.31, 0.48, 0.23],
    grassColor: [0.49, 0.63, 0.3], grassHeightMinimum: 0.6, grassHeightMaximum: 1.0,
    flowerColor: [0.83, 0.63, 0.09], flowerScaleMinimum: 0.8, flowerScaleMaximum: 1.1,
  },
  Temperate: {
    name: 'Temperate', treeScale: 1.0, crownKind: 'sphere',
    trunkColor: [0.6, 0.48, 0.24], crownColor: [0.49, 0.66, 0.3],
    grassColor: [0.49, 0.66, 0.3], grassHeightMinimum: 0.6, grassHeightMaximum: 1.0,
    flowerColor: [0.83, 0.63, 0.09], flowerScaleMinimum: 0.8, flowerScaleMaximum: 1.1,
  },
  Subtropical: {
    name: 'Subtropical', treeScale: 0.95, crownKind: 'umbrella',
    trunkColor: [0.65, 0.54, 0.35], crownColor: [0.61, 0.8, 0.4],
    grassColor: [0.55, 0.7, 0.32], grassHeightMinimum: 0.9, grassHeightMaximum: 1.4,
    flowerColor: [0.76, 0.09, 0.36], flowerScaleMinimum: 0.9, flowerScaleMaximum: 1.3,
  },
  Tropical: {
    name: 'Tropical', treeScale: 1.3, crownKind: 'sphereStack',
    trunkColor: [0.55, 0.44, 0.23], crownColor: [0.3, 0.55, 0.23],
    grassColor: [0.3, 0.55, 0.23], grassHeightMinimum: 1.2, grassHeightMaximum: 1.8,
    flowerColor: [0.76, 0.09, 0.36], flowerScaleMinimum: 1.0, flowerScaleMaximum: 1.5,
  },
  Arid: {
    name: 'Arid', treeScale: 0.5, crownKind: 'shrub',
    trunkColor: [0.6, 0.48, 0.24], crownColor: [0.61, 0.8, 0.4],
    grassColor: [0.42, 0.54, 0.35], grassHeightMinimum: 0.35, grassHeightMaximum: 0.65,
    flowerColor: [0.83, 0.63, 0.09], flowerScaleMinimum: 0.5, flowerScaleMaximum: 0.8,
  },
};

/** 群落判定：海拔（高山带）优先于纬度；中纬度少雨（癸·雨概率低）→ 干旱带 */
export const biomeAt = (latitudeDegrees: number, elevation: number, wetness: number): BiomeName => {
  const absolute = Math.abs(latitudeDegrees);
  if (elevation > 26) return 'Arctic';
  if (absolute > 66) return 'Arctic';
  if (absolute > 50) return 'Boreal';
  if (absolute > 23) return wetness < 0.25 ? 'Arid' : 'Temperate';
  if (absolute > 10) return 'Subtropical';
  return 'Tropical';
}
