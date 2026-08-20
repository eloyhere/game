/**
 * 周期数学 · 信号图 —— 架构总纲 v2.2
 *
 * 时间 time（唯一主源）→ 发生器 Waveform ──► 滤波器 ──► 汇。
 *
 * 滤波器 = 周转圆系数：
 *  - frequency 模式：响应波形 R 与单位冲激 δ 的凸组合
 *      blended = (1 − drive)·δ + drive·R（drive ∈ [0,1]，如云量），
 *      滤波 = signal.convolute(blended, 0)（频域系数相乘 = 时域卷积）。
 *      drive = 0 → 恒等（δ）；drive = 1 → 完全按 R 滤波。
 *  - time 模式（可切换）：逐点相乘 gain(time) = 1 − drive·(1 − R(time mod 1))。
 *
 * 分量结构（统一基准）：{ id, kind, domain, label, gain, offset, layers }。
 */

import {
  Color,
  Epicycle,
  Waveform,
  Complex,
  MAX_HARMONIC,
  createImpulseWaveform,
  createWaveformFromJSON,
} from './epicycle';
import type { EpicycleJSON, WaveformJSON } from './epicycle';

export type SignalDomain = 'time' | 'distance' | 'depth';
export type SignalKind = 'complex' | 'scalar';
export type FilterMode = 'frequency' | 'time';

const DEGREES_TO_RADIANS = Math.PI / 180;

export interface ComponentDef {
  id: string;
  kind: SignalKind;
  domain: SignalDomain;
  label: string;
  /** 标量映射 value = clamp01(offset + gain·Re(signal)) */
  gain?: number;
  offset?: number;
  layers: EpicycleJSON[];
}

export interface FilterDef {
  id: string;
  label: string;
  mode: FilterMode;
  /** 驱动滤波强度的分量名（0..1），如 weather.cloud */
  drive?: string;
  /** 响应曲线（定义在归一化频率 u = frequency / MAX_HARMONIC 上） */
  response: WaveformJSON;
}

export interface GraphJSON {
  version: 1;
  components: Record<string, WaveformJSON>;
  filters: Record<string, { mode: FilterMode; response: WaveformJSON }>;
  chains: Record<string, string[]>;
}

const FILTERED_COMPONENTS = ['sky.palette.r', 'sky.palette.g', 'sky.palette.b'];

export const DEFAULT_COMPONENTS: ComponentDef[] = [
  { id: 'sun.year', kind: 'complex', domain: 'time', label: '太阳', layers: [
    // 地球轨道链（J2000 平黄经 100.46°）；太阳地心方向 = 此链反相
    { frequency: 1 / 365.256363004, amplitude: 1, phase: 100.46 * DEGREES_TO_RADIANS },
  ] },
  { id: 'mercury.orbit', kind: 'complex', domain: 'time', label: '水星', layers: [
    { frequency: 1 / 87.9691, amplitude: 1, phase: 252.25 * DEGREES_TO_RADIANS },
  ] },
  { id: 'venus.orbit', kind: 'complex', domain: 'time', label: '金星', layers: [
    { frequency: 1 / 224.7008, amplitude: 1, phase: 181.98 * DEGREES_TO_RADIANS },
  ] },
  { id: 'earth.orbit', kind: 'complex', domain: 'time', label: '地球', layers: [
    { frequency: 1 / 365.256363004, amplitude: 1, phase: 100.46 * DEGREES_TO_RADIANS },
  ] },
  { id: 'moon.orbit', kind: 'complex', domain: 'time', label: '月球·绕地公转', layers: [
    { frequency: 1 / 27.321661, amplitude: 4, phase: 218.316 * DEGREES_TO_RADIANS },
  ] },
  { id: 'mars.orbit', kind: 'complex', domain: 'time', label: '火星', layers: [
    { frequency: 1 / 686.9799, amplitude: 1, phase: 355.45 * DEGREES_TO_RADIANS },
  ] },
  { id: 'jupiter.orbit', kind: 'complex', domain: 'time', label: '木星', layers: [
    { frequency: 1 / 4332.589, amplitude: 1, phase: 34.4 * DEGREES_TO_RADIANS },
  ] },
  { id: 'saturn.orbit', kind: 'complex', domain: 'time', label: '土星', layers: [
    { frequency: 1 / 10759.22, amplitude: 1, phase: 49.94 * DEGREES_TO_RADIANS },
  ] },
  { id: 'uranus.orbit', kind: 'complex', domain: 'time', label: '天王星', layers: [
    { frequency: 1 / 30688.5, amplitude: 1, phase: 313.23 * DEGREES_TO_RADIANS },
  ] },
  { id: 'neptune.orbit', kind: 'complex', domain: 'time', label: '海王星', layers: [
    { frequency: 1 / 60182, amplitude: 1, phase: 304.88 * DEGREES_TO_RADIANS },
  ] },
  { id: 'earth.daylight', kind: 'scalar', domain: 'time', label: '地球·昼夜', layers: [
    { frequency: 1, amplitude: 0.5, phase: 4.712 },
    { frequency: 2, amplitude: 0.2, phase: 1.2 },
  ] },
  { id: 'earth.season', kind: 'scalar', domain: 'time', label: '地球·季节', gain: 0.5, offset: 0.5, layers: [
    // 回归年：frequency = 1/365.256（地球周转圆组的基本分量）
    { frequency: 1 / 365.256, amplitude: 0.5, phase: Math.PI },
  ] },
  { id: 'sky.palette.r', kind: 'scalar', domain: 'time', label: '天色·红', layers: [
    { frequency: 1, amplitude: 0.5, phase: Math.PI },
    { frequency: 2, amplitude: 0.18, phase: 2.1 },
    { frequency: 3, amplitude: 0.08, phase: 4.0 },
  ] },
  { id: 'sky.palette.g', kind: 'scalar', domain: 'time', label: '天色·绿', layers: [
    { frequency: 1, amplitude: 0.5, phase: 4.712 },
    { frequency: 2, amplitude: 0.15, phase: 0.6 },
  ] },
  { id: 'sky.palette.b', kind: 'scalar', domain: 'time', label: '天色·蓝', layers: [
    { frequency: 1, amplitude: 0.5, phase: 5.498 },
    { frequency: 2, amplitude: 0.16, phase: 1.9 },
  ] },
  { id: 'wind.strength', kind: 'scalar', domain: 'time', label: '风', layers: [
    { frequency: 1, amplitude: 0.25, phase: 0.5 },
    { frequency: 3, amplitude: 0.12, phase: 1.1 },
  ] },
  { id: 'weather.cloud', kind: 'scalar', domain: 'time', label: '云量', gain: 1.25, layers: [
    { frequency: 3, amplitude: 0.3, phase: 2.2 },
    { frequency: 6, amplitude: 0.1, phase: 0.9 },
  ] },
  { id: 'weather.rain', kind: 'scalar', domain: 'time', label: '雨量', gain: 1.4, layers: [
    { frequency: 3, amplitude: 0.25, phase: 4.0 },
    { frequency: 5, amplitude: 0.1, phase: 1.4 },
  ] },
  { id: 'sky.twilight', kind: 'scalar', domain: 'time', label: '天空·暮光', gain: 0.4, offset: 0.3, layers: [
    { frequency: 0, amplitude: 0.5, phase: 0 },
    { frequency: 1, amplitude: 0.15, phase: 2.6 },
  ] },
  { id: 'sky.rainbow', kind: 'scalar', domain: 'time', label: '天空·彩虹', gain: 0.4, offset: 0.5, layers: [
    { frequency: 0, amplitude: 0.5, phase: 0 },
    { frequency: 1, amplitude: 0.1, phase: 3.4 },
  ] },
  { id: 'sky.overcast', kind: 'scalar', domain: 'time', label: '天空·阴云', gain: 0.3, offset: 0.4, layers: [
    { frequency: 0, amplitude: 0.5, phase: 0 },
    { frequency: 2, amplitude: 0.12, phase: 1.0 },
  ] },
  { id: 'sky.godray', kind: 'scalar', domain: 'time', label: '天空·丁达尔', gain: 0.35, offset: 0.35, layers: [
    { frequency: 0, amplitude: 0.5, phase: 0 },
    { frequency: 1, amplitude: 0.12, phase: 1.2 },
  ] },
  { id: 'distance.fade', kind: 'scalar', domain: 'distance', label: '距离衰减', layers: [
    { frequency: 1, amplitude: 0.5, phase: Math.PI },
    { frequency: 2, amplitude: 0.3, phase: 0.3 },
    { frequency: 3, amplitude: 0.1, phase: 1.5 },
  ] },
];

export const DEFAULT_FILTERS: FilterDef[] = [
  {
    id: 'filter.cloud',
    label: '云层滤波',
    mode: 'frequency',
    drive: 'weather.cloud',
    response: {
      layers: [
        { frequency: 0, amplitude: 1, phase: 0 },
        { frequency: 1, amplitude: 0.15, phase: 2.4 },
        { frequency: 3, amplitude: 0.08, phase: 1.1 },
      ],
      drift: { real: 0, imaginary: 0 },
    },
  },
  {
    id: 'filter.rain',
    label: '雨幕滤波',
    mode: 'frequency',
    drive: 'weather.rain',
    response: {
      layers: [
        { frequency: 0, amplitude: 1, phase: 0 },
        { frequency: 2, amplitude: 0.12, phase: 0.9 },
      ],
      drift: { real: 0, imaginary: 0 },
    },
  },
];

interface ComponentMeta {
  kind: SignalKind;
  domain: SignalDomain;
  label: string;
  gain: number;
  offset: number;
}

interface FilterNode {
  definition: FilterDef;
  response: Waveform;
}

export class SignalGraph {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly SignalGraph: symbol = Symbol.for('SignalGraph');
  private components = new Map<string, Waveform>();
  private componentMetas = new Map<string, ComponentMeta>();
  private filters = new Map<string, FilterNode>();
  private chains = new Map<string, string[]>();
  private impulse = createImpulseWaveform();
  /** 编辑版本号：每次结构变更递增，供缓存/UI 失效使用 */
  version = 0;

  constructor() {
    this.loadDefaults();
  }

  private loadDefaults(): void {
    this.components.clear();
    this.componentMetas.clear();
    this.filters.clear();
    this.chains.clear();
    for (const definition of DEFAULT_COMPONENTS) {
      this.components.set(definition.id, createWaveformFromJSON({ layers: definition.layers, drift: { real: 0, imaginary: 0 } }));
      this.componentMetas.set(definition.id, {
        kind: definition.kind,
        domain: definition.domain,
        label: definition.label,
        gain: definition.gain ?? 0.5,
        offset: definition.offset ?? 0.5,
      });
    }
    for (const definition of DEFAULT_FILTERS) {
      this.filters.set(definition.id, { definition, response: createWaveformFromJSON(definition.response) });
    }
    for (const id of FILTERED_COMPONENTS) this.chains.set(id, ['filter.cloud', 'filter.rain']);
    this.version += 1;
  }

  /** 载入序列化数据（与默认值合并） */
  loadSerialized(json: unknown): void {
    if (!json || typeof json !== 'object') {
      this.loadDefaults();
      return;
    }
    const graph = json as Partial<GraphJSON>;
    for (const [id, waveformJSON] of Object.entries(graph.components ?? {})) {
      if (this.components.has(id)) {
        this.components.set(id, createWaveformFromJSON(waveformJSON as WaveformJSON));
      }
    }
    for (const [id, filterJSON] of Object.entries(graph.filters ?? {})) {
      const node = this.filters.get(id);
      if (node) {
        node.definition.mode = filterJSON?.mode ?? node.definition.mode;
        node.response = createWaveformFromJSON(filterJSON?.response as WaveformJSON);
      }
    }
    for (const [id, chain] of Object.entries(graph.chains ?? {})) {
      if (this.chains.has(id)) this.chains.set(id, chain as string[]);
    }
    this.version += 1;
  }

  toJSON(): GraphJSON {
    const components: Record<string, WaveformJSON> = {};
    for (const [id, waveform] of this.components) components[id] = waveform.toJSON();
    const filters: Record<string, { mode: FilterMode; response: WaveformJSON }> = {};
    for (const [id, node] of this.filters) {
      filters[id] = { mode: node.definition.mode, response: node.response.toJSON() };
    }
    const chains: Record<string, string[]> = {};
    for (const [id, chain] of this.chains) chains[id] = [...chain];
    return { version: 1, components, filters, chains };
  }

  componentIds(): string[] {
    return [...this.components.keys()];
  }

  /** 以三条通道分量构建周转圆颜色（应用 gain/offset 映射 + 直流偏移），供天空渐变等使用 */
  buildColor(redId: string, greenId: string, blueId: string): Color {
    const mapped = (id: string): Waveform => {
      const source = this.components.get(id);
      const meta = this.componentMetas.get(id);
      const result = new Waveform();
      if (!source || !meta) return result;
      for (const layer of source.layers) {
        result.addEpicycle(new Epicycle(layer.frequency, layer.amplitude * meta.gain, layer.phase));
      }
      result.addEpicycle(new Epicycle(0, meta.offset, 0));
      return result;
    };
    return new Color(mapped(redId), mapped(greenId), mapped(blueId));
  }

  getLabel(id: string): string {
    return this.componentMetas.get(id)?.label ?? id;
  }

  /* ---------------- 采样 API ---------------- */

  /** 原始复数采样（未滤波、未映射） */
  evaluate(id: string, time: number): Complex {
    return this.components.get(id)?.evaluate(time) ?? new Complex(0, 0);
  }

  /** 单层周转圆贡献（供天穹圆链逐层绘制） */
  evaluateLayer(id: string, index: number, time: number): Complex {
    const waveform = this.components.get(id);
    const layer = waveform?.layers[index];
    return layer ? layer.evaluate(time) : new Complex(0, 0);
  }

  /** 分量层数（供编辑器与轨迹绘制） */
  componentLayerCount(id: string): number {
    return this.components.get(id)?.size ?? 0;
  }

  /** 分量单层参数（供编辑器读取） */
  componentLayer(id: string, index: number): Epicycle | null {
    const layer = this.components.get(id)?.layers[index];
    return layer ? layer.clone() : null;
  }

  /** 映射后的原始标量（0..1，未滤波） */
  evaluateScalar(id: string, time: number): number {
    const meta = this.componentMetas.get(id);
    const waveform = this.components.get(id);
    if (!meta || !waveform) return 0;
    return Math.min(1, Math.max(0, meta.offset + meta.gain * waveform.evaluateScalar(time)));
  }

  /** 管线输出：滤波后的复数 */
  evaluateFiltered(id: string, time: number): Complex {
    const waveform = this.filteredWaveform(id, time);
    return waveform.evaluate(time);
  }

  /** 管线输出：映射后的标量（0..1，滤波后） */
  evaluateFilteredScalar(id: string, time: number): number {
    const meta = this.componentMetas.get(id);
    if (!meta) return 0;
    const waveform = this.filteredWaveform(id, time);
    return Math.min(1, Math.max(0, meta.offset + meta.gain * waveform.evaluateScalar(time)));
  }

  /* ---------------- 编辑器 API ---------------- */

  addEpicycle(id: string, layer: Epicycle): void {
    this.components.get(id)?.addEpicycle(layer);
    this.version += 1;
  }

  removeEpicycle(id: string, index: number): void {
    this.components.get(id)?.removeEpicycle(index);
    this.version += 1;
  }

  setEpicycle(id: string, index: number, layer: Epicycle): void {
    this.components.get(id)?.setEpicycle(index, layer);
    this.version += 1;
  }

  resetComponent(id: string): void {
    const definition = DEFAULT_COMPONENTS.find((item) => item.id === id);
    if (definition) {
      this.components.set(id, createWaveformFromJSON({ layers: definition.layers, drift: { real: 0, imaginary: 0 } }));
      this.version += 1;
    }
  }

  setFilterMode(id: string, mode: FilterMode): void {
    const node = this.filters.get(id);
    if (node) {
      node.definition.mode = mode;
      this.version += 1;
    }
  }

  /* ---------------- 滤波实现 ---------------- */

  private filteredWaveform(id: string, time: number): Waveform {
    const source = this.components.get(id);
    if (!source) return new Waveform();
    let waveform = source;
    for (const filterId of this.chains.get(id) ?? []) {
      const node = this.filters.get(filterId);
      if (!node) continue;
      if (node.definition.mode === 'frequency') {
        waveform = this.applyFrequencyFilter(waveform, node, time);
      } else {
        // time 模式：逐点增益，在评估时乘入
        const gain = this.timeGain(node, time);
        const scaled = new Waveform();
        for (const layer of waveform.layers) {
          scaled.addEpicycle(new Epicycle(layer.frequency, layer.amplitude * gain, layer.phase));
        }
        scaled.drift = waveform.drift.multiply(gain);
        waveform = scaled;
      }
    }
    return waveform;
  }

  /** 频域滤波：blended = (1−drive)·δ + drive·R，然后卷积 */
  private applyFrequencyFilter(source: Waveform, node: FilterNode, time: number): Waveform {
    const drive = node.definition.drive
      ? Math.min(1, Math.max(0, this.evaluateScalar(node.definition.drive, time)))
      : 1;
    const blended = new Waveform();
    for (let harmonic = 0; harmonic <= MAX_HARMONIC; harmonic++) {
      const normalized = harmonic / MAX_HARMONIC;
      const response = node.response.evaluate(normalized);
      const impulseLayer = this.impulse.layers[harmonic] ?? new Epicycle(harmonic, 0, 0);
      const impulseValue = impulseLayer.evaluate(0); // (1, 0)
      const value = impulseValue.multiply(1 - drive).add(response.multiply(drive));
      if (value.magnitude() > 1e-9) {
        blended.addEpicycle(new Epicycle(harmonic, value.magnitude(), value.argument()));
      }
    }
    // 频域掩码滤波：blended = (1−drive)·δ + drive·R，然后 filter（系数相乘 = 时域卷积）
    return source.filter(blended);
  }

  /** time 模式增益：1 − drive·(1 − R(time mod 1)) */
  private timeGain(node: FilterNode, time: number): number {
    const drive = node.definition.drive
      ? Math.min(1, Math.max(0, this.evaluateScalar(node.definition.drive, time)))
      : 1;
    const response = node.response.evaluateScalar(time % 1);
    return 1 - drive * (1 - response);
  }
}
