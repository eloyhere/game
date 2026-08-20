/**
 * 周期数学 · 风（astronomy/wind.ts）—— 乙·风的可见吹动效果（气流线粒子）。
 *
 * 相机跟随气流线（水平短线、加色、沿固定风场方向漂移，上下轻摆），
 * 等级 1..3 由风量分档（长度/速度/不透明度随等级），
 * 植被摆动/雨滴漂移/光束闪烁按风等级在 world 侧换算加强。
 */
import * as THREE from 'three';

const WIND_STREAK_COUNT = 110;
const WIND_BOX_RADIUS = 30;
const WIND_DIRECTION_X = 0.62;
const WIND_DIRECTION_Z = 0.78;

export class Wind {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Wind: symbol = Symbol.for('Wind');
  readonly group = new THREE.Group();

  private material: THREE.LineBasicMaterial;
  private geometry: THREE.BufferGeometry;
  private positions: Float32Array;
  private baseHeights: Float32Array;
  private swayPhases: Float32Array;
  private elapsedSeconds = 0;

  constructor() {
    this.positions = new Float32Array(WIND_STREAK_COUNT * 6);
    this.baseHeights = new Float32Array(WIND_STREAK_COUNT);
    this.swayPhases = new Float32Array(WIND_STREAK_COUNT);
    let seed = 811;
    for (let index = 0; index < WIND_STREAK_COUNT; index++) {
      seed = (seed * 16807) % 2147483647;
      const x = ((seed / 2147483647) * 2 - 1) * WIND_BOX_RADIUS;
      seed = (seed * 16807) % 2147483647;
      const z = ((seed / 2147483647) * 2 - 1) * WIND_BOX_RADIUS;
      seed = (seed * 16807) % 2147483647;
      const height = 0.4 + (seed / 2147483647) * 2.2;
      seed = (seed * 16807) % 2147483647;
      const phase = (seed / 2147483647) * Math.PI * 2;
      this.baseHeights[index] = height;
      this.swayPhases[index] = phase;
      const offset = index * 6;
      this.positions[offset] = x;
      this.positions[offset + 1] = height;
      this.positions[offset + 2] = z;
      this.positions[offset + 3] = x + WIND_DIRECTION_X;
      this.positions[offset + 4] = height;
      this.positions[offset + 5] = z + WIND_DIRECTION_Z;
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.material = new THREE.LineBasicMaterial({
      color: '#d5e6f2',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.group.add(new THREE.LineSegments(this.geometry, this.material));
    this.group.visible = false;
    this.group.renderOrder = 18;
  }

  update(
    deltaTime: number,
    cameraPosition: { x: number; y: number; z: number },
    windAmount: number,
    daylight: number,
  ): void {
    const wind = Math.min(1, Math.max(0, windAmount));
    const windLevel = wind <= 0.01 ? 0 : wind < 0.25 ? 1 : wind < 0.6 ? 2 : 3;
    this.group.visible = windLevel > 0;
    this.group.position.set(cameraPosition.x, 0, cameraPosition.z);
    if (!this.group.visible) return;
    this.elapsedSeconds += deltaTime;
    const day = Math.min(1, Math.max(0, daylight));
    const dayRaw = day <= 0.05 ? 0 : day >= 0.25 ? 1 : (day - 0.05) / 0.2;
    const dayGate = dayRaw * dayRaw * (3 - 2 * dayRaw);
    this.material.opacity = (0.09 + 0.05 * windLevel) * dayGate;
    const speed = (5 + 4 * windLevel) * (0.5 + 0.5 * wind);
    const streakLength = 0.8 + 0.5 * windLevel;
    const stepX = WIND_DIRECTION_X * speed * deltaTime;
    const stepZ = WIND_DIRECTION_Z * speed * deltaTime;
    const cameraY = cameraPosition.y;
    for (let index = 0; index < WIND_STREAK_COUNT; index++) {
      const offset = index * 6;
      this.positions[offset] += stepX;
      this.positions[offset + 2] += stepZ;
      const bob = this.baseHeights[index] + 0.3 * Math.sin(this.elapsedSeconds * 2 + this.swayPhases[index]) + 0.4 * Math.max(0, cameraY);
      this.positions[offset + 1] = bob;
      this.positions[offset + 3] = this.positions[offset] + WIND_DIRECTION_X * streakLength;
      this.positions[offset + 4] = bob;
      this.positions[offset + 5] = this.positions[offset + 2] + WIND_DIRECTION_Z * streakLength;
      // 出盒回卷：从对侧重新进入
      if (this.positions[offset] > WIND_BOX_RADIUS) this.positions[offset] -= WIND_BOX_RADIUS * 2;
      if (this.positions[offset] < -WIND_BOX_RADIUS) this.positions[offset] += WIND_BOX_RADIUS * 2;
      if (this.positions[offset + 2] > WIND_BOX_RADIUS) this.positions[offset + 2] -= WIND_BOX_RADIUS * 2;
      if (this.positions[offset + 2] < -WIND_BOX_RADIUS) this.positions[offset + 2] += WIND_BOX_RADIUS * 2;
    }
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}
