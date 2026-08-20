/**
 * 周期数学 · 周转圆核心（mathematics/epicycle.ts）—— 基于 mathematics.ts 的类型化单位与复数。
 *
 * 统一周转圆设置基准：
 *  - 时间基准：time 以「天」为单位；基频 = 1 圈/天（一天恰好一圈）。
 *  - 频率阶梯：整数谐波 {0, 1, 2, …, MAX_HARMONIC}；0 = 直流分量（滤波器响应使用）。
 *  - 空间基准：距离/深度滤波器定义在归一化坐标 u ∈ [0,1) 上。
 *  - 相位基准：phase 以 time = 0（黎明 06:00）为参考，单位弧度。
 *  - 采样公式：signal(time) = Σ amplitude·e^{i(2π·frequency·time + phase)} + drift·time。
 *
 * 代码规范：
 *  - 多类型参数一律使用重载声明（如 multiply(number) / multiply(Complex)）。
 *  - 每个方法独立实现，不写辅助函数/辅助方法；公开方法之间可以互调。
 *  - 卷积 = 时延算子：convolute(other, delay) = (self ∗ other)(time − delay)。
 */
import { Complex, Frequency, Phase, MAX_HARMONIC } from './mathematics';

// 基础类型与复数自 mathematics.ts 再导出（保持既有导入路径兼容）
export { Complex, Frequency, Omega, Phase, Period, MAX_HARMONIC } from './mathematics';

/* ------------------------------------------------------------------ */
/* Epicycle                                                            */
/* ------------------------------------------------------------------ */

export interface EpicycleJSON {
  frequency: number;
  amplitude: number;
  phase: number;
}

/**
 * 单层复变函数 z(time) = amplitude·e^{i(2π·frequency·time + phase)}
 */
export class Epicycle {
  frequency: number;
  amplitude: number;
  phase: number;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Epicycle: symbol = Symbol.for('Epicycle');

  constructor(frequency: number, amplitude: number, phase: number);
  constructor(frequency: Frequency, amplitude: number, phase: Phase);
  constructor(frequency: number | Frequency = 1, amplitude = 1, phase: number | Phase = 0) {
    this.frequency = typeof frequency === 'number' ? frequency : Number(frequency);
    this.amplitude = amplitude;
    this.phase = typeof phase === 'number' ? phase : Number(phase);
  }

  /** 计算一个时间点的复数 */
  evaluate(time: number): Complex {
    const angle = 2 * Math.PI * this.frequency * time + this.phase;
    return new Complex(this.amplitude * Math.cos(angle), this.amplitude * Math.sin(angle));
  }

  /** 求导：frequency=0 → 零；否则 (frequency, ω·amplitude, phase+π/2)，ω = Frequency(f).toOmega() */
  derivative(): Epicycle {
    if (this.frequency === 0) return new Epicycle(0, 0, 0);
    const omega = Number(new Frequency(this.frequency).toOmega());
    return new Epicycle(
      this.frequency,
      this.amplitude * omega,
      this.phase + Math.PI / 2,
    );
  }

  /**
   * 不定积分：仅 frequency ≠ 0 → (frequency, amplitude/ω, phase−π/2)，ω = Frequency(f).toOmega()。
   * 直流层（frequency=0）的积分是斜坡项，由 Waveform.drift 承载，此处抛错。
   */
  integrate(): Epicycle {
    if (this.frequency === 0) {
      throw new Error('Epicycle.integrate：直流层(frequency=0)的积分是斜坡项，请使用 Waveform');
    }
    const omega = Number(new Frequency(this.frequency).toOmega());
    return new Epicycle(
      this.frequency,
      this.amplitude / omega,
      this.phase - Math.PI / 2,
    );
  }

  /**
   * 时延卷积：(self ∗ other)(time − delay)。
   * 同频 → (frequency, amplitude1·amplitude2, phase1+phase2 − 2πf·delay)；异频 → null（正交积分为零）。
   */
  convolute(other: Epicycle, delay = 0): Epicycle | null {
    if (this.frequency !== other.frequency) return null;
    return new Epicycle(
      this.frequency,
      this.amplitude * other.amplitude,
      this.phase + other.phase - 2 * Math.PI * this.frequency * delay,
    );
  }

  /** 频域掩码滤波：与 other 同频时系数相乘（= 时域卷积）；异频 → null */
  filter(other: Epicycle): Epicycle | null {
    return this.convolute(other, 0);
  }

  clone(): Epicycle {
    return new Epicycle(this.frequency, this.amplitude, this.phase);
  }

  toJSON(): EpicycleJSON {
    return { frequency: this.frequency, amplitude: this.amplitude, phase: this.phase };
  }
}

/* ------------------------------------------------------------------ */
/* Waveform                                                            */
/* ------------------------------------------------------------------ */

export interface WaveformJSON {
  layers: EpicycleJSON[];
  drift: { real: number; imaginary: number };
}

/**
 * 周转圆队列（复变函数）：W(time) = Σ layers + drift·time。
 * drift 为复数斜坡项（t·c），默认 0；卷积与积分要求 drift = 0。
 */
export class Waveform {
  layers: Epicycle[];
  drift: Complex;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Waveform: symbol = Symbol.for('Waveform');

  constructor();
  constructor(layers: Epicycle[]);
  constructor(layers: Epicycle[], drift: Complex);
  constructor(layers: Epicycle[] = [], drift: Complex = new Complex(0, 0)) {
    this.layers = layers.map((layer) => layer.clone());
    this.drift = drift.clone();
  }

  get size(): number {
    return this.layers.length;
  }

  addEpicycle(layer: Epicycle): this {
    this.layers.push(layer.clone());
    return this;
  }

  removeEpicycle(index: number): this {
    if (index >= 0 && index < this.layers.length) this.layers.splice(index, 1);
    return this;
  }

  setEpicycle(index: number, layer: Epicycle): this {
    if (index >= 0 && index < this.layers.length) {
      this.layers[index] = layer.clone();
    } else {
      this.layers.push(layer.clone());
    }
    return this;
  }

  clear(): this {
    this.layers.length = 0;
    this.drift = new Complex(0, 0);
    return this;
  }

  /** 计算一个时间点的复数 */
  evaluate(time: number): Complex {
    let result = new Complex(0, 0);
    for (const layer of this.layers) result = result.add(layer.evaluate(time));
    return result.add(this.drift.multiply(time));
  }

  /** 标量采样：实部 */
  evaluateScalar(time: number): number {
    return this.evaluate(time).real;
  }

  /** 逐层求导；drift·time 的导数（常数 drift）折为直流层 */
  derivative(): Waveform {
    const layers = this.layers.map((layer) => layer.derivative());
    if (this.drift.magnitude() !== 0) {
      layers.push(new Epicycle(0, this.drift.magnitude(), this.drift.argument()));
    }
    return new Waveform(layers, new Complex(0, 0));
  }

  /**
   * 不定积分：逐层积分；直流层折入结果 drift。
   * 原始 drift ≠ 0 时积分产生二次项，暂不支持，抛错。
   */
  integrate(): Waveform {
    if (this.drift.magnitude() !== 0) {
      throw new Error('Waveform.integrate：drift·time 的积分是二次项，暂不支持');
    }
    const layers: Epicycle[] = [];
    let drift = new Complex(0, 0);
    for (const layer of this.layers) {
      if (layer.frequency === 0) {
        const value = layer.evaluate(0); // 常数层 c
        drift = drift.add(new Complex(value.real, value.imaginary));
      } else {
        layers.push(layer.integrate());
      }
    }
    return new Waveform(layers, drift);
  }

  /**
   * 时延卷积：(self ∗ other)(time − delay)。
   * 逐对相乘，只保留两个波形共有的频率；相位为两相位之和（再减 2πf·delay）；
   * 同一频率的多对系数由 evaluate 自动矢量相加。要求双方 drift = 0。
   */
  convolute(other: Waveform, delay = 0): Waveform {
    if (this.drift.magnitude() !== 0 || other.drift.magnitude() !== 0) {
      throw new Error('Waveform.convolute：要求双方 drift = 0');
    }
    const result = new Waveform();
    for (const first of this.layers) {
      for (const second of other.layers) {
        const pair = first.convolute(second, delay);
        if (pair) result.addEpicycle(pair);
      }
    }
    return result;
  }

  /** 频域掩码滤波：逐谐波系数相乘（= 时域卷积）；要求双方 drift = 0 */
  filter(other: Waveform): Waveform {
    return this.convolute(other, 0);
  }

  /**
   * 季节窗：波形乘以 (1 + cos(2π·time/period − centerAngle))/2。
   * 频域实现（要求 drift = 0）：每层 1/2 原波 + 1/4 频率 ±1/period 位移波——
   * 位移波相位 ∓centerAngle；在纬度压缩季节时间 τ 上求值即得节气窗（随纬度伸缩）。
   */
  window(centerAngle: number, period: number): Waveform {
    const result = new Waveform();
    const frequencyShift = 1 / period;
    for (const layer of this.layers) {
      result.addEpicycle(new Epicycle(layer.frequency, layer.amplitude * 0.5, layer.phase));
      result.addEpicycle(
        new Epicycle(layer.frequency + frequencyShift, layer.amplitude * 0.25, layer.phase - centerAngle),
      );
      result.addEpicycle(
        new Epicycle(layer.frequency - frequencyShift, layer.amplitude * 0.25, layer.phase + centerAngle),
      );
    }
    return result;
  }

  clone(): Waveform {
    return new Waveform(this.layers, this.drift);
  }

  toJSON(): WaveformJSON {
    return {
      layers: this.layers.map((layer) => layer.toJSON()),
      drift: { real: this.drift.real, imaginary: this.drift.imaginary },
    };
  }
}

export const createWaveformFromJSON = (json: WaveformJSON | null | undefined): Waveform => {
  if (!json || !Array.isArray(json.layers)) return new Waveform();
  const layers = json.layers.map((layer) => new Epicycle(layer.frequency, layer.amplitude, layer.phase));
  const drift = json.drift
    ? new Complex(json.drift.real, json.drift.imaginary)
    : new Complex(0, 0);
  return new Waveform(layers, drift);
}

/** 单位冲激的有限近似：全谐波系数 1、相位 0。与它卷积 + delay 即纯时延算子。 */
export const createImpulseWaveform = (): Waveform => {
  const waveform = new Waveform();
  for (let harmonic = 0; harmonic <= MAX_HARMONIC; harmonic++) {
    waveform.addEpicycle(new Epicycle(harmonic, 1, 0));
  }
  return waveform;
}

/* ------------------------------------------------------------------ */
/* Sample                                                              */
/* ------------------------------------------------------------------ */

/**
 * 采样信息：采样点 + 采样率（单位时间内的采样点数）。
 * 波形变换按一天周期 [0,1) 采样 round(rate) 个点。
 */
export class Sample {
  points: Complex[];
  rate: number;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Sample: symbol = Symbol.for('Sample');

  constructor();
  constructor(points: Complex[]);
  constructor(points: Complex[], rate: number);
  constructor(points: Complex[] = [], rate = 1) {
    this.points = points.map((point) => point.clone());
    this.rate = rate;
  }

  get length(): number {
    return this.points.length;
  }

  get duration(): number {
    return this.points.length === 0 ? 0 : this.points.length / this.rate;
  }

  clone(): Sample {
    return new Sample(this.points, this.rate);
  }
}

/* ------------------------------------------------------------------ */
/* Spectral / Spectrum                                                 */
/* ------------------------------------------------------------------ */

/** 频谱基本单元 */
export class Spectral {
  frequency: number;
  magnitude: number;
  phase: number;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Spectral: symbol = Symbol.for('Spectral');

  constructor(frequency = 0, magnitude = 0, phase = 0) {
    this.frequency = frequency;
    this.magnitude = magnitude;
    this.phase = phase;
  }
}

/** 频谱：bins 为 Spectral 基本单元序列 */
export class Spectrum {
  bins: Spectral[];
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Spectrum: symbol = Symbol.for('Spectrum');

  constructor(bins: Spectral[] = []) {
    this.bins = bins;
  }
}

/* ------------------------------------------------------------------ */
/* Color                                                               */
/* ------------------------------------------------------------------ */

/**
 * 颜色 = 三条通道波形（时变颜色），基于周转圆。
 *  - 存储/表示：每通道是 Waveform，evaluate 取实部映射到 0..1；
 *  - 色相环逻辑：hue(angle) 沿色相环取样（角度周期 2π，与周转圆同构），写入直流层；
 *  - 作为滤波器：filter(other) = 逐通道 convolute（频域系数相乘 = 时域卷积）。
 */
export class Color {
  red: Waveform;
  green: Waveform;
  blue: Waveform;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Color: symbol = Symbol.for('Color');

  constructor();
  constructor(red: Waveform);
  constructor(red: Waveform, green: Waveform, blue: Waveform);
  constructor(red: Waveform = new Waveform(), green: Waveform = new Waveform(), blue: Waveform = new Waveform()) {
    this.red = red.clone();
    this.green = green.clone();
    this.blue = blue.clone();
  }

  /** 采样三通道（0..1） */
  evaluate(time: number): { red: number; green: number; blue: number } {
    return {
      red: Math.min(1, Math.max(0, this.red.evaluateScalar(time))),
      green: Math.min(1, Math.max(0, this.green.evaluateScalar(time))),
      blue: Math.min(1, Math.max(0, this.blue.evaluateScalar(time))),
    };
  }

  /** 色相环取样：hue 角度（弧度，周期 2π）→ 标准 hue→RGB，写入三通道直流层 */
  hue(angle: number): Color {
    const wheel = ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const sectorIndex = Math.floor(wheel / (Math.PI / 3)) % 6;
    const fraction = wheel / (Math.PI / 3) - Math.floor(wheel / (Math.PI / 3));
    const rise = fraction;
    const fall = 1 - fraction;
    const sectors: Array<[number, number, number]> = [
      [1, rise, 0],
      [fall, 1, 0],
      [0, 1, rise],
      [0, fall, 1],
      [rise, 0, 1],
      [1, 0, fall],
    ];
    const [red, green, blue] = sectors[sectorIndex];
    this.red = new Waveform([new Epicycle(0, red, 0)]);
    this.green = new Waveform([new Epicycle(0, green, 0)]);
    this.blue = new Waveform([new Epicycle(0, blue, 0)]);
    return this;
  }

  /** 作为滤波器：逐通道频域卷积 */
  filter(other: Color): Color {
    return new Color(
      this.red.convolute(other.red, 0),
      this.green.convolute(other.green, 0),
      this.blue.convolute(other.blue, 0),
    );
  }

  /** 时域调制：逐通道逐点相乘（时域相乘 = 频域系数卷积），要求双方 drift = 0 */
  modulate(other: Color): Color {
    return new Color(
      this.modulateChannel(this.red, other.red),
      this.modulateChannel(this.green, other.green),
      this.modulateChannel(this.blue, other.blue),
    );
  }

  clone(): Color {
    return new Color(this.red, this.green, this.blue);
  }

  private modulateChannel(first: Waveform, second: Waveform): Waveform {
    if (first.drift.magnitude() !== 0 || second.drift.magnitude() !== 0) {
      throw new Error('Color.modulate：要求双方 drift = 0');
    }
    const result = new Waveform();
    for (const firstLayer of first.layers) {
      for (const secondLayer of second.layers) {
        result.addEpicycle(
          new Epicycle(
            firstLayer.frequency + secondLayer.frequency,
            firstLayer.amplitude * secondLayer.amplitude,
            firstLayer.phase + secondLayer.phase,
          ),
        );
      }
    }
    return result;
  }
}

/* ------------------------------------------------------------------ */
/* Sampler                                                             */
/* ------------------------------------------------------------------ */

/**
 * 采样器：持有并维护一个 Sample，对 Waveform 执行全部变换。
 * 实例类，禁止 static；每个方法独立实现（算法内联于方法体内），
 * 方法之间只互调公开方法（radix2/3/5/7/blueStein 均为公开 API）。
 */
export class Sampler {
  private sampleObject: Sample;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Sampler: symbol = Symbol.for('Sampler');

  constructor(sample: Sample) {
    this.sampleObject = sample.clone();
  }

  /** 当前维护的采样对象 */
  get sample(): Sample {
    return this.sampleObject;
  }

  /** 按采样率对波形采样（一天周期），更新内部 Sample */
  capture(waveform: Waveform): Sample {
    const count = this.sampleObject.points.length > 0
      ? this.sampleObject.points.length
      : Math.max(1, Math.round(this.sampleObject.rate));
    const points: Complex[] = [];
    for (let index = 0; index < count; index++) {
      points.push(waveform.evaluate(index / this.sampleObject.rate));
    }
    this.sampleObject = new Sample(points, this.sampleObject.rate);
    return this.sampleObject;
  }

  /** 直接求和 DFT（独立实现） */
  discreteFourierTransform(waveform: Waveform): Spectrum {
    const points = this.capture(waveform).points;
    const count = points.length;
    const half = Math.floor(count / 2);
    const bins: Spectral[] = [];
    for (let binIndex = 0; binIndex <= half; binIndex++) {
      let sum = new Complex(0, 0);
      for (let index = 0; index < count; index++) {
        const angle = (-2 * Math.PI * binIndex * index) / count;
        sum = sum.add(points[index].multiply(new Complex(Math.cos(angle), Math.sin(angle))));
      }
      bins.push(new Spectral(binIndex, sum.magnitude() / count, sum.argument()));
    }
    return new Spectrum(bins);
  }

  /** radix-2 迭代蝶形（DIT，要求 count = 2 的幂；独立实现） */
  radix2(points: Complex[]): Spectrum {
    const count = points.length;
    let power = count;
    while (power > 1) {
      if (power % 2 !== 0) throw new Error(`radix2：${count} 不是 2 的幂`);
      power /= 2;
    }
    let digitCount = 0;
    let value = count;
    while (value > 1) {
      value /= 2;
      digitCount += 1;
    }
    const reversed = new Array<Complex>(count);
    for (let index = 0; index < count; index++) {
      let reverse = 0;
      let number = index;
      for (let digit = 0; digit < digitCount; digit++) {
        reverse = reverse * 2 + (number % 2);
        number = Math.floor(number / 2);
      }
      reversed[reverse] = points[index].clone();
    }
    let data = reversed;
    for (let length = 2; length <= count; length *= 2) {
      const half = length / 2;
      const next = new Array<Complex>(count);
      for (let start = 0; start < count; start += length) {
        for (let offset = 0; offset < half; offset++) {
          for (let k = 0; k < 2; k++) {
            let sum = new Complex(0, 0);
            for (let j = 0; j < 2; j++) {
              const angle = -2 * Math.PI * ((j * offset) / length + (j * k) / 2);
              sum = sum.add(data[start + j * half + offset].multiply(new Complex(Math.cos(angle), Math.sin(angle))));
            }
            next[start + offset + k * half] = sum;
          }
        }
      }
      data = next;
    }
    const half = Math.floor(count / 2);
    const bins: Spectral[] = [];
    for (let index = 0; index <= half; index++) {
      bins.push(new Spectral(index, data[index].magnitude() / count, data[index].argument()));
    }
    return new Spectrum(bins);
  }

  /** radix-3 迭代蝶形（DIT，要求 count = 3 的幂；独立实现） */
  radix3(points: Complex[]): Spectrum {
    const count = points.length;
    let power = count;
    while (power > 1) {
      if (power % 3 !== 0) throw new Error(`radix3：${count} 不是 3 的幂`);
      power /= 3;
    }
    let digitCount = 0;
    let value = count;
    while (value > 1) {
      value /= 3;
      digitCount += 1;
    }
    const reversed = new Array<Complex>(count);
    for (let index = 0; index < count; index++) {
      let reverse = 0;
      let number = index;
      for (let digit = 0; digit < digitCount; digit++) {
        reverse = reverse * 3 + (number % 3);
        number = Math.floor(number / 3);
      }
      reversed[reverse] = points[index].clone();
    }
    let data = reversed;
    for (let length = 3; length <= count; length *= 3) {
      const half = length / 3;
      const next = new Array<Complex>(count);
      for (let start = 0; start < count; start += length) {
        for (let offset = 0; offset < half; offset++) {
          for (let k = 0; k < 3; k++) {
            let sum = new Complex(0, 0);
            for (let j = 0; j < 3; j++) {
              const angle = -2 * Math.PI * ((j * offset) / length + (j * k) / 3);
              sum = sum.add(data[start + j * half + offset].multiply(new Complex(Math.cos(angle), Math.sin(angle))));
            }
            next[start + offset + k * half] = sum;
          }
        }
      }
      data = next;
    }
    const half = Math.floor(count / 2);
    const bins: Spectral[] = [];
    for (let index = 0; index <= half; index++) {
      bins.push(new Spectral(index, data[index].magnitude() / count, data[index].argument()));
    }
    return new Spectrum(bins);
  }

  /** radix-5 迭代蝶形（DIT，要求 count = 5 的幂；独立实现） */
  radix5(points: Complex[]): Spectrum {
    const count = points.length;
    let power = count;
    while (power > 1) {
      if (power % 5 !== 0) throw new Error(`radix5：${count} 不是 5 的幂`);
      power /= 5;
    }
    let digitCount = 0;
    let value = count;
    while (value > 1) {
      value /= 5;
      digitCount += 1;
    }
    const reversed = new Array<Complex>(count);
    for (let index = 0; index < count; index++) {
      let reverse = 0;
      let number = index;
      for (let digit = 0; digit < digitCount; digit++) {
        reverse = reverse * 5 + (number % 5);
        number = Math.floor(number / 5);
      }
      reversed[reverse] = points[index].clone();
    }
    let data = reversed;
    for (let length = 5; length <= count; length *= 5) {
      const half = length / 5;
      const next = new Array<Complex>(count);
      for (let start = 0; start < count; start += length) {
        for (let offset = 0; offset < half; offset++) {
          for (let k = 0; k < 5; k++) {
            let sum = new Complex(0, 0);
            for (let j = 0; j < 5; j++) {
              const angle = -2 * Math.PI * ((j * offset) / length + (j * k) / 5);
              sum = sum.add(data[start + j * half + offset].multiply(new Complex(Math.cos(angle), Math.sin(angle))));
            }
            next[start + offset + k * half] = sum;
          }
        }
      }
      data = next;
    }
    const half = Math.floor(count / 2);
    const bins: Spectral[] = [];
    for (let index = 0; index <= half; index++) {
      bins.push(new Spectral(index, data[index].magnitude() / count, data[index].argument()));
    }
    return new Spectrum(bins);
  }

  /** radix-7 迭代蝶形（DIT，要求 count = 7 的幂；独立实现） */
  radix7(points: Complex[]): Spectrum {
    const count = points.length;
    let power = count;
    while (power > 1) {
      if (power % 7 !== 0) throw new Error(`radix7：${count} 不是 7 的幂`);
      power /= 7;
    }
    let digitCount = 0;
    let value = count;
    while (value > 1) {
      value /= 7;
      digitCount += 1;
    }
    const reversed = new Array<Complex>(count);
    for (let index = 0; index < count; index++) {
      let reverse = 0;
      let number = index;
      for (let digit = 0; digit < digitCount; digit++) {
        reverse = reverse * 7 + (number % 7);
        number = Math.floor(number / 7);
      }
      reversed[reverse] = points[index].clone();
    }
    let data = reversed;
    for (let length = 7; length <= count; length *= 7) {
      const half = length / 7;
      const next = new Array<Complex>(count);
      for (let start = 0; start < count; start += length) {
        for (let offset = 0; offset < half; offset++) {
          for (let k = 0; k < 7; k++) {
            let sum = new Complex(0, 0);
            for (let j = 0; j < 7; j++) {
              const angle = -2 * Math.PI * ((j * offset) / length + (j * k) / 7);
              sum = sum.add(data[start + j * half + offset].multiply(new Complex(Math.cos(angle), Math.sin(angle))));
            }
            next[start + offset + k * half] = sum;
          }
        }
      }
      data = next;
    }
    const half = Math.floor(count / 2);
    const bins: Spectral[] = [];
    for (let index = 0; index <= half; index++) {
      bins.push(new Spectral(index, data[index].magnitude() / count, data[index].argument()));
    }
    return new Spectrum(bins);
  }

  /** FFT：纯幂（2/3/5/7）分派到对应 radix 方法，其余走 blueStein（独立实现） */
  fastFourierTransform(waveform: Waveform): Spectrum {
    const points = this.capture(waveform).points;
    for (const factor of [2, 3, 5, 7]) {
      let value = points.length;
      let pure = true;
      while (value > 1) {
        if (value % factor !== 0) {
          pure = false;
          break;
        }
        value /= factor;
      }
      if (!pure) continue;
      if (factor === 2) return this.radix2(points);
      if (factor === 3) return this.radix3(points);
      if (factor === 5) return this.radix5(points);
      return this.radix7(points);
    }
    return this.blueStein(points);
  }

  /** Bluestein 算法（任意/质数 N；独立实现，内部直接内联 radix-2 蝶形） */
  blueStein(points: Complex[]): Spectrum {
    const count = points.length;
    const angleStep = (2 * Math.PI) / count;
    const step = new Complex(Math.cos(angleStep), -Math.sin(angleStep));
    let transformLength = 1;
    while (transformLength < count + count - 1) transformLength <<= 1;
    const first: Complex[] = Array.from({ length: transformLength }, () => new Complex(0, 0));
    const second: Complex[] = Array.from({ length: transformLength }, () => new Complex(0, 0));
    for (let index = 0; index < count; index++) {
      first[index] = points[index].multiply(step.power((index * index) / 2));
    }
    for (let index = 0; index < count + count - 1; index++) {
      const shifted = index - count + 1;
      second[index] = step.power(-(shifted * shifted) / 2);
    }
    for (const array of [first, second]) {
      for (let index = 1, reversedIndex = 0; index < transformLength; index++) {
        let bit = transformLength >> 1;
        for (; reversedIndex & bit; bit >>= 1) reversedIndex ^= bit;
        reversedIndex ^= bit;
        if (index < reversedIndex) {
          const temporary = array[index];
          array[index] = array[reversedIndex];
          array[reversedIndex] = temporary;
        }
      }
      for (let length = 2; length <= transformLength; length <<= 1) {
        const half = length >> 1;
        for (let start = 0; start < transformLength; start += length) {
          for (let offset = 0; offset < half; offset++) {
            const angle = (-2 * Math.PI * offset) / length;
            const twiddle = new Complex(Math.cos(angle), Math.sin(angle)).multiply(array[start + half + offset]);
            const even = array[start + offset];
            array[start + offset] = even.add(twiddle);
            array[start + half + offset] = even.add(twiddle.multiply(-1));
          }
        }
      }
    }
    const product = first.map((value, index) => value.multiply(second[index]));
    const conjugated = product.map((point) => new Complex(point.real, -point.imaginary));
    for (let index = 1, reversedIndex = 0; index < transformLength; index++) {
      let bit = transformLength >> 1;
      for (; reversedIndex & bit; bit >>= 1) reversedIndex ^= bit;
      reversedIndex ^= bit;
      if (index < reversedIndex) {
        const temporary = conjugated[index];
        conjugated[index] = conjugated[reversedIndex];
        conjugated[reversedIndex] = temporary;
      }
    }
    for (let length = 2; length <= transformLength; length <<= 1) {
      const half = length >> 1;
      for (let start = 0; start < transformLength; start += length) {
        for (let offset = 0; offset < half; offset++) {
          const angle = (-2 * Math.PI * offset) / length;
          const twiddle = new Complex(Math.cos(angle), Math.sin(angle)).multiply(conjugated[start + half + offset]);
          const even = conjugated[start + offset];
          conjugated[start + offset] = even.add(twiddle);
          conjugated[start + half + offset] = even.add(twiddle.multiply(-1));
        }
      }
    }
    const convolution = conjugated.map(
      (point) => new Complex(point.real / transformLength, -point.imaginary / transformLength),
    );
    const result: Complex[] = [];
    for (let bin = 0; bin < count; bin++) {
      result.push(convolution[bin + count - 1].multiply(step.power((bin * bin) / 2)));
    }
    const half = Math.floor(count / 2);
    const bins: Spectral[] = [];
    for (let index = 0; index <= half; index++) {
      bins.push(new Spectral(index, result[index].magnitude() / count, result[index].argument()));
    }
    return new Spectrum(bins);
  }

  /** 频谱局部放大：在谐波频率 [startFrequency, endFrequency) 上取 binCount 个频点（与 DFT 频率约定一致） */
  chirpZTransform(waveform: Waveform, startFrequency: number, endFrequency: number, binCount: number): Spectrum {
    const points = this.capture(waveform).points;
    const count = points.length;
    const startAngle = (2 * Math.PI * startFrequency) / count;
    const angleStep = (2 * Math.PI * (endFrequency - startFrequency)) / (binCount * count);
    const start = new Complex(Math.cos(startAngle), Math.sin(startAngle));
    const step = new Complex(Math.cos(angleStep), -Math.sin(angleStep));
    let transformLength = 1;
    while (transformLength < count + binCount - 1) transformLength <<= 1;
    const first: Complex[] = Array.from({ length: transformLength }, () => new Complex(0, 0));
    const second: Complex[] = Array.from({ length: transformLength }, () => new Complex(0, 0));
    for (let index = 0; index < count; index++) {
      first[index] = points[index].multiply(start.power(-index)).multiply(step.power((index * index) / 2));
    }
    for (let index = 0; index < count + binCount - 1; index++) {
      const shifted = index - count + 1;
      second[index] = step.power(-(shifted * shifted) / 2);
    }
    for (const array of [first, second]) {
      for (let index = 1, reversedIndex = 0; index < transformLength; index++) {
        let bit = transformLength >> 1;
        for (; reversedIndex & bit; bit >>= 1) reversedIndex ^= bit;
        reversedIndex ^= bit;
        if (index < reversedIndex) {
          const temporary = array[index];
          array[index] = array[reversedIndex];
          array[reversedIndex] = temporary;
        }
      }
      for (let length = 2; length <= transformLength; length <<= 1) {
        const half = length >> 1;
        for (let start = 0; start < transformLength; start += length) {
          for (let offset = 0; offset < half; offset++) {
            const angle = (-2 * Math.PI * offset) / length;
            const twiddle = new Complex(Math.cos(angle), Math.sin(angle)).multiply(array[start + half + offset]);
            const even = array[start + offset];
            array[start + offset] = even.add(twiddle);
            array[start + half + offset] = even.add(twiddle.multiply(-1));
          }
        }
      }
    }
    const product = first.map((value, index) => value.multiply(second[index]));
    const conjugated = product.map((point) => new Complex(point.real, -point.imaginary));
    for (let index = 1, reversedIndex = 0; index < transformLength; index++) {
      let bit = transformLength >> 1;
      for (; reversedIndex & bit; bit >>= 1) reversedIndex ^= bit;
      reversedIndex ^= bit;
      if (index < reversedIndex) {
        const temporary = conjugated[index];
        conjugated[index] = conjugated[reversedIndex];
        conjugated[reversedIndex] = temporary;
      }
    }
    for (let length = 2; length <= transformLength; length <<= 1) {
      const half = length >> 1;
      for (let start = 0; start < transformLength; start += length) {
        for (let offset = 0; offset < half; offset++) {
          const angle = (-2 * Math.PI * offset) / length;
          const twiddle = new Complex(Math.cos(angle), Math.sin(angle)).multiply(conjugated[start + half + offset]);
          const even = conjugated[start + offset];
          conjugated[start + offset] = even.add(twiddle);
          conjugated[start + half + offset] = even.add(twiddle.multiply(-1));
        }
      }
    }
    const convolution = conjugated.map(
      (point) => new Complex(point.real / transformLength, -point.imaginary / transformLength),
    );
    const bins: Spectral[] = [];
    for (let index = 0; index < binCount; index++) {
      const value = convolution[index + count - 1].multiply(step.power((index * index) / 2));
      bins.push(
        new Spectral(
          startFrequency + (index * (endFrequency - startFrequency)) / binCount,
          value.magnitude() / count,
          value.argument(),
        ),
      );
    }
    return new Spectrum(bins);
  }

  /** 梅林变换（尺度谱）：M(s) = ∫ x^{s−1} f(x) dx 的黎曼和 */
  meilinTransform(sample: Sample, sValues: number[]): Complex[] {
    const delta = 1 / sample.rate;
    const result: Complex[] = [];
    for (const sValue of sValues) {
      let sum = new Complex(0, 0);
      for (let index = 0; index < sample.points.length; index++) {
        const coordinate = (index + 1) / sample.rate;
        sum = sum.add(sample.points[index].multiply(Math.pow(coordinate, sValue - 1) * delta));
      }
      result.push(sum);
    }
    return result;
  }

  /** 拉普拉斯变换（衰减谱）：L(s) = ∫ e^{−s·time} f(time) dtime 的黎曼和 */
  laplacianTransform(sample: Sample, sValues: number[]): Complex[] {
    const delta = 1 / sample.rate;
    const result: Complex[] = [];
    for (const sValue of sValues) {
      let sum = new Complex(0, 0);
      for (let index = 0; index < sample.points.length; index++) {
        const time = index / sample.rate;
        sum = sum.add(sample.points[index].multiply(Math.exp(-sValue * time) * delta));
      }
      result.push(sum);
    }
    return result;
  }

  /** 小波变换（Morlet，ω0=6）：返回 [scale][timeIndex] 的幅度矩阵 */
  waveletTransform(sample: Sample, scales: number[]): number[][] {
    const delta = 1 / sample.rate;
    const normalization = Math.pow(Math.PI, -0.25);
    const matrix: number[][] = [];
    for (const scale of scales) {
      const row: number[] = [];
      for (let timeIndex = 0; timeIndex < sample.points.length; timeIndex++) {
        const center = timeIndex / sample.rate;
        let sum = new Complex(0, 0);
        for (let index = 0; index < sample.points.length; index++) {
          const time = index / sample.rate;
          const argument = (time - center) / scale;
          const morlet = normalization * Math.exp(-(argument * argument) / 2);
          const phase = 6 * argument;
          const conjugate = new Complex(morlet * Math.cos(-phase), morlet * Math.sin(-phase));
          sum = sum.add(sample.points[index].multiply(conjugate).multiply(delta / Math.sqrt(scale)));
        }
        row.push(sum.magnitude());
      }
      matrix.push(row);
    }
    return matrix;
  }

  /**
   * FFT 快速卷积（循环卷积），要求两个 Sample 等长。
   * 独立实现：补零到 2 的幂做线性卷积，再折叠为循环卷积。
   */
  convolute(first: Sample, second: Sample): Sample {
    if (first.points.length !== second.points.length) {
      throw new Error('Sampler.convolute：两个 Sample 必须等长');
    }
    const count = first.points.length;
    let transformLength = 1;
    while (transformLength < count + count - 1) transformLength <<= 1;
    const firstPadded: Complex[] = Array.from({ length: transformLength }, () => new Complex(0, 0));
    const secondPadded: Complex[] = Array.from({ length: transformLength }, () => new Complex(0, 0));
    for (let index = 0; index < count; index++) {
      firstPadded[index] = first.points[index].clone();
      secondPadded[index] = second.points[index].clone();
    }
    for (const array of [firstPadded, secondPadded]) {
      for (let index = 1, reversedIndex = 0; index < transformLength; index++) {
        let bit = transformLength >> 1;
        for (; reversedIndex & bit; bit >>= 1) reversedIndex ^= bit;
        reversedIndex ^= bit;
        if (index < reversedIndex) {
          const temporary = array[index];
          array[index] = array[reversedIndex];
          array[reversedIndex] = temporary;
        }
      }
      for (let length = 2; length <= transformLength; length <<= 1) {
        const half = length >> 1;
        for (let start = 0; start < transformLength; start += length) {
          for (let offset = 0; offset < half; offset++) {
            const angle = (-2 * Math.PI * offset) / length;
            const twiddle = new Complex(Math.cos(angle), Math.sin(angle)).multiply(array[start + half + offset]);
            const even = array[start + offset];
            array[start + offset] = even.add(twiddle);
            array[start + half + offset] = even.add(twiddle.multiply(-1));
          }
        }
      }
    }
    const product = firstPadded.map((value, index) => value.multiply(secondPadded[index]));
    const conjugated = product.map((point) => new Complex(point.real, -point.imaginary));
    for (let index = 1, reversedIndex = 0; index < transformLength; index++) {
      let bit = transformLength >> 1;
      for (; reversedIndex & bit; bit >>= 1) reversedIndex ^= bit;
      reversedIndex ^= bit;
      if (index < reversedIndex) {
        const temporary = conjugated[index];
        conjugated[index] = conjugated[reversedIndex];
        conjugated[reversedIndex] = temporary;
      }
    }
    for (let length = 2; length <= transformLength; length <<= 1) {
      const half = length >> 1;
      for (let start = 0; start < transformLength; start += length) {
        for (let offset = 0; offset < half; offset++) {
          const angle = (-2 * Math.PI * offset) / length;
          const twiddle = new Complex(Math.cos(angle), Math.sin(angle)).multiply(conjugated[start + half + offset]);
          const even = conjugated[start + offset];
          conjugated[start + offset] = even.add(twiddle);
          conjugated[start + half + offset] = even.add(twiddle.multiply(-1));
        }
      }
    }
    const linear = conjugated.map(
      (point) => new Complex(point.real / transformLength, -point.imaginary / transformLength),
    );
    const points: Complex[] = [];
    for (let index = 0; index < count; index++) {
      const tail = index + count < transformLength ? linear[index + count] : new Complex(0, 0);
      points.push(linear[index].add(tail));
    }
    return new Sample(points, first.rate);
  }

  /** 重采样：保持时长不变，按新采样率线性插值，更新内部 Sample */
  resample(rate: number): Sample {
    const duration = this.sampleObject.duration;
    if (duration <= 0) return this.sampleObject;
    const count = Math.max(2, Math.round(duration * rate));
    const points: Complex[] = [];
    for (let index = 0; index < count; index++) {
      const time = (index / count) * duration;
      const position = time * this.sampleObject.rate;
      const lower = Math.min(this.sampleObject.points.length - 1, Math.floor(position));
      const upper = Math.min(this.sampleObject.points.length - 1, lower + 1);
      const fraction = position - lower;
      const lowerPoint = this.sampleObject.points[lower];
      const upperPoint = this.sampleObject.points[upper];
      points.push(
        new Complex(
          lowerPoint.real + (upperPoint.real - lowerPoint.real) * fraction,
          lowerPoint.imaginary + (upperPoint.imaginary - lowerPoint.imaginary) * fraction,
        ),
      );
    }
    this.sampleObject = new Sample(points, rate);
    return this.sampleObject;
  }
}
