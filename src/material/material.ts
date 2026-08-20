/**
 * 周期数学 · 材质工厂（material/material.ts）—— 组装 shader/chunks 中的 GLSL。
 * 调色板共享；uniform 命名全部使用全称单词。
 */
import * as THREE from 'three';
import {
  TERRAIN_VERTEX_CHUNK,
  TERRAIN_FRAGMENT_CHUNK,
  VEGETATION_VERTEX_CHUNK,
  VEGETATION_FRAGMENT_CHUNK,
  VEGETATION_TEXTURED_VERTEX_CHUNK,
  CANOPY_FRAGMENT_CHUNK,
  MOON_VERTEX_CHUNK,
  MOON_FRAGMENT_CHUNK,
  ILLUMINATED_VERTEX_CHUNK,
  ILLUMINATED_FRAGMENT_CHUNK,
  GOD_RAY_VERTEX_CHUNK,
  GOD_RAY_FRAGMENT_CHUNK,
  SPARKLE_VERTEX_CHUNK,
  SPARKLE_FRAGMENT_CHUNK,
} from '../shader/chunks';

/** 昼间调色板（共享：地形/植被/天空/天体） */
export const DAY_PALETTE = {
  light: new THREE.Color('#ffedc8'),
  shadow: new THREE.Color('#5d6f96'),
  sky: new THREE.Color('#9fc8ef'),
  groundBounce: new THREE.Color('#3e6b46'),
  fog: new THREE.Color('#d8ecf8'),
  zenith: new THREE.Color('#3f86d8'),
  horizon: new THREE.Color('#cfe6f7'),
  horizonWarm: new THREE.Color('#ffc9a0'),
  sun: new THREE.Color('#fff3d0'),
  moon: new THREE.Color('#c9dcff'),
};

/** 夜间调色板（共享） */
export const NIGHT_PALETTE = {
  light: new THREE.Color('#aebcff'),
  shadow: new THREE.Color('#1a2338'),
  sky: new THREE.Color('#1b2a44'),
  groundBounce: new THREE.Color('#14202e'),
  fog: new THREE.Color('#24344e'),
  zenith: new THREE.Color('#0a1226'),
  horizon: new THREE.Color('#2c3c5e'),
  horizonWarm: new THREE.Color('#ff9e6b'),
  sun: new THREE.Color('#ffd9a0'),
  moon: new THREE.Color('#e8f0ff'),
};

/** 暮光调色板（黎明/黄昏分色 + 航海暮光天顶） */
export const TWILIGHT_PALETTE = {
  dawn: new THREE.Color('#f2c78f'),
  dusk: new THREE.Color('#d97a52'),
  nauticalZenith: new THREE.Color('#232841'),
};

/** 阴天调色板（天空灰化目标色） */
export const OVERCAST_PALETTE = {
  zenith: new THREE.Color('#6d7885'),
  horizon: new THREE.Color('#9aa6b2'),
};

/** 云体调色板（晴 → 阴 → 雷暴 → 闪电照亮） */
export const CLOUD_PALETTE = {
  base: new THREE.Color('#ffffff'),
  overcast: new THREE.Color('#8b95a1'),
  storm: new THREE.Color('#39404c'),
  flash: new THREE.Color('#aec0dc'),
};

export interface TerrainMaterialOptions {
  lightDirection: THREE.Vector3;
  lightColor: THREE.ColorRepresentation;
  shadowColor: THREE.ColorRepresentation;
  skyColor: THREE.ColorRepresentation;
  groundColor: THREE.ColorRepresentation;
  fogColor: THREE.ColorRepresentation;
  fogNearDistance: number;
  fogFarDistance: number;
}

export const createTerrainMaterial = (options: TerrainMaterialOptions): THREE.ShaderMaterial => {
  return new THREE.ShaderMaterial({
    uniforms: {
      uElevationEnergy: { value: 1 },
      uLaplaceAmplitude: { value: 0 },
      uLaplaceDecay: { value: 0.004 },
      uMellinAmplitude: { value: 0 },
      uWaveletAmplitude: { value: 0 },
      uWaveletFrequency: { value: 0.084 },
      uWaveletWidth: { value: 56 },
      uChirpAmplitude: { value: 0 },
      uChirpStartFrequency: { value: 0.06 },
      uChirpSweepRate: { value: 0.0001 },
      uChirpWidth: { value: 340 },
      uFourierAmplitude: { value: new THREE.Vector4(0, 0, 0, 0) },
      uFourierFrequency: { value: new THREE.Vector4(0.02, 0.03, 0.04, 0.05) },
      uFourierPhase: { value: new THREE.Vector4(0, 0, 0, 0) },
      uAutumnTint: { value: 0 },
      uFrostTint: { value: 0 },
      uWetTint: { value: 0 },
      uLightDirection: { value: options.lightDirection.clone() },
      uLightColor: { value: new THREE.Color(options.lightColor) },
      uShadowColor: { value: new THREE.Color(options.shadowColor) },
      uSkyColor: { value: new THREE.Color(options.skyColor) },
      uGroundColor: { value: new THREE.Color(options.groundColor) },
      uFogColor: { value: new THREE.Color(options.fogColor) },
      uFogNearDistance: { value: options.fogNearDistance },
      uFogFarDistance: { value: options.fogFarDistance },
      uCameraPosition: { value: new THREE.Vector3() },
    },
    vertexShader: TERRAIN_VERTEX_CHUNK,
    fragmentShader: TERRAIN_FRAGMENT_CHUNK,
  });
}

export interface VegetationMaterialOptions {
  lightDirection: THREE.Vector3;
  lightColor: THREE.ColorRepresentation;
  shadowColor: THREE.ColorRepresentation;
  skyColor: THREE.ColorRepresentation;
  groundColor: THREE.ColorRepresentation;
  fogColor: THREE.ColorRepresentation;
  fogNearDistance: number;
  fogFarDistance: number;
  /** 物候缩放下限（0..1）：死/绝（能量 ≤ 0）时整体消亡取 0 */
  phenologyMinimum?: number;
  /** 物候缩放锚点高度：锚点以上的几何绕锚点缩放（树冠取干顶高度，荣枯不落地；草/花取 0） */
  phenologyAnchor?: number;
}

/** 不透明植被（草/树干/花），实例属性 aColor/aParams，几何属性 aGeometryColor */
export const createVegetationMaterial = (options: VegetationMaterialOptions): THREE.ShaderMaterial => {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uWindStrength: { value: 0 },
      uPhenology: { value: 1 },
      uPhenologyMinimum: { value: options.phenologyMinimum ?? 0 },
      uPhenologyAnchor: { value: options.phenologyAnchor ?? 0 },
      uAutumnTint: { value: 0 },
      uFrostTint: { value: 0 },
      uWetTint: { value: 0 },
      uLightDirection: { value: options.lightDirection.clone() },
      uLightColor: { value: new THREE.Color(options.lightColor) },
      uShadowColor: { value: new THREE.Color(options.shadowColor) },
      uSkyColor: { value: new THREE.Color(options.skyColor) },
      uGroundColor: { value: new THREE.Color(options.groundColor) },
      uFogColor: { value: new THREE.Color(options.fogColor) },
      uFogNearDistance: { value: options.fogNearDistance },
      uFogFarDistance: { value: options.fogFarDistance },
      uCameraPosition: { value: new THREE.Vector3() },
    },
    vertexShader: VEGETATION_VERTEX_CHUNK,
    fragmentShader: VEGETATION_FRAGMENT_CHUNK,
  });
}

export interface CanopyMaterialOptions extends VegetationMaterialOptions {
  map: THREE.Texture;
}

/** 树冠（贴图 cutout，alphaTest），实例属性 aColor/aParams */
export const createCanopyMaterial = (options: CanopyMaterialOptions): THREE.ShaderMaterial => {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uWindStrength: { value: 0 },
      uMap: { value: options.map },
      uLightDirection: { value: options.lightDirection.clone() },
      uLightColor: { value: new THREE.Color(options.lightColor) },
      uShadowColor: { value: new THREE.Color(options.shadowColor) },
      uSkyColor: { value: new THREE.Color(options.skyColor) },
      uGroundColor: { value: new THREE.Color(options.groundColor) },
      uFogColor: { value: new THREE.Color(options.fogColor) },
      uFogNearDistance: { value: options.fogNearDistance },
      uFogFarDistance: { value: options.fogFarDistance },
      uCameraPosition: { value: new THREE.Vector3() },
    },
    vertexShader: VEGETATION_TEXTURED_VERTEX_CHUNK,
    fragmentShader: CANOPY_FRAGMENT_CHUNK,
  });
}

export interface MoonMaterialOptions {
  sunDirection: THREE.Vector3;
}

export const createMoonMaterial = (options: MoonMaterialOptions): THREE.ShaderMaterial => {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDirection: { value: options.sunDirection.clone() },
      uEclipse: { value: 0 },
    },
    vertexShader: MOON_VERTEX_CHUNK,
    fragmentShader: MOON_FRAGMENT_CHUNK,
  });
}

export interface IlluminatedMaterialOptions {
  lightPosition: THREE.Vector3;
  surfaceColor: THREE.ColorRepresentation;
}

export const createIlluminatedMaterial = (options: IlluminatedMaterialOptions): THREE.ShaderMaterial => {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLightPosition: { value: options.lightPosition.clone() },
      uSurfaceColor: { value: new THREE.Color(options.surfaceColor) },
      uEclipse: { value: 0 },
    },
    vertexShader: ILLUMINATED_VERTEX_CHUNK,
    fragmentShader: ILLUMINATED_FRAGMENT_CHUNK,
  });
}

export interface GodRayMaterialOptions {
  color: THREE.ColorRepresentation;
}

/** 丁达尔光束（软边竖面 + 顶点权重 + 加色混合；强度经 uOpacity 全局调制） */
export const createGodRayMaterial = (options: GodRayMaterialOptions): THREE.ShaderMaterial => {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uOpacity: { value: 0 },
      uColor: { value: new THREE.Color(options.color) },
    },
    vertexShader: GOD_RAY_VERTEX_CHUNK,
    fragmentShader: GOD_RAY_FRAGMENT_CHUNK,
  });
}

export interface SparkleMaterialOptions {
  color: THREE.ColorRepresentation;
  baseSize: number;
}

/** 闪烁粒子（星星/露珠通用：点精灵 + 相位闪烁 + 加色；aPhase 属性每粒子相位） */
export const createSparkleMaterial = (options: SparkleMaterialOptions): THREE.ShaderMaterial => {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(options.color) },
      uBaseSize: { value: options.baseSize },
      uOpacity: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: SPARKLE_VERTEX_CHUNK,
    fragmentShader: SPARKLE_FRAGMENT_CHUNK,
  });
}
