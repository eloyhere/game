/**
 * 周期数学 · 历法（astronomy/calendar.ts）—— 由天体周转圆轨迹角度判定节气、朔望月与闰月。
 *
 *  - 节气：太阳地心视黄经每 15° 一个（24 节气；偶数位为「中气」）；
 *  - 朔望月：月球伸角归零（朔）为月首，月长 29.53 天自动涌现；
 *  - 月序：含冬至之月为十一月（子月），立春所在为寅月 = 正月；
 *  - 闰月：某朔望月内无中气 → 闰上月；
 *  - 物候：地球上每个概念（草/花/树/云/雨/雷暴/山）以节气定义开始与结束时间。
 */
import type { AsterSystem } from './aster';
import { Timestamp } from '../camera/time';
import { NANOS_PER_DAY, NANOS_PER_HOUR, createTimestampFromNanoseconds } from '../camera/time';
import { Trunks, Branches, Trees } from '../mathematics/itsing';
import { Scoring } from '../mathematics/scoring';
import type { Complex } from '../mathematics/epicycle';

const TWO_PI = Math.PI * 2;
const SYNODIC_MONTH_DAYS = 29.530588;
const SYNODIC_MONTH_NANOS = BigInt(Math.round(SYNODIC_MONTH_DAYS * 86400 * 1e9));
/** 参考点：2025-12-21 冬至（day 9486，约 17:03 UT；该年冬至恰在腊月，锚定月序 12） */
const WINTER_SOLSTICE_2025_NANOS = 9486n * NANOS_PER_DAY + BigInt(Math.round(0.7104 * Number(NANOS_PER_DAY)));

/** 天干象意（黄帝内经：甲阳木=树/雷、乙阴木=草/风…）——概念 → 天干序号 */
const STEM_CONCEPT_TABLE: Array<{ concepts: string[] }> = [
  { concepts: ['树', '雷'] },
  { concepts: ['草', '风'] },
  { concepts: ['日', '夏'] },
  { concepts: ['花', '灯'] },
  { concepts: ['山', '田'] },
  { concepts: ['云', '雾'] },
  { concepts: ['金', '秋'] },
  { concepts: ['露', '霜'] },
  { concepts: ['水', '冬'] },
  { concepts: ['雨', '雪'] },
];

interface SolarTerm {
  name: string;
  longitude: number;
  major: boolean;
}

/** 24 节气（按黄经升序，0°=春分） */
const SOLAR_TERMS: SolarTerm[] = [
  { name: '春分', longitude: 0, major: true },
  { name: '清明', longitude: 15, major: false },
  { name: '谷雨', longitude: 30, major: true },
  { name: '立夏', longitude: 45, major: false },
  { name: '小满', longitude: 60, major: true },
  { name: '芒种', longitude: 75, major: false },
  { name: '夏至', longitude: 90, major: true },
  { name: '小暑', longitude: 105, major: false },
  { name: '大暑', longitude: 120, major: true },
  { name: '立秋', longitude: 135, major: false },
  { name: '处暑', longitude: 150, major: true },
  { name: '白露', longitude: 165, major: false },
  { name: '秋分', longitude: 180, major: true },
  { name: '寒露', longitude: 195, major: false },
  { name: '霜降', longitude: 210, major: true },
  { name: '立冬', longitude: 225, major: false },
  { name: '小雪', longitude: 240, major: true },
  { name: '大雪', longitude: 255, major: false },
  { name: '冬至', longitude: 270, major: true },
  { name: '小寒', longitude: 285, major: false },
  { name: '大寒', longitude: 300, major: true },
  { name: '立春', longitude: 315, major: false },
  { name: '雨水', longitude: 330, major: true },
  { name: '惊蛰', longitude: 345, major: false },
];

const MONTH_NAMES = ['正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月'];

/** 农历日名（初一…三十） */
export const LUNAR_DAY_NAMES = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
];

/** 黄帝纪年偏移：公元年 + 2697（2026 = 4723） */
const HUANGDI_YEAR_OFFSET = 2697;

export interface SolarTermInfo {
  index: number;
  name: string;
  longitude: number;
  major: boolean;
  /** 当前节气内进度 0..1 */
  progress: number;
}

export interface LunarMonthInfo {
  number: number;
  name: string;
  isLeap: boolean;
}

export class Calendar {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Calendar: symbol = Symbol.for('Calendar');
  private aster: AsterSystem;
  private scoring = new Scoring();

  constructor(aster: AsterSystem) {
    this.aster = aster;
  }

  /** 干支柱（stemIndex, branchIndex）在甲寅锚定干支轮的序号（中国剩余定理，60 轮内唯一） */
  private sexagenaryIndex(stemIndex: number, branchIndex: number): number {
    const stem = ((stemIndex % 10) + 10) % 10;
    const branch = ((branchIndex % 12) + 12) % 12;
    for (let index = 0; index < 60; index++) {
      if (index % 10 === stem && index % 12 === branch) return index;
    }
    return 0;
  }

  /** 概念 → 所属天干序号（黄帝内经象意表；无对应 → −1） */
  private conceptStemIndex(concept: string): number {
    return STEM_CONCEPT_TABLE.findIndex((item) => item.concepts.includes(concept));
  }

  /** 天干相位角（弧度）：Trunks 周期轮扇区角（甲 = 0°） */
  private stemOffsetAngle(stemIndex: number): number {
    return Trunks.at(stemIndex).argument();
  }

  /** 当前节气 */
  solarTerm(timestamp: Timestamp): SolarTermInfo {
    const longitude = this.aster.sunEclipticLongitude(timestamp);
    let previousIndex = SOLAR_TERMS.length - 1;
    for (let index = 0; index < SOLAR_TERMS.length; index++) {
      if (SOLAR_TERMS[index].longitude > longitude) break;
      previousIndex = index;
    }
    const previous = SOLAR_TERMS[previousIndex];
    const next = SOLAR_TERMS[(previousIndex + 1) % SOLAR_TERMS.length];
    const span = (next.longitude - previous.longitude + 360) % 360 || 360;
    const phase = (longitude - previous.longitude + 360) % 360;
    return {
      index: previousIndex,
      name: previous.name,
      longitude: previous.longitude,
      major: previous.major,
      progress: Math.min(1, phase / span),
    };
  }

  /** 最近一次朔（新月）时刻（总纳秒，≤ timestamp；伸角在模型中严格线性，直接精确求解） */
  previousNewMoonNanoseconds(timestamp: Timestamp): bigint {
    const elapsed = timestamp.totalNanoseconds();
    const phaseFraction = this.aster.moonElongationRadians(timestamp) / TWO_PI;
    return elapsed - BigInt(Math.round(phaseFraction * Number(SYNODIC_MONTH_NANOS)));
  }

  /** 农历月（正月=1 … 腊月=12；无中气之月为闰月） */
  lunarMonth(timestamp: Timestamp): LunarMonthInfo {
    const monthStart = this.previousNewMoonNanoseconds(timestamp);
    const monthEnd = monthStart + SYNODIC_MONTH_NANOS;
    // 以 2025 冬至所在月（腊月，月序 12）为基准计数：floor + 半月偏移锚定基准月
    const monthIndexFromSolstice = Math.floor(
      Number(monthStart - WINTER_SOLSTICE_2025_NANOS + SYNODIC_MONTH_NANOS / 2n) / Number(SYNODIC_MONTH_NANOS),
    );
    let number = (((11 + monthIndexFromSolstice) % 12) + 12) % 12 + 1;
    const isLeap = !this.monthHasMajorTerm(monthStart, monthEnd);
    if (isLeap) {
      // 闰上月：月序沿用上一月
      number = ((number - 2 + 12) % 12) + 1;
    }
    const name = isLeap ? `闰${MONTH_NAMES[number - 1]}` : MONTH_NAMES[number - 1];
    return { number, name, isLeap };
  }

  /**
   * 节气轮相位（弧度，立春归零）——定气法：太阳地心视黄经（全球统一，与经度无关）
   * 以立春黄经 315° 归零。**经度不进入节气**：经度只作为时差偏移进入日算子（λ/15 小时），
   * 纬度作为节气缩放与偏移进入年算子（tan(θ/2)/cosφ）。
   */
  termAngleRadians(timestamp: Timestamp): number {
    const degreesFromLichun = ((this.aster.sunEclipticLongitude(timestamp) - 315) % 360 + 360) % 360;
    return (degreesFromLichun * Math.PI) / 180;
  }

  /**
   * 四柱在甲寅锚定干支轮的序号（年/月/日/时）——评分机制的四柱复数相位来源。
   * 年柱：甲子锚定换算 +10；月柱：正月寅 0（五虎遁）；日柱：2000-01-01 = 戊午（第 4 位）；
   * 时柱：23:00 起子时（五鼠遁）。
   * **四柱 = 经纬度当地时间**：UT + λ/15 小时（经度算子时差），年月日时柱同源偏移。
   */
  pillarIndices(timestamp: Timestamp): number[] {
    const localTimestamp = this.localTimestampOf(timestamp);
    const localNanoseconds = localTimestamp.totalNanoseconds();
    const totalDays = Number(localNanoseconds) / Number(NANOS_PER_DAY);
    const year = 2000 + Math.floor(totalDays / 365.2425);
    const yearIndex = ((year - 4) % 60 + 60) % 60; // 传统甲子锚定（1984 = 甲子）
    const yearNameIndex = (yearIndex + 10) % 60; // 干支轮甲寅锚定：甲子年居轮内第 10 位
    const dayIndex = Number(((4n + localTimestamp.day) % 60n + 60n) % 60n); // 2000-01-01 = 戊午（轮内第 4 位）
    const dayStem = dayIndex % 10;
    const hours = Number(localTimestamp.nano) / 3600000000000;
    const hourBranch = (Math.floor((hours + 1) / 2) % 12 + 10) % 12; // 寅 0 … 子 10（23:00 起子时）
    const hourStem = (2 * dayStem + ((hourBranch + 2) % 12)) % 10;
    const lunarMonth = this.lunarMonth(localTimestamp);
    const monthBranch = (lunarMonth.number - 1 + 12) % 12; // 正月 → 寅 0
    const monthStem = (2 * (yearIndex % 10) + lunarMonth.number + 1) % 10;
    return [
      yearNameIndex,
      this.sexagenaryIndex(monthStem, monthBranch),
      dayIndex,
      this.sexagenaryIndex(hourStem, hourBranch),
    ];
  }

  /** 当地时间 = UT + 经度算子时差（λ/15 小时；节气保持全球黄经不变） */
  private localTimestampOf(timestamp: Timestamp): Timestamp {
    const longitudeHours = this.aster.longitudeDegrees / 15;
    const localNanoseconds =
      timestamp.totalNanoseconds() + BigInt(Math.round(longitudeHours * Number(NANOS_PER_HOUR)));
    return createTimestampFromNanoseconds(localNanoseconds);
  }

  /**
   * 概念能量（原始和 ∈ [−12,12]，负分 = 死/绝）：概念天干相位对四柱十二基准（干/支/柱 × 年月日时）
   * similarity 总和之实部（禁止 max/平均）——甲旺（树/雷）则雷暴概率大、癸旺（雨/雪）则暴雨概率大…
   * 研究基准 = 日干时跳过日干项（11 项）。无天干对应的概念全年为 1。
   */
  conceptEnergy(conceptId: string, timestamp: Timestamp): number {
    const stemIndex = this.conceptStemIndex(conceptId);
    if (stemIndex < 0) return 1;
    const pillars = this.pillarIndices(timestamp);
    return this.scoring.energyOf(
      this.stemOffsetAngle(stemIndex),
      pillars,
      stemIndex === pillars[2] % 10,
    );
  }

  /** 十天干评分（供绘制）：similarity / tendency 十二基准总和（原始求和，禁止加权/平均数） */
  stemScores(timestamp: Timestamp): { tendency: Complex[]; similarity: Complex[] } {
    return this.scoring.stemScores(this.pillarIndices(timestamp));
  }

  /** 十天干概率（0..1）：similarity 评分 max(0, S.real)/12——作为现象分布概率 */
  stemProbabilities(timestamp: Timestamp): number[] {
    const pillars = this.pillarIndices(timestamp);
    const dayStem = pillars[2] % 10;
    const probabilities: number[] = [];
    for (let stemIndex = 0; stemIndex < 10; stemIndex++) {
      probabilities.push(
        this.scoring.probabilityOf(this.stemOffsetAngle(stemIndex), pillars, stemIndex === dayStem),
      );
    }
    return probabilities;
  }

  /** 十天干强度（0..1）：tendency 评分 max(0, T.real)/12——作为现象渲染强度 */
  stemIntensities(timestamp: Timestamp): number[] {
    const pillars = this.pillarIndices(timestamp);
    const dayStem = pillars[2] % 10;
    const intensities: number[] = [];
    for (let stemIndex = 0; stemIndex < 10; stemIndex++) {
      intensities.push(
        this.scoring.intensityOf(this.stemOffsetAngle(stemIndex), pillars, stemIndex === dayStem),
      );
    }
    return intensities;
  }

  /** 雷暴/暴雨等级（0..3）：S.real ≤ 0（死/绝）→ 0；否则 round(3·(S.real + |S.imaginary|)/12) */
  stormLevel(stemIndex: number, timestamp: Timestamp): number {
    const pillars = this.pillarIndices(timestamp);
    return this.scoring.stormLevelOf(
      this.stemOffsetAngle(stemIndex),
      pillars,
      stemIndex === pillars[2] % 10,
    );
  }

  /** 年月日时干支四柱 + 节气 + 农历月（供界面显示） */
  ganzhi(timestamp: Timestamp): {
    year: string;
    month: string;
    day: string;
    hour: string;
    termName: string;
    lunarMonthName: string;
  } {
    const indices = this.pillarIndices(timestamp);
    return {
      year: Trees.at(indices[0]).toLabel(),
      month: Trees.at(indices[1]).toLabel(),
      day: Trees.at(indices[2]).toLabel(),
      hour: Trees.at(indices[3]).toLabel(),
      termName: this.solarTerm(timestamp).name,
      lunarMonthName: this.lunarMonth(this.localTimestampOf(timestamp)).name,
    };
  }

  /** chrono 历法年月日时分秒（UT；day 0 = 2000-01-01） */
  chronoDate(timestamp: Timestamp): {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
  } {
    const milliseconds = Number(timestamp.totalNanoseconds() / 1000000n);
    const date = new Date(Date.UTC(2000, 0, 1) + milliseconds);
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
      second: date.getUTCSeconds(),
    };
  }

  /** 农历年月日时：年 = 黄帝纪年（公元年 + 2697 偏移，自正月朔更岁），日 = 朔望月内序日，时 = 十二时辰（当地时间） */
  lunarDate(timestamp: Timestamp): {
    yearNumber: number;
    monthName: string;
    dayNumber: number;
    dayName: string;
    hourName: string;
  } {
    const localTimestamp = this.localTimestampOf(timestamp);
    const monthStart = this.previousNewMoonNanoseconds(localTimestamp);
    // 农历日序（1..30）：朔 = 初一，月内按 30/29.53 比例换算（bigint 整除会恒为 1，须先转天数）
    const elapsedDays = Number(localTimestamp.totalNanoseconds() - monthStart) / Number(NANOS_PER_DAY);
    const dayNumber = Math.floor((elapsedDays / SYNODIC_MONTH_DAYS) * 30) + 1;
    const lunarMonth = this.lunarMonth(localTimestamp);
    // 正月朔 = 农历新年：自当前月朔逐月回退至正月
    let newYearStart = monthStart;
    for (let step = 0; step < 15; step++) {
      const month = this.lunarMonth(createTimestampFromNanoseconds(newYearStart));
      if (month.number === 1 && !month.isLeap) break;
      newYearStart -= SYNODIC_MONTH_NANOS;
    }
    const newYearChrono = this.chronoDate(createTimestampFromNanoseconds(newYearStart));
    const yearNumber = newYearChrono.year + HUANGDI_YEAR_OFFSET;
    const hours = Number(localTimestamp.nano) / 3600000000000;
    const hourBranch = (Math.floor((hours + 1) / 2) % 12 + 10) % 12;
    return {
      yearNumber,
      monthName: lunarMonth.name,
      dayNumber,
      dayName: LUNAR_DAY_NAMES[(dayNumber - 1 + 30) % 30],
      hourName: `${Branches.at(hourBranch).toLabel()}时`,
    };
  }

  /** 太阳到达指定黄经的时刻（纳秒；模型为均匀圆周运动，解析求解） */
  timeAtSolarLongitude(longitude: number, nearNanoseconds: bigint): bigint {
    const nearTimestamp = createTimestampFromNanoseconds(nearNanoseconds);
    const currentLongitude = this.aster.sunEclipticLongitude(nearTimestamp);
    const deltaDegrees = (((longitude - currentLongitude) % 360) + 360) % 360;
    return nearNanoseconds + BigInt(Math.round((deltaDegrees / 360) * 365.256 * 86400 * 1e9));
  }

  /* ---------------- 时间反解（设置面板三种历法调时） ---------------- */

  /** chrono 历法 → 时间戳（day 0 = 2000-01-01，UT） */
  chronoTimestamp(year: number, month: number, day: number, hour: number, minute = 0): Timestamp {
    const days = this.daysFromCivil(year, month, day) - this.daysFromCivil(2000, 1, 1);
    return new Timestamp(BigInt(days), BigInt(Math.round((hour * 3600 + minute * 60) * 1e9)));
  }

  /** 农历历法（黄帝纪年/月/日/时辰支）→ 时间戳；未匹配返回 null */
  lunarTimestamp(
    yearHuangdi: number,
    monthNumber: number,
    leap: boolean,
    dayNumber: number,
    hourBranch: number,
  ): Timestamp | null {
    const gregorianYear = yearHuangdi - HUANGDI_YEAR_OFFSET;
    const yearStartNanos =
      BigInt(this.daysFromCivil(gregorianYear, 1, 1) - this.daysFromCivil(2000, 1, 1)) * NANOS_PER_DAY;
    // 逐朔望月扫描（公历年初 −20 天起，覆盖闰月）
    let monthStart = this.previousNewMoonNanoseconds(
      createTimestampFromNanoseconds(yearStartNanos - 20n * NANOS_PER_DAY),
    );
    for (let step = 0; step < 16; step++) {
      if (step > 0) monthStart += SYNODIC_MONTH_NANOS;
      // 月起点 + 半天：避开朔时刻边界（previousNewMoon 在边界会回退一个月）
      const month = this.lunarMonth(
        createTimestampFromNanoseconds(monthStart + NANOS_PER_DAY / 2n),
      );
      if (month.number === monthNumber && month.isLeap === leap) {
        const hour = (((hourBranch + 2) % 12) * 2 + 23) % 24; // 寅 0 → 3 时、子 10 → 23 时（时辰起点）
        const localNanoseconds =
          monthStart
          + BigInt(dayNumber - 1) * NANOS_PER_DAY
          + BigInt(Math.round(hour * Number(NANOS_PER_HOUR)))
          + NANOS_PER_HOUR / 2n;
        const timestamp = createTimestampFromNanoseconds(
          localNanoseconds - BigInt(Math.round((this.aster.longitudeDegrees / 15) * Number(NANOS_PER_HOUR))),
        );
        const verify = this.lunarDate(timestamp);
        if (verify.dayNumber === dayNumber && verify.monthName === month.name) return timestamp;
      }
    }
    return null;
  }

  /** 干支历法（年/月/日柱轮序号 + 时辰支）→ 时间戳（near 附近 ±5 年搜索）；未匹配返回 null */
  ganzhiTimestamp(
    yearIndex: number,
    monthIndex: number,
    dayIndex: number,
    hourBranch: number,
    nearNanoseconds: bigint,
  ): Timestamp | null {
    const nearDay = nearNanoseconds / NANOS_PER_DAY;
    const dayStem = dayIndex % 10;
    const hourStem = (2 * dayStem + ((hourBranch + 2) % 12)) % 10;
    const hourPillar = this.sexagenaryIndex(hourStem, hourBranch);
    const firstOffset = Number((((BigInt(dayIndex) - 4n - nearDay) % 60n) + 60n) % 60n);
    for (let offset = firstOffset; offset <= firstOffset + 3650; offset += 60) {
      const day = nearDay + BigInt(offset);
      const pillars = this.pillarIndices(new Timestamp(day, 0n));
      if (pillars[0] === yearIndex && pillars[1] === monthIndex && pillars[2] === dayIndex) {
        const hour = (((hourBranch + 2) % 12) * 2 + 23) % 24;
        const localNanoseconds =
          day * NANOS_PER_DAY
          + BigInt(Math.round(hour * Number(NANOS_PER_HOUR)))
          + NANOS_PER_HOUR / 2n;
        const timestamp = createTimestampFromNanoseconds(
          localNanoseconds - BigInt(Math.round((this.aster.longitudeDegrees / 15) * Number(NANOS_PER_HOUR))),
        );
        if (this.pillarIndices(timestamp)[3] === hourPillar) return timestamp;
      }
    }
    return null;
  }

  /** 公历 → 自 0000-01-01 的天数（Howard Hinnant days_from_civil） */
  private daysFromCivil(year: number, month: number, day: number): number {
    const adjustedYear = year - (month <= 2 ? 1 : 0);
    const era = Math.floor(adjustedYear / 400);
    const yearOfEra = adjustedYear - era * 400;
    const adjustedMonth = month + (month > 2 ? -3 : 9);
    const dayOfYear = Math.floor((153 * adjustedMonth + 2) / 5) + day - 1;
    const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
    return era * 146097 + dayOfEra;
  }

  /** 该朔望月内是否含中气 */
  private monthHasMajorTerm(monthStart: bigint, monthEnd: bigint): boolean {
    for (const term of SOLAR_TERMS) {
      if (!term.major) continue;
      const termTime = this.timeAtSolarLongitude(term.longitude, monthStart);
      if (termTime >= monthStart && termTime < monthEnd) return true;
    }
    return false;
  }
}
