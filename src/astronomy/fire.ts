/**
 * 周期数学 · 篝火（astronomy/fire.ts）—— 丙·火的燃烧效果（营地篝火）。
 *
 * 三处确定性营地篝火（交错原木 + 石环 + 加色火光晕 + 上升火星粒子），
 * 火势等级 = 丙·火现象能量（1..3，天气系统 summerEnergy），夜间更盛
 * （夜色越深火光越显），火星用 SPARKLE 材质相位闪烁、贴地形放置。
 */
import * as THREE from 'three';
import { createSparkleMaterial } from '../material/material';

const CAMPFIRE_COUNT = 3;
const EMBER_COUNT_PER_FIRE = 56;
const EMBER_RISE_HEIGHT = 3.2;

export class Fire {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Fire: symbol = Symbol.for('Fire');
  readonly group = new THREE.Group();

  private emberPositions: Float32Array;
  private emberGeometry: THREE.BufferGeometry;
  private emberMaterial: THREE.ShaderMaterial;
  private emberOriginsX: Float32Array;
  private emberOriginsY: Float32Array;
  private emberOriginsZ: Float32Array;
  private emberSpeeds: Float32Array;
  private glowMaterial: THREE.SpriteMaterial;
  private glowSprites: THREE.Sprite[] = [];
  private groundSampler: (x: number, z: number) => number;
  private elapsedSeconds = 0;

  constructor(groundSampler: (x: number, z: number) => number) {
    this.groundSampler = groundSampler;
    const totalEmbers = CAMPFIRE_COUNT * EMBER_COUNT_PER_FIRE;
    this.emberPositions = new Float32Array(totalEmbers * 3);
    this.emberOriginsX = new Float32Array(totalEmbers);
    this.emberOriginsY = new Float32Array(totalEmbers);
    this.emberOriginsZ = new Float32Array(totalEmbers);
    this.emberSpeeds = new Float32Array(totalEmbers);
    const emberPhases = new Float32Array(totalEmbers);

    // 火光晕纹理（径向渐变，加色）
    const glowTexture = this.buildGlowTexture();
    this.glowMaterial = new THREE.SpriteMaterial({
      map: glowTexture,
      color: '#ff9a3c',
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0,
    });

    const logMaterial = new THREE.MeshBasicMaterial({ color: '#5a4428' });
    const stoneMaterial = new THREE.MeshBasicMaterial({ color: '#8a8f98' });
    const logGeometry = new THREE.CylinderGeometry(0.06, 0.06, 0.85, 6);
    logGeometry.rotateZ(Math.PI / 2);
    const stoneGeometry = new THREE.SphereGeometry(0.14, 6, 5);

    let seed = 1991;
    for (let fireIndex = 0; fireIndex < CAMPFIRE_COUNT; fireIndex++) {
      seed = (seed * 16807) % 2147483647;
      const azimuth = (seed / 2147483647) * Math.PI * 2;
      seed = (seed * 16807) % 2147483647;
      const radius = 110 + (seed / 2147483647) * 150;
      const fireX = Math.cos(azimuth) * radius;
      const fireZ = Math.sin(azimuth) * radius;
      const fireY = this.groundSampler(fireX, fireZ);
      // 三根交错原木
      for (let logIndex = 0; logIndex < 3; logIndex++) {
        const log = new THREE.Mesh(logGeometry, logMaterial);
        log.position.set(fireX, fireY + 0.1, fireZ);
        log.rotation.y = (Math.PI / 3) * logIndex;
        this.group.add(log);
      }
      // 石环
      for (let stoneIndex = 0; stoneIndex < 6; stoneIndex++) {
        const stone = new THREE.Mesh(stoneGeometry, stoneMaterial);
        const stoneAngle = (Math.PI / 3) * stoneIndex;
        stone.position.set(fireX + Math.cos(stoneAngle) * 0.55, fireY + 0.12, fireZ + Math.sin(stoneAngle) * 0.55);
        this.group.add(stone);
      }
      // 光晕
      const glow = new THREE.Sprite(this.glowMaterial);
      glow.position.set(fireX, fireY + 0.6, fireZ);
      glow.scale.set(9, 9, 1);
      this.glowSprites.push(glow);
      this.group.add(glow);
      // 火星
      for (let emberIndex = 0; emberIndex < EMBER_COUNT_PER_FIRE; emberIndex++) {
        const index = fireIndex * EMBER_COUNT_PER_FIRE + emberIndex;
        seed = (seed * 16807) % 2147483647;
        const offsetX = (seed / 2147483647 - 0.5) * 0.7;
        seed = (seed * 16807) % 2147483647;
        const offsetZ = (seed / 2147483647 - 0.5) * 0.7;
        seed = (seed * 16807) % 2147483647;
        const speed = 0.55 + (seed / 2147483647) * 0.55;
        seed = (seed * 16807) % 2147483647;
        const phase = (seed / 2147483647) * Math.PI * 2;
        this.emberOriginsX[index] = fireX + offsetX;
        this.emberOriginsY[index] = fireY + 0.3;
        this.emberOriginsZ[index] = fireZ + offsetZ;
        this.emberSpeeds[index] = speed;
        emberPhases[index] = phase;
        const offset = index * 3;
        this.emberPositions[offset] = this.emberOriginsX[index];
        this.emberPositions[offset + 1] = this.emberOriginsY[index] + phase * 0.4;
        this.emberPositions[offset + 2] = this.emberOriginsZ[index];
      }
    }
    this.emberGeometry = new THREE.BufferGeometry();
    this.emberGeometry.setAttribute('position', new THREE.BufferAttribute(this.emberPositions, 3));
    this.emberGeometry.setAttribute('aPhase', new THREE.BufferAttribute(emberPhases, 1));
    this.emberMaterial = createSparkleMaterial({ color: '#ffb066', baseSize: 1.6 });
    this.group.add(new THREE.Points(this.emberGeometry, this.emberMaterial));
    this.group.renderOrder = 26;
  }

  update(deltaTime: number, fireEnergy: number, nightFactor: number): void {
    const energy = Math.min(1, Math.max(0, fireEnergy));
    const fireLevel = energy <= 0.01 ? 0 : 1 + Math.min(2, Math.round(2 * energy));
    const night = Math.min(1, Math.max(0, nightFactor));
    this.elapsedSeconds += deltaTime;
    (this.emberMaterial.uniforms.uOpacity.value as number) =
      (fireLevel / 3) * (0.45 + 0.55 * night) * 0.9;
    (this.emberMaterial.uniforms.uTime.value as number) = this.elapsedSeconds;
    for (let index = 0; index < this.glowSprites.length; index++) {
      const flicker = 0.82 + 0.18 * Math.sin(this.elapsedSeconds * 6.3 + index * 2.1);
      this.glowSprites[index].material.opacity = 0.15 * fireLevel * (0.4 + 0.6 * night) * flicker;
      this.glowSprites[index].scale.setScalar(8 + 1.2 * fireLevel * flicker);
    }
    if (fireLevel === 0) return;
    const riseSpeed = (0.7 + 0.45 * fireLevel) * deltaTime;
    for (let index = 0; index < CAMPFIRE_COUNT * EMBER_COUNT_PER_FIRE; index++) {
      const offset = index * 3;
      this.emberPositions[offset + 1] += riseSpeed * this.emberSpeeds[index];
      this.emberPositions[offset] = this.emberOriginsX[index] + 0.18 * Math.sin(this.elapsedSeconds * 1.7 + index * 0.61);
      this.emberPositions[offset + 2] = this.emberOriginsZ[index] + 0.18 * Math.cos(this.elapsedSeconds * 1.3 + index * 0.47);
      if (this.emberPositions[offset + 1] > this.emberOriginsY[index] + EMBER_RISE_HEIGHT) {
        this.emberPositions[offset + 1] = this.emberOriginsY[index] + 0.05;
      }
    }
    (this.emberGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  /** 火光晕纹理（程序化径向渐变 DataTexture——无 DOM 环境可用） */
  private buildGlowTexture(): THREE.DataTexture {
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const distance = Math.hypot(x - size / 2, y - size / 2) / (size / 2);
        const falloff = Math.min(1, Math.max(0, 1 - distance));
        const alpha = falloff * falloff;
        const index = (y * size + x) * 4;
        data[index] = 255;
        data[index + 1] = Math.round(120 + 70 * falloff);
        data[index + 2] = Math.round(40 + 30 * falloff);
        data[index + 3] = Math.round(alpha * 255);
      }
    }
    const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    texture.needsUpdate = true;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }
}
