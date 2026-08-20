/**
 * 周期数学 · 露水粒子（astronomy/dew.ts）—— 辛·露现象的晨露闪烁。
 *
 * 240 颗贴地微光粒子（吸附地形高度、相机跟随、相位闪烁加色渲染），
 * 密度 = 辛·露量 × 白昼——露量已含黎明带门控（weather 的 dawnBand），
 * 黎明草地露珠自然涌现、日出后随露蒸发消退。
 */
import * as THREE from 'three';
import { createSparkleMaterial } from '../material/material';

const DEW_PARTICLE_COUNT = 240;
const DEW_BOX_RADIUS = 40;

export class Dew {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Dew: symbol = Symbol.for('Dew');
  readonly group = new THREE.Group();

  private material: THREE.ShaderMaterial;
  private geometry: THREE.BufferGeometry;
  private positions: Float32Array;
  private groundSampler: (x: number, z: number) => number;
  private elapsedSeconds = 0;

  constructor(groundSampler: (x: number, z: number) => number) {
    this.groundSampler = groundSampler;
    this.positions = new Float32Array(DEW_PARTICLE_COUNT * 3);
    const phases = new Float32Array(DEW_PARTICLE_COUNT);
    let seed = 617;
    for (let index = 0; index < DEW_PARTICLE_COUNT; index++) {
      seed = (seed * 16807) % 2147483647;
      const x = ((seed / 2147483647) * 2 - 1) * DEW_BOX_RADIUS;
      seed = (seed * 16807) % 2147483647;
      const z = ((seed / 2147483647) * 2 - 1) * DEW_BOX_RADIUS;
      seed = (seed * 16807) % 2147483647;
      const phase = (seed / 2147483647) * Math.PI * 2;
      const offset = index * 3;
      this.positions[offset] = x;
      this.positions[offset + 1] = 0;
      this.positions[offset + 2] = z;
      phases[index] = phase;
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    this.material = createSparkleMaterial({ color: '#eaf6ff', baseSize: 0.9 });
    this.group.add(new THREE.Points(this.geometry, this.material));
    this.group.visible = false;
    this.group.renderOrder = 25;
  }

  update(
    deltaTime: number,
    cameraPosition: { x: number; y: number; z: number },
    dewAmount: number,
    daylight: number,
  ): void {
    // 露珠只在黎明/白昼带（日出前后），夜间完全隐没——修复夜间白色闪烁
    const daylightAmount = Math.min(1, Math.max(0, daylight));
    const dawnRaw = daylightAmount <= 0.04 ? 0 : daylightAmount >= 0.3 ? 1 : (daylightAmount - 0.04) / 0.26;
    const dawnGate = dawnRaw * dawnRaw * (3 - 2 * dawnRaw);
    const density = Math.min(1, Math.max(0, dewAmount)) * dawnGate;
    this.group.visible = density > 0.015;
    this.group.position.set(cameraPosition.x, 0, cameraPosition.z);
    if (!this.group.visible) return;
    this.elapsedSeconds += deltaTime;
    (this.material.uniforms.uOpacity.value as number) = density * 0.85;
    (this.material.uniforms.uTime.value as number) = this.elapsedSeconds;
    const cameraY = cameraPosition.y;
    for (let index = 0; index < DEW_PARTICLE_COUNT; index++) {
      const offset = index * 3;
      const worldX = this.positions[offset] + this.group.position.x;
      const worldZ = this.positions[offset + 2] + this.group.position.z;
      this.positions[offset + 1] = this.groundSampler(worldX, worldZ) - cameraY + 0.25;
    }
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}
