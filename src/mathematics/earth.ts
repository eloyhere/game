/**
 * 周期数学 · 地球复变函数（mathematics/earth.ts）—— 黎曼球面太阳时。
 *
 * 传入经纬度复数 z = λ + iφ（λ 经度·度，φ 纬度·弧度），返回一个新的复变函数：
 * 时间（UT 小时）→ 纬度压缩后的复时间 w_φ(t) = tan(π/24·(t + λ/15 − 12)) / cosφ。
 *
 * 立体投影把时间轴紧化为黎曼球面：
 *  - t=12（当地正午）→ w=0（球面赤道中心）；
 *  - t→±∞ → 北极点 N；
 *  - 纬度压缩 cosφ→0：极点处 w→±∞，时间函数坍缩为常值映射——
 *    极昼/极夜是结构的自然奇点，而非特例，全程无 if/else、无 clamp；
 *  - 经度以时差（λ/15 小时）进入，直接影响日出日落时刻。
 * 季节/赤纬（真实的极昼极夜方向）由天文系统的真实太阳高度与夜因子相乘衔接。
 */
import { Complex } from './epicycle';

/** 经纬度复数 → 新的复变函数（时间 → 纬度压缩复时间） */
export const createEarthTimeFunction = (location: Complex): (timeHours: number) => Complex => {
  const latitudeRadians = location.imaginary;
  const longitudeDegrees = location.real;
  if (Math.abs(latitudeRadians) >= Math.PI / 2) {
    // 极点：时间轴在黎曼球面上坍缩为常值映射（奇点）
    return (): Complex => new Complex(Infinity, 0);
  }
  const cosineLatitude = Math.cos(latitudeRadians);
  const longitudeShiftHours = longitudeDegrees / 15;
  return (timeHours: number): Complex => {
    const argument = (Math.PI / 24) * (timeHours + longitudeShiftHours - 12);
    return new Complex(Math.tan(argument) / cosineLatitude, 0);
  };
}

/** 黎曼球面高度（立体投影逆映射）：正午 +1、午夜 −1；|w|→∞ → −1（等价形式，无分支） */
export const riemannSunHeight = (w: Complex): number => {
  const magnitudeSquared = w.real * w.real + w.imaginary * w.imaginary;
  return 2 / (1 + magnitudeSquared) - 1;
}

/** 夜因子：½(1 − tanh(k·height))，解析、平滑、无分支 */
export const riemannNightFactor = (w: Complex, sharpness = 2): number => {
  return 0.5 * (1 - Math.tanh(sharpness * riemannSunHeight(w)));
}

/* ---------------- 黎曼年结构（真太阳季） ---------------- */

const OBLIQUITY = 23.44 * (Math.PI / 180);

/**
 * 季节复变函数（纬度算子）：纬度 → 新的复变函数（太阳黄经 θ → 纬度压缩年复时间 w_z(θ)）。
 * w_z(θ) = tan(θ/2)/cosφ——纬度算子负责**节气的缩放与偏移**：
 *  - cosφ 压缩：高纬年中节气被压缩、至点节气被拉长（节气时长随纬度变化）；
 *  - 极点 cosφ→0：w_z → ±∞，全年坍缩为奇点 θ_c = ±π（半年定格，节气被偏移到至点）。
 * **经度不进入此算子**——经度只作为时差偏移进入日算子 createEarthTimeFunction（λ/15 小时）。
 */
export const createSeasonalFunction = (location: Complex): (thetaRadians: number) => Complex => {
  const latitudeRadians = location.imaginary;
  if (Math.abs(latitudeRadians) >= Math.PI / 2) {
    return (): Complex => new Complex(Infinity, 0);
  }
  const cosineLatitude = Math.cos(latitudeRadians);
  return (thetaRadians: number): Complex => {
    return new Complex(Math.tan(thetaRadians / 2) / cosineLatitude, 0);
  };
}

/** 太阳赤纬（黄赤交角投影）：δ(θ) = arcsin(sin ε · sin θ) */
export const solarDeclination = (thetaRadians: number): number => {
  return Math.asin(Math.sin(OBLIQUITY) * Math.sin(thetaRadians));
}

/** 季节强度：Q(z,θ) = tanh(sinθ·cosφ / √(1+|tan(θ/2)|²))；极点 cosφ→0 → Q→0（半年昼/半年夜） */
export const riemannSeasonStrength = (location: Complex, thetaRadians: number): number => {
  const latitudeRadians = location.imaginary;
  const cosineLatitude = Math.cos(latitudeRadians);
  const halfTangent = Math.tan(thetaRadians / 2);
  const denominator = Math.sqrt(1 + halfTangent * halfTangent);
  return Math.tanh((Math.sin(thetaRadians) * cosineLatitude) / denominator);
}
