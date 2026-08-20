/**
 * 周期数学 · 天空（astronomy/sky.ts）—— shader 绘制的动态天空（v2.15）。
 *
 * NDC 全屏三角天空（钉在远裁剪面）：天顶→地平线连续渐变 + 暖色带，
 * 再叠加三大天气视觉（纯片元着色器，无后处理）：
 *   黎明/黄昏 —— 民用暮光贴地平线暖橙（黎明色×露、黄昏色×灯）、航海暮光加深天顶；
 *   彩虹 —— 反日点（−太阳方向）为中心的主虹 42°/副虹 51°，色散取色；
 *   阴天 —— 天顶/地平线向灰调推移（aster 侧混色后传入）。
 */
import * as THREE from 'three';
import { SKY_VERTEX_CHUNK, SKY_FRAGMENT_CHUNK } from '../shader/chunks';

export interface SkyUpdate {
  zenithColor: THREE.Color;
  horizonColor: THREE.Color;
  horizonWarmth: number;
  /** 太阳方向（世界坐标，反日点 = −方向，彩虹几何基准） */
  sunDirection: THREE.Vector3;
  dawnColor: THREE.Color;
  duskColor: THREE.Color;
  /** 航海暮光量（0..1，太阳 −12° ~ −6°） */
  nauticalTwilight: number;
  /** 黎明色量（民用暮光 × 升日 × 露现象 × 通道） */
  dawnAmount: number;
  /** 黄昏色量（民用暮光 × 落日 × 灯现象 × 通道） */
  duskAmount: number;
  /** 彩虹强度（雨 × 白昼 × 太阳高度门 × 通道，几何已含反日点） */
  rainbowStrength: number;
}

export class Sky {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Sky: symbol = Symbol.for('Sky');
  readonly mesh: THREE.Mesh;

  private material: THREE.ShaderMaterial;

  constructor() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.material = new THREE.ShaderMaterial({
      transparent: false,
      depthWrite: false,
      depthTest: true,
      uniforms: {
        uZenithColor: { value: new THREE.Color('#4a90d9') },
        uHorizonColor: { value: new THREE.Color('#cfe8f5') },
        uHorizonWarmColor: { value: new THREE.Color('#ffc9a0') },
        uHorizonWarmth: { value: 0 },
        uSunDirection: { value: new THREE.Vector3(0, 0.8, 0.3).normalize() },
        uDawnColor: { value: new THREE.Color('#f2c78f') },
        uDuskColor: { value: new THREE.Color('#d97a52') },
        uNauticalTwilight: { value: 0 },
        uDawnAmount: { value: 0 },
        uDuskAmount: { value: 0 },
        uRainbowStrength: { value: 0 },
      },
      vertexShader: SKY_VERTEX_CHUNK,
      fragmentShader: SKY_FRAGMENT_CHUNK,
    });
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.renderOrder = -1000;
    this.mesh.frustumCulled = false;
  }

  update(update: SkyUpdate): void {
    const uniforms = this.material.uniforms;
    (uniforms.uZenithColor.value as THREE.Color).copy(update.zenithColor);
    (uniforms.uHorizonColor.value as THREE.Color).copy(update.horizonColor);
    uniforms.uHorizonWarmth.value = update.horizonWarmth;
    (uniforms.uSunDirection.value as THREE.Vector3).copy(update.sunDirection);
    (uniforms.uDawnColor.value as THREE.Color).copy(update.dawnColor);
    (uniforms.uDuskColor.value as THREE.Color).copy(update.duskColor);
    uniforms.uNauticalTwilight.value = update.nauticalTwilight;
    uniforms.uDawnAmount.value = update.dawnAmount;
    uniforms.uDuskAmount.value = update.duskAmount;
    uniforms.uRainbowStrength.value = update.rainbowStrength;
  }
}
