/**
 * 周期数学 · 评分机制（mathematics/scoring.ts）—— 四柱十二基准复数与各周期相位的
 * similarity / tendency 复数求和。**禁止平均数**：全部基准为单位复数，求和前按柱加权：
 *   年柱 × 3、月柱 × 2、日柱 × 1、时柱 × 1。
 *
 * 四柱十二基准：年/月/日/时四柱，每柱分解为三个单位复数——
 *   干（天干 10 分度角 e^{i·2π·干/10}）、支（地支 12 分度角 e^{i·2π·支/12}）、
 *   柱（干支柱 60 分度角 e^{i·2π·柱/60}）。
 * 以每个周期的每个相位为研究基准（如日干甲 = e^{i·2π·0/10}），与各基准逐一计算并求和：
 *   S = Σ similarity(基准, 基准项) —— 每项 = 单位复数 × 柱权重，
 *   总和实部 ∈ [−21, 21]（3 × (3 + 2 + 1 + 1)）；
 *   T = Σ tendency(基准, 基准项) —— 单位复数下 tendency = similarity（|z1||z2| = 1），同域。
 * 研究基准 = 日干时跳过「日干」项（共 11 项）：甲.similarity(年干)、甲.similarity(年支)、
 * 甲.similarity(年柱)、…甲.similarity(月干/月支/月柱)、甲.similarity(日支/日柱)、
 * 甲.similarity(时干/时支/时柱)——日干与自身之比恒等，不入和。
 *
 * 死/绝语义（用户语义）：每项 similarity 最小 −权重；负分（S.real ≤ 0）= 死/绝，
 * 十二项全反相 S.real = −21 = 绝（灭绝）。**概率/强度/能量 = 原始加权和
 * （禁止 max、禁止任何除法/平均）**；雷暴/暴雨等级 = S.real ≤ 0 → 0，否则按强度阈值
 * 分级（≥2/≥6/≥10 → 1/2/3，无除法）。
 */
import { Complex } from './epicycle';

const TWO_PI = Math.PI * 2;

/** 日干基准项在十二基准中的序号（[年干, 年支, 年柱, 月干, 月支, 月柱, 日干, 日支, 日柱, 时干, 时支, 时柱]） */
const DAY_STEM_TERM_INDEX = 6;

/** 四柱权重：年柱 ×3、月柱 ×2、日柱 ×1、时柱 ×1 */
const PILLAR_WEIGHTS = [3, 2, 1, 1];

/** 加权和的值域（3 项/柱 × 各柱权重之和） */
export const WEIGHTED_TOTAL = 3 * (3 + 2 + 1 + 1);

export class Scoring {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Scoring: symbol = Symbol.for('Scoring');
  /** 四柱十二基准复数：每柱分解为 干（10 分度）/ 支（12 分度）/ 柱（60 分度）。
   *  权重与单位复数分开携带：similarity 只取相位差（模长被忽略），
   *  因此求和前必须对每项结果乘上柱权重（年 3 / 月 2 / 日 1 / 时 1）。 */
  pillarTermComplexes(pillarIndices: number[]): Array<{ value: Complex; weight: number }> {
    const terms: Array<{ value: Complex; weight: number }> = [];
    for (let pillarPosition = 0; pillarPosition < pillarIndices.length; pillarPosition++) {
      const pillarIndex = pillarIndices[pillarPosition];
      const weight = PILLAR_WEIGHTS[pillarPosition] ?? 1;
      const stemAngle = (TWO_PI * (pillarIndex % 10)) / 10;
      const branchAngle = (TWO_PI * (pillarIndex % 12)) / 12;
      const pillarAngle = (TWO_PI * pillarIndex) / 60;
      terms.push({ value: new Complex(Math.cos(stemAngle), Math.sin(stemAngle)), weight });
      terms.push({ value: new Complex(Math.cos(branchAngle), Math.sin(branchAngle)), weight });
      terms.push({ value: new Complex(Math.cos(pillarAngle), Math.sin(pillarAngle)), weight });
    }
    return terms;
  }

  /** similarity 总和（原始加权和，禁止平均数）：Σ 柱权重 × similarity(相位, 十二基准)；skipDayStem 时跳过日干项 */
  similarityScore(phaseAngle: number, pillarIndices: number[], skipDayStem = false): Complex {
    const phase = new Complex(Math.cos(phaseAngle), Math.sin(phaseAngle));
    const terms = this.pillarTermComplexes(pillarIndices);
    let total = new Complex(0, 0);
    for (let index = 0; index < terms.length; index++) {
      if (skipDayStem && index === DAY_STEM_TERM_INDEX) continue;
      total = total.add(phase.similarity(terms[index].value).multiply(terms[index].weight));
    }
    return total;
  }

  /** tendency 总和（原始加权和，禁止平均数）：Σ 柱权重 × tendency(相位, 十二基准)；skipDayStem 时跳过日干项 */
  tendencyScore(phaseAngle: number, pillarIndices: number[], skipDayStem = false): Complex {
    const phase = new Complex(Math.cos(phaseAngle), Math.sin(phaseAngle));
    const terms = this.pillarTermComplexes(pillarIndices);
    let total = new Complex(0, 0);
    for (let index = 0; index < terms.length; index++) {
      if (skipDayStem && index === DAY_STEM_TERM_INDEX) continue;
      total = total.add(phase.tendency(terms[index].value).multiply(terms[index].weight));
    }
    return total;
  }

  /** 周期 n 的每个相位对十二基准的 similarity / tendency 总和（每相位各自求和，不跳日干） */
  cycleScores(period: number, pillarIndices: number[]): { tendency: Complex[]; similarity: Complex[] } {
    const tendency: Complex[] = [];
    const similarity: Complex[] = [];
    for (let index = 0; index < period; index++) {
      const angle = (TWO_PI * index) / period;
      tendency.push(this.tendencyScore(angle, pillarIndices));
      similarity.push(this.similarityScore(angle, pillarIndices));
    }
    return { tendency, similarity };
  }

  /** 十天干评分：研究基准 = 日干时跳过日干项（11 项），其余 12 项 */
  stemScores(pillarIndices: number[]): { tendency: Complex[]; similarity: Complex[] } {
    const dayStem = pillarIndices[2] % 10;
    const tendency: Complex[] = [];
    const similarity: Complex[] = [];
    for (let stemIndex = 0; stemIndex < 10; stemIndex++) {
      const angle = (TWO_PI * stemIndex) / 10;
      tendency.push(this.tendencyScore(angle, pillarIndices, stemIndex === dayStem));
      similarity.push(this.similarityScore(angle, pillarIndices, stemIndex === dayStem));
    }
    return { tendency, similarity };
  }

  /** 概念概率（原始加权和，禁止 max/平均数）：similarity 总和之实部 S.real ∈ [−WEIGHTED_TOTAL, WEIGHTED_TOTAL]，负分 = 死/墓/绝 */
  probabilityOf(phaseAngle: number, pillarIndices: number[], skipDayStem = false): number {
    return this.similarityScore(phaseAngle, pillarIndices, skipDayStem).real;
  }

  /** 概念强度（原始加权和，禁止 max/平均数）：tendency 总和之实部 T.real ∈ [−WEIGHTED_TOTAL, WEIGHTED_TOTAL]，负分 = 死/墓/绝 */
  intensityOf(phaseAngle: number, pillarIndices: number[], skipDayStem = false): number {
    return this.tendencyScore(phaseAngle, pillarIndices, skipDayStem).real;
  }

  /** 概念能量（原始和）= 概率（相似评分实部；负分 = 死/绝） */
  energyOf(phaseAngle: number, pillarIndices: number[], skipDayStem = false): number {
    return this.probabilityOf(phaseAngle, pillarIndices, skipDayStem);
  }

  /** 雷暴/暴雨等级（0..3）：S.real ≤ 0（死/绝）→ 0；强度 = S.real + |S.imaginary| 按阈值分级（无除法） */
  stormLevelOf(phaseAngle: number, pillarIndices: number[], skipDayStem = false): number {
    const similarity = this.similarityScore(phaseAngle, pillarIndices, skipDayStem);
    if (similarity.real <= 0) return 0;
    const strength = similarity.real + Math.abs(similarity.imaginary);
    if (strength >= 10) return 3;
    if (strength >= 6) return 2;
    if (strength >= 2) return 1;
    return 0;
  }
}
