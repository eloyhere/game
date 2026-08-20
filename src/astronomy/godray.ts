/**
 * 周期数学 · 丁达尔光束（astronomy/godray.ts）—— 雨雾体积光（第三批）。
 *
 * 场景内加色光束网格：16 片软边竖面沿太阳方位散布（双面加色、顶点色权重、
 * 风驱闪烁），落点贴合地形高度——无后处理、MSAA 友好。
 * 强度 = saturated(己·雾 + 癸·雨) × 白昼 × 太阳低角窗(0°~35°) × sky.godray 通道（world 计算）。
 */
import * as THREE from 'three';
import { createGodRayMaterial } from '../material/material';

const SHAFT_COUNT = 16;
const SHAFT_MIN_DISTANCE = 60;
const SHAFT_DISTANCE_SPAN = 110;
const SHAFT_MIN_HEIGHT = 150;
const SHAFT_HEIGHT_SPAN = 160;
const SHAFT_MIN_WIDTH = 10;
const SHAFT_WIDTH_SPAN = 20;

interface GodRayShaft {
  mesh: THREE.Mesh;
  azimuthOffset: number;
  distance: number;
  height: number;
  weight: number;
  flickerPhase: number;
  weightAttribute: THREE.BufferAttribute;
}

export class GodRaySystem {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly GodRaySystem: symbol = Symbol.for('GodRaySystem');
  readonly group = new THREE.Group();

  private material: THREE.ShaderMaterial;
  private shafts: GodRayShaft[] = [];
  private groundSampler: (x: number, z: number) => number;
  private elapsedSeconds = 0;

  constructor(groundSampler: (x: number, z: number) => number) {
    this.groundSampler = groundSampler;
    this.material = createGodRayMaterial({ color: '#ffe3b0' });
    let seed = 233;
    for (let index = 0; index < SHAFT_COUNT; index++) {
      seed = (seed * 16807) % 2147483647;
      const azimuthOffset = ((seed / 2147483647) * 2 - 1) * 0.9;
      seed = (seed * 16807) % 2147483647;
      const distance = SHAFT_MIN_DISTANCE + (seed / 2147483647) * SHAFT_DISTANCE_SPAN;
      seed = (seed * 16807) % 2147483647;
      const height = SHAFT_MIN_HEIGHT + (seed / 2147483647) * SHAFT_HEIGHT_SPAN;
      seed = (seed * 16807) % 2147483647;
      const width = SHAFT_MIN_WIDTH + (seed / 2147483647) * SHAFT_WIDTH_SPAN;
      seed = (seed * 16807) % 2147483647;
      const weight = 0.45 + (seed / 2147483647) * 0.5;
      seed = (seed * 16807) % 2147483647;
      const flickerPhase = (seed / 2147483647) * Math.PI * 2;
      const geometry = new THREE.PlaneGeometry(1, 1);
      const weightAttribute = new THREE.BufferAttribute(new Float32Array(4).fill(weight), 1);
      geometry.setAttribute('aWeight', weightAttribute);
      const mesh = new THREE.Mesh(geometry, this.material);
      mesh.scale.set(width, height, 1);
      mesh.rotation.order = 'YXZ';
      this.shafts.push({
        mesh,
        azimuthOffset,
        distance,
        height,
        weight,
        flickerPhase,
        weightAttribute,
      });
      this.group.add(mesh);
    }
    this.group.visible = false;
    this.group.renderOrder = 15;
  }

  update(
    deltaTime: number,
    cameraPosition: { x: number; y: number; z: number },
    sunDirection: { x: number; y: number; z: number },
    godRayStrength: number,
    windAmount: number,
  ): void {
    const strength = Math.min(1, Math.max(0, godRayStrength));
    this.group.visible = strength > 0.02;
    this.group.position.set(cameraPosition.x, 0, cameraPosition.z);
    if (!this.group.visible) return;
    this.elapsedSeconds += deltaTime;
    (this.material.uniforms.uOpacity.value as number) = strength;
    const wind = Math.min(1, Math.max(0, windAmount));
    const sunAzimuth = Math.atan2(sunDirection.x, sunDirection.z);
    const sunAltitude = Math.asin(Math.min(1, Math.max(-1, sunDirection.y)));
    const lean = Math.min(1.1, Math.max(0.12, Math.abs(sunAltitude))) * 0.85;
    for (const shaft of this.shafts) {
      const azimuth = sunAzimuth + shaft.azimuthOffset;
      const localX = Math.cos(azimuth) * shaft.distance;
      const localZ = Math.sin(azimuth) * shaft.distance;
      const worldX = localX + cameraPosition.x;
      const worldZ = localZ + cameraPosition.z;
      const groundY = this.groundSampler(worldX, worldZ) - cameraPosition.y;
      shaft.mesh.position.set(localX, groundY + shaft.height * 0.5 + 0.5, localZ);
      shaft.mesh.rotation.y = azimuth;
      shaft.mesh.rotation.x = -lean;
      const flicker = 0.72 + 0.28 * Math.sin(this.elapsedSeconds * (1 + wind * 2) + shaft.flickerPhase);
      const flickeredWeight = shaft.weight * flicker;
      shaft.weightAttribute.setXYZW(0, flickeredWeight, flickeredWeight, flickeredWeight, flickeredWeight);
      shaft.weightAttribute.needsUpdate = true;
    }
  }
}
