/**
 * 周期数学 · 天气系统（astronomy/weather.ts）—— 黄帝内经十天干象的天气侧落实。
 *
 * 十天干 → 天气现象（严格一一对应）：
 *   甲·阳木 = 雷（雷暴事件：概率 = similarity 评分 × 节气窗，强度/等级 = tendency 评分）
 *   乙·阴木 = 风（风速）   丙·阳火 = 日/夏（日照增益）  丁·阴火 = 灯（夜间灯火）
 *   己·阴土 = 云/雾（云量、近地雾）   辛·阴金 = 露/霜（晨露、低温白霜）
 *   壬·阳水 = 水/冬（冷量、水位）   癸·阴水 = 雨/雪（雨量；气温 < 0 → 雪）
 *
 * 统一公式：现象 = 概率（similarity 评分）× 强度（tendency 评分）× 纬度压缩节气窗
 * （Waveform.window 在 τ = θ_c/2π 上求值）× 当地昼夜。
 * 极圈冬季 θ_c → π：木/火窗归零 → 无雷无夏，癸/壬盛 → 雪——极夜无木自然涌现。
 */
import type { Timestamp } from '../camera/time';
import { NANOS_PER_HOUR } from '../camera/time';

const STEM_JIA = 0; // 甲 = 雷
const STEM_YI = 1; // 乙 = 风
const STEM_BING = 2; // 丙 = 日/夏
const STEM_DING = 3; // 丁 = 灯
const STEM_JI = 5; // 己 = 云/雾
const STEM_XIN = 7; // 辛 = 露/霜
const STEM_REN = 8; // 壬 = 水/冬
const STEM_GUI = 9; // 癸 = 雨/雪

export interface WeatherInputs {
  /** 当地白天因子 0..1 */
  daylight: number;
  /** 十天干概率（similarity 评分原始和 ∈ [−12,12]；负分 = 死/绝） */
  probabilities: number[];
  /** 十天干强度（tendency 评分原始和 ∈ [−12,12]；负分 = 死/绝） */
  intensities: number[];
  /** 十天干纬度压缩节气窗（Waveform.window 在季节时间 τ 上求值，0..1） */
  windows: number[];
  /** 信号图雨量信号（0..1） */
  rainSignal: number;
  /** 信号图风信号（0..1） */
  windSignal: number;
}

export interface WeatherOutputs {
  wind: number;
  cloud: number;
  fog: number;
  rain: number;
  snow: number;
  dew: number;
  frost: number;
  /** 甲·雷现象能量（概率 × 强度 × 窗） */
  thunder: number;
  thunderstormLevel: number;
  /** 丙·火现象能量（概率 × 强度 × 窗，篝火火势驱动） */
  summerEnergy: number;
  summerGain: number;
  winterCold: number;
  lampGlow: number;
  waterLevel: number;
  temperatureCelsius: number;
}

export class WeatherSystem {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly WeatherSystem: symbol = Symbol.for('WeatherSystem');
  /** 当前风暴等级（0 = 无风暴；事件由甲·雷概率触发，等级 = 甲强度） */
  thunderstormLevel = 0;
  stormRemainingSeconds = 0;
  private lastHourNumber = -1n;

  /** 每帧调用：连续场逐项合成 + 每小时按甲概率掷确定性骰子触发雷暴事件 */
  update(deltaTime: number, timestamp: Timestamp, inputs: WeatherInputs): WeatherOutputs {
    // 温度：丙（日/夏）升温 − 壬（水/冬）降温，叠加夜间降温
    const summer = this.phenomenon(
      inputs.probabilities[STEM_BING], inputs.intensities[STEM_BING], inputs.windows[STEM_BING],
    );
    const winter = this.phenomenon(
      inputs.probabilities[STEM_REN], inputs.intensities[STEM_REN], inputs.windows[STEM_REN],
    );
    const temperatureCelsius = 28 * summer - 24 * winter - 10 * (1 - inputs.daylight);

    // 雷暴事件：每小时掷骰（概率 = 甲概率 × 节气窗），等级 = 甲强度
    if (this.stormRemainingSeconds > 0) {
      this.stormRemainingSeconds -= deltaTime;
      if (this.stormRemainingSeconds <= 0) {
        this.stormRemainingSeconds = 0;
        this.thunderstormLevel = 0;
      }
    }
    const hourNumber = timestamp.totalNanoseconds() / NANOS_PER_HOUR;
    if (hourNumber !== this.lastHourNumber) {
      this.lastHourNumber = hourNumber;
      const probability = Math.min(1, Math.max(0, inputs.probabilities[STEM_JIA])) * inputs.windows[STEM_JIA];
      let seed = Number(((hourNumber * 16807n) % 2147483647n) + 1n);
      if (seed <= 0) seed = 1;
      seed = (seed * 16807) % 2147483647;
      const roll = seed / 2147483647;
      if (this.thunderstormLevel === 0 && roll < probability) {
        const level = Math.min(3, Math.max(1, Math.round(3 * Math.min(1, Math.max(0, inputs.intensities[STEM_JIA])))));
        this.thunderstormLevel = level;
        this.stormRemainingSeconds = (2 + level) * 3600;
      }
    }

    // 连续场：概率 × 强度 × 节气窗 × 昼夜（渲染饱和：死/绝负分 → 0、旺 ≥1 → 1）
    const wind =
      inputs.windSignal
      * this.phenomenon(inputs.probabilities[STEM_YI], inputs.intensities[STEM_YI], inputs.windows[STEM_YI])
      * (0.35 + 0.65 * inputs.daylight);
    const thunder = this.phenomenon(
      inputs.probabilities[STEM_JIA], inputs.intensities[STEM_JIA], inputs.windows[STEM_JIA],
    );
    const cloud = this.phenomenon(
      inputs.probabilities[STEM_JI], inputs.intensities[STEM_JI], inputs.windows[STEM_JI],
    );
    const fog =
      Math.min(1, Math.max(0, inputs.probabilities[STEM_JI])) * inputs.windows[STEM_JI] * (1 - inputs.daylight) * 0.7;
    const rain =
      inputs.rainSignal
      * this.phenomenon(inputs.probabilities[STEM_GUI], inputs.intensities[STEM_GUI], inputs.windows[STEM_GUI]);
    const snowfallGate = Math.min(1, Math.max(0, -temperatureCelsius / 8));
    const snow = rain * snowfallGate;
    const dawnBand = Math.exp(-Math.pow((inputs.daylight - 0.15) / 0.12, 2));
    const dew =
      this.phenomenon(inputs.probabilities[STEM_XIN], inputs.intensities[STEM_XIN], inputs.windows[STEM_XIN]) * dawnBand;
    const frostGate = Math.min(1, Math.max(0, -temperatureCelsius / 6));
    const frost = Math.min(1, Math.max(0, inputs.probabilities[STEM_XIN])) * inputs.windows[STEM_XIN] * frostGate;
    const summerGain = 0.8 + 0.4 * summer;    const winterCold = 1 - 0.5 * winter;
    const lampGlow =
      this.phenomenon(inputs.probabilities[STEM_DING], inputs.intensities[STEM_DING], inputs.windows[STEM_DING])
      * (1 - inputs.daylight);
    const waterLevel = this.phenomenon(
      inputs.probabilities[STEM_REN], inputs.intensities[STEM_REN], inputs.windows[STEM_REN],
    );

    return {
      wind,
      cloud,
      fog,
      rain,
      snow,
      dew,
      frost,
      thunder,
      thunderstormLevel: this.thunderstormLevel,
      summerEnergy: summer,
      summerGain,
      winterCold,
      lampGlow,
      waterLevel,
      temperatureCelsius,
    };
  }

  /** 现象 = 概率 × 强度 × 窗（渲染饱和边界：死/绝负分 → 0、旺 ≥1 → 1；评分本身保持原始和，不做任何除法） */
  private phenomenon(probability: number, intensity: number, window: number): number {
    const probabilitySaturated = Math.min(1, Math.max(0, probability));
    const intensitySaturated = Math.min(1, Math.max(0, intensity));
    return probabilitySaturated * intensitySaturated * window;
  }
}
