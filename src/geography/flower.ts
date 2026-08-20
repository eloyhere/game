/**
 * 周期数学 · 花卉（geography/flower.ts）—— 纬度群落小花与蒲公英（Cylinder/Torus/Sphere）。
 *
 * 小花：绿茎 + Torus 花瓣环 + 黄花心（顶点色烘焙）；蒲公英：绿茎 + 白色绒球。
 * 花色/大小由群落决定（极地小深色、温带亮黄、热带大红），荣枯 = 丁·花能量
 * （shader 物候连续缩放）；密度 = 丁·花概率——出现/消亡经 Task 分批缓慢重绘。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createVegetationMaterial, DAY_PALETTE, NIGHT_PALETTE } from '../material/material';
import { biomeAt, BIOME_PROFILES } from './biome';
import type { Mountain } from './mountain';
import type { SeasonTints } from './geometry';
import type { Task } from '../render/task';

export interface FlowerOptions {
  flowerCount?: number;
  dandelionCount?: number;
  task?: Task;
}

const REBUILD_BATCH_SIZE = 600;

interface FlowerMeshState {
  mesh: THREE.InstancedMesh;
  baseHeightScale: number;
  sway: number;
  candidateX: Float32Array;
  candidateZ: Float32Array;
  candidateHeight: Float32Array;
  candidateRotation: Float32Array;
  candidateWindPhase: Float32Array;
  candidateJitter: Float32Array;
  scaleYOf: Float32Array;
}

export class Flower {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Flower: symbol = Symbol.for('Flower');
  readonly group = new THREE.Group();

  private flowers: THREE.InstancedMesh;
  private dandelions: THREE.InstancedMesh;
  private flowerState: FlowerMeshState;
  private dandelionState: FlowerMeshState;
  private material: THREE.ShaderMaterial;
  private task: Task | null;
  private time = 0;
  private lastBiomeKey = '';
  private rebuildCursor = 0;
  private rebuildActive = false;
  private rebuildClimateChanged = false;
  private latitudeDegrees = 30;
  private wetness = 1;
  private totalCount = 0;

  constructor(terrain: Mountain, options: FlowerOptions = {}) {
    const flowerCount = options.flowerCount ?? 2200;
    const dandelionCount = options.dandelionCount ?? 700;
    this.task = options.task ?? null;
    this.material = createVegetationMaterial({
      lightDirection: new THREE.Vector3(-0.5, 0.7, -0.5).normalize(),
      lightColor: DAY_PALETTE.light,
      shadowColor: DAY_PALETTE.shadow,
      skyColor: DAY_PALETTE.sky,
      groundColor: DAY_PALETTE.groundBounce,
      fogColor: DAY_PALETTE.fog,
      fogNearDistance: 90,
      fogFarDistance: 520,
    });
    this.flowers = new THREE.InstancedMesh(this.buildFlowerGeometry(), this.material, flowerCount);
    this.dandelions = new THREE.InstancedMesh(this.buildDandelionGeometry(), this.material, dandelionCount);
    this.flowerState = this.collectCandidates(this.flowers, terrain, flowerCount, 0.9, 0.16);
    this.dandelionState = this.collectCandidates(this.dandelions, terrain, dandelionCount, 1.25, 0.1);
    this.totalCount = this.flowerState.candidateX.length + this.dandelionState.candidateX.length;
    this.rebuildRange(0, this.totalCount, true);
    this.commitRebuild();
    this.group.add(this.flowers, this.dandelions);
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
    this.time += deltaTime * (0.5 + windStrength * 1.8);
    const uniforms = this.material.uniforms;
    uniforms.uTime.value = this.time;
    uniforms.uWindStrength.value = 0.3 + windStrength * 0.8;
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

    // 群落（纬度/干湿）变化 → Task 高优先级分批重建；荣枯由 shader 物候连续缩放（花常驻）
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
      while (this.rebuildCursor < this.totalCount) this.processRebuildBatch();
      this.commitRebuild();
      return;
    }
    this.task.add(() => {
      this.processRebuildBatch();
      if (this.rebuildCursor < this.totalCount) this.enqueueRebuildBatch(priority);
      else this.commitRebuild();
    }, priority);
  }

  private processRebuildBatch(): void {
    const end = Math.min(this.totalCount, this.rebuildCursor + REBUILD_BATCH_SIZE);
    this.rebuildRange(this.rebuildCursor, end, this.rebuildClimateChanged);
    this.rebuildCursor = end;
  }

  private commitRebuild(): void {
    this.rebuildActive = false;
    this.rebuildCursor = this.totalCount;
    this.lastBiomeKey = `${this.latitudeDegrees.toFixed(1)}:${this.wetness.toFixed(2)}`;
    this.flowers.instanceMatrix.needsUpdate = true;
    this.dandelions.instanceMatrix.needsUpdate = true;
  }

  /** 重算一段花卉（两网格连续序号：先小花后蒲公英），花常驻不整株移除 */
  private rebuildRange(begin: number, end: number, climateChanged: boolean): void {
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scaleVector = new THREE.Vector3();
    const positionVector = new THREE.Vector3();
    const flowerCount = this.flowerState.candidateX.length;
    for (let index = begin; index < end; index++) {
      const state = index < flowerCount ? this.flowerState : this.dandelionState;
      const localIndex = index < flowerCount ? index : index - flowerCount;
      const colorArray = state.mesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
      const paramsArray = state.mesh.geometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
      if (climateChanged) {
        const biome = biomeAt(this.latitudeDegrees, state.candidateHeight[localIndex], this.wetness);
        const profile = BIOME_PROFILES[biome];
        state.scaleYOf[localIndex] =
          state.baseHeightScale
          * (profile.flowerScaleMinimum + state.candidateJitter[localIndex] * (profile.flowerScaleMaximum - profile.flowerScaleMinimum));
        const jitter = 0.75 + 0.5 * state.candidateJitter[localIndex];
        colorArray.setXYZ(
          localIndex,
          profile.flowerColor[0] * jitter,
          profile.flowerColor[1] * jitter,
          profile.flowerColor[2] * jitter,
        );
      }
      euler.set(0, state.candidateRotation[localIndex], 0);
      quaternion.setFromEuler(euler);
      positionVector.set(
        state.candidateX[localIndex],
        state.candidateHeight[localIndex],
        state.candidateZ[localIndex],
      );
      scaleVector.set(1, state.scaleYOf[localIndex], 1);
      matrix.compose(positionVector, quaternion, scaleVector);
      state.mesh.setMatrixAt(localIndex, matrix);
      paramsArray.setXYZW(
        localIndex,
        state.scaleYOf[localIndex],
        state.candidateWindPhase[localIndex],
        state.sway,
        0,
      );
    }
  }

  /* ---------------- 内部：候选与几何 ---------------- */

  private collectCandidates(
    mesh: THREE.InstancedMesh,
    terrain: Mountain,
    count: number,
    baseHeightScale: number,
    sway: number,
  ): FlowerMeshState {
    const candidateX = new Float32Array(count);
    const candidateZ = new Float32Array(count);
    const candidateHeight = new Float32Array(count);
    const candidateRotation = new Float32Array(count);
    const candidateWindPhase = new Float32Array(count);
    const candidateJitter = new Float32Array(count);
    let seed = 7654;
    let placed = 0;
    let attempts = 0;
    const half = 280;
    const epsilon = 0.7;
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
      if (Math.hypot(slopeX, slopeZ) > epsilon * 1.4) continue;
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
    mesh.count = placed;
    const state: FlowerMeshState = {
      mesh,
      baseHeightScale,
      sway,
      candidateX: candidateX.slice(0, placed),
      candidateZ: candidateZ.slice(0, placed),
      candidateHeight: candidateHeight.slice(0, placed),
      candidateRotation: candidateRotation.slice(0, placed),
      candidateWindPhase: candidateWindPhase.slice(0, placed),
      candidateJitter: candidateJitter.slice(0, placed),
      scaleYOf: new Float32Array(placed),
    };
    mesh.geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(placed * 3), 3));
    mesh.geometry.setAttribute('aParams', new THREE.InstancedBufferAttribute(new Float32Array(placed * 4), 4));
    return state;
  }

  /** 小花：绿茎圆柱 + Torus 花瓣环 + 黄花心球（平直法线，顶点色烘焙） */
  private buildFlowerGeometry(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const stem = new THREE.CylinderGeometry(0.015, 0.02, 0.5, 4);
    stem.translate(0, 0.25, 0);
    parts.push(stem);
    const petalRing = new THREE.TorusGeometry(0.14, 0.04, 6, 8);
    petalRing.rotateX(Math.PI / 2);
    petalRing.translate(0, 0.5, 0);
    parts.push(petalRing);
    const center = new THREE.SphereGeometry(0.07, 6, 5);
    center.translate(0, 0.5, 0);
    parts.push(center);
    const colors = [
      { kind: 'stem', color: [0.3, 0.5, 0.28] as [number, number, number] },
      { kind: 'petal', color: [1, 1, 1] as [number, number, number] },
      { kind: 'center', color: [0.95, 0.8, 0.3] as [number, number, number] },
    ];
    return this.bakeGeometryColors(parts, colors);
  }

  /** 蒲公英：绿茎圆柱 + 白色绒球（平直法线，顶点色烘焙） */
  private buildDandelionGeometry(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const stem = new THREE.CylinderGeometry(0.012, 0.018, 0.5, 4);
    stem.translate(0, 0.25, 0);
    parts.push(stem);
    const puff = new THREE.SphereGeometry(0.26, 6, 5);
    puff.translate(0, 0.64, 0);
    parts.push(puff);
    const colors = [
      { kind: 'stem', color: [0.32, 0.5, 0.26] as [number, number, number] },
      { kind: 'puff', color: [0.96, 0.95, 0.9] as [number, number, number] },
    ];
    return this.bakeGeometryColors(parts, colors);
  }

  /** 合并部件并按部件烘焙顶点色（平直法线：toNonIndexed + 重算法线） */
  private bakeGeometryColors(
    parts: THREE.BufferGeometry[],
    colorTable: Array<{ kind: string; color: [number, number, number] }>,
  ): THREE.BufferGeometry {
    const coloredParts: THREE.BufferGeometry[] = parts.map((part, index) => {
      const count = part.attributes.position.count;
      const baked = new Float32Array(count * 3);
      const color = colorTable[index].color;
      for (let vertex = 0; vertex < count; vertex++) {
        const offset = vertex * 3;
        baked[offset] = color[0];
        baked[offset + 1] = color[1];
        baked[offset + 2] = color[2];
      }
      part.setAttribute('aGeometryColor', new THREE.Float32BufferAttribute(baked, 3));
      return part;
    });
    const merged = mergeGeometries(coloredParts);
    const flat = merged.toNonIndexed();
    flat.computeVertexNormals();
    merged.dispose();
    for (const part of coloredParts) part.dispose();
    return flat;
  }
}
