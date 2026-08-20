/**
 * 周期数学 · 设置存储 —— 架构总纲 v2.2
 *
 * 设置面板打开期间暂停全部计算与渲染（冻结语义在 main.ts 实现）。
 * 设置经 localStorage 持久化；分辨率 0..1 映射 1K(1280×720) ~ 2K(1920×1080)。
 */
export type Quality = 'low' | 'medium' | 'high';
export type AntialiasMode = 'none' | 'msaa' | 'fxaa' | 'smaa';

export interface PanelsState {
  epicycle: boolean;
  spectrum: boolean;
  spectrogram: boolean;
  mellin: boolean;
  poles: boolean;
}

export interface SettingsData {
  version: 1;
  /** 0..1 → 720p..1440p(2K) 内部分辨率 */
  resolution: number;
  fullscreen: boolean;
  quality: Quality;
  /** 抗锯齿算法（切换时重建渲染管线） */
  antialiasMode: AntialiasMode;
  dayLengthMinutes: number;
  timeSpeed: number;
  paused: boolean;
  timeOfDay: number;
  /** 玩家纬度（度，北纬为正） */
  latitudeDegrees: number;
  /** 玩家经度（度，东经为正） */
  longitudeDegrees: number;
  masterVolume: number;
  melodyEnabled: boolean;
  panels: PanelsState;
  /** 信号图序列化数据（SignalGraph.toJSON） */
  epicycles: unknown;
}

const STORAGE_KEY = 'periodic-mathematics.settings.v2';

export class SettingsStore {
  data: SettingsData;
  private listeners = new Set<(data: SettingsData) => void>();

  constructor() {
    this.data = this.load();
  }

  private defaults(): SettingsData {
    return {
      version: 1,
      resolution: 1,
      fullscreen: false,
      quality: 'high',
      antialiasMode: 'msaa',
      dayLengthMinutes: 12,
      timeSpeed: 1,
      paused: false,
      timeOfDay: 0.5,
      latitudeDegrees: 30,
      longitudeDegrees: 0,
      masterVolume: 0.8,
      melodyEnabled: true,
      panels: { epicycle: true, spectrum: true, spectrogram: true, mellin: true, poles: true },
      epicycles: undefined,
    };
  }

  private load(): SettingsData {
    const data = this.defaults();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return data;
      const parsed = JSON.parse(raw) as Partial<SettingsData>;
      return { ...data, ...parsed, panels: { ...data.panels, ...(parsed.panels ?? {}) } };
    } catch {
      return data;
    }
  }

  save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // 存储不可用时静默降级
    }
    for (const listener of this.listeners) listener(this.data);
  }

  set<K extends keyof SettingsData>(key: K, value: SettingsData[K]): void {
    this.data[key] = value;
    this.save();
  }

  subscribe(listener: (data: SettingsData) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  reset(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // 忽略
    }
    this.data = this.defaults();
    this.save();
  }
}
