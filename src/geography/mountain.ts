/**
 * 周期数学 · 地形（geography/mountain.ts）—— 变换栈海拔 + 湖盆 + 观景高坡 + 远景山霭剪影。
 *
 * 海拔 = 基高（radix-2 频谱合成 · 高斯卷积平滑 · 重采样烘焙）+ 投影能量 × 变换栈动态层：
 *   拉普拉斯层（指数衰减核群 → 绵延起伏）+ 梅林层（尺度自相似八度）+
 *   小波层（Morlet 局部起伏）+ chirp-z 层（频率扫描山脊）+ 傅里叶层（周转圆谐波）。
 * 动态层常数由 Sampler 的变换逐项标定（radix3/5/7、blueStein、chirpZTransform、
 * discreteFourierTransform、fastFourierTransform、meilinTransform、laplacianTransform、
 * waveletTransform、convolute、resample——每一种变换各司其职），
 * 顶点级海拔在 GPU 顶点着色器中逐帧计算（TERRAIN_VERTEX_CHUNK），CPU 侧 heightAt 同式镜像供碰撞。
 */
import * as THREE from 'three';
import {
  createTerrainMaterial,
  DAY_PALETTE,
  NIGHT_PALETTE,
} from '../material/material';
import type { SeasonTints } from './geometry';
import { Sampler, Sample, Complex, createWaveformFromJSON } from '../mathematics/epicycle';
import type { Spectral } from '../mathematics/epicycle';

const TERRAIN_SIZE = 1000;
const TERRAIN_SEGMENTS = 160;
const GRID_WIDTH = TERRAIN_SEGMENTS + 1;
const SPECTRUM_GRID = 128; // radix-2 频谱合成栅格
const BASE_GRID_MIN = 13;
const BASE_GRID_MAX = 23;

export class Mountain {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Mountain: symbol = Symbol.for('Mountain');
  readonly group = new THREE.Group();

  private terrainMaterial: THREE.ShaderMaterial;
  private sampler = new Sampler(new Sample());
  private baseGrid: Float32Array = new Float32Array(GRID_WIDTH * GRID_WIDTH);
  private elevationEnergy = 1;

  // 变换栈标定常数（GPU uniform 与 heightAt 镜像共用）
  private laplaceAmplitude = 1.8;
  private laplaceDecay = 0.004;
  private mellinAmplitude = 0.5;
  private waveletAmplitude = 0.5;
  private waveletFrequency = 0.084;
  private waveletWidth = 56;
  private chirpAmplitude = 0.6;
  private chirpStartFrequency = 0.06;
  private chirpSweepRate = 0.0001;
  private chirpWidth = 340;
  private fourierAmplitudes = [0.3, 0.3, 0.3, 0.3];
  private fourierFrequencies = [0.02, 0.03, 0.04, 0.05];
  private fourierPhases = [0, 1, 2, 3];

  constructor() {
    this.synthesizeElevation();
    this.calibrateDynamicLayer();

    this.terrainMaterial = createTerrainMaterial({
      lightDirection: new THREE.Vector3(-0.5, 0.7, -0.5).normalize(),
      lightColor: DAY_PALETTE.light,
      shadowColor: DAY_PALETTE.shadow,
      skyColor: DAY_PALETTE.sky,
      groundColor: DAY_PALETTE.groundBounce,
      fogColor: DAY_PALETTE.fog,
      fogNearDistance: 90,
      fogFarDistance: 620,
    });
    this.applyElevationUniforms();
    this.group.add(new THREE.Mesh(this.buildTerrainGeometry(), this.terrainMaterial));
  }

  /** 海拔（与顶点着色器同式：基高 + 投影能量 × 变换栈动态层，供碰撞与植被分布） */
  heightAt(x: number, z: number): number {
    return this.baseHeight(x, z) + this.elevationEnergy * this.elevationLayer(x, z);
  }

  /** 静态基高（不含天气驱动的动态层——相机碰撞使用，避免地形随评分跳动时视角漂移） */
  baseHeightAt(x: number, z: number): number {
    return this.baseHeight(x, z);
  }

  update(
    daylight: number,
    lightDirection: THREE.Vector3,
    moonDirection: THREE.Vector3,
    cameraPosition: THREE.Vector3,
    lightModulation = 1,
    elevationEnergy = 1,
    tints?: SeasonTints,
  ): void {
    this.elevationEnergy = elevationEnergy;
    const uniforms = this.terrainMaterial.uniforms;
    uniforms.uElevationEnergy.value = elevationEnergy;
    uniforms.uAutumnTint.value = tints?.autumn ?? 0;
    uniforms.uFrostTint.value = tints?.frost ?? 0;
    uniforms.uWetTint.value = tints?.wet ?? 0;
    (uniforms.uLightDirection.value as THREE.Vector3).copy(lightDirection);
    (uniforms.uLightColor.value as THREE.Color)
      .lerpColors(NIGHT_PALETTE.light, DAY_PALETTE.light, daylight)
      .multiplyScalar((0.35 + 0.65 * daylight) * lightModulation);
    (uniforms.uShadowColor.value as THREE.Color).lerpColors(NIGHT_PALETTE.shadow, DAY_PALETTE.shadow, daylight);
    (uniforms.uSkyColor.value as THREE.Color).lerpColors(NIGHT_PALETTE.sky, DAY_PALETTE.sky, daylight);
    (uniforms.uGroundColor.value as THREE.Color).lerpColors(
      NIGHT_PALETTE.groundBounce,
      DAY_PALETTE.groundBounce,
      daylight,
    );
    (uniforms.uFogColor.value as THREE.Color).lerpColors(NIGHT_PALETTE.fog, DAY_PALETTE.fog, daylight);
    (uniforms.uCameraPosition.value as THREE.Vector3).copy(cameraPosition);
    void moonDirection;
  }

  /* ---------------- 变换栈：海拔合成与标定 ---------------- */

  /** radix-2 频谱合成（厄米谱）+ 高斯卷积平滑 + 重采样 → 基高栅格 */
  private synthesizeElevation(): void {
    // 厄米对称随机相位谱（1/f^1.5 衰减，确定性种子；行方向厄米 → 行 IFFT 得实场）
    const spectrum: Complex[][] = [];
    for (let row = 0; row < SPECTRUM_GRID; row++) {
      spectrum.push(Array.from({ length: SPECTRUM_GRID }, () => new Complex(0, 0)));
    }
    let seed = 731;
    for (let ky = 0; ky < SPECTRUM_GRID; ky++) {
      for (let kx = 0; kx <= SPECTRUM_GRID / 2; kx++) {
        const mirrorX = (SPECTRUM_GRID - kx) % SPECTRUM_GRID;
        const selfMirror = mirrorX === kx;
        seed = (seed * 16807) % 2147483647;
        const amplitude = (1 / Math.pow(1 + Math.hypot(kx, ky), 1.5)) * (0.7 + (seed / 2147483647) * 0.6);
        seed = (seed * 16807) % 2147483647;
        const phase = selfMirror ? 0 : (seed / 2147483647) * Math.PI * 2;
        const value = new Complex(amplitude * Math.cos(phase), amplitude * Math.sin(phase));
        spectrum[ky][kx] = value;
        if (!selfMirror) {
          spectrum[ky][mirrorX] = new Complex(value.real, -value.imaginary);
        }
      }
    }
    // 可分逆 FFT（行 → 列）：radix2 半谱按厄米对称补全
    const realGrid: number[][] = [];
    for (let row = 0; row < SPECTRUM_GRID; row++) {
      realGrid.push(this.inverseRadix2(spectrum[row]).map((point) => point.real));
    }
    const heights: number[][] = [];
    for (let row = 0; row < SPECTRUM_GRID; row++) {
      const column: Complex[] = [];
      for (let col = 0; col < SPECTRUM_GRID; col++) {
        column.push(new Complex(realGrid[col][row], 0));
      }
      heights.push(this.inverseRadix2(column).map((point) => point.real));
    }
    // 归一化到 [13, 23]（湖盆下挖后仍非负）
    let minimum = Infinity;
    let maximum = -Infinity;
    for (const row of heights) {
      for (const value of row) {
        minimum = Math.min(minimum, value);
        maximum = Math.max(maximum, value);
      }
    }
    const span = Math.max(1e-6, maximum - minimum);
    for (let row = 0; row < SPECTRUM_GRID; row++) {
      for (let col = 0; col < SPECTRUM_GRID; col++) {
        heights[row][col] = BASE_GRID_MIN + ((heights[row][col] - minimum) / span) * (BASE_GRID_MAX - BASE_GRID_MIN);
      }
    }
    // 高斯核卷积平滑（Sampler.convolute：FFT 快速卷积）
    const kernel: Complex[] = [];
    for (let index = 0; index < SPECTRUM_GRID; index++) {
      const offset = Math.min(index, SPECTRUM_GRID - index);
      kernel.push(new Complex(Math.exp(-(offset * offset) / (2 * 2.2 * 2.2)), 0));
    }
    const kernelSample = new Sample(kernel, SPECTRUM_GRID);
    for (let row = 0; row < SPECTRUM_GRID; row++) {
      const rowSample = new Sample(heights[row].map((value) => new Complex(value, 0)), SPECTRUM_GRID);
      const smoothed = this.sampler.convolute(rowSample, kernelSample).points.map((point) => point.real);
      heights[row] = smoothed;
    }
    // 重采样 128 → 161（Sampler.resample：行方向后列方向，保持时长线性插值）
    const resampledRows: number[][] = [];
    for (let row = 0; row < SPECTRUM_GRID; row++) {
      const resampled = new Sampler(new Sample(heights[row].map((value) => new Complex(value, 0)), SPECTRUM_GRID))
        .resample(GRID_WIDTH)
        .points.map((point) => point.real);
      resampledRows.push(resampled);
    }
    for (let col = 0; col < GRID_WIDTH; col++) {
      const column = resampledRows.map((row) => new Complex(row[col], 0));
      const resampled = new Sampler(new Sample(column, SPECTRUM_GRID))
        .resample(GRID_WIDTH)
        .points.map((point) => point.real);
      for (let row = 0; row < GRID_WIDTH; row++) {
        this.baseGrid[row * GRID_WIDTH + col] = resampled[row];
      }
    }
  }

  /** 逆 radix-2：IFFT(X) = conj(FFT(conj(X)))/N，radix2 半谱按厄米对称补全（输入须为厄米谱） */
  private inverseRadix2(points: Complex[]): Complex[] {
    const count = points.length;
    const half = Math.floor(count / 2);
    const conjugatedInput = points.map((point) => new Complex(point.real, -point.imaginary));
    const halfBins = this.sampler.radix2(conjugatedInput).bins;
    const result: Complex[] = new Array(count);
    for (let index = 0; index <= half; index++) {
      const bin = halfBins[index];
      result[index] = new Complex(
        (bin.magnitude * Math.cos(bin.phase)) / count,
        -(bin.magnitude * Math.sin(bin.phase)) / count,
      );
    }
    for (let index = half + 1; index < count; index++) {
      const mirror = result[count - index];
      result[index] = new Complex(mirror.real, -mirror.imaginary);
    }
    return result;
  }

  /** 逐项标定变换栈：radix3/5/7 + blueStein + chirp-z + DFT + FFT + 梅林 + 拉普拉斯 + 小波 */
  private calibrateDynamicLayer(): void {
    // radix3（243 点行剖面）→ 傅里叶项 0
    const row243 = new Sampler(new Sample(this.profileEastWest(), GRID_WIDTH)).resample(243);
    const rowBins3 = this.sampler.radix3(row243.points).bins;
    this.setFourierTerm(0, this.strongestBin(rowBins3, 1));
    // radix5（125 点行剖面）→ 傅里叶项 1
    const row125 = new Sampler(new Sample(this.profileEastWest(), GRID_WIDTH)).resample(125);
    const rowBins5 = this.sampler.radix5(row125.points).bins;
    this.setFourierTerm(1, this.strongestBin(rowBins5, 1));
    // radix7（49 点列剖面）→ 傅里叶项 2
    const column49 = new Sampler(new Sample(this.profileNorthSouth(), GRID_WIDTH)).resample(49);
    const columnBins7 = this.sampler.radix7(column49.points).bins;
    this.setFourierTerm(2, this.strongestBin(columnBins7, 1));
    // DFT（行波形，243 点）→ 傅里叶项 3
    const rowWaveform = this.waveformFromBins(rowBins3, 243, 5);
    const dftSampler = new Sampler(new Sample([], 243));
    const dftBins = dftSampler.discreteFourierTransform(rowWaveform).bins;
    this.setFourierTerm(3, this.harmonicBin(dftBins, 3));
    // FFT（列波形，49 点）→ 小波层幅度标定
    const columnWaveform = this.waveformFromBins(columnBins7, 49, 5);
    const fftSampler = new Sampler(new Sample([], 49));
    const fftBins = fftSampler.fastFourierTransform(columnWaveform).bins;
    const fftPeak = this.strongestBin(fftBins, 1);
    this.waveletAmplitude = Math.min(1, Math.max(0.25, 0.25 + fftPeak.magnitude * 1.1));
    // blueStein（233 点对角剖面）→ 山脊主频带
    const diagonalPoints = this.profileDiagonal(233);
    const diagonalBins = this.sampler.blueStein(diagonalPoints).bins;
    const ridgeBin = this.strongestBin(diagonalBins, 2);
    // chirp-z（对角波形频带放大）→ 精化山脊中心频率
    const diagonalWaveform = this.waveformFromBins(diagonalBins, 233, 8);
    const chirpSampler = new Sampler(new Sample([], 233));
    const zoomedBins = chirpSampler.chirpZTransform(
      diagonalWaveform,
      Math.max(0, ridgeBin.frequency - 3),
      ridgeBin.frequency + 3,
      16,
    ).bins;
    const zoomedPeak = this.strongestBin(zoomedBins, 0);
    this.chirpStartFrequency = Math.min(0.16, Math.max(0.02, (zoomedPeak.frequency * 2 * Math.PI) / 1000));
    this.chirpSweepRate = this.chirpStartFrequency * 0.0012;
    this.chirpAmplitude = Math.min(1.1, Math.max(0.3, 0.3 + zoomedPeak.magnitude * 1.2));
    // 梅林（径向剖面尺度谱）→ 八度幅度
    const radialSample = new Sample(this.profileRadial(128), 128);
    const mellinValues = [0.6, 0.9, 1.2, 1.5, 1.8, 2.1, 2.4];
    const mellinSpectrum = this.sampler.meilinTransform(radialSample, mellinValues);
    let mellinPeakIndex = 0;
    for (let index = 1; index < mellinValues.length; index++) {
      if (mellinSpectrum[index].magnitude() > mellinSpectrum[mellinPeakIndex].magnitude()) {
        mellinPeakIndex = index;
      }
    }
    this.mellinAmplitude = 0.35 + 0.08 * mellinPeakIndex;
    // 拉普拉斯（径向剖面衰减谱）→ 衰减常数与层幅度
    const laplaceValues = [0.8, 1.6, 2.4, 3.2, 4.0];
    const laplaceSpectrum = this.sampler.laplacianTransform(radialSample, laplaceValues);
    const laplaceFloor = laplaceSpectrum[0].magnitude() / Math.E;
    let decayIndex = laplaceValues.length - 1;
    for (let index = 1; index < laplaceValues.length; index++) {
      if (laplaceSpectrum[index].magnitude() < laplaceFloor) {
        decayIndex = index;
        break;
      }
    }
    this.laplaceDecay = Math.min(0.007, Math.max(0.0025, laplaceValues[decayIndex] / 1000));
    this.laplaceAmplitude = Math.min(2.4, Math.max(1.2, 1.2 + laplaceSpectrum[0].magnitude() * 0.6));
    // 小波（行剖面时频矩阵）→ 频率/宽度/幅度
    const rowSample161 = new Sample(this.profileEastWest(), GRID_WIDTH);
    const waveletMatrix = this.sampler.waveletTransform(rowSample161, [6, 12, 24]);
    const fineMean = this.meanOf(waveletMatrix[0]);
    const mediumMean = this.meanOf(waveletMatrix[1]);
    this.waveletAmplitude = Math.min(0.9, Math.max(0.2, 0.2 + (mediumMean / Math.max(1e-6, fineMean)) * 0.5));
    this.waveletFrequency = (2 * Math.PI) / (12 * (TERRAIN_SIZE / TERRAIN_SEGMENTS));
    this.waveletWidth = (0.75 * 2 * Math.PI) / this.waveletFrequency;
  }

  /** 变换栈动态层（与 TERRAIN_VERTEX_CHUNK 同式镜像，供 CPU 碰撞） */
  private elevationLayer(x: number, z: number): number {
    // 拉普拉斯层
    let sum = 0;
    for (let index = 0; index < 6; index++) {
      const angle = (2 * Math.PI * index) / 6 + 0.35;
      const radius = 150 + 90 * (index % 2);
      const distance = Math.hypot(x - Math.cos(angle) * radius, z - Math.sin(angle) * radius);
      sum += (index % 2 === 0 ? 1 : -1) * Math.exp(-this.laplaceDecay * distance);
    }
    sum *= this.laplaceAmplitude;
    // 梅林层
    for (let index = 0; index < 3; index++) {
      const octave = Math.pow(2, index);
      sum += Math.pow(0.55, index)
        * Math.sin(octave * (x * 0.018 + 1.7 * index))
        * Math.cos(octave * (z * 0.015 - 0.9 * index));
    }
    sum *= this.mellinAmplitude;
    // 小波层
    for (let index = 0; index < 4; index++) {
      const angle = (2 * Math.PI * index) / 4 + 1.1;
      const radius = 95 + 60 * (index % 2);
      const distance = Math.hypot(x - Math.cos(angle) * radius, z - Math.sin(angle) * radius);
      sum += Math.cos(this.waveletFrequency * distance)
        * Math.exp(-(distance * distance) / (this.waveletWidth * this.waveletWidth));
    }
    sum *= this.waveletAmplitude;
    // chirp-z 层
    const along = (x + z) * 0.7071067811865476;
    sum += Math.sin(this.chirpStartFrequency * along + 0.5 * this.chirpSweepRate * along * along)
      * Math.exp(-(along * along) / (this.chirpWidth * this.chirpWidth)) * this.chirpAmplitude;
    // 傅里叶层
    for (let index = 0; index < 4; index++) {
      sum += this.fourierAmplitudes[index]
        * Math.sin(this.fourierFrequencies[index] * x + this.fourierPhases[index])
        * Math.cos(this.fourierFrequencies[index] * 0.8 * z);
    }
    return sum;
  }

  /** 基高：频谱栅格双线性采样 + 观景高坡 − 湖盆，边缘渐平 */
  private baseHeight(x: number, z: number): number {
    const u = ((x + TERRAIN_SIZE / 2) / TERRAIN_SIZE) * TERRAIN_SEGMENTS;
    const v = ((z + TERRAIN_SIZE / 2) / TERRAIN_SIZE) * TERRAIN_SEGMENTS;
    const ix = Math.min(TERRAIN_SEGMENTS - 1, Math.max(0, Math.floor(u)));
    const iz = Math.min(TERRAIN_SEGMENTS - 1, Math.max(0, Math.floor(v)));
    const fx = Math.min(1, Math.max(0, u - ix));
    const fz = Math.min(1, Math.max(0, v - iz));
    const nextX = Math.min(TERRAIN_SEGMENTS, ix + 1);
    const nextZ = Math.min(TERRAIN_SEGMENTS, iz + 1);
    const bottomLeft = this.baseGrid[iz * GRID_WIDTH + ix];
    const bottomRight = this.baseGrid[iz * GRID_WIDTH + nextX];
    const topLeft = this.baseGrid[nextZ * GRID_WIDTH + ix];
    const topRight = this.baseGrid[nextZ * GRID_WIDTH + nextX];
    const bottom = bottomLeft + (bottomRight - bottomLeft) * fx;
    const top = topLeft + (topRight - topLeft) * fx;
    const gridHeight = bottom + (top - bottom) * fz;
    const ridge = this.gaussian(x, z, -170, -170, 150) * 32; // 西北观景高坡
    const basin = this.gaussian(x, z, 90, -70, 65) * 13; // 东南湖盆
    const edgeFade = this.smoothstep(430, 475, Math.hypot(x, z));
    return (gridHeight + ridge - basin) * (1 - edgeFade);
  }

  /** 东西向剖面（z = 0） */
  private profileEastWest(): Complex[] {
    const points: Complex[] = [];
    for (let index = 0; index < GRID_WIDTH; index++) {
      const x = (index / TERRAIN_SEGMENTS) * TERRAIN_SIZE - TERRAIN_SIZE / 2;
      points.push(new Complex(this.baseGridSample(x, 0), 0));
    }
    return points;
  }

  /** 南北向剖面（x = 0） */
  private profileNorthSouth(): Complex[] {
    const points: Complex[] = [];
    for (let index = 0; index < GRID_WIDTH; index++) {
      const z = (index / TERRAIN_SEGMENTS) * TERRAIN_SIZE - TERRAIN_SIZE / 2;
      points.push(new Complex(this.baseGridSample(0, z), 0));
    }
    return points;
  }

  /** 径向剖面（0.6 弧度方向，count 点） */
  private profileRadial(count: number): Complex[] {
    const points: Complex[] = [];
    for (let index = 0; index < count; index++) {
      const radius = (index / (count - 1)) * (TERRAIN_SIZE / 2);
      points.push(new Complex(this.baseGridSample(Math.cos(0.6) * radius, Math.sin(0.6) * radius), 0));
    }
    return points;
  }

  /** 对角剖面（x = z，count 点） */
  private profileDiagonal(count: number): Complex[] {
    const points: Complex[] = [];
    for (let index = 0; index < count; index++) {
      const coordinate = (index / (count - 1)) * TERRAIN_SIZE - TERRAIN_SIZE / 2;
      points.push(new Complex(this.baseGridSample(coordinate, coordinate), 0));
    }
    return points;
  }

  /** 栅格双线性采样（基高，不含高坡/湖盆/边缘） */
  private baseGridSample(x: number, z: number): number {
    const u = ((x + TERRAIN_SIZE / 2) / TERRAIN_SIZE) * TERRAIN_SEGMENTS;
    const v = ((z + TERRAIN_SIZE / 2) / TERRAIN_SIZE) * TERRAIN_SEGMENTS;
    const ix = Math.min(TERRAIN_SEGMENTS - 1, Math.max(0, Math.floor(u)));
    const iz = Math.min(TERRAIN_SEGMENTS - 1, Math.max(0, Math.floor(v)));
    const fx = Math.min(1, Math.max(0, u - ix));
    const fz = Math.min(1, Math.max(0, v - iz));
    const nextX = Math.min(TERRAIN_SEGMENTS, ix + 1);
    const nextZ = Math.min(TERRAIN_SEGMENTS, iz + 1);
    const bottom = this.baseGrid[iz * GRID_WIDTH + ix] + (this.baseGrid[iz * GRID_WIDTH + nextX] - this.baseGrid[iz * GRID_WIDTH + ix]) * fx;
    const top = this.baseGrid[nextZ * GRID_WIDTH + ix] + (this.baseGrid[nextZ * GRID_WIDTH + nextX] - this.baseGrid[nextZ * GRID_WIDTH + ix]) * fx;
    return bottom + (top - bottom) * fz;
  }

  /** 幅度最大谱线（跳过前 minimumIndex 条） */
  private strongestBin(bins: Spectral[], minimumIndex: number): Spectral {
    let best = bins[Math.min(minimumIndex, bins.length - 1)];
    for (let index = minimumIndex + 1; index < bins.length; index++) {
      if (bins[index].magnitude > best.magnitude) best = bins[index];
    }
    return best;
  }

  /** 指定谱线（越界钳制） */
  private harmonicBin(bins: Spectral[], index: number): Spectral {
    return bins[Math.min(index, bins.length - 1)];
  }

  /** 由半谱前 topCount 条谱线构造波形（频率 = 谱线 / 采样点数） */
  private waveformFromBins(bins: Spectral[], count: number, topCount: number) {
    const sorted = [...bins].sort((first, second) => second.magnitude - first.magnitude).slice(0, topCount);
    return createWaveformFromJSON({
      layers: sorted.map((bin) => ({
        frequency: bin.frequency / count,
        amplitude: bin.magnitude / count,
        phase: bin.phase,
      })),
      drift: { real: 0, imaginary: 0 },
    });
  }

  private setFourierTerm(index: number, bin: Spectral): void {
    this.fourierFrequencies[index] = Math.min(0.35, Math.max(0.015, (bin.frequency * 2 * Math.PI) / 1000));
    this.fourierAmplitudes[index] = Math.min(1.4, Math.max(0.15, bin.magnitude * 1.8));
    this.fourierPhases[index] = bin.phase;
  }

  private meanOf(values: number[]): number {
    let sum = 0;
    for (const value of values) sum += value;
    return sum / Math.max(1, values.length);
  }

  private applyElevationUniforms(): void {
    const uniforms = this.terrainMaterial.uniforms;
    uniforms.uLaplaceAmplitude.value = this.laplaceAmplitude;
    uniforms.uLaplaceDecay.value = this.laplaceDecay;
    uniforms.uMellinAmplitude.value = this.mellinAmplitude;
    uniforms.uWaveletAmplitude.value = this.waveletAmplitude;
    uniforms.uWaveletFrequency.value = this.waveletFrequency;
    uniforms.uWaveletWidth.value = this.waveletWidth;
    uniforms.uChirpAmplitude.value = this.chirpAmplitude;
    uniforms.uChirpStartFrequency.value = this.chirpStartFrequency;
    uniforms.uChirpSweepRate.value = this.chirpSweepRate;
    uniforms.uChirpWidth.value = this.chirpWidth;
    (uniforms.uFourierAmplitude.value as THREE.Vector4).set(
      this.fourierAmplitudes[0],
      this.fourierAmplitudes[1],
      this.fourierAmplitudes[2],
      this.fourierAmplitudes[3],
    );
    (uniforms.uFourierFrequency.value as THREE.Vector4).set(
      this.fourierFrequencies[0],
      this.fourierFrequencies[1],
      this.fourierFrequencies[2],
      this.fourierFrequencies[3],
    );
    (uniforms.uFourierPhase.value as THREE.Vector4).set(
      this.fourierPhases[0],
      this.fourierPhases[1],
      this.fourierPhases[2],
      this.fourierPhases[3],
    );
  }

  /* ---------------- 几何与远景山 ---------------- */

  private buildTerrainGeometry(): THREE.PlaneGeometry {
    const geometry = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, TERRAIN_SEGMENTS, TERRAIN_SEGMENTS);
    geometry.rotateX(-Math.PI / 2);
    const positions = geometry.attributes.position as THREE.BufferAttribute;
    for (let index = 0; index < positions.count; index++) {
      const x = positions.getX(index);
      const z = positions.getZ(index);
      positions.setY(index, this.baseHeight(x, z));
    }
    geometry.computeVertexNormals();
    const normals = geometry.attributes.normal as THREE.BufferAttribute;
    const colors = new Float32Array(positions.count * 3);
    let seed = 11;
    for (let index = 0; index < positions.count; index++) {
      const height = positions.getY(index);
      const slope = normals.getY(index);
      seed = (seed * 16807) % 2147483647;
      const variation = 0.92 + (seed / 2147483647) * 0.16;
      let red: number;
      let green: number;
      let blue: number;
      if (slope < 0.55) {
        red = 0.58;
        green = 0.6;
        blue = 0.58; // 陡坡岩石
      } else if (height < 3.5) {
        red = 0.72;
        green = 0.68;
        blue = 0.5; // 湖盆浅滩
      } else if (slope < 0.78) {
        red = 0.62;
        green = 0.72;
        blue = 0.38; // 干草黄绿
      } else {
        red = 0.48;
        green = 0.68;
        blue = 0.4; // 草原绿
      }
      const offset = index * 3;
      colors[offset] = red * variation;
      colors[offset + 1] = green * variation;
      colors[offset + 2] = blue * variation;
    }
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    return geometry;
  }

  private gaussian(x: number, z: number, centerX: number, centerZ: number, width: number): number {
    const dx = x - centerX;
    const dz = z - centerZ;
    return Math.exp(-(dx * dx + dz * dz) / (2 * width * width));
  }

  private smoothstep(minimum: number, maximum: number, value: number): number {
    const raw = Math.min(1, Math.max(0, (value - minimum) / (maximum - minimum)));
    return raw * raw * (3 - 2 * raw);
  }
}
