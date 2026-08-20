/**
 * 周期数学 · 数学基础（mathematics/mathematics.ts）—— 类型化单位与复数。
 *
 * 类型化单位（作为 Epicycle 及后续类的基础，保证类型计算的正确性——
 * 频率 / 角频率 / 周期 / 相位互不混淆，单位统一）：
 *  - Frequency f（圈/天；时间基准以「天」为单位，基频 = 1 圈/天）
 *  - Omega ω = 2πf（弧度/天）
 *  - Period T = 1/f（天）
 *  - Phase φ（弧度）
 * 互转方法：toPeriod / toFrequency / toOmega；[Symbol.toPrimitive] 支持 number / string / bigint。
 *
 * 符号标识与重载：每个类带一个 Symbol.for 标识实例属性（类名同名属性），
 * 作为构造函数重载与方法重载的判别依据；多类型参数一律声明重载（如
 * multiply(number) / multiply(Complex)），实现签名再按标识与 typeof 分派。
 * Complex 为一切复变运算的基础（add/multiply/divide/power/logarithm/exponent/magnitude/
 * argument/modulize/similarity/tendency/project/normal/reflect/refract/clone）。
 */
export const MAX_HARMONIC = 12;

const TWO_PI = Math.PI * 2;

/** 频率（圈/天）：基频 = 1 圈/天 */
export class Frequency {
  private value: number;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Frequency: symbol = Symbol.for('Frequency');

  constructor(value: number);
  constructor(value: Frequency);
  constructor(value: number | Frequency = 0) {
    this.value = typeof value === 'number' ? value : Number(value);
  }

  [Symbol.toPrimitive](hint: string): number | string | bigint {
    if (hint === 'number') return this.value;
    if (hint === 'bigint') return BigInt(Math.round(this.value));
    return String(this.value);
  }

  /** 周期（天）T = 1/f */
  toPeriod(): Period {
    return new Period(1 / this.value);
  }

  /** 角频率（弧度/天）ω = 2πf */
  toOmega(): Omega {
    return new Omega(TWO_PI * this.value);
  }
}

/** 角频率（弧度/天）：ω = 2πf */
export class Omega {
  private value: number;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Omega: symbol = Symbol.for('Omega');

  constructor(value: number);
  constructor(value: Omega);
  constructor(value: number | Omega = 0) {
    this.value = typeof value === 'number' ? value : Number(value);
  }

  [Symbol.toPrimitive](hint: string): number | string | bigint {
    if (hint === 'number') return this.value;
    if (hint === 'bigint') return BigInt(Math.round(this.value));
    return String(this.value);
  }

  /** 频率（圈/天）f = ω/2π */
  toFrequency(): Frequency {
    return new Frequency(this.value / TWO_PI);
  }

  /** 周期（天）T = 2π/ω */
  toPeriod(): Period {
    return new Period(TWO_PI / this.value);
  }
}

/** 相位（弧度；含周期，取值按周期回卷到 [0, period)） */
export class Phase {
  private phase: number;
  private period: number;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Phase: symbol = Symbol.for('Phase');

  constructor(phase: number);
  constructor(phase: bigint);
  constructor(phase: Phase);
  constructor(phase: number, period: number);
  constructor(phase: Phase, period: Period);
  constructor(phase: Phase, frequency: Frequency);
  constructor(phase: number | bigint | Phase, period: number | Period | Frequency = Math.PI * 2) {
    this.phase = Number(phase);
    this.period = Number(period);
  }

  [Symbol.toPrimitive](hint: string): number | string | bigint {
    const wrapped = this.period === 0 ? this.phase : ((this.phase % this.period) + this.period) % this.period;
    if (hint === 'number') return wrapped;
    if (hint === 'bigint') return BigInt(Math.round(wrapped));
    return String(wrapped);
  }

  toComplex(): Complex;
  toComplex(magnitude: number): Complex
  toComplex(magnitude: number = 1): Complex {
    if (typeof magnitude === "number") {
      const angle = TWO_PI * (this.phase / this.period);
      return new Complex(magnitude * Math.cos(angle), magnitude * Math.sin(angle));
    }
    throw new TypeError("Magnitude must be a number.");
  }
}

/** 周期（天）：T = 1/f */
export class Period {
  private value: number;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Period: symbol = Symbol.for('Period');

  constructor(value: number);
  constructor(value: Period);
  constructor(value: number | Period = 0) {
    this.value = typeof value === 'number' ? value : Number(value);
  }

  [Symbol.toPrimitive](hint: string): number | string | bigint {
    if (hint === 'number') return this.value;
    if (hint === 'bigint') return BigInt(Math.round(this.value));
    return String(this.value);
  }

  /** 频率（圈/天）f = 1/T */
  toFrequency(): Frequency {
    return new Frequency(1 / this.value);
  }

  /** 角频率（弧度/天）ω = 2π/T */
  toOmega(): Omega {
    return new Omega(TWO_PI / this.value);
  }
}

/* ------------------------------------------------------------------ */
/* Complex                                                             */
/* ------------------------------------------------------------------ */

export class Complex {
  real: number;
  imaginary: number;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Complex: symbol = Symbol.for('Complex');

  constructor();
  constructor(real: number);
  constructor(real: number, imaginary: number);
  constructor(value: Complex);
  constructor(real: number | Complex = 0, imaginary = 0) {
    if (typeof real !== 'number' && (real as Complex).Complex === Symbol.for('Complex')) {
      this.real = real.real;
      this.imaginary = real.imaginary;
      return;
    }
    this.real = typeof real === 'number' ? real : 0;
    this.imaginary = imaginary;
  }

  /** 复数加法 */
  add(other: Complex): Complex {
    return new Complex(this.real + other.real, this.imaginary + other.imaginary);
  }

  /** 缩放 */
  multiply(value: number): Complex;
  /** 复数乘积 */
  multiply(value: Complex): Complex;
  multiply(value: number | Complex): Complex {
    if (typeof value === 'number') {
      return new Complex(this.real * value, this.imaginary * value);
    }
    return new Complex(
      this.real * value.real - this.imaginary * value.imaginary,
      this.real * value.imaginary + this.imaginary * value.real,
    );
  }

  /** 倒数缩放 */
  divide(value: number): Complex;
  /** 复数商 z / value */
  divide(value: Complex): Complex;
  divide(value: number | Complex): Complex {
    if (typeof value === 'number') {
      return new Complex(this.real / value, this.imaginary / value);
    }
    const denominator = value.real * value.real + value.imaginary * value.imaginary;
    return new Complex(
      (this.real * value.real + this.imaginary * value.imaginary) / denominator,
      (this.imaginary * value.real - this.real * value.imaginary) / denominator,
    );
  }

  /** 幂 z^value（主值分支：e^{value·ln z}） */
  power(value: number): Complex;
  /** 幂 z^value */
  power(value: Complex): Complex;
  power(value: number | Complex): Complex {
    const exponent = typeof value === 'number' ? new Complex(value, 0) : value;
    return this.logarithm().multiply(exponent).exponent();
  }

  /** 自然对数 ln(z) */
  logarithm(): Complex;
  /** 以 base（number）为底的对数 */
  logarithm(base: number): Complex;
  /** 以 base（Complex）为底的对数 */
  logarithm(base: Complex): Complex;
  logarithm(base: number | Complex = Math.E): Complex {
    const natural = new Complex(Math.log(this.magnitude()), this.argument());
    if (typeof base === 'number') {
      if (base === Math.E) return natural;
      return natural.divide(Math.log(base));
    }
    return natural.divide(base.logarithm());
  }

  /** e^z */
  exponent(): Complex {
    const magnitude = Math.exp(this.real);
    return new Complex(magnitude * Math.cos(this.imaginary), magnitude * Math.sin(this.imaginary));
  }

  /** 模长 |z| */
  magnitude(): number {
    return Math.hypot(this.real, this.imaginary);
  }

  /** 幅角 arg(z) */
  argument(): number {
    return Math.atan2(this.imaginary, this.real);
  }

  /** 单位复数 z/|z| */
  modulize(): Complex {
    const length = this.magnitude();
    if (length === 0) return new Complex(1, 0);
    return this.divide(length);
  }

  /** 两个复数方向的相似旋转 e^{i(θ2−θ1)}——单位复数，适合作为分布概率 */
  similarity(other: Complex): Complex {
    const angle = other.argument() - this.argument();
    return new Complex(Math.cos(angle), Math.sin(angle));
  }

  /**
   * 倾向：|z1|·|z2|·e^{i(θ2−θ1)}——相似旋转按两复数模长乘积缩放，适合作为强度
   * （real = |z1|·|z2|·cos(θ2−θ1)，imaginary = |z1|·|z2|·sin(θ2−θ1)）
   */
  tendency(other: Complex): Complex {
    const theta1 = this.argument();
    const theta2 = other.argument();
    const magnitudeProduct = this.magnitude() * other.magnitude();
    return new Complex(
      magnitudeProduct * Math.cos(theta2 - theta1),
      magnitudeProduct * Math.sin(theta2 - theta1),
    );
  }

  /** 投影到 other 方向上：(Re(z·conj(other))/|other|²)·other */
  project(other: Complex): Complex {
    const denominator = other.real * other.real + other.imaginary * other.imaginary;
    if (denominator === 0) return new Complex(0, 0);
    const scalar = (this.real * other.real + this.imaginary * other.imaginary) / denominator;
    return other.multiply(scalar);
  }

  /** 平面 = 过原点、方向 other 的直线；返回法向分量 z − project(z, other) */
  normal(other: Complex): Complex {
    return this.add(this.project(other).multiply(-1));
  }

  /** 以 other 方向为平面做镜面反射：2·project − z */
  reflect(other: Complex): Complex {
    return this.project(other).multiply(2).add(this.multiply(-1));
  }

  /** 以 other 方向为平面折射：切向分量(project)不变 + 法向分量 × 1/ratio */
  refract(other: Complex, ratio: number): Complex {
    const projection = this.project(other);
    const perpendicular = this.add(projection.multiply(-1));
    return projection.add(perpendicular.multiply(1 / ratio));
  }

  clone(): Complex {
    return new Complex(this.real, this.imaginary);
  }
}
