/**
 * 周期数学 · 降水（astronomy/precipitation.ts）—— 雨滴/雪片视觉（第二批·事件层）。
 *
 * 相机跟随雨幕：320 条双顶点线段（加色混合，顶点色上暗下亮呈拖尾），
 * 下落速度 × 癸·雨量、水平漂移 × 乙·风、雪模式慢速摇曳（气温门槛已由天气系统给出）。
 * 雨丝落到地形高度（groundSampler 采样）即回收重生——无粒子内存、无后处理，MSAA 友好。
 */
import * as THREE from 'three';

const RAIN_STREAK_COUNT = 320;
const RAIN_BOX_RADIUS = 30;
const RAIN_TOP_HEIGHT = 26;
const RAIN_STREAK_LENGTH = 1.2;

export class Precipitation {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Precipitation: symbol = Symbol.for('Precipitation');
  readonly group = new THREE.Group();

  private material: THREE.LineBasicMaterial;
  private geometry: THREE.BufferGeometry;
  private positions: Float32Array;
  private speeds: Float32Array;
  private swayPhases: Float32Array;
  private groundSampler: (x: number, z: number) => number;
  private elapsedSeconds = 0;

  constructor(groundSampler: (x: number, z: number) => number) {
    this.groundSampler = groundSampler;
    this.positions = new Float32Array(RAIN_STREAK_COUNT * 6);
    const colors = new Float32Array(RAIN_STREAK_COUNT * 6);
    this.speeds = new Float32Array(RAIN_STREAK_COUNT);
    this.swayPhases = new Float32Array(RAIN_STREAK_COUNT);
    let seed = 977;
    for (let index = 0; index < RAIN_STREAK_COUNT; index++) {
      seed = (seed * 16807) % 2147483647;
      const x = ((seed / 2147483647) * 2 - 1) * RAIN_BOX_RADIUS;
      seed = (seed * 16807) % 2147483647;
      const z = ((seed / 2147483647) * 2 - 1) * RAIN_BOX_RADIUS;
      seed = (seed * 16807) % 2147483647;
      const y = (seed / 2147483647) * RAIN_TOP_HEIGHT;
      seed = (seed * 16807) % 2147483647;
      this.speeds[index] = 26 + (seed / 2147483647) * 18;
      seed = (seed * 16807) % 2147483647;
      this.swayPhases[index] = (seed / 2147483647) * Math.PI * 2;
      const offset = index * 6;
      this.positions[offset] = x;
      this.positions[offset + 1] = y;
      this.positions[offset + 2] = z;
      this.positions[offset + 3] = x;
      this.positions[offset + 4] = y - RAIN_STREAK_LENGTH;
      this.positions[offset + 5] = z;
      colors[offset] = 0.35;
      colors[offset + 1] = 0.42;
      colors[offset + 2] = 0.62;
      colors[offset + 3] = 0.62;
      colors[offset + 4] = 0.7;
      colors[offset + 5] = 0.88;
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.material = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.group.add(new THREE.LineSegments(this.geometry, this.material));
    this.group.visible = false;
    this.group.renderOrder = 20;
  }

  update(
    deltaTime: number,
    cameraPosition: { x: number; y: number; z: number },
    rainAmount: number,
    snowAmount: number,
    windAmount: number,
  ): void {
    const rain = Math.min(1, Math.max(0, rainAmount));
    const snow = Math.min(1, Math.max(0, snowAmount));
    const density = Math.min(1, rain + snow);
    // 雨/雪分等级（0 无、1 轻、2 中、3 大）：等级越高雨丝越长、下落越快、越不透明
    const rainLevel = rain <= 0.01 ? 0 : rain < 0.25 ? 1 : rain < 0.6 ? 2 : 3;
    const snowLevel = snow <= 0.01 ? 0 : snow < 0.3 ? 1 : snow < 0.65 ? 2 : 3;
    const rainDominant = rain >= snow;
    const streakLength = rainDominant
      ? (rainLevel === 0 ? RAIN_STREAK_LENGTH : 0.9 + 0.4 * rainLevel)
      : (snowLevel === 0 ? RAIN_STREAK_LENGTH : 0.6 + 0.25 * snowLevel);
    const fallScale = rainDominant ? 0.7 + 0.2 * rainLevel : 0.7 + 0.2 * snowLevel;
    this.group.position.set(cameraPosition.x, 0, cameraPosition.z);
    this.group.visible = density > 0.02;
    if (!this.group.visible) return;
    this.elapsedSeconds += deltaTime;
    this.material.opacity =
      density * (rainDominant ? (rainLevel === 0 ? 0.35 : 0.28 + 0.14 * rainLevel) : (snowLevel === 0 ? 0.6 : 0.45 + 0.15 * snowLevel));
    this.material.color.setRGB(
      snow > rain ? 0.88 : 0.72,
      snow > rain ? 0.92 : 0.78,
      snow > rain ? 0.96 : 0.88,
    );
    const wind = Math.min(1, Math.max(0, windAmount));
    const cameraY = cameraPosition.y;
    for (let index = 0; index < RAIN_STREAK_COUNT; index++) {
      const offset = index * 6;
      const fall = deltaTime * (rain * this.speeds[index] + snow * (5 + 0.15 * this.speeds[index])) * fallScale;
      const sway = snow * deltaTime * Math.sin(this.elapsedSeconds * 1.8 + this.swayPhases[index]) * 3;
      const drift = deltaTime * wind * 14 * (rain + 0.5 * snow);
      this.positions[offset] += drift * 0.65 + sway;
      this.positions[offset + 1] -= fall;
      this.positions[offset + 2] += drift * 0.75;
      this.positions[offset + 3] = this.positions[offset];
      this.positions[offset + 4] = this.positions[offset + 1] - streakLength;
      this.positions[offset + 5] = this.positions[offset + 2];
      const worldX = this.positions[offset] + this.group.position.x;
      const worldZ = this.positions[offset + 2] + this.group.position.z;
      const groundY = this.groundSampler(worldX, worldZ) - cameraY;
      if (this.positions[offset + 1] < groundY + 0.1) {
        // 落到地面回收重生：确定性散列分布在相机周围盒内
        const hash = Math.sin(index * 12.9898 + this.elapsedSeconds * 0.7) * 43758.5453;
        const fraction = hash - Math.floor(hash);
        const hashSecond = Math.sin(index * 78.233 + this.elapsedSeconds * 0.5) * 12543.131;
        const fractionSecond = hashSecond - Math.floor(hashSecond);
        this.positions[offset] = (fraction * 2 - 1) * RAIN_BOX_RADIUS;
        this.positions[offset + 2] = (fractionSecond * 2 - 1) * RAIN_BOX_RADIUS;
        this.positions[offset + 1] = RAIN_TOP_HEIGHT + fraction * 4;
        this.positions[offset + 3] = this.positions[offset];
        this.positions[offset + 4] = this.positions[offset + 1] - streakLength;
        this.positions[offset + 5] = this.positions[offset + 2];
      }
    }
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}
