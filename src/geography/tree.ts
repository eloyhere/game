/**
 * 周期数学 · 树木（geography/tree.ts）—— 纬度生物群落低模树（Cylinder/Cone/Sphere，平直法线）。
 *
 * 群落 = f(|纬度|, 海拔, 干湿)（biome.ts）：极地单锥、针叶三层锥、温带球冠、
 * 亚热带伞冠、热带层叠球冠、荒漠灌丛；颜色由群落决定（无贴图）。
 * 荣枯 = 甲·树能量（四柱干支评分，shader 物候连续缩放、锚定干顶不落地）；
 * 密度 = 甲·树概率——整株出现/消亡经 Task 优先级队列分批缓慢重绘
 * （群落重建走 rAF 高优先级帧预算，密度翻转走 requestIdleCallback 低优先级）。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createVegetationMaterial, DAY_PALETTE, NIGHT_PALETTE } from '../material/material';
import { biomeAt, BIOME_PROFILES } from './biome';
import type { Mountain } from './mountain';
import type { SeasonTints } from './geometry';
import type { Task } from '../render/task';

export interface TreeOptions {
  count?: number;
  /** 缓慢重绘调度器（缺省时重建同步执行，供无 UI 环境） */
  task?: Task;
}

const CROWN_KINDS = ['cone', 'coneStack', 'sphere', 'umbrella', 'sphereStack', 'shrub'] as const;
const REBUILD_BATCH_SIZE = 60;
const INACTIVE_SCALE = 0.0001;

interface TreeCandidate {
  x: number;
  z: number;
  height: number;
  rotation: number;
  windPhase: number;
  jitter: number;
}

export class Tree {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Tree: symbol = Symbol.for('Tree');
  readonly group = new THREE.Group();

  private trunks: THREE.InstancedMesh;
  private canopyMeshes: THREE.InstancedMesh[] = [];
  private trunkMaterial: THREE.ShaderMaterial;
  private canopyMaterial: THREE.ShaderMaterial;
  private task: Task | null;
  private time = 0;
  private terrain: Mountain;
  private candidates: TreeCandidate[] = [];
  private placedCount = 0;
  private variantOf: number[] = [];
  private scaleOf: number[] = [];
  private lastBiomeKey = '';
  private rebuildCursor = 0;
  private rebuildActive = false;
  private rebuildClimateChanged = false;
  private latitudeDegrees = 30;
  private wetness = 1;

  constructor(terrain: Mountain, options: TreeOptions = {}) {
    const count = options.count ?? 260;
    this.terrain = terrain;
    this.task = options.task ?? null;

    // 树干随甲木生命能量荣枯（死/绝 → 能量 ≤ 0 → 树整体消亡；锚点 0 绕地面缩放）
    const trunkGeometry = new THREE.CylinderGeometry(0.28, 0.34, 4.0, 6);
    trunkGeometry.translate(0, 2.0, 0);
    this.trunkMaterial = createVegetationMaterial({
      lightDirection: new THREE.Vector3(-0.5, 0.7, -0.5).normalize(),
      lightColor: DAY_PALETTE.light,
      shadowColor: DAY_PALETTE.shadow,
      skyColor: DAY_PALETTE.sky,
      groundColor: DAY_PALETTE.groundBounce,
      fogColor: DAY_PALETTE.fog,
      fogNearDistance: 100,
      fogFarDistance: 600,
      phenologyMinimum: 0,
    });
    this.trunks = new THREE.InstancedMesh(trunkGeometry, this.trunkMaterial, count);

    // 树冠随甲木能量荣枯（下限 0：死/绝 → 树冠完全凋零；锚定干顶 4.0——荣枯不落地）
    this.canopyMaterial = createVegetationMaterial({
      lightDirection: new THREE.Vector3(-0.5, 0.7, -0.5).normalize(),
      lightColor: DAY_PALETTE.light,
      shadowColor: DAY_PALETTE.shadow,
      skyColor: DAY_PALETTE.sky,
      groundColor: DAY_PALETTE.groundBounce,
      fogColor: DAY_PALETTE.fog,
      fogNearDistance: 100,
      fogFarDistance: 600,
      phenologyMinimum: 0,
      phenologyAnchor: 4.0,
    });
    for (const kind of CROWN_KINDS) {
      const canopy = new THREE.InstancedMesh(this.buildCrownGeometry(kind), this.canopyMaterial, count);
      this.canopyMeshes.push(canopy);
    }

    this.collectCandidates(count);
    this.variantOf = new Array<number>(this.placedCount).fill(0);
    this.scaleOf = new Array<number>(this.placedCount).fill(1);
    // 初次构建：默认温带（30°N 湿润），首个 update 传入真实气候后经 Task 重建
    this.rebuildTreeRange(0, this.placedCount, true);
    this.commitRebuild();
    this.group.add(this.trunks, ...this.canopyMeshes);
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
    this.time += deltaTime * (0.5 + windStrength * 1.6);
    for (const material of [this.trunkMaterial, this.canopyMaterial]) {
      const uniforms = material.uniforms;
      uniforms.uTime.value = this.time;
      uniforms.uWindStrength.value = windStrength;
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
    }

    // 群落（纬度/干湿）变化 → Task 高优先级（rAF 帧预算）分批重建；
    // 荣枯由 shader 物候连续缩放（不整株移除——树常驻，死/绝收敛于干顶）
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
      // 无调度器（测试/无 UI 环境）：同步完成全量重建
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
    this.rebuildTreeRange(this.rebuildCursor, end, this.rebuildClimateChanged);
    this.rebuildCursor = end;
  }

  private commitRebuild(): void {
    this.rebuildActive = false;
    this.rebuildCursor = this.placedCount;
    this.lastBiomeKey = `${this.latitudeDegrees.toFixed(1)}:${this.wetness.toFixed(2)}`;
    this.trunks.instanceMatrix.needsUpdate = true;
    for (const canopy of this.canopyMeshes) canopy.instanceMatrix.needsUpdate = true;
  }

  /** 重算一段树：群落重建（变体/色板/尺度），树常驻不整株移除 */
  private rebuildTreeRange(begin: number, end: number, climateChanged: boolean): void {
    const trunkColorArray = this.trunks.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute;
    const trunkParamsArray = this.trunks.geometry.getAttribute('aParams') as THREE.InstancedBufferAttribute;
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scaleVector = new THREE.Vector3();
    const positionVector = new THREE.Vector3();
    const canopyColorArrays = this.canopyMeshes.map(
      (mesh) => mesh.geometry.getAttribute('aColor') as THREE.InstancedBufferAttribute,
    );
    const canopyParamsArrays = this.canopyMeshes.map(
      (mesh) => mesh.geometry.getAttribute('aParams') as THREE.InstancedBufferAttribute,
    );
    for (let index = begin; index < end; index++) {
      const candidate = this.candidates[index];
      if (climateChanged) {
        const biome = biomeAt(this.latitudeDegrees, candidate.height, this.wetness);
        const profile = BIOME_PROFILES[biome];
        this.variantOf[index] = CROWN_KINDS.indexOf(profile.crownKind);
        this.scaleOf[index] = profile.treeScale * (0.75 + 0.5 * candidate.jitter);
        trunkColorArray.setXYZ(
          index,
          profile.trunkColor[0] * (0.85 + 0.3 * candidate.jitter),
          profile.trunkColor[1] * (0.85 + 0.3 * candidate.jitter),
          profile.trunkColor[2] * (0.85 + 0.3 * candidate.jitter),
        );
        for (let variant = 0; variant < this.canopyMeshes.length; variant++) {
          canopyColorArrays[variant].setXYZ(
            index,
            profile.crownColor[0] * (0.8 + 0.4 * candidate.jitter),
            profile.crownColor[1] * (0.8 + 0.4 * candidate.jitter),
            profile.crownColor[2] * (0.8 + 0.4 * candidate.jitter),
          );
        }
      }
      euler.set(0, candidate.rotation, 0);
      quaternion.setFromEuler(euler);
      positionVector.set(candidate.x, candidate.height, candidate.z);
      scaleVector.setScalar(this.scaleOf[index]);
      matrix.compose(positionVector, quaternion, scaleVector);
      this.trunks.setMatrixAt(index, matrix);
      trunkParamsArray.setXYZW(index, 1, candidate.windPhase, 0.08, 0.9);
      for (let variant = 0; variant < this.canopyMeshes.length; variant++) {
        const canopyActive = this.variantOf[index] === variant;
        scaleVector.setScalar(canopyActive ? this.scaleOf[index] : INACTIVE_SCALE);
        matrix.compose(positionVector, quaternion, scaleVector);
        this.canopyMeshes[variant].setMatrixAt(index, matrix);
        canopyParamsArrays[variant].setXYZW(index, 1, candidate.windPhase, 0.28, 0.9);
      }
    }
  }

  /* ---------------- 内部：候选与几何 ---------------- */

  private collectCandidates(count: number): void {
    let seed = 4321;
    let attempts = 0;
    const half = 380;
    const epsilon = 1.2;
    while (this.candidates.length < count && attempts < count * 10) {
      attempts++;
      seed = (seed * 16807) % 2147483647;
      const x = ((seed / 2147483647) * 2 - 1) * half;
      seed = (seed * 16807) % 2147483647;
      const z = ((seed / 2147483647) * 2 - 1) * half;
      const height = this.terrain.heightAt(x, z);
      if (height < 2.2) continue;
      const slopeX = this.terrain.heightAt(x + epsilon, z) - this.terrain.heightAt(x - epsilon, z);
      const slopeZ = this.terrain.heightAt(x, z + epsilon) - this.terrain.heightAt(x, z - epsilon);
      if (Math.hypot(slopeX, slopeZ) > epsilon * 1.2) continue;
      seed = (seed * 16807) % 2147483647;
      const rotation = (seed / 2147483647) * Math.PI * 2;
      seed = (seed * 16807) % 2147483647;
      const windPhase = (seed / 2147483647) * Math.PI * 2;
      seed = (seed * 16807) % 2147483647;
      const jitter = (seed / 2147483647);
      this.candidates.push({ x, z, height, rotation, windPhase, jitter });
    }
    this.placedCount = this.candidates.length;
    this.trunks.count = this.placedCount;
    for (const canopy of this.canopyMeshes) canopy.count = this.placedCount;
    this.allocateInstanceAttributes();
  }

  private allocateInstanceAttributes(): void {
    const trunkColorArray = new Float32Array(this.placedCount * 3);
    const trunkParamsArray = new Float32Array(this.placedCount * 4);
    this.trunks.geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(trunkColorArray, 3));
    this.trunks.geometry.setAttribute('aParams', new THREE.InstancedBufferAttribute(trunkParamsArray, 4));
    for (const canopy of this.canopyMeshes) {
      const canopyColorArray = new Float32Array(this.placedCount * 3);
      const canopyParamsArray = new Float32Array(this.placedCount * 4);
      canopy.geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(canopyColorArray, 3));
      canopy.geometry.setAttribute('aParams', new THREE.InstancedBufferAttribute(canopyParamsArray, 4));
    }
  }

  /** 群落树冠变体（Cylinder/Cone/Sphere 组合，低分段 + 平直法线，锚定干顶 4.0） */
  private buildCrownGeometry(kind: (typeof CROWN_KINDS)[number]): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    const trunkTop = 4.0;
    if (kind === 'cone') {
      const cone = new THREE.ConeGeometry(1.4, 2.8, 6);
      cone.translate(0, trunkTop + 0.4, 0);
      parts.push(cone);
    } else if (kind === 'coneStack') {
      for (let level = 0; level < 3; level++) {
        const cone = new THREE.ConeGeometry(1.35 - level * 0.3, 1.7, 6);
        cone.translate(0, trunkTop + 0.5 + level * 1.0, 0);
        parts.push(cone);
      }
    } else if (kind === 'sphere') {
      const sphere = new THREE.SphereGeometry(1.7, 8, 6);
      sphere.translate(0, trunkTop + 1.2, 0);
      parts.push(sphere);
    } else if (kind === 'umbrella') {
      const umbrella = new THREE.SphereGeometry(2.1, 8, 6);
      umbrella.scale(1, 0.6, 1);
      umbrella.translate(0, trunkTop + 1.0, 0);
      parts.push(umbrella);
    } else if (kind === 'sphereStack') {
      for (let level = 0; level < 2; level++) {
        const sphere = new THREE.SphereGeometry(1.6 + level * 0.3, 8, 6);
        sphere.scale(1, 0.8, 1);
        sphere.translate(0, trunkTop + 1.0 + level * 1.4, 0);
        parts.push(sphere);
      }
    } else {
      let seed = 19;
      for (let ball = 0; ball < 3; ball++) {
        seed = (seed * 16807) % 2147483647;
        const offsetX = (seed / 2147483647 - 0.5) * 0.9;
        seed = (seed * 16807) % 2147483647;
        const offsetZ = (seed / 2147483647 - 0.5) * 0.9;
        seed = (seed * 16807) % 2147483647;
        const heightOffset = (seed / 2147483647) * 0.5;
        const sphere = new THREE.SphereGeometry(0.55, 6, 5);
        sphere.translate(offsetX, trunkTop + 0.4 + heightOffset, offsetZ);
        parts.push(sphere);
      }
    }
    const merged = mergeGeometries(parts);
    const flat = merged.toNonIndexed();
    flat.computeVertexNormals();
    const count = flat.attributes.position.count;
    const colors = new Float32Array(count * 3).fill(1);
    flat.setAttribute('aGeometryColor', new THREE.Float32BufferAttribute(colors, 3));
    merged.dispose();
    for (const part of parts) part.dispose();
    return flat;
  }
}
