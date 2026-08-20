/**
 * 周期数学 · 天气系统（astronomy/weather.ts）—— 黄帝内经十天干象的天气侧落实。
 *
 * 事件模型（与雷同构，十天干各自独立、可共存叠加）：
 *   每小时为每个天干掷一次确定性骰子：概率 = similarity 饱和 × 节气窗；
 *   命中 → 该天干天气事件启动：等级 = round(3 × tendency 饱和)（1..3），
 *   持续 (2 + 等级) 小时；事件进行中不重掷。多个天干可同时命中 → 多种天气并存。
 *
 * 十天干 → 天气事件（严格一一对应）：
 *   甲·阳木 = 雷（雷暴：天空压暗 + 闪电闪光）   乙·阴木 = 风（风速）
 *   丙·阳火 = 日/夏（日照增益、升温）          丁·阴火 = 灯（夜间灯火）
 *   己·阴土 = 云/雾（云量、近地雾）            辛·阴金 = 露/霜（晨露、低温白霜）
 *   壬·阳水 = 水/冬（冷量、水位）              癸·阴水 = 雨/雪（雨量；气温 < 0 → 雪）
 *
 * 连续输出 = 事件能量（等级/3）× 昼夜/黎明带等门控；world.ts 再做 2.5 秒平滑。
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
  /** 十天干概率（similarity 加权和 ∈ [−21, 21]；负分 = 死/绝） */
  probabilities: number[];
  /** 十天干强度（tendency 加权和 ∈ [−21, 21]；负分 = 死/绝） */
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
  /** 甲·雷事件能量（等级/3） */
  thunder: number;
  thunderstormLevel: number;
  /** 丙·火事件能量（等级/3，篝火火势驱动） */
  summerEnergy: number;
  summerGain: number;
  winterCold: number;
  lampGlow: number;
  waterLevel: number;
  temperatureCelsius: number;
}

interface WeatherEvent {
  active: boolean;
  /** 事件等级 1..3 */
  level: number;
  remainingSeconds: number;
}

export class WeatherSystem {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly WeatherSystem: symbol = Symbol.for('WeatherSystem');
  /** 当前风暴等级（0 = 无风暴；事件由甲·雷概率触发，等级 = 甲强度） */
  thunderstormLevel = 0;
  stormRemainingSeconds = 0;
  private events: WeatherEvent[] = Array.from({ length: 10 }, () => ({
    active: false,
    level: 0,
    remainingSeconds: 0,
  }));
  private lastHourNumber = -1n;

  /** 每帧调用：每小时各天干独立掷骰触发事件；多个事件可同时进行（多天气共存） */
  update(deltaTime: number, timestamp: Timestamp, inputs: WeatherInputs): WeatherOutputs {
    // 每小时为每个天干独立掷确定性骰子（与雷同构）；事件进行中不重掷
    const hourNumber = timestamp.totalNanoseconds() / NANOS_PER_HOUR;
    if (hourNumber !== this.lastHourNumber) {
      this.lastHourNumber = hourNumber;
      for (let stem = 0; stem < 10; stem++) {
        const event = this.events[stem];
        if (event.remainingSeconds > 0) continue;
        const probability = Math.min(1, Math.max(0, inputs.probabilities[stem])) * inputs.windows[stem];
        let seed = Number(((hourNumber * 16807n + BigInt(stem + 1) * 486187739n) % 2147483647n) + 1n);
        if (seed <= 0) seed = 1;
        seed = (seed * 16807) % 2147483647;
        const roll = seed / 2147483647;
        if (roll < probability) {
          const level = Math.min(
            3,
            Math.max(1, Math.round(3 * Math.min(1, Math.max(0, inputs.intensities[stem])))),
          );
          event.active = true;
          event.level = level;
          event.remainingSeconds = (2 + level) * 3600;
        }
      }
    }
    // 事件倒计时
    for (const event of this.events) {
      if (event.remainingSeconds > 0) {
        event.remainingSeconds -= deltaTime;
        if (event.remainingSeconds <= 0) {
          event.remainingSeconds = 0;
          event.active = false;
          event.level = 0;
        }
      }
    }
    this.thunderstormLevel = this.events[STEM_JIA].active ? this.events[STEM_JIA].level : 0;
    this.stormRemainingSeconds = this.events[STEM_JIA].remainingSeconds;

    const energy = (stem: number): number => (this.events[stem].active ? this.events[stem].level / 3 : 0);

    // 温度：丙（日/夏）升温 − 壬（水/冬）降温，叠加夜间降温
    const temperatureCelsius = 28 * energy(STEM_BING) - 24 * energy(STEM_REN) - 10 * (1 - inputs.daylight);

    // 连续场 = 事件能量 × 信号/昼夜门控（死/绝负分 → 事件概率 0 → 永不触发）
    const wind = energy(STEM_YI) * inputs.windSignal * (0.35 + 0.65 * inputs.daylight);
    const thunder = energy(STEM_JIA);
    const cloud = energy(STEM_JI);
    const fog = energy(STEM_JI) * (1 - inputs.daylight) * 0.7;
    const rain = energy(STEM_GUI) * inputs.rainSignal;
    const snowfallGate = Math.min(1, Math.max(0, -temperatureCelsius / 8));
    const snow = rain * snowfallGate;
    const dawnBand = Math.exp(-Math.pow((inputs.daylight - 0.15) / 0.12, 2));
    const dew = energy(STEM_XIN) * dawnBand;
    const frostGate = Math.min(1, Math.max(0, -temperatureCelsius / 6));
    const frost = energy(STEM_XIN) * frostGate;
    const summerEnergy = energy(STEM_BING);
    const summerGain = 0.8 + 0.4 * summerEnergy;
    const winterCold = 1 - 0.5 * energy(STEM_REN);
    const lampGlow = energy(STEM_DING) * (1 - inputs.daylight);
    const waterLevel = energy(STEM_REN);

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
      summerEnergy,
      summerGain,
      winterCold,
      lampGlow,
      waterLevel,
      temperatureCelsius,
    };
  }
}
