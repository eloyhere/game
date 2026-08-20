/**
 * 周期数学 · 时间（camera/time.ts）—— Timestamp（纳秒级绝对时间）+ Clock（游戏时钟）。
 *
 * Timestamp：day = 绝对天数（自 J2000.0 起算）、nano = 当天第 n 纳秒；
 * nextMicro/nextMilli/nextSecond/nextMinute/nextHour/nextDay 均返回新的 Clock；
 * [Symbol.toPrimitive] 支持 bigint（总纳秒）与 string、number 转换。
 * Clock 以 Timestamp 为基准：speed 加速倍率（默认 120× = 12 分钟/昼夜）、暂停、相位与钟表文本。
 */

export const NANOS_PER_SECOND = 1000000000n;
export const NANOS_PER_MINUTE = 60000000000n;
export const NANOS_PER_HOUR = 3600000000000n;
export const NANOS_PER_DAY = 86400000000000n;
/** 初始日（2025-06-21，夏至；day 自 2000-01-01 00:00 UT 起算） */
export const INITIAL_DAY = 9303n;

export class Timestamp {
  day: bigint;
  nano: bigint;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Timestamp: symbol = Symbol.for('Timestamp');

  constructor();
  constructor(day: bigint, nano: bigint);
  constructor(totalNanoseconds: bigint);
  constructor(day?: bigint, nano?: bigint) {
    if (day === (void 0)) {
      day = INITIAL_DAY;
      nano = NANOS_PER_DAY / 2n;
    } else if (nano === (void 0)) {
      // 单参重载 = 总纳秒
      nano = ((day % NANOS_PER_DAY) + NANOS_PER_DAY) % NANOS_PER_DAY;
      day = day / NANOS_PER_DAY;
    }
    this.day = day;
    this.nano = nano;
    this.normalize();
  }

  /** 总纳秒（自 J2000.0） */
  totalNanoseconds(): bigint {
    return this.day * NANOS_PER_DAY + this.nano;
  }

  nextMicro(): Clock {
    return new Clock(new Timestamp(this.day, this.nano + 1000n));
  }

  nextMilli(): Clock {
    return new Clock(new Timestamp(this.day, this.nano + 1000000n));
  }

  nextSecond(): Clock {
    return new Clock(new Timestamp(this.day, this.nano + NANOS_PER_SECOND));
  }

  nextMinute(): Clock {
    return new Clock(new Timestamp(this.day, this.nano + NANOS_PER_MINUTE));
  }

  nextHour(): Clock {
    return new Clock(new Timestamp(this.day, this.nano + NANOS_PER_HOUR));
  }

  nextDay(): Clock {
    return new Clock(new Timestamp(this.day, this.nano + NANOS_PER_DAY));
  }

  /** 钟表文本，如 "12:00:00.000" */
  text(): string {
    const hours = this.nano / NANOS_PER_HOUR;
    const minutes = (this.nano % NANOS_PER_HOUR) / NANOS_PER_MINUTE;
    const seconds = (this.nano % NANOS_PER_MINUTE) / NANOS_PER_SECOND;
    const milliseconds = (this.nano % NANOS_PER_SECOND) / 1000000n;
    const pad = (value: bigint, width: number) => String(value).padStart(width, '0');
    return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}.${pad(milliseconds, 3)}`;
  }

  [Symbol.toPrimitive](hint: string): bigint | string {
    if (hint === 'string') return `第 ${this.day} 天 ${this.text()}`;
    return this.totalNanoseconds();
  }

  private normalize(): void {
    if (this.nano >= NANOS_PER_DAY) {
      this.day += this.nano / NANOS_PER_DAY;
      this.nano %= NANOS_PER_DAY;
    } else if (this.nano < 0n) {
      const borrow = (-this.nano + NANOS_PER_DAY - 1n) / NANOS_PER_DAY;
      this.day -= borrow;
      this.nano += borrow * NANOS_PER_DAY;
    }
  }
}

/** 从总纳秒构造 Timestamp */
export const createTimestampFromNanoseconds = (nanoseconds: bigint): Timestamp => {
  return new Timestamp(nanoseconds / NANOS_PER_DAY, nanoseconds % NANOS_PER_DAY);
}

export class Clock {
  timestamp: Timestamp;
  speed: number;
  paused: boolean;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Clock: symbol = Symbol.for('Clock');

  constructor(timestamp: Timestamp = new Timestamp()) {
    this.timestamp = timestamp;
    this.speed = 120;
    this.paused = false;
  }

  /** 当日 UT 相位 [0,1) */
  get phase(): number {
    return Number(this.timestamp.nano) / Number(NANOS_PER_DAY);
  }

  /** 自 J2000 起算的浮点天数（供信号图采样） */
  get days(): number {
    return Number(this.timestamp.totalNanoseconds()) / Number(NANOS_PER_DAY);
  }

  /** 手动设定当日 UT 相位（保留整天数） */
  setPhase(phase: number): void {
    this.timestamp.nano = BigInt(Math.floor(Math.max(0, Math.min(1, phase)) * Number(NANOS_PER_DAY)));
  }

  /** 设定绝对时间（整体放缩语义：直接替换 Timestamp 总纳秒，保证一致性） */
  setTimestamp(timestamp: Timestamp): void {
    this.timestamp = new Timestamp(timestamp.day, timestamp.nano);
  }

  /** 推进真实 deltaTimeSeconds；暂停时不动 */
  advance(deltaTimeSeconds: number): void {
    if (this.paused || deltaTimeSeconds <= 0) return;
    const nanos = BigInt(Math.round(deltaTimeSeconds * Number(NANOS_PER_SECOND) * this.speed));
    this.timestamp.nano += nanos;
    if (this.timestamp.nano >= NANOS_PER_DAY) {
      this.timestamp.day += this.timestamp.nano / NANOS_PER_DAY;
      this.timestamp.nano %= NANOS_PER_DAY;
    }
  }

  /** 世界时（UT）钟表文本，如 "12:00:00 UT" */
  clockText(): string {
    const secondsText = this.timestamp.text().split('.')[0];
    return `${secondsText} UT`;
  }

  totalNanoseconds(): bigint {
    return this.timestamp.totalNanoseconds();
  }

  nextMicro(): Clock {
    return this.timestamp.nextMicro();
  }

  nextMilli(): Clock {
    return this.timestamp.nextMilli();
  }

  nextSecond(): Clock {
    return this.timestamp.nextSecond();
  }

  nextMinute(): Clock {
    return this.timestamp.nextMinute();
  }

  nextHour(): Clock {
    return this.timestamp.nextHour();
  }

  nextDay(): Clock {
    return this.timestamp.nextDay();
  }
}
