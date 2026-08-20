/**
 * 周期数学 · 地理系统（geography/geometry.ts）—— 黄帝内经十天干象的地理侧落实。
 *
 * 十天干 → 地理现象（严格一一对应）：
 *   甲·阳木 = 树（密度/冠幅）  乙·阴木 = 草（密度/高度）  丙·阳火 = 日/夏（地面暖调）
 *   丁·阴火 = 花/灯（开花率、夜间灯火）  戊·阳土 = 山/田（海拔能量、田土色）
 *   庚·阳金 = 金/秋（岩面金反光、叶黄秋色）  辛·阴金 = 霜（草尖白霜）
 *   壬·阳水 = 水（水位）  癸·阴水 = 雨/雪（地面湿色）
 *
 * 统一公式：现象 = 概率（similarity 评分）× 强度（tendency 评分）× 纬度压缩节气窗
 * （Waveform.window 在季节时间 τ = θ_c/2π 上求值，θ_c = 2·atan(tan(θ/2)/cosφ)——
 *  纬度算子负责节气缩放与偏移）；生长性现象不乘昼夜（树草花山为实体），
 * 霜需低温（temperatureCelsius < 0），湿色随雨量。
 * 极圈冬季 θ_c → π 与甲（0°）反相 → 甲窗 = 0 → 无树无雷——极夜没有木自然涌现，无需特判。
 */

export interface GeographyInputs {
  daylight: number;
  /** 十天干概率（similarity 评分原始和 ∈ [−12,12]；负分 = 死/绝） */
  probabilities: number[];
  /** 十天干强度（tendency 评分原始和 ∈ [−12,12]；负分 = 死/绝） */
  intensities: number[];
  /** 十天干纬度压缩节气窗（0..1） */
  windows: number[];
  temperatureCelsius: number;
  rain: number;
}

export interface GeographyOutputs {
  /** 甲·树（生长能量 0..1） */
  treeEnergy: number;
  /** 乙·草 */
  grassEnergy: number;
  /** 丁·花 */
  flowerEnergy: number;
  /** 戊·山（海拔能量） */
  elevationEnergy: number;
  /** 戊·田（田土色） */
  fieldEnergy: number;
  /** 庚·秋（叶黄） */
  autumnTint: number;
  /** 庚·金（岩面金反光） */
  goldTint: number;
  /** 辛·霜（草尖白霜，需低温） */
  frostTint: number;
  /** 癸·雨雪（地面湿色） */
  wetTint: number;
  /** 壬·水（水位） */
  waterLevel: number;
  /** 丁·灯（夜间灯火） */
  lampGlow: number;
}

export interface SeasonTints {
  autumn: number;
  frost: number;
  wet: number;
}

export class GeographySystem {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly GeographySystem: symbol = Symbol.for('GeographySystem');
  update(inputs: GeographyInputs): GeographyOutputs {
    const treeEnergy = this.phenomenon(
      inputs.probabilities[0], inputs.intensities[0], inputs.windows[0],
    );
    const grassEnergy = this.phenomenon(
      inputs.probabilities[1], inputs.intensities[1], inputs.windows[1],
    );
    const flowerEnergy = this.phenomenon(
      inputs.probabilities[3], inputs.intensities[3], inputs.windows[3],
    );
    const elevationEnergy = this.phenomenon(
      inputs.probabilities[4], inputs.intensities[4], inputs.windows[4],
    );
    const fieldEnergy =
      Math.min(1, Math.max(0, inputs.probabilities[4])) * inputs.windows[4];
    const autumnTint = this.phenomenon(
      inputs.probabilities[6], inputs.intensities[6], inputs.windows[6],
    );
    const goldTint = Math.min(1, Math.max(0, inputs.probabilities[6])) * inputs.windows[6];
    const frostGate = Math.min(1, Math.max(0, -inputs.temperatureCelsius / 6));
    const frostTint = Math.min(1, Math.max(0, inputs.probabilities[7])) * inputs.windows[7] * frostGate;
    const wetTint = Math.min(1, inputs.rain * 1.5);
    const waterLevel = this.phenomenon(
      inputs.probabilities[8], inputs.intensities[8], inputs.windows[8],
    );
    const lampGlow =
      this.phenomenon(inputs.probabilities[3], inputs.intensities[3], inputs.windows[3]) * (1 - inputs.daylight);
    return {
      treeEnergy,
      grassEnergy,
      flowerEnergy,
      elevationEnergy,
      fieldEnergy,
      autumnTint,
      goldTint,
      frostTint,
      wetTint,
      waterLevel,
      lampGlow,
    };
  }

  /** 现象 = 概率 × 强度 × 窗（渲染饱和边界：死/绝负分 → 0、旺 ≥1 → 1；评分本身保持原始和，不做任何除法） */
  private phenomenon(probability: number, intensity: number, window: number): number {
    const probabilitySaturated = Math.min(1, Math.max(0, probability));
    const intensitySaturated = Math.min(1, Math.max(0, intensity));
    return probabilitySaturated * intensitySaturated * window;
  }
}
