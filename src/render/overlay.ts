/**
 * 周期数学 · 全屏仪表盘（render/overlay.ts）—— HTML + <dialog> + CSS。
 *
 * 界面全部为原生 HTML 控件（range/select/checkbox/button 与 <dialog> 全屏窗口），
 * 事件交给 Three.js 与 HTML 默认处理；周转圆链用 2D Canvas 绘制。
 * 冻结语义：任一窗口打开时通过 hooks.onPanelToggle 通知 main.ts 暂停计算与渲染。
 */
import type { SignalGraph } from '../mathematics/signals.ts';
import type { Calendar } from '../astronomy/calendar.ts';
import { LUNAR_DAY_NAMES } from '../astronomy/calendar.ts';
import { Trees, Branches, TrunkNames } from '../mathematics/itsing.ts';
import { Epicycle } from '../mathematics/epicycle.ts';
import type { Timestamp } from '../camera/time.ts';

export interface OverlayUpdate {
  timestamp: Timestamp;
  chronoText: string;
  lunarText: string;
  ganzhiText: string;
  termText: string;
  stemsText: string;
}

export interface SettingsSnapshot {
  resolution: number;
  antialiasMode: string;
  quality: string;
  dayLengthMinutes: number;
  timeSpeed: number;
  timeOfDay: number;
  latitudeDegrees: number;
  longitudeDegrees: number;
  masterVolume: number;
  melodyEnabled: boolean;
  paused: boolean;
  panels: Record<string, boolean>;
  clockText: string;
  ganzhiText: string;
}

export interface OverlayHooks {
  onSetTimestamp: (timestamp: Timestamp) => void;
  onPanelToggle: (kind: 'time' | 'settings' | 'compass', open: boolean) => void;
  onSettingChange: (key: string, value: number | string | boolean) => void;
  onSettingsReset: () => void;
  onFullscreenToggle: () => void;
  onPauseToggle: () => void;
  onTimeOfDayChange: (phase: number) => void;
  onCompassGraphEdit: () => void;
}

/** 参考时钟速度（天/秒）：2 天/秒——月球链 14 秒一周、太阳年 3 分钟一周 */
const REFERENCE_TIME_SPEED = 2;
const TRACE_POINT_COUNT = 129;
const CHAIN_BOX_WIDTH = 158;
const CHAIN_BOX_HEIGHT = 92;

const LUNAR_MONTH_LABELS = [
  '正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月',
];
const HOUR_BRANCH_LABELS = ['子时', '丑时', '寅时', '卯时', '辰时', '巳时', '午时', '未时', '申时', '酉时', '戌时', '亥时'];

/* ---------------- DOM 工具 ---------------- */

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const iconSpan = (glyph: string): HTMLSpanElement => {
  const span = el('span', 'material-symbols-outlined', glyph);
  return span;
};

const setRange = (input: HTMLInputElement, value: number): void => {
  const next = String(value);
  if (input.value !== next) input.value = next;
};

const setSelect = (select: HTMLSelectElement, value: string | number): void => {
  const next = String(value);
  if (select.value !== next) select.value = next;
};

const setCheck = (input: HTMLInputElement, checked: boolean): void => {
  if (input.checked !== checked) input.checked = checked;
};

/** 时刻相位（0..1 天）→ HH:MM:SS */
const formatTimeOfDay = (phase: number): string => {
  const totalSeconds = Math.floor(((phase % 1) + 1) % 1 * 86400);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};

/* ---------------- 2D Canvas 周转圆链 ---------------- */

/** 让画布缓冲区分辨率匹配实际显示尺寸 × devicePixelRatio（避免 CSS 拉伸模糊） */
const prepareCanvas = (canvas: HTMLCanvasElement, aspect: number): void => {
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const cssWidth = canvas.clientWidth || canvas.getAttribute('data-width') || 158;
  const width = Math.max(1, Math.round(Number(cssWidth) * dpr));
  const height = Math.max(1, Math.round((width / aspect)));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
};

const drawChain = (
  canvas: HTMLCanvasElement,
  graph: SignalGraph,
  componentId: string,
  time: number,
  aspect = CHAIN_BOX_WIDTH / CHAIN_BOX_HEIGHT,
): void => {
  prepareCanvas(canvas, aspect);
  const context = canvas.getContext('2d');
  if (!context) return;
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  // 逻辑像素坐标（CSS 尺寸），按 dpr 放大缓冲区
  const width = canvas.width / dpr;
  const height = canvas.height / dpr;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, width, height);
  const centerX = width / 2;
  const centerY = height / 2;
  let extent = 0;
  const layerCount = graph.componentLayerCount(componentId);
  for (let index = 0; index < layerCount; index++) {
    const layer = graph.componentLayer(componentId, index);
    if (layer) extent += Math.abs(layer.amplitude);
  }
  const scale = (Math.min(width, height) * 0.42) / Math.max(extent, 1);

  // 一整天笔尖轨迹（闭合：首尾相连，补全圆弧）
  context.strokeStyle = 'rgba(31, 127, 201, 0.45)';
  context.lineWidth = 1;
  context.beginPath();
  for (let index = 0; index < TRACE_POINT_COUNT; index++) {
    const point = graph.evaluate(componentId, index / (TRACE_POINT_COUNT - 1));
    const x = centerX + point.real * scale;
    const y = centerY - point.imaginary * scale;
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  }
  context.closePath();
  context.stroke();

  // 逐层圆 + 臂 + 关节
  let jointX = 0;
  let jointY = 0;
  for (let layerIndex = 0; layerIndex < layerCount; layerIndex++) {
    const contribution = graph.evaluateLayer(componentId, layerIndex, time);
    const radius = contribution.magnitude() * scale;
    context.strokeStyle = 'rgba(217, 149, 31, 0.9)';
    context.lineWidth = 1;
    // 用原生 arc 画整圆（0..2π 必然闭合，无首尾缝隙）
    context.beginPath();
    context.arc(centerX + jointX, centerY - jointY, radius, 0, Math.PI * 2);
    context.stroke();
    const nextX = jointX + contribution.real * scale;
    const nextY = jointY + contribution.imaginary * scale;
    context.strokeStyle = 'rgba(31, 127, 201, 0.95)';
    context.beginPath();
    context.moveTo(centerX + jointX, centerY - jointY);
    context.lineTo(centerX + nextX, centerY - nextY);
    context.stroke();
    context.fillStyle = '#22303e';
    context.beginPath();
    context.arc(centerX + nextX, centerY - nextY, 3.5, 0, Math.PI * 2);
    context.fill();
    jointX = nextX;
    jointY = nextY;
  }
};

/* ---------------- Overlay（HTML 仪表盘） ---------------- */

export class Overlay {
  /** 符号标识（Symbol.for，只读） */
  public readonly Overlay: symbol = Symbol.for('Overlay');

  hooks: OverlayHooks | null = null;

  private graph: SignalGraph | null = null;
  private calendar: Calendar | null = null;
  private lastTimestamp: Timestamp | null = null;
  private visualTime = 0;
  private compassAccumulator = 0;

  // HUD DOM
  private cornerButtons!: HTMLElement;
  private chronoLine!: HTMLElement;
  private lunarLine!: HTMLElement;
  private ganzhiLine!: HTMLElement;
  private termLine!: HTMLElement;
  private stemsLine!: HTMLElement;
  private hintLine!: HTMLElement;
  private chainBackdrop!: HTMLElement;
  private chainGroup!: HTMLElement;
  private chainCanvases: HTMLCanvasElement[] = [];
  private chainLabels: HTMLElement[] = [];

  // 设置窗口
  private settingsDialog!: HTMLDialogElement;
  private resolutionInput!: HTMLInputElement;
  private antialiasSelect!: HTMLSelectElement;
  private qualitySelect!: HTMLSelectElement;
  private dayLengthSelect!: HTMLSelectElement;
  private speedInput!: HTMLInputElement;
  private timeOfDayInput!: HTMLInputElement;
  private latitudeInput!: HTMLInputElement;
  private longitudeInput!: HTMLInputElement;
  private volumeInput!: HTMLInputElement;
  private melodyCheck!: HTMLInputElement;
  private panelChecks = new Map<string, HTMLInputElement>();
  private settingsGanzhiLine!: HTMLElement;
  private pauseIcon!: HTMLElement;
  private panelOpen = { time: false, settings: false, compass: false };

  // 时间窗口
  private timeDialog!: HTMLDialogElement;
  private chronoInputs: HTMLInputElement[] = [];
  private lunarYearInput!: HTMLInputElement;
  private lunarMonthSelect!: HTMLSelectElement;
  private lunarLeapCheck!: HTMLInputElement;
  private lunarDaySelect!: HTMLSelectElement;
  private lunarHourSelect!: HTMLSelectElement;
  private ganzhiSelects: HTMLSelectElement[] = [];
  private chronoState = { year: 2025, month: 6, day: 21, hour: 12 };
  private lunarState = { year: 4722, month: 5, leap: false, day: 1, hourDisplay: 0 };
  private ganzhiState = { yearIndex: 26, monthIndex: 0, dayIndex: 4, hourDisplay: 0 };

  // 罗盘窗口
  private compassDialog!: HTMLDialogElement;
  private compassGanzhiLine!: HTMLElement;
  private compassScoreSpans: HTMLElement[] = [];
  private compassGrid!: HTMLElement;
  private compassCards: Array<{ componentId: string; card: HTMLElement; canvas: HTMLCanvasElement; label: HTMLElement }> = [];
  private compassMainCanvas!: HTMLCanvasElement;
  private compassDetailLabel!: HTMLElement;
  private compassEditor!: HTMLElement;
  private selectedComponentId = '';
  /** 是否已点击“点击进入”进入游戏（进入后才显示面板与其它 UI） */
  private entered = false;
  private calendarBar!: HTMLElement;

  constructor() {
    this.buildHud();
    this.buildSettingsDialog();
    this.buildTimeDialog();
    this.buildCompassDialog();
    // 点击“点击进入”（指针锁定 #view）之后才显示面板和其它 UI；
    // 进入游戏后移除左侧周转圆面板
    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === document.querySelector('#view');
      if (locked && !this.entered) {
        this.entered = true;
        this.cornerButtons.classList.remove('hidden');
        this.calendarBar.classList.remove('hidden');
        this.hintLine.classList.remove('hidden');
        this.chainBackdrop.remove();
        this.chainGroup.remove();
      }
    });
  }

  /* ---------------- HUD ---------------- */

  private buildHud(): void {
    const mount = document.querySelector<HTMLDivElement>('#app');
    if (!mount) return;

    this.cornerButtons = el('div', 'hidden', '');
    this.cornerButtons.id = 'corner-buttons';
    this.makeCornerButton('settings', () => this.toggleSettingsPanel());
    this.makeCornerButton('explore', () => this.toggleCompassPanel());
    this.makeCornerButton('schedule', () => this.toggleTimePanel());
    mount.appendChild(this.cornerButtons);

    this.calendarBar = el('div', 'hidden', '');
    this.calendarBar.id = 'hud-calendar';
    this.chronoLine = el('div', 'hud-calendar-row', '–');
    this.lunarLine = el('div', 'hud-calendar-row', '–');
    this.ganzhiLine = el('div', 'hud-calendar-row hud-calendar-ganzhi', '–');
    this.termLine = el('div', 'hud-calendar-row hud-calendar-term', '–');
    this.stemsLine = el('div', 'hud-calendar-row', '–');
    this.calendarBar.append(this.chronoLine, this.lunarLine, this.ganzhiLine, this.termLine, this.stemsLine);
    mount.appendChild(this.calendarBar);

    this.hintLine = el('div', 'hidden', '');
    this.hintLine.id = 'hud';
    const hintTitle = el('div', 'hud-title', '周期数学');
    const hintSub = el('div', 'hud-sub', 'PERIODIC MATHEMATICS');
    const hintKeys = el('div', 'hud-keys', 'WASD 移动 · Shift 奔跑 · 空格 跳跃 · 鼠标 视角 · ` 设置 · C 罗盘 · T 时间');
    this.hintLine.append(hintTitle, hintSub, hintKeys);
    mount.appendChild(this.hintLine);

    // 周转圆分组（左上；进入游戏后移除）
    this.chainBackdrop = el('div', 'hidden', '');
    this.chainBackdrop.id = 'chain-backdrop';
    this.chainGroup = el('div', 'hidden', '');
    this.chainGroup.id = 'chain-group';
    mount.append(this.chainBackdrop, this.chainGroup);
  }

  private makeCornerButton(glyph: string, onClick: () => void): void {
    const button = el('button', 'icon-button');
    button.appendChild(iconSpan(glyph));
    button.addEventListener('click', onClick);
    this.cornerButtons.appendChild(button);
  }

  /* ---------------- 设置窗口 ---------------- */

  private buildSettingsDialog(): void {
    this.settingsDialog = document.createElement('dialog');
    this.settingsDialog.className = 'app-dialog';
    const panel = el('div', 'panel settings-panel');

    const head = el('div', 'panel-head');
    head.appendChild(el('span', 'panel-title', '设置'));
    const close = el('button', 'icon-btn');
    close.appendChild(iconSpan('close'));
    close.addEventListener('click', () => this.settingsDialog.close());
    head.appendChild(close);
    panel.appendChild(head);

    const rangeRow = (
      label: string,
      min: number,
      max: number,
      step: number,
      value: number,
      format: (value: number) => string,
      onInput: (value: number) => void,
    ): HTMLInputElement => {
      const row = el('label', 'row', label);
      const input = el('input') as HTMLInputElement;
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(value);
      const output = el('output', '', format(value));
      input.addEventListener('input', () => {
        const next = Number(input.value);
        output.textContent = format(next);
        onInput(next);
      });
      row.append(input, output);
      panel.appendChild(row);
      return input;
    };
    const selectRow = (
      label: string,
      options: Array<{ label: string; value: string }>,
      onInput: (value: string) => void,
    ): HTMLSelectElement => {
      const row = el('label', 'row', label);
      const select = el('select') as HTMLSelectElement;
      for (const option of options) {
        const optionEl = el('option', '', option.label);
        optionEl.value = option.value;
        select.appendChild(optionEl);
      }
      select.addEventListener('change', () => onInput(select.value));
      row.appendChild(select);
      panel.appendChild(row);
      return select;
    };
    const section = (title: string): HTMLElement => {
      const sectionEl = el('section');
      sectionEl.appendChild(el('h3', '', title));
      panel.appendChild(sectionEl);
      return sectionEl;
    };

    const display = section('显示');
    void display;
    this.resolutionInput = rangeRow('内部分辨率', 0, 1, 0.01, 1,
      (value) => `${Math.round(720 + (1440 - 720) * value)}p`,
      (value) => this.hooks?.onSettingChange('resolution', value));
    this.antialiasSelect = selectRow('抗锯齿', [
      { label: '无', value: 'none' },
      { label: 'MSAA', value: 'msaa' },
      { label: 'FXAA', value: 'fxaa' },
      { label: 'SMAA', value: 'smaa' },
    ], (value) => this.hooks?.onSettingChange('antialiasMode', value));
    this.qualitySelect = selectRow('画质档', [
      { label: '低', value: 'low' },
      { label: '中', value: 'medium' },
      { label: '高', value: 'high' },
    ], (value) => this.hooks?.onSettingChange('quality', value));
    const fullscreenRow = el('div', 'row', '全屏');
    const fullscreenButton = el('button', 'btn', '切换全屏');
    fullscreenButton.addEventListener('click', () => this.hooks?.onFullscreenToggle());
    fullscreenRow.appendChild(fullscreenButton);
    panel.appendChild(fullscreenRow);

    const timeSection = section('时间');
    void timeSection;
    this.dayLengthSelect = selectRow('昼夜时长', [
      { label: '4 分钟', value: '4' },
      { label: '12 分钟', value: '12' },
      { label: '24 分钟', value: '24' },
    ], (value) => this.hooks?.onSettingChange('dayLengthMinutes', Number(value)));
    this.speedInput = rangeRow('速度', 0, 8, 0.1, 1,
      (value) => `×${value.toFixed(1)}`,
      (value) => this.hooks?.onSettingChange('timeSpeed', value));
    this.timeOfDayInput = rangeRow('时刻', 0, 1, 0.001, 0.5,
      (value) => formatTimeOfDay(value),
      (value) => this.hooks?.onTimeOfDayChange(value));
    this.settingsGanzhiLine = el('div', 'ganzhi-line', '–');
    panel.appendChild(this.settingsGanzhiLine);
    const pauseRow = el('div', 'row', '暂停');
    const pauseButton = el('button', 'btn');
    this.pauseIcon = iconSpan('pause');
    pauseButton.appendChild(this.pauseIcon);
    pauseButton.addEventListener('click', () => this.hooks?.onPauseToggle());
    pauseRow.appendChild(pauseButton);
    panel.appendChild(pauseRow);

    const position = section('位置');
    void position;
    this.latitudeInput = rangeRow('纬度', -90, 90, 1, 30,
      (value) => `${value}°`,
      (value) => this.hooks?.onSettingChange('latitudeDegrees', value));
    this.longitudeInput = rangeRow('经度', -180, 180, 1, 0,
      (value) => `${value}°`,
      (value) => this.hooks?.onSettingChange('longitudeDegrees', value));

    const sound = section('声音');
    void sound;
    this.volumeInput = rangeRow('总音量', 0, 1, 0.05, 0.8,
      (value) => value.toFixed(2),
      (value) => this.hooks?.onSettingChange('masterVolume', value));
    const melodyRow = el('label', 'row', '周转圆旋律');
    this.melodyCheck = el('input') as HTMLInputElement;
    this.melodyCheck.type = 'checkbox';
    this.melodyCheck.checked = true;
    this.melodyCheck.addEventListener('change', () => {
      this.hooks?.onSettingChange('melodyEnabled', this.melodyCheck.checked);
    });
    melodyRow.appendChild(this.melodyCheck);
    panel.appendChild(melodyRow);

    const math = section('数学台');
    void math;
    const panelLabels: Array<[string, string]> = [
      ['epicycle', '周转圆动画'],
      ['spectrum', '傅里叶频谱'],
      ['spectrogram', '小波时频图'],
      ['mellin', '梅林尺度谱'],
      ['poles', '拉普拉斯极点图'],
    ];
    for (const [key, label] of panelLabels) {
      const row = el('label', 'row', label);
      const check = el('input') as HTMLInputElement;
      check.type = 'checkbox';
      check.checked = true;
      check.addEventListener('change', () => {
        this.hooks?.onSettingChange(`panels.${key}`, check.checked);
      });
      row.appendChild(check);
      panel.appendChild(row);
      this.panelChecks.set(key, check);
    }

    const footer = el('footer');
    const resetButton = el('button', 'btn', '重置全部设置');
    resetButton.addEventListener('click', () => this.hooks?.onSettingsReset());
    footer.appendChild(resetButton);
    panel.appendChild(footer);

    this.settingsDialog.appendChild(panel);
    this.settingsDialog.addEventListener('close', () => this.setSettingsPanelOpen(false));
    document.body.appendChild(this.settingsDialog);
  }

  /* ---------------- 时间窗口 ---------------- */

  private buildTimeDialog(): void {
    this.timeDialog = document.createElement('dialog');
    this.timeDialog.className = 'app-dialog';
    const panel = el('div', 'panel time-panel');

    const head = el('div', 'panel-head');
    head.appendChild(el('span', 'panel-title', '时间调节'));
    const close = el('button', 'icon-btn');
    close.appendChild(iconSpan('close'));
    close.addEventListener('click', () => this.timeDialog.close());
    head.appendChild(close);
    panel.appendChild(head);

    // chrono 历法
    const chronoGroup = el('fieldset', 'time-group');
    chronoGroup.appendChild(el('legend', '', 'chrono 历法'));
    const chronoRow = el('div', 'time-inputs');
    const chronoLabels = ['年', '月', '日', '时'];
    for (const label of chronoLabels) {
      const wrap = el('label', '', `${label} `);
      const input = el('input') as HTMLInputElement;
      input.type = 'number';
      input.value = '2025';
      input.addEventListener('change', () => this.readChronoState());
      wrap.appendChild(input);
      chronoRow.appendChild(wrap);
      this.chronoInputs.push(input);
    }
    const applyChrono = el('button', 'btn', '应用');
    applyChrono.addEventListener('click', () => this.applyChrono());
    chronoRow.appendChild(applyChrono);
    chronoGroup.appendChild(chronoRow);
    panel.appendChild(chronoGroup);

    // 农历历法
    const lunarGroup = el('fieldset', 'time-group');
    lunarGroup.appendChild(el('legend', '', '农历历法'));
    const lunarRow = el('div', 'time-inputs');
    const lunarYearWrap = el('label', '', '年 ');
    this.lunarYearInput = el('input') as HTMLInputElement;
    this.lunarYearInput.type = 'number';
    this.lunarYearInput.value = '4722';
    this.lunarYearInput.addEventListener('change', () => this.readLunarState());
    lunarYearWrap.appendChild(this.lunarYearInput);
    lunarRow.appendChild(lunarYearWrap);
    const lunarMonthWrap = el('label', '', '月 ');
    this.lunarMonthSelect = el('select') as HTMLSelectElement;
    for (const label of LUNAR_MONTH_LABELS) {
      const option = el('option', '', label);
      option.value = String(LUNAR_MONTH_LABELS.indexOf(label) + 1);
      this.lunarMonthSelect.appendChild(option);
    }
    this.lunarMonthSelect.addEventListener('change', () => this.readLunarState());
    lunarMonthWrap.appendChild(this.lunarMonthSelect);
    lunarRow.appendChild(lunarMonthWrap);
    const leapWrap = el('label', '', '闰月 ');
    this.lunarLeapCheck = el('input') as HTMLInputElement;
    this.lunarLeapCheck.type = 'checkbox';
    this.lunarLeapCheck.addEventListener('change', () => this.readLunarState());
    leapWrap.appendChild(this.lunarLeapCheck);
    lunarRow.appendChild(leapWrap);
    const lunarDayWrap = el('label', '', '日 ');
    this.lunarDaySelect = el('select') as HTMLSelectElement;
    for (const label of LUNAR_DAY_NAMES) {
      const option = el('option', '', label);
      option.value = String(LUNAR_DAY_NAMES.indexOf(label) + 1);
      this.lunarDaySelect.appendChild(option);
    }
    this.lunarDaySelect.addEventListener('change', () => this.readLunarState());
    lunarDayWrap.appendChild(this.lunarDaySelect);
    lunarRow.appendChild(lunarDayWrap);
    const lunarHourWrap = el('label', '', '时 ');
    this.lunarHourSelect = el('select') as HTMLSelectElement;
    for (const label of HOUR_BRANCH_LABELS) {
      const option = el('option', '', label);
      option.value = String(HOUR_BRANCH_LABELS.indexOf(label));
      this.lunarHourSelect.appendChild(option);
    }
    this.lunarHourSelect.addEventListener('change', () => this.readLunarState());
    lunarHourWrap.appendChild(this.lunarHourSelect);
    lunarRow.appendChild(lunarHourWrap);
    const applyLunar = el('button', 'btn', '应用');
    applyLunar.addEventListener('click', () => this.applyLunar());
    lunarRow.appendChild(applyLunar);
    lunarGroup.appendChild(lunarRow);
    panel.appendChild(lunarGroup);

    // 干支历法
    const ganzhiGroup = el('fieldset', 'time-group');
    ganzhiGroup.appendChild(el('legend', '', '干支历法'));
    const ganzhiRow = el('div', 'time-inputs');
    const ganzhiLabels = ['年柱', '月柱', '日柱', '时'];
    for (let index = 0; index < ganzhiLabels.length; index++) {
      const wrap = el('label', '', `${ganzhiLabels[index]} `);
      const select = el('select') as HTMLSelectElement;
      for (let value = 0; value < 60; value++) {
        const option = el('option', '', Trees.at(value).toLabel());
        option.value = String(value);
        select.appendChild(option);
      }
      if (index === 3) {
        select.innerHTML = '';
        for (let value = 0; value < 12; value++) {
          const option = el('option', '', HOUR_BRANCH_LABELS[value]);
          option.value = String(value);
          select.appendChild(option);
        }
      }
      select.addEventListener('change', () => this.readGanzhiState());
      wrap.appendChild(select);
      ganzhiRow.appendChild(wrap);
      this.ganzhiSelects.push(select);
    }
    const applyGanzhi = el('button', 'btn', '应用');
    applyGanzhi.addEventListener('click', () => this.applyGanzhi());
    ganzhiRow.appendChild(applyGanzhi);
    ganzhiGroup.appendChild(ganzhiRow);
    panel.appendChild(ganzhiGroup);

    this.timeDialog.appendChild(panel);
    this.timeDialog.addEventListener('close', () => this.setTimePanelOpen(false));
    document.body.appendChild(this.timeDialog);
  }

  /* ---------------- 罗盘窗口 ---------------- */

  private buildCompassDialog(): void {
    this.compassDialog = document.createElement('dialog');
    this.compassDialog.className = 'app-dialog';
    const panel = el('div', 'panel compass-panel');

    const head = el('div', 'panel-head');
    head.appendChild(el('span', 'panel-title', '罗盘 · 周转圆'));
    const close = el('button', 'icon-btn');
    close.appendChild(iconSpan('close'));
    close.addEventListener('click', () => this.compassDialog.close());
    head.appendChild(close);
    panel.appendChild(head);

    this.compassGanzhiLine = el('div', 'ganzhi-line', '–');
    panel.appendChild(this.compassGanzhiLine);

    const scores = el('div', 'compass-scores');
    scores.id = 'compass-scores';
    for (let stemIndex = 0; stemIndex < 10; stemIndex++) {
      const row = el('div', 'diag-row');
      const name = el('span', '', TrunkNames[stemIndex]);
      const similarity = el('span', 'diag-val', '–');
      const tendency = el('span', 'diag-val', '–');
      row.append(name, similarity, tendency);
      scores.appendChild(row);
      this.compassScoreSpans.push(similarity, tendency);
    }
    panel.appendChild(scores);

    this.compassGrid = el('div', '');
    this.compassGrid.id = 'compass-grid';
    panel.appendChild(this.compassGrid);

    const detail = el('div', '');
    detail.id = 'compass-detail';
    this.compassMainCanvas = el('canvas') as HTMLCanvasElement;
    this.compassMainCanvas.id = 'compass-main';
    this.compassMainCanvas.width = 800;
    this.compassMainCanvas.height = 420;
    this.compassDetailLabel = el('div', 'compass-score-legend', '–');
    detail.append(this.compassMainCanvas, this.compassDetailLabel);
    panel.appendChild(detail);

    this.compassEditor = el('div', '');
    this.compassEditor.className = 'compass-editor';
    panel.appendChild(this.compassEditor);

    this.compassDialog.appendChild(panel);
    this.compassDialog.addEventListener('close', () => this.setCompassPanelOpen(false));
    document.body.appendChild(this.compassDialog);
  }

  /* ---------------- 与 main.ts 对接 ---------------- */

  setGraph(graph: SignalGraph): void {
    this.graph = graph;
    this.rebuildHudChains();
    this.rebuildCompassCards();
    this.rebuildCompassEditor();
  }

  setCalendar(calendar: Calendar): void {
    this.calendar = calendar;
  }

  toggleTimePanel(): void {
    // 任一窗口打开期间屏蔽其它按键：仅 ESC 与右上角关闭按钮有效
    if (!this.entered || this.panelOpen.settings || this.panelOpen.compass) return;
    this.setTimePanelOpen(!this.panelOpen.time);
  }

  toggleSettingsPanel(): void {
    if (!this.entered || this.panelOpen.time || this.panelOpen.compass) return;
    this.setSettingsPanelOpen(!this.panelOpen.settings);
  }

  toggleCompassPanel(): void {
    if (!this.entered || this.panelOpen.settings || this.panelOpen.time) return;
    this.setCompassPanelOpen(!this.panelOpen.compass);
  }

  syncSettings(snapshot: SettingsSnapshot): void {
    setRange(this.resolutionInput, snapshot.resolution);
    setSelect(this.antialiasSelect, snapshot.antialiasMode);
    setSelect(this.qualitySelect, snapshot.quality);
    setSelect(this.dayLengthSelect, snapshot.dayLengthMinutes);
    setRange(this.speedInput, snapshot.timeSpeed);
    setRange(this.timeOfDayInput, snapshot.timeOfDay);
    setRange(this.latitudeInput, snapshot.latitudeDegrees);
    setRange(this.longitudeInput, snapshot.longitudeDegrees);
    setRange(this.volumeInput, snapshot.masterVolume);
    setCheck(this.melodyCheck, snapshot.melodyEnabled);
    for (const [key, input] of this.panelChecks) {
      const checked = snapshot.panels[key];
      if (checked !== (void 0)) setCheck(input, checked);
    }
    this.settingsGanzhiLine.textContent = snapshot.ganzhiText;
    this.pauseIcon.textContent = snapshot.paused ? 'play_arrow' : 'pause';
    if (this.settingsDialog.open) {
      this.resolutionInput.nextElementSibling!.textContent =
        `${Math.round(720 + (1440 - 720) * snapshot.resolution)}p`;
      this.speedInput.nextElementSibling!.textContent = `×${snapshot.timeSpeed.toFixed(1)}`;
      this.timeOfDayInput.nextElementSibling!.textContent = formatTimeOfDay(snapshot.timeOfDay);
      this.latitudeInput.nextElementSibling!.textContent = `${snapshot.latitudeDegrees}°`;
      this.longitudeInput.nextElementSibling!.textContent = `${snapshot.longitudeDegrees}°`;
      this.volumeInput.nextElementSibling!.textContent = snapshot.masterVolume.toFixed(2);
    }
  }

  resize(_width: number, _height: number): void {
    // HTML/CSS 自适应，无需处理
  }

  update(deltaTime: number, update: OverlayUpdate): void {
    this.visualTime += deltaTime * REFERENCE_TIME_SPEED;
    this.lastTimestamp = update.timestamp;
    this.chronoLine.textContent = update.chronoText;
    this.lunarLine.textContent = update.lunarText;
    this.ganzhiLine.textContent = update.ganzhiText;
    this.termLine.textContent = update.termText;
    this.stemsLine.textContent = update.stemsText;
    if (this.graph) {
      // 左侧周转圆面板进入游戏后已移除：不再绘制
      if (this.entered && this.chainGroup.isConnected) {
        for (let index = 0; index < this.chainCanvases.length; index++) {
          const componentId = this.graph.componentIds()[index];
          if (componentId) drawChain(this.chainCanvases[index], this.graph, componentId, this.visualTime);
        }
      }
      if (this.panelOpen.compass) {
        this.compassAccumulator += deltaTime;
        for (const card of this.compassCards) {
          drawChain(card.canvas, this.graph, card.componentId, this.visualTime);
        }
        if (this.selectedComponentId) {
          drawChain(this.compassMainCanvas, this.graph, this.selectedComponentId, this.visualTime, 800 / 420);
        }
        if (this.compassAccumulator >= 0.25) {
          this.compassAccumulator = 0;
          this.refreshCompassTexts();
        }
      }
    }
  }

  render(): void {
    // HTML 渲染交给浏览器
  }

  /* ---------------- 窗口开合 ---------------- */

  private setTimePanelOpen(open: boolean): void {
    if (open === this.panelOpen.time) return;
    this.panelOpen.time = open;
    if (open) {
      this.setSettingsPanelOpen(false);
      this.setCompassPanelOpen(false);
      this.syncFromCalendar();
      this.timeDialog.showModal();
    }
    this.hooks?.onPanelToggle('time', open);
  }

  private setSettingsPanelOpen(open: boolean): void {
    if (open === this.panelOpen.settings) return;
    this.panelOpen.settings = open;
    if (open) {
      this.setTimePanelOpen(false);
      this.setCompassPanelOpen(false);
      this.settingsDialog.showModal();
    }
    this.hooks?.onPanelToggle('settings', open);
  }

  private setCompassPanelOpen(open: boolean): void {
    if (open === this.panelOpen.compass) return;
    this.panelOpen.compass = open;
    if (open) {
      this.setTimePanelOpen(false);
      this.setSettingsPanelOpen(false);
      this.compassAccumulator = 1;
      this.compassDialog.showModal();
    }
    this.hooks?.onPanelToggle('compass', open);
  }

  /* ---------------- 时间窗口逻辑 ---------------- */

  private readChronoState(): void {
    this.chronoState = {
      year: Number(this.chronoInputs[0].value),
      month: Number(this.chronoInputs[1].value),
      day: Number(this.chronoInputs[2].value),
      hour: Number(this.chronoInputs[3].value),
    };
  }

  private readLunarState(): void {
    this.lunarState = {
      year: Number(this.lunarYearInput.value),
      month: Number(this.lunarMonthSelect.value),
      leap: this.lunarLeapCheck.checked,
      day: Number(this.lunarDaySelect.value),
      hourDisplay: Number(this.lunarHourSelect.value),
    };
  }

  private readGanzhiState(): void {
    this.ganzhiState = {
      yearIndex: Number(this.ganzhiSelects[0].value),
      monthIndex: Number(this.ganzhiSelects[1].value),
      dayIndex: Number(this.ganzhiSelects[2].value),
      hourDisplay: Number(this.ganzhiSelects[3].value),
    };
  }

  private syncFromCalendar(): void {
    if (!this.calendar || !this.lastTimestamp) return;
    const chrono = this.calendar.chronoDate(this.lastTimestamp);
    this.chronoState = { year: chrono.year, month: chrono.month, day: chrono.day, hour: chrono.hour };
    this.chronoInputs[0].value = String(chrono.year);
    this.chronoInputs[1].value = String(chrono.month);
    this.chronoInputs[2].value = String(chrono.day);
    this.chronoInputs[3].value = String(chrono.hour);
    const lunar = this.calendar.lunarDate(this.lastTimestamp);
    const monthInfo = this.calendar.lunarMonth(this.lastTimestamp);
    const hourLabel = lunar.hourName.slice(0, -1);
    let branchIndex = 0;
    for (let index = 0; index < 12; index++) {
      if (Branches.at(index).toLabel() === hourLabel) {
        branchIndex = index;
        break;
      }
    }
    this.lunarState = {
      year: lunar.yearNumber,
      month: monthInfo.number,
      leap: monthInfo.isLeap,
      day: lunar.dayNumber,
      hourDisplay: (branchIndex + 2) % 12,
    };
    this.lunarYearInput.value = String(lunar.yearNumber);
    this.lunarMonthSelect.value = String(monthInfo.number);
    this.lunarLeapCheck.checked = monthInfo.isLeap;
    this.lunarDaySelect.value = String(lunar.dayNumber);
    this.lunarHourSelect.value = String((branchIndex + 2) % 12);
    const pillars = this.calendar.pillarIndices(this.lastTimestamp);
    this.ganzhiState = {
      yearIndex: pillars[0],
      monthIndex: pillars[1],
      dayIndex: pillars[2],
      hourDisplay: ((pillars[3] % 12) + 2) % 12,
    };
    this.ganzhiSelects[0].value = String(pillars[0]);
    this.ganzhiSelects[1].value = String(pillars[1]);
    this.ganzhiSelects[2].value = String(pillars[2]);
    this.ganzhiSelects[3].value = String(((pillars[3] % 12) + 2) % 12);
  }

  private applyChrono(): void {
    if (!this.calendar) return;
    this.readChronoState();
    const state = this.chronoState;
    this.hooks?.onSetTimestamp(this.calendar.chronoTimestamp(state.year, state.month, state.day, state.hour, 0));
  }

  private applyLunar(): void {
    if (!this.calendar) return;
    this.readLunarState();
    const state = this.lunarState;
    const timestamp = this.calendar.lunarTimestamp(
      state.year,
      state.month,
      state.leap,
      state.day,
      (state.hourDisplay + 10) % 12,
    );
    if (timestamp) this.hooks?.onSetTimestamp(timestamp);
  }

  private applyGanzhi(): void {
    if (!this.calendar || !this.lastTimestamp) return;
    this.readGanzhiState();
    const state = this.ganzhiState;
    const timestamp = this.calendar.ganzhiTimestamp(
      state.yearIndex,
      state.monthIndex,
      state.dayIndex,
      (state.hourDisplay + 10) % 12,
      this.lastTimestamp.totalNanoseconds(),
    );
    if (timestamp) this.hooks?.onSetTimestamp(timestamp);
  }

  /* ---------------- 罗盘逻辑 ---------------- */

  private rebuildHudChains(): void {
    this.chainCanvases = [];
    this.chainLabels = [];
    this.chainGroup.innerHTML = '';
    if (!this.graph) return;
    const celestialIds = this.graph.componentIds().slice(0, 10);
    celestialIds.forEach((componentId) => {
      const box = el('div', 'chain-box');
      const canvas = el('canvas') as HTMLCanvasElement;
      canvas.width = CHAIN_BOX_WIDTH;
      canvas.height = CHAIN_BOX_HEIGHT;
      const label = el('span', '', this.graph!.getLabel(componentId));
      box.append(canvas, label);
      this.chainGroup.appendChild(box);
      this.chainCanvases.push(canvas);
      this.chainLabels.push(label);
    });
  }

  private rebuildCompassCards(): void {
    this.compassGrid.innerHTML = '';
    this.compassCards = [];
    if (!this.graph) return;
    for (const componentId of this.graph.componentIds()) {
      const card = el('div', 'compass-card');
      const canvas = el('canvas') as HTMLCanvasElement;
      canvas.width = CHAIN_BOX_WIDTH;
      canvas.height = CHAIN_BOX_HEIGHT;
      const label = el('span', '', this.graph.getLabel(componentId));
      card.append(canvas, label);
      card.addEventListener('click', () => this.selectComponent(componentId));
      this.compassGrid.appendChild(card);
      this.compassCards.push({ componentId, card, canvas, label });
    }
    if (!this.selectedComponentId && this.compassCards.length > 0) {
      this.selectedComponentId = this.compassCards[0].componentId;
    }
    this.refreshCardSelection();
    this.rebuildCompassEditor();
  }

  private selectComponent(componentId: string): void {
    this.selectedComponentId = componentId;
    this.refreshCardSelection();
    this.rebuildCompassEditor();
  }

  private refreshCardSelection(): void {
    for (const card of this.compassCards) {
      card.card.classList.toggle('selected', card.componentId === this.selectedComponentId);
    }
    if (this.graph && this.selectedComponentId) {
      this.compassDetailLabel.textContent = `${this.graph.getLabel(this.selectedComponentId)} · 一整天笔尖轨迹`;
    }
  }

  private rebuildCompassEditor(): void {
    this.compassEditor.innerHTML = '';
    if (!this.graph || !this.selectedComponentId) return;
    const title = el('div', 'editor-title', `${this.graph.getLabel(this.selectedComponentId)} · 周转圆分量`);
    this.compassEditor.appendChild(title);
    const count = this.graph.componentLayerCount(this.selectedComponentId);
    for (let index = 0; index < count; index++) {
      const layer = this.graph.componentLayer(this.selectedComponentId, index);
      if (!layer) continue;
      const row = el('div', 'editor-row');
      row.appendChild(el('span', 'layer-label', `层 ${index + 1}`));
      row.append(
        this.makeEditorField('频率', 0, 12, 0.5, layer.frequency, (value) => value.toFixed(1),
          (value) => this.editLayer(index, value, layer.amplitude, layer.phase)),
        this.makeEditorField('振幅', 0, 1.5, 0.01, layer.amplitude, (value) => value.toFixed(2),
          (value) => this.editLayer(index, layer.frequency, value, layer.phase)),
        this.makeEditorField('相位', 0, 6.283, 0.01, layer.phase, (value) => value.toFixed(2),
          (value) => this.editLayer(index, layer.frequency, layer.amplitude, value)),
      );
      const deleteButton = el('button', 'btn danger', '删除');
      deleteButton.addEventListener('click', () => this.deleteLayer(index));
      row.appendChild(deleteButton);
      this.compassEditor.appendChild(row);
    }
    const actions = el('div', 'compass-actions');
    const addButton = el('button', 'btn', '添加分量');
    addButton.addEventListener('click', () => this.addLayer());
    const resetButton = el('button', 'btn', '重置分量');
    resetButton.addEventListener('click', () => this.resetComponent());
    actions.append(addButton, resetButton);
    this.compassEditor.appendChild(actions);
  }

  private makeEditorField(
    label: string,
    min: number,
    max: number,
    step: number,
    value: number,
    format: (value: number) => string,
    onChange: (value: number) => void,
  ): HTMLElement {
    const field = el('label', 'editor-field', label);
    const input = el('input') as HTMLInputElement;
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    const output = el('output', '', format(value));
    input.addEventListener('input', () => {
      const next = Number(input.value);
      output.textContent = format(next);
      onChange(next);
    });
    field.append(input, output);
    return field;
  }

  private editLayer(index: number, frequency: number, amplitude: number, phase: number): void {
    if (!this.graph || !this.selectedComponentId) return;
    this.graph.setEpicycle(this.selectedComponentId, index, new Epicycle(frequency, amplitude, phase));
    this.hooks?.onCompassGraphEdit();
  }

  private deleteLayer(index: number): void {
    if (!this.graph || !this.selectedComponentId) return;
    this.graph.removeEpicycle(this.selectedComponentId, index);
    this.hooks?.onCompassGraphEdit();
    this.rebuildCompassEditor();
  }

  private addLayer(): void {
    if (!this.graph || !this.selectedComponentId) return;
    this.graph.addEpicycle(this.selectedComponentId, new Epicycle(1, 0.1, 0));
    this.hooks?.onCompassGraphEdit();
    this.rebuildCompassEditor();
  }

  private resetComponent(): void {
    if (!this.graph || !this.selectedComponentId) return;
    this.graph.resetComponent(this.selectedComponentId);
    this.hooks?.onCompassGraphEdit();
    this.rebuildCompassEditor();
  }

  private refreshCompassTexts(): void {
    if (!this.calendar || !this.lastTimestamp) return;
    const ganzhi = this.calendar.ganzhi(this.lastTimestamp);
    this.compassGanzhiLine.textContent =
      `${ganzhi.year}年 ${ganzhi.month}月 ${ganzhi.day}日 ${ganzhi.hour}时 ｜ ${ganzhi.termName} ｜ ${ganzhi.lunarMonthName}`;
    const scores = this.calendar.stemScores(this.lastTimestamp);
    for (let stemIndex = 0; stemIndex < 10; stemIndex++) {
      this.compassScoreSpans[stemIndex * 2].textContent = this.formatComplex(scores.similarity[stemIndex]);
      this.compassScoreSpans[stemIndex * 2 + 1].textContent = this.formatComplex(scores.tendency[stemIndex]);
    }
  }

  private formatComplex(value: { real: number; imaginary: number }): string {
    const imaginaryText = `${value.imaginary >= 0 ? '+' : ''}${value.imaginary.toFixed(2)}i`;
    return `${value.real.toFixed(2)}${imaginaryText}`;
  }
}
