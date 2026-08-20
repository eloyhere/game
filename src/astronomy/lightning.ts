/**
 * 周期数学 · 闪电（astronomy/lightning.ts）—— 雷暴事件的电光视觉（第二批·事件层）。
 *
 * 风暴期间（甲·雷事件等级 1..3）确定性排程闪光：指数衰减主脉冲 + 0.09 秒后二次脉冲（双闪），
 * 折线闪电由中点位移法生成（云底 → 地形高度落点，含一条分叉），加色混合，每脉冲可见约 0.16 秒。
 * 返回的闪光强度（0..1）由 world 驱动全场光照调制与天空提亮（aster 消费）。
 */
import * as THREE from 'three';
import type { Timestamp } from '../camera/time';

const BOLT_SEGMENT_COUNT = 14;
const BRANCH_SEGMENT_COUNT = 8;
const CLOUD_BASE_HEIGHT = 170;
const FLASH_FADE_SECONDS = 0.12;
const SECONDARY_PULSE_DELAY_SECONDS = 0.09;
const SECONDARY_PULSE_FADE_SECONDS = 0.08;

export class Lightning {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Lightning: symbol = Symbol.for('Lightning');
  readonly group = new THREE.Group();

  private boltLine: THREE.Line;
  private branchLine: THREE.Line;
  private boltGeometry: THREE.BufferGeometry;
  private branchGeometry: THREE.BufferGeometry;
  private boltPositions: Float32Array;
  private branchPositions: Float32Array;
  private groundSampler: (x: number, z: number) => number;
  private cameraPosition: { x: number; z: number } = { x: 0, z: 0 };
  private flashAgeSeconds = Number.POSITIVE_INFINITY;
  private secondsUntilNextFlash = 1;
  private randomSeed = 1;
  private currentStormLevel = 0;

  constructor(groundSampler: (x: number, z: number) => number) {
    this.groundSampler = groundSampler;
    this.boltPositions = new Float32Array(BOLT_SEGMENT_COUNT * 6);
    this.branchPositions = new Float32Array(BRANCH_SEGMENT_COUNT * 6);
    this.boltGeometry = new THREE.BufferGeometry();
    this.boltGeometry.setAttribute('position', new THREE.BufferAttribute(this.boltPositions, 3));
    this.branchGeometry = new THREE.BufferGeometry();
    this.branchGeometry.setAttribute('position', new THREE.BufferAttribute(this.branchPositions, 3));
    this.boltLine = new THREE.Line(
      this.boltGeometry,
      new THREE.LineBasicMaterial({
        color: '#dce8ff',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.branchLine = new THREE.Line(
      this.branchGeometry,
      new THREE.LineBasicMaterial({
        color: '#c8d8f4',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.boltLine.visible = false;
    this.branchLine.visible = false;
    this.boltLine.renderOrder = 30;
    this.branchLine.renderOrder = 30;
    this.group.add(this.boltLine, this.branchLine);
  }

  /** 每帧：跟随相机、排程与闪光包络；返回闪光强度（0..1，无风暴恒 0） */
  update(
    deltaTime: number,
    timestamp: Timestamp,
    stormLevel: number,
    thunderAmount: number,
    cameraPosition: { x: number; y: number; z: number },
  ): number {
    this.group.position.set(cameraPosition.x, 0, cameraPosition.z);
    this.cameraPosition = cameraPosition;
    this.currentStormLevel = stormLevel;
    if (stormLevel <= 0) {
      this.flashAgeSeconds = Number.POSITIVE_INFINITY;
      this.boltLine.visible = false;
      this.branchLine.visible = false;
      (this.boltLine.material as THREE.LineBasicMaterial).opacity = 0;
      (this.branchLine.material as THREE.LineBasicMaterial).opacity = 0;
      return 0;
    }
    this.secondsUntilNextFlash -= deltaTime;
    if (this.secondsUntilNextFlash <= 0) {
      this.triggerFlash(timestamp, stormLevel, thunderAmount);
    }
    if (this.flashAgeSeconds > 0.6) return 0;
    this.flashAgeSeconds += deltaTime;
    const primary = Math.exp(-this.flashAgeSeconds / FLASH_FADE_SECONDS);
    const secondaryDelay = this.flashAgeSeconds - SECONDARY_PULSE_DELAY_SECONDS;
    const secondary = secondaryDelay > 0 ? 0.55 * Math.exp(-secondaryDelay / SECONDARY_PULSE_FADE_SECONDS) : 0;
    // 分等级：等级越高闪光越亮（1 级 0.8、2 级 1.0、3 级 1.2）
    const strength = Math.min(1.5, (primary + secondary) * (0.6 + 0.2 * stormLevel));
    const boltVisible = this.flashAgeSeconds < 0.16;
    this.boltLine.visible = boltVisible;
    // 2 级以上才带分叉
    this.branchLine.visible = boltVisible && this.currentStormLevel >= 2;
    const flicker = 0.55 + 0.45 * Math.sin(this.flashAgeSeconds * 160);
    (this.boltLine.material as THREE.LineBasicMaterial).opacity = boltVisible ? strength * flicker : 0;
    (this.branchLine.material as THREE.LineBasicMaterial).opacity = boltVisible ? strength * 0.6 * flicker : 0;
    return Math.min(1, strength);
  }

  /** 触发一次闪光：时间戳种子确定性随机生成闪电几何与下一次排程 */
  private triggerFlash(timestamp: Timestamp, stormLevel: number, thunderAmount: number): void {
    this.flashAgeSeconds = 0;
    this.randomSeed = Number(timestamp.totalNanoseconds() % 2147483647n);
    if (this.randomSeed <= 0) this.randomSeed = 1;
    // 等级越高越密集；雷量（甲·雷现象）缩短间隔
    const thunderFactor = Math.min(1, Math.max(0, thunderAmount));
    const interval = (3.4 - 0.8 * stormLevel) * (1.2 - 0.4 * thunderFactor) + this.nextRandom() * 1.2;
    this.secondsUntilNextFlash = interval;
    // 分等级视觉：等级越高电光越粗（位移幅度）、颜色越白亮
    const boltDisplacement = 8 + stormLevel * 5;
    const boltColors = ['#c8d8ff', '#dce8ff', '#f2ecff'];
    (this.boltLine.material as THREE.LineBasicMaterial).color.set(boltColors[stormLevel - 1]);
    const azimuth = this.nextRandom() * Math.PI * 2;
    const radius = 30 + this.nextRandom() * 45;
    const targetX = Math.cos(azimuth) * radius;
    const targetZ = Math.sin(azimuth) * radius;
    const targetY = this.groundSampler(targetX + this.cameraPosition.x, targetZ + this.cameraPosition.z);
    const startX = targetX + (this.nextRandom() - 0.5) * 12;
    const startZ = targetZ + (this.nextRandom() - 0.5) * 12;
    const startY = CLOUD_BASE_HEIGHT + this.nextRandom() * 30;
    this.generateBolt(this.boltPositions, BOLT_SEGMENT_COUNT, startX, startY, startZ, targetX, targetY, targetZ, boltDisplacement);
    const middleOffset = Math.floor(BOLT_SEGMENT_COUNT / 2) * 6;
    const branchEndX = targetX + (this.nextRandom() - 0.5) * 40;
    const branchEndZ = targetZ + (this.nextRandom() - 0.5) * 40;
    const branchEndY = this.groundSampler(branchEndX + this.cameraPosition.x, branchEndZ + this.cameraPosition.z);
    this.generateBolt(
      this.branchPositions,
      BRANCH_SEGMENT_COUNT,
      this.boltPositions[middleOffset],
      this.boltPositions[middleOffset + 1],
      this.boltPositions[middleOffset + 2],
      branchEndX,
      branchEndY,
      branchEndZ,
      6 + stormLevel * 2,
    );
    (this.boltGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.branchGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  private nextRandom(): number {
    this.randomSeed = (this.randomSeed * 16807) % 2147483647;
    return this.randomSeed / 2147483647;
  }

  /** 中点位移折线：端点 + 逐级中点加随机偏移（写入线段顶点缓冲，每段 2 顶点） */
  private generateBolt(
    positions: Float32Array,
    segmentCount: number,
    startX: number,
    startY: number,
    startZ: number,
    endX: number,
    endY: number,
    endZ: number,
    displacement: number,
  ): void {
    const pointCount = segmentCount + 1;
    const pointX = new Array<number>(pointCount).fill(0);
    const pointY = new Array<number>(pointCount).fill(0);
    const pointZ = new Array<number>(pointCount).fill(0);
    pointX[0] = startX;
    pointY[0] = startY;
    pointZ[0] = startZ;
    pointX[segmentCount] = endX;
    pointY[segmentCount] = endY;
    pointZ[segmentCount] = endZ;
    const ranges: Array<[number, number, number]> = [[0, segmentCount, 1]];
    while (ranges.length > 0) {
      const range = ranges.pop();
      if (!range) break;
      const [left, right, level] = range;
      if (right - left < 2) continue;
      const middle = Math.floor((left + right) / 2);
      const roughness = displacement / level;
      pointX[middle] = 0.5 * (pointX[left] + pointX[right]) + (this.nextRandom() - 0.5) * roughness;
      pointY[middle] = 0.5 * (pointY[left] + pointY[right]) + (this.nextRandom() - 0.5) * roughness * 0.6;
      pointZ[middle] = 0.5 * (pointZ[left] + pointZ[right]) + (this.nextRandom() - 0.5) * roughness;
      ranges.push([left, middle, level + 1], [middle, right, level + 1]);
    }
    for (let index = 0; index < segmentCount; index++) {
      const offset = index * 6;
      positions[offset] = pointX[index];
      positions[offset + 1] = pointY[index];
      positions[offset + 2] = pointZ[index];
      positions[offset + 3] = pointX[index + 1];
      positions[offset + 4] = pointY[index + 1];
      positions[offset + 5] = pointZ[index + 1];
    }
  }
}
