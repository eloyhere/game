import { Complex, Period } from "./mathematics";

/**
 * 边界点：周期轮上的一个扇区边界（不可变），带符号标识与复数方向。
 * 与其它边界点可做 similarity / tendency / project（原始求和，禁止平均数/加权）。
 */
export class Boundary {
  private readonly index: bigint;
  private readonly period: bigint;
  private readonly label: string;
  private readonly complex: Complex;
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Boundary: symbol = Symbol.for("Boundary");

  public constructor(index: bigint, period: bigint, label: string, complex: Complex) {
    this.index = index;
    this.period = period;
    this.label = label;
    this.complex = complex;
    Object.freeze(this); // 先赋值后冻结（冻结后再赋值在严格模式下会抛错）
  }

  project(other: Boundary): Complex {
    if (other.Boundary === Symbol.for("Boundary")) {
      return this.complex.project(other.complex);
    }
    throw new TypeError("Must be a boundary.");
  }

  similarity(other: Boundary): Complex;
  similarity(other: Boundary[]): Complex;
  similarity(other: Boundary | Boundary[]): Complex {
    if (Array.isArray(other)) {
      return other
        .filter((boundary: Boundary) => boundary.Boundary === Symbol.for("Boundary"))
        .reduce(
          (sum: Complex, boundary: Boundary) => sum.add(this.complex.similarity(boundary.complex)),
          new Complex(0, 0),
        );
    }
    if (other.Boundary === Symbol.for("Boundary")) {
      return this.complex.similarity(other.complex);
    }
    throw new TypeError("Must be a boundary.");
  }

  tendency(other: Boundary): Complex;
  tendency(other: Boundary[]): Complex;
  tendency(other: Boundary | Boundary[]): Complex {
    if (Array.isArray(other)) {
      return other
        .filter((boundary: Boundary) => boundary.Boundary === Symbol.for("Boundary"))
        .reduce(
          (sum: Complex, boundary: Boundary) => sum.add(this.complex.tendency(boundary.complex)),
          new Complex(0, 0),
        );
    }
    if (other.Boundary === Symbol.for("Boundary")) {
      return this.complex.tendency(other.complex);
    }
    throw new TypeError("Must be a boundary.");
  }

  /** 重采样到另一周期：本边界映射为目标周期轮上的边界 */
  resample(cycle: Cycle): Boundary {
    return cycle.resample(this.index, 0n, 0n).toBoundary();
  }

  toPeriod(): Period {
    return new Period(Number(this.period));
  }

  [Symbol.toPrimitive](hint: string): number | bigint | string {
    switch (hint) {
      case "number":
        return Number(this.index);
      case "bigint":
        return this.index;
      case "string":
        return this.label;
      default:
        throw new TypeError("Unsupported type.");
    }
  }
}

/**
 * 周期轮：名字池 + 当前位置（index），扇区均分单位圆；带符号标识与重载。
 * 位置按周期回卷；可投影/重采样/取复数方向，支持与 Boundary 互转。
 */
export class Cycle {
  private pool: ReadonlyArray<string>;
  private index: bigint;
  private period: bigint;
  private remark: string;
  public readonly Cycle: symbol = Symbol.for("Cycle");

  public constructor(index: number, pool: string[] | Readonly<Array<string>>, remark: string);
  public constructor(index: bigint, pool: string[] | Readonly<Array<string>>, remark: string);
  public constructor(index: bigint | number, pool: string[] | Readonly<Array<string>>, remark: string) {
    if (!Array.isArray(pool) || pool.length < 1) {
      throw new ReferenceError("Pool length must be > 0 and must be an array.");
    }
    if (typeof index === "bigint" ? index < 0n : index < 0) {
      throw new ReferenceError("Index must be > -1");
    }
    this.index = BigInt(index);
    this.pool = pool;
    this.period = BigInt(pool.length);
    this.remark = remark;
  }

  at(index: number): Cycle;
  at(index: bigint): Cycle;
  at(index: bigint | number): Cycle {
    if (typeof index === "number") {
      return new Cycle(this.cycle(index), this.pool, this.remark);
    }
    return new Cycle(this.cycle(index), this.pool, this.remark);
  }

  cycle(index: number): bigint;
  cycle(index: bigint): bigint;
  cycle(index: number | bigint): bigint {
    if (typeof index === "number") {
      return ((BigInt(Math.trunc(index)) % this.period) + this.period) % this.period;
    }
    return ((index % this.period) + this.period) % this.period;
  }

  normalize(): Cycle {
    return new Cycle(((this.index % this.period) + this.period) % this.period, this.pool, this.remark);
  }

  leak(target: Cycle): Boundary[];
  leak(target: Cycle, start: bigint, end: bigint): Boundary[];
  leak(target: Cycle, start?: bigint, end?: bigint): Boundary[] {
    const s = start ?? 0n;
    const e = end ?? 0n;

    const Pa = this.period;
    const Pb = target.period;

    const covered = new Set<bigint>();
    for (let i = 0n; i < Pa; i++) {
      covered.add(this.resample(i, s, e).index);
    }

    const leaked: Boundary[] = [];
    for (let i = 0n; i < Pb; i++) {
      if (!covered.has(i)) {
        leaked.push(new Cycle(i, target.pool, target.remark).toBoundary());
      }
    }

    return leaked;
  }

  toIndex(): number;
  toIndex(index: bigint): number;
  toIndex(index: bigint = this.index): number {
    return Number(this.cycle(index));
  }

  toPeriod(): number {
    return Number(this.period);
  }

  toPool(): string[] {
    return [...this.pool];
  }

  toRemark(): string {
    return this.remark;
  }

  toLabel(): string {
    return this.pool[this.toIndex()];
  }

  /** 当前扇区角（弧度；只读计算，不修改自身） */
  argument(): number {
    const normalized = ((this.index % this.period) + this.period) % this.period;
    return (Math.PI * 2 * Number(normalized)) / Number(this.period);
  }

  /** 单位圆模长恒为 1 */
  magnitude(): number {
    return 1;
  }

  next(): Cycle;
  next(offset: bigint): Cycle;
  next(offset: bigint = 1n): Cycle {
    return new Cycle(this.cycle(this.index + offset), this.pool, this.remark);
  }

  previous(): Cycle;
  previous(offset: bigint): Cycle;
  previous(offset: bigint = 1n): Cycle {
    return new Cycle(this.cycle(this.index - offset), this.pool, this.remark);
  }

  resample(index: bigint): Cycle;
  resample(start: bigint, end: bigint): Cycle;
  resample(index: bigint, start: bigint, end: bigint): Cycle;
  resample(indexOrStart: bigint, startOrEnd?: bigint, end?: bigint): Cycle {
    const PeriodA = this.period;
    const PeriodB = BigInt(this.pool.length);
    let index: bigint;
    let from: bigint;
    let to: bigint;

    if (end === (void 0) && startOrEnd === (void 0)) {
      index = indexOrStart;
      from = 0n;
      to = 0n;
    } else if (end === (void 0)) {
      index = this.index;
      from = indexOrStart;
      to = startOrEnd!;
    } else {
      index = indexOrStart;
      from = startOrEnd!;
      to = end;
    }

    const offset: bigint = index - from;
    const cycles: bigint = offset / PeriodA;
    const remainder: bigint = ((offset % PeriodA) + PeriodA) % PeriodA;
    const mapped = cycles * PeriodB + (remainder * PeriodB) / PeriodA + to;
    const aligned = ((mapped % PeriodB) + PeriodB) % PeriodB;
    return new Cycle(aligned, this.pool, this.remark);
  }

  toComplex(): Complex {
    const angle = this.argument();
    return new Complex(Math.cos(angle), Math.sin(angle));
  }

  toBoundary(): Boundary {
    return new Boundary(this.index, this.period, this.toLabel(), this.toComplex());
  }

  [Symbol.toPrimitive](hint: string): bigint | string {
    if (hint === "string") return this.toLabel();
    return this.index;
  }
}

export const UnaryName: string = "太极";
export const UnaryNames: Readonly<Array<string>> = Object.freeze(["无极"]);
export const BinaryName = "阴阳";
export const BinaryNames: Readonly<Array<string>> = Object.freeze(["阳", "阴"]);
export const TernaryName: string = "三才";
export const TernaryNames: Readonly<Array<string>> = Object.freeze(["天", "人", "地"]);
export const QuaternaryName: string = "四象";
export const QuaternaryBeasts: Readonly<Array<string>> = Object.freeze(["青龙", "朱雀", "白虎", "玄武"]);
export const QuaternaryNames: Readonly<Array<string>> = Object.freeze(["少阳", "老阳", "少阴", "老阴"]);
export const QuinaryName: string = "五行";
export const QuinaryNames: Readonly<Array<string>> = Object.freeze(["木", "火", "土", "金", "水"]);
export const OctonaryName: string = "八卦";
export const OctonaryNames: Readonly<Array<string>> = Object.freeze(["震", "巽", "艮", "离", "乾", "坤", "兑", "坎"]);
export const TrunkName: string = "天干";
export const TrunkNames: Readonly<Array<string>> = Object.freeze(["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"]);
export const BranchName: string = "地支";
export const BranchNames: Readonly<Array<string>> = Object.freeze(["寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥", "子", "丑"]);
export const ClimateName: string = "节气";
export const ClimateNames: Readonly<Array<string>> = Object.freeze([
  "立春", "雨水", "惊蛰", "春分", "清明", "谷雨", "立夏", "小满", "芒种", "夏至",
  "小暑", "大暑", "立秋", "处暑", "白露", "秋分", "寒露", "霜降", "立冬", "小雪",
  "大雪", "冬至", "小寒", "大寒",
]);
export const NayinName: string = "纳音";
export const NayinNames: Readonly<Array<string>> = Object.freeze([
  "大溪水", "沙中土", "天上火", "石榴木", "大海水",
  "海中金", "炉中火", "大林木", "路旁土", "剑锋金",
  "山头火", "涧下水", "城头土", "白蜡金", "杨柳木",
  "泉中水", "屋上土", "霹雳火", "松柏木", "长流水",
  "沙中金", "山下火", "平地木", "壁上土", "金箔金",
  "覆灯火", "天河水", "大驿土", "钗钏金", "桑柘木",
]);
export const TreeName: string = "干支";
export const TreeNames: Readonly<Array<string>> = Object.freeze(Array.from({ length: 60 }, (_, index): string => {
  return `${TrunkNames[index % 10]}${BranchNames[index % 12]}`;
}));
export const HexagramName: string = "六十四卦";
export const HexagramNames: Readonly<Array<string>> = Object.freeze(Array.from({ length: 64 }, (_, index): string => {
  const upper = OctonaryNames[Math.floor(index / 8)];
  const lower = OctonaryNames[index % 8];
  return `${upper}${lower}`;
}));

export const Unary: Cycle = new Cycle(0n, UnaryNames, UnaryName);
Object.freeze(Unary);
export const Binary: Cycle = new Cycle(0n, BinaryNames, BinaryName);
Object.freeze(Binary);
export const Ternary: Cycle = new Cycle(0n, TernaryNames, TernaryName);
Object.freeze(Ternary);
export const Quaternary: Cycle = new Cycle(0n, QuaternaryNames, QuaternaryName);
Object.freeze(Quaternary);
export const Quinary: Cycle = new Cycle(0n, QuinaryNames, QuinaryName);
Object.freeze(Quinary);
export const Octonary: Cycle = new Cycle(0n, OctonaryNames, OctonaryName);
Object.freeze(Octonary);
export const Trunks: Cycle = new Cycle(0n, TrunkNames, TrunkName);
Object.freeze(Trunks);
export const Branches: Cycle = new Cycle(0n, BranchNames, BranchName);
Object.freeze(Branches);
export const Climates: Cycle = new Cycle(0n, ClimateNames, ClimateName);
Object.freeze(Climates);
export const Nayins: Cycle = new Cycle(0n, NayinNames, NayinName);
Object.freeze(Nayins);
export const Trees: Cycle = new Cycle(0n, TreeNames, TreeName);
Object.freeze(Trees);
export const Hexagrams: Cycle = new Cycle(0n, HexagramNames, HexagramName);
Object.freeze(Hexagrams);