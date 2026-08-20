/**
 * 周期数学 · 草地（geography/plant.ts）—— 纬度群落草叶 + 风场摆动。
 *
 * 草叶 = 越往上越细的圆柱（低分段），高度与颜色由群落决定（极地短密深绿、
 * 温带中等、热带长疏——biome.ts 色板）；荣枯 = 乙·草能量（shader 物候连续缩放）；
 * 密度 = 乙·草概率——整株出现/消亡经 Task 优先级队列分批缓慢重绘。
 */
import * as THREE from 'three';
import { createVegetationMaterial, DAY_PALETTE, NIGHT_PALETTE } from '../material/material';
import { biomeAt, BIOME_PROFILES } from './biome';
import type { Mountain } from './mountain';
import type { SeasonTints } from './geometry';
import type { Task } from '../render/task';

export interface PlantSystemOptions {
  grassCount?: number;
  task?: Task;
}

const REBUILD_BATCH_SIZE = 4000;

export class PlantSystem {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly PlantSystem: symbol = Symbol.for('PlantSystem');
  readonly group = new THREE.Group();

  private grass: THREE.InstancedMesh;
  private material: THREE.ShaderMaterial;
  private task: Task | null;
  private time = 0;
  private placedCount = 0;
  private candidateX = new Float32Array(0);
  private candidateZ = new Float32Array(0);
  private candidateHeight = new Float32Array(0);
  private candidateRotation = new Float32Array(0);
  private candidateWindPhase = new Float32Array(0);
  private candidateJitter = new Float32Array(0);
  private scaleYOf = new Float32Array(0);
  private lastBiomeKey = '';
  private rebuildCursor = 0;
  private rebuildActive = false;
  private rebuildClimateChanged = false;
  private latitudeDegrees = 30;
  private wetness = 1;

  constructor(terrain: Mountain, options: PlantSystemOptions = {}) {
    const grassCount = options.grassCount ?? 120000;
    this.task = options.task ?? null;
    this.material = createVegetationMaterial({
      lightDirection: new THREE.Vector3(-0.5, 0.7, -0.5).normalize(),
      lightColor: DAY_PALETTE.light,
      shadowColor: DAY_PALETTE.shadow,
      skyColor: DAY_PALETTE.sky,
      groundColor: DAY_PALETTE.groundBounce,
      fogColor: DAY_PALETTE.fog,
      fogNearDistance: 90,
      fogFarDistance: 560,
    });
    this.grass = new THREE.InstancedMesh(this.buildBladeGeometry(), this.material, grassCount);
    this.grass.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.collectCandidates(terrain, grassCount);
    this.allocateInstanceAttributes();
    this.rebuildRange(0, this.placedCount, true);
    this.commitRebuild();
    this.group.add(this.grass);
  }

  update(
    deltaTime: number,
    windStrength: number,
    daylight: number,
    lightDirection: THREE.Vector3,
    cameraPosition: THREE.Vector3,
    phenology = 1,
    tints?: SeasonTints,
    climate?: { latitudeDegrees?: number; wetness?: number },
  ): void {
    this.time += deltaTime * (0.6 + windStrength * 2.4);
    const uniforms = this.material.uniforms;
    uniforms.uTime.value = this.time;
    uniforms.uWindStrength.value = 0.35 + windStrength * 1.1;
    uniforms.uPhenology.value = phenology;
    uniforms.uAutumnTint.value = tints?.autumn ?? 0;
    uniforms.uFrostTint.value = tints?.frost ?? 0;
    uniforms.uWetTint.value = tints?.wet ?? 0;
    (uniforms.uLightDirection.value as THREE.Vector3).copy(lightDirection);
    (uniforms.uLightColor.value as THREE.Color)
      .lerpColors(NIGHT_PALETTE.light, DAY_PALETTE.light, daylight)
      .multiplyScalar(0.35 + 0.65 * daylight);
    (uniforms.uShadowColor.value as THREE.Color).lerpColors(NIGHT_PALETTE.shadow, DAY_PALETTE.shadow, daylight);
    (uniforms.uSkyColor.value as THREE.Color).lerpColors(NIGHT_PALETTE.sky, DAY_PALETTE.sky, daylight);
    (uniforms.uGroundColor.value as THREE.Color).lerpColors(
      NIGHT_PALETTE.groundBounce,
      DAY_PALETTE.groundBounce,
      daylight,
    );
    (uniforms.uFogColor.value as THREE.Color).lerpColors(NIGHT_PALETTE.fog, DAY_PALETTE.fog, daylight);
    (uniforms.uCameraPosition.value as THREE.Vector3).copy(cameraPosition);

    // 群落（纬度/干湿）变化 → Task 高优先级分批重建；荣枯由 shader 物候连续缩放（草常驻）
    const latitude = climate?.latitudeDegrees ?? this.latitudeDegrees;
    const wetness = climate?.wetness ?? this.wetness;
    const biomeKey = `${latitude.toFixed(1)}:${wetness.toFixed(2)}`;
    if (biomeKey !== this.lastBiomeKey) {
      this.latitudeDegrees = latitude;
      this.wetness = wetness;
      this.scheduleRebuild(true);
    }
  }

  /* ---------------- 内部：缓慢重绘 ---------------- */

  private scheduleRebuild(climateChanged: boolean): void {
    if (this.rebuildActive) return;
    this.rebuildActive = true;
    this.rebuildCursor = 0;
    this.rebuildClimateChanged = climateChanged;
    this.enqueueRebuildBatch('high');
  }

  private enqueueRebuildBatch(priority: 'high' | 'low'): void {
    if (!this.task) {
      while (this.rebuildCursor < this.placedCount) this.processRebuildBatch();
      this.commitRebuild();
      return;
    }
    this.task.add(() => {
      this.processRebuildBatch();
      if (this.rebuildCursor < this.placedCount) this.enqueueRebuildBatch(priority);
      else this.commitRebuild();
    }, priority);
  }

  private processRebuildBatch(): void {
    const end = Math.min(this.placedCount, this.rebuildCursor + REBUILD_BATCH_SIZE);
    this.rebuildRange(this.rebuildCursor, end, this.rebuildClimateChanged);
    this.rebuildCursor = end;
  }

  private commitRebuild(): void {
    this.rebuildActive = false;
    this.rebuildCursor = this.placedCount;
    this.lastBiomeKey = `${this.latitudeDegrees.toFixed(1)}:${this.wetness.toFixed(2)}`;
    this.grass.instanceMatrix.needsUpdate = true;
  }

  private rebuildRange(begin: number, end: number, climateChanged: boolean): void {
    const colorArray = this.grass.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    const paramsArray = this.grass.geometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scaleVector = new THREE.Vector3();
    const positionVector = new THREE.Vector3();
    for (let index = begin; index < end; index++) {
      if (climateChanged) {
        const biome = biomeAt(this.latitudeDegrees, this.candidateHeight[index], this.wetness);
        const profile = BIOME_PROFILES[biome];
        this.scaleYOf[index] =
          profile.grassHeightMinimum + this.candidateJitter[index] * (profile.grassHeightMaximum - profile.grassHeightMinimum);
        colorArray.setXYZ(
          index,
          profile.grassColor[0] * (0.7 + 0.6 * this.candidateJitter[index]),
          profile.grassColor[1] * (0.7 + 0.6 * this.candidateJitter[index]),
          profile.grassColor[2] * (0.7 + 0.6 * this.candidateJitter[index]),
        );
      }
      euler.set(0, this.candidateRotation[index], 0);
      quaternion.setFromEuler(euler);
      positionVector.set(this.candidateX[index], this.candidateHeight[index], this.candidateZ[index]);
      scaleVector.set(1, this.scaleYOf[index], 1);      matrix.compose(positionVector, quaternion, scaleVector);
      this.grass.setMatrixAt(index, matrix);
      paramsArray.setXYZW(
        index,
        this.scaleYOf[index],
        this.candidateWindPhase[index],
        0.5 + 0.5 * this.candidateJitter[index],
        0.25 + 0.55 * this.candidateJitter[index],
      );
    }
  }

  /* ---------------- 内部：候选与几何 ---------------- */

  private collectCandidates(terrain: Mountain, count: number): void {
    const candidateX = new Float32Array(count);
    const candidateZ = new Float32Array(count);
    const candidateHeight = new Float32Array(count);
    const candidateRotation = new Float32Array(count);
    const candidateWindPhase = new Float32Array(count);
    const candidateJitter = new Float32Array(count);
    let seed = 1234;
    let placed = 0;
    let attempts = 0;
    const half = 300;
    const epsilon = 0.8;
    while (placed < count && attempts < count * 8) {
      attempts++;
      seed = (seed * 16807) % 2147483647;
      const x = ((seed / 2147483647) * 2 - 1) * half;
      seed = (seed * 16807) % 2147483647;
      const z = ((seed / 2147483647) * 2 - 1) * half;
      const height = terrain.heightAt(x, z);
      if (height < 1.4) continue;
      const slopeX = terrain.heightAt(x + epsilon, z) - terrain.heightAt(x - epsilon, z);
      const slopeZ = terrain.heightAt(x, z + epsilon) - terrain.heightAt(x, z - epsilon);
      if (Math.hypot(slopeX, slopeZ) > epsilon * 1.7) continue;
      seed = (seed * 16807) % 2147483647;
      const rotation = (seed / 2147483647) * Math.PI * 2;
      seed = (seed * 16807) % 2147483647;
      const windPhase = (seed / 2147483647) * Math.PI * 2;
      seed = (seed * 16807) % 2147483647;
      const jitter = seed / 2147483647;
      candidateX[placed] = x;
      candidateZ[placed] = z;
      candidateHeight[placed] = height;
      candidateRotation[placed] = rotation;
      candidateWindPhase[placed] = windPhase;
      candidateJitter[placed] = jitter;
      placed++;
    }
    this.placedCount = placed;
    this.candidateX = candidateX.slice(0, placed);
    this.candidateZ = candidateZ.slice(0, placed);
    this.candidateHeight = candidateHeight.slice(0, placed);
    this.candidateRotation = candidateRotation.slice(0, placed);
    this.candidateWindPhase = candidateWindPhase.slice(0, placed);
    this.candidateJitter = candidateJitter.slice(0, placed);
    this.scaleYOf = new Float32Array(placed);
    this.grass.count = placed;
  }

  private allocateInstanceAttributes(): void {
    this.grass.geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(this.placedCount * 3), 3));
    this.grass.geometry.setAttribute('aParams', new THREE.InstancedBufferAttribute(new Float32Array(this.placedCount * 4), 4));
  }

  /** 草叶：越往上越细的圆柱（底部略粗、顶部收尖），顶点 shader 随机位置弯折 */
  private buildBladeGeometry(): THREE.BufferGeometry {
    const geometry = new THREE.CylinderGeometry(0.004, 0.022, 1, 3, 1);
    geometry.translate(0, 0.5, 0);
    const count = geometry.attributes.position.count;
    const colors = new Float32Array(count * 3);
    for (let index = 0; index < count; index++) {
      const offset = index * 3;
      colors[offset] = 1;
      colors[offset + 1] = 1;
      colors[offset + 2] = 1;
    }
    geometry.setAttribute('aGeometryColor', new THREE.Float32BufferAttribute(colors, 3));
    return geometry;
  }
}
