/**
 * 周期数学 · 全屏仪表盘（render/overlay.ts）—— 全部 UI 由 MaterialUI 组件系统绘制。
 *
 * 结构：根 FrameLayout（attachHost 接管 #ui-view 画布）：
 *   - HUD：左上角三个图标按钮（设置/罗盘/时间）、顶部时间栏（chrono/农历/干支/节气 +
 *     十天干概率）、左上天体公转周转圆分组动画、底部操作提示。
 *   - 页面：设置（滑杆 SeekView/下拉 Select/复选/按钮）、时间调节（三历法编辑器）、
 *     罗盘（全屏卡片 + 详情 + 周转圆分量编辑器）。
 * 冻结语义：任一页面打开时隐藏 HUD 并通知 main.ts 暂停计算与渲染（hooks.onPanelToggle）。
 * 层级冲突由组件系统队列语义处理（FrameLayout 后添加覆盖先添加、弹层门户挂根队尾）。
 */
import * as THREE from 'three';
import {
  FrameLayout,
  ConstraintLayout,
  LinearLayout,
  BackgroundView,
  TextView,
  ButtonView,
  SeekView,
  Select,
  DropdownView,
  MaterialColors,
  View,
} from './component.ts';
import type { HostContext, TextBackend, IconFactory } from './component.ts';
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
  /** 时间调节面板应用（三种历法反解出的绝对时间） */
  onSetTimestamp: (timestamp: Timestamp) => void;
  /** 页面开合（冻结世界与指针锁定衔接） */
  onPanelToggle: (kind: 'time' | 'settings' | 'compass', open: boolean) => void;
  /** 设置项变更（key 与 settings 数据字段同名） */
  onSettingChange: (key: string, value: number | string | boolean) => void;
  onSettingsReset: () => void;
  onFullscreenToggle: () => void;
  onPauseToggle: () => void;
  onTimeOfDayChange: (phase: number) => void;
  /** 罗盘编辑器修改了信号图 → 持久化 */
  onCompassGraphEdit: () => void;
}

/** 参考时钟速度（天/秒）：2 天/秒——月球链 14 秒一周、太阳年 3 分钟一周，全链可见运动 */
const REFERENCE_TIME_SPEED = 2;
const TRACE_POINT_COUNT = 129;
const CIRCLE_POINT_COUNT = 64;
const CHAIN_COLUMN_COUNT = 2;
const CHAIN_BOX_WIDTH = 158;
const CHAIN_BOX_HEIGHT = 92;
const BUTTON_SIZE = 44;

const LUNAR_MONTH_LABELS = [
  '正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月',
];
const HOUR_BRANCH_LABELS = ['子时', '丑时', '寅时', '卯时', '辰时', '巳时', '午时', '未时', '申时', '酉时', '戌时', '亥时'];

/* ================= 周转圆链绘制（组件化 ChainView） ================= */

class ChainView extends View {
  componentId: string;
  private trace: THREE.Line;
  private circles: THREE.Line[] = [];
  private circlePositions: Float32Array[] = [];
  private arms: THREE.Line[] = [];
  private armPositions: Float32Array[] = [];
  private joints: THREE.Points;
  private jointPositions: Float32Array;
  private scale = 1;

  constructor(componentId: string, graph: SignalGraph, boxWidth: number, boxHeight: number) {
    super();
    this.componentId = componentId;
    let extent = 0;
    const layerCount = graph.componentLayerCount(componentId);
    for (let index = 0; index < layerCount; index++) {
      const layer = graph.componentLayer(componentId, index);
      if (layer) extent += Math.abs(layer.amplitude);
    }
    this.scale = (Math.min(boxWidth, boxHeight) * 0.42) / Math.max(extent, 1);

    const tracePositions = new Float32Array(TRACE_POINT_COUNT * 3);
    for (let index = 0; index < TRACE_POINT_COUNT; index++) {
      const point = graph.evaluate(componentId, index / (TRACE_POINT_COUNT - 1));
      tracePositions[index * 3] = point.real * this.scale;
      tracePositions[index * 3 + 1] = point.imaginary * this.scale;
      tracePositions[index * 3 + 2] = 0;
    }
    const traceGeometry = new THREE.BufferGeometry();
    traceGeometry.setAttribute('position', new THREE.BufferAttribute(tracePositions, 3));
    this.trace = new THREE.Line(
      traceGeometry,
      new THREE.LineBasicMaterial({ color: 0x1f7fc9, transparent: true, opacity: 0.5, depthTest: false, depthWrite: false }),
    );
    this.node.add(this.trace);

    for (let index = 0; index < layerCount; index++) {
      const circlePositionsLayer = new Float32Array(CIRCLE_POINT_COUNT * 3);
      const circleGeometry = new THREE.BufferGeometry();
      circleGeometry.setAttribute('position', new THREE.BufferAttribute(circlePositionsLayer, 3));
      const circle = new THREE.Line(
        circleGeometry,
        new THREE.LineBasicMaterial({ color: 0xd9951f, transparent: true, opacity: 0.9, depthTest: false, depthWrite: false }),
      );
      this.circles.push(circle);
      this.circlePositions.push(circlePositionsLayer);
      this.node.add(circle);
      const armPositionsLayer = new Float32Array(6);
      const armGeometry = new THREE.BufferGeometry();
      armGeometry.setAttribute('position', new THREE.BufferAttribute(armPositionsLayer, 3));
      const arm = new THREE.Line(
        armGeometry,
        new THREE.LineBasicMaterial({ color: 0x1f7fc9, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false }),
      );
      this.arms.push(arm);
      this.armPositions.push(armPositionsLayer);
      this.node.add(arm);
    }
    const jointPositions = new Float32Array(layerCount * 3);
    const jointGeometry = new THREE.BufferGeometry();
    jointGeometry.setAttribute('position', new THREE.BufferAttribute(jointPositions, 3));
    this.joints = new THREE.Points(
      jointGeometry,
      new THREE.PointsMaterial({ color: 0x22303e, size: 3.5, sizeAttenuation: false, depthTest: false, depthWrite: false }),
    );
    this.jointPositions = jointPositions;
    this.node.add(this.joints);
  }

  updateChain(graph: SignalGraph, visualTime: number): void {
    let jointX = 0;
    let jointY = 0;
    const layerCount = this.circlePositions.length;
    for (let layerIndex = 0; layerIndex < layerCount; layerIndex++) {
      const contribution = graph.evaluateLayer(this.componentId, layerIndex, visualTime);
      const radius = contribution.magnitude() * this.scale;
      const circlePositions = this.circlePositions[layerIndex];
      for (let pointIndex = 0; pointIndex < CIRCLE_POINT_COUNT; pointIndex++) {
        const angle = (pointIndex / CIRCLE_POINT_COUNT) * Math.PI * 2;
        circlePositions[pointIndex * 3] = jointX + Math.cos(angle) * radius;
        circlePositions[pointIndex * 3 + 1] = jointY + Math.sin(angle) * radius;
        circlePositions[pointIndex * 3 + 2] = 0;
      }
      (this.circles[layerIndex].geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      const nextX = jointX + contribution.real * this.scale;
      const nextY = jointY + contribution.imaginary * this.scale;
      const armPositions = this.armPositions[layerIndex];
      armPositions[0] = jointX;
      armPositions[1] = jointY;
      armPositions[2] = 0;
      armPositions[3] = nextX;
      armPositions[4] = nextY;
      armPositions[5] = 0;
      (this.arms[layerIndex].geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      this.jointPositions[layerIndex * 3] = nextX;
      this.jointPositions[layerIndex * 3 + 1] = nextY;
      this.jointPositions[layerIndex * 3 + 2] = 0;
      jointX = nextX;
      jointY = nextY;
    }
    (this.joints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }

  layerCount(): number {
    return this.circlePositions.length;
  }

  override dispose(): void {
    this.trace.geometry.dispose();
    (this.trace.material as THREE.Material).dispose();
    for (const circle of this.circles) {
      circle.geometry.dispose();
      (circle.material as THREE.Material).dispose();
    }
    for (const arm of this.arms) {
      arm.geometry.dispose();
      (arm.material as THREE.Material).dispose();
    }
    this.joints.geometry.dispose();
    (this.joints.material as THREE.Material).dispose();
    super.dispose();
  }
}

/* ================= 复选行（组件化小部件） ================= */

class CheckRow extends FrameLayout {
  readonly label: TextView;
  private box: ButtonView;
  private checkedFlag = false;

  onChange: ((checked: boolean) => void) | null = null;

  constructor(text: string) {
    super();
    this.box = new ButtonView({
      text: '',
      foreground: MaterialColors.primaryStrong,
      background: MaterialColors.panel,
      radius: 3,
    }).setSize(18, 18);
    this.label = new TextView(text, 13, MaterialColors.textSoft);
  }

  isChecked(): boolean {
    return this.checkedFlag;
  }

  setChecked(checked: boolean): void {
    this.checkedFlag = checked;
    this.box.setText(checked ? '✓' : '');
  }

  protected override build(host: HostContext): void {
    this.box.onClick(() => {
      this.setChecked(!this.checkedFlag);
      this.onChange?.(this.checkedFlag);
    });
    this.addView(this.box);
    this.label.setSize(Math.max(this.width - 24, 0), 14);
    this.label.setPosition(24, 2);
    this.addView(this.label);
    super.build(host);
  }

  protected override layoutChildren(): void {
    super.layoutChildren();
    this.box.setPosition(0, (this.height - 18) / 2);
    this.label.setSize(Math.max(this.width - 24, 0), 14);
    this.label.setPosition(24, (this.height - 14) / 2);
  }
}

/* ================= 时间面板字段行 ================= */

class FieldRow extends LinearLayout {
  readonly valueText: TextView;
  private labelText: TextView;
  private onMinus: () => void;
  private onPlus: () => void;

  constructor(label: string, value: string, onMinus: () => void, onPlus: () => void) {
    super();
    this.setOrientation('horizontal');
    this.setGap(6);
    this.labelText = new TextView(label, 13, MaterialColors.textSoft);
    this.valueText = new TextView(value, 14, MaterialColors.text);
    this.onMinus = onMinus;
    this.onPlus = onPlus;
  }

  protected override build(host: HostContext): void {
    this.labelText.setSize(34, 18);
    this.addView(this.labelText);
    this.valueText.setSize(64, 18);
    this.addView(this.valueText);
    const minus = new ButtonView({ icon: 'remove', foreground: MaterialColors.primaryStrong, background: MaterialColors.panel }).setSize(26, 26);
    minus.onClick(this.onMinus);
    this.addView(minus);
    const plus = new ButtonView({ icon: 'add', foreground: MaterialColors.primaryStrong, background: MaterialColors.panel }).setSize(26, 26);
    plus.onClick(this.onPlus);
    this.addView(plus);
    super.build(host);
  }
}

/* ================= Overlay（组件化仪表盘） ================= */

export class Overlay {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Overlay: symbol = Symbol.for('Overlay');
  readonly rootView: FrameLayout;

  hooks: OverlayHooks | null = null;

  private graph: SignalGraph | null = null;
  private calendar: Calendar | null = null;
  private lastTimestamp: Timestamp | null = null;
  private visualTime = 0;
  private compassAccumulator = 0;

  // HUD
  private cornerButtons: FrameLayout;
  private timeBar: FrameLayout;
  private chronoLine: TextView;
  private lunarLine: TextView;
  private ganzhiLine: TextView;
  private termLine: TextView;
  private stemsLine: TextView;
  private hintLine: TextView;
  private chainBackdrop: BackgroundView;
  private chainGroup: FrameLayout;
  private chains: Array<{ view: ChainView; label: TextView }> = [];

  // 时间调节面板
  private timePanel!: FrameLayout;
  private timePanelOpenFlag = false;
  private chronoRows: FieldRow[] = [];
  private lunarRows: FieldRow[] = [];
  private ganzhiRows: FieldRow[] = [];
  private lunarLeapText!: TextView;
  private chronoState = { year: 2025, month: 6, day: 21, hour: 12 };
  private lunarState = { year: 4722, month: 5, leap: false, day: 1, hourDisplay: 0 };
  private ganzhiState = { yearIndex: 26, monthIndex: 0, dayIndex: 4, hourDisplay: 0 };

  // 设置面板
  private settingsPanel!: FrameLayout;
  private settingsPanelOpenFlag = false;
  private settingsGanzhiText!: TextView;
  private pauseButton!: ButtonView;
  private settingsSliders: SeekView[] = [];
  private settingsDropdowns: DropdownView[] = [];
  private settingsCheckRows: CheckRow[] = [];
  private snapshot: SettingsSnapshot | null = null;

  // 罗盘面板
  private compassPanel!: FrameLayout;
  private compassPanelOpenFlag = false;
  private compassGanzhiText!: TextView;
  private compassScoreTexts: TextView[] = [];
  private compassCardsGroup!: FrameLayout;
  private compassCards: Array<{ componentId: string; card: FrameLayout; chain: ChainView; backdrop: BackgroundView }> = [];
  private compassDetailGroup!: FrameLayout;
  private compassDetailChain: ChainView | null = null;
  private compassEditorGroup!: FrameLayout;
  private selectedComponentId = '';

  constructor(
    canvas: HTMLCanvasElement | null = null,
    options: { texts?: TextBackend; iconFactory?: IconFactory } = {},
  ) {
    const width = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const height = typeof window !== 'undefined' ? window.innerHeight : 720;
    const targetCanvas: HTMLCanvasElement | undefined = canvas
      ?? (typeof document !== 'undefined' ? document.querySelector<HTMLCanvasElement>('#ui-view') ?? (void 0) : (void 0));
    this.rootView = new FrameLayout().setSize(width, height);
    this.rootView.attachHost({
      canvas: targetCanvas,
      width,
      height,
      ignoreWhenPointerLocked: true,
      texts: options.texts,
      iconFactory: options.iconFactory,
    });

    // 左上角三个图标按钮
    this.cornerButtons = new FrameLayout().setSize(BUTTON_SIZE * 3 + 16, BUTTON_SIZE).setPosition(16, 16);
    this.rootView.addView(this.cornerButtons);
    this.makeCornerButton('settings', 0, () => this.toggleSettingsPanel());
    this.makeCornerButton('explore', 1, () => this.toggleCompassPanel());
    this.makeCornerButton('schedule', 2, () => this.toggleTimePanel());

    // 顶部时间栏
    this.timeBar = new FrameLayout().setSize(470, 132).setPosition(width / 2 - 235, 8);
    this.rootView.addView(this.timeBar);
    const timeBarBackdrop = new BackgroundView({
      color: MaterialColors.panel,
      radius: 12,
      borderWidth: 1,
      borderColor: MaterialColors.borderSolid,
    });
    this.timeBar.addView(timeBarBackdrop);
    this.timeBar.matchParent(timeBarBackdrop);
    this.chronoLine = new TextView('–', 15, MaterialColors.text, 'center').setSize(440, 16).setPosition(15, 8);
    this.lunarLine = new TextView('–', 13, MaterialColors.textSoft, 'center').setSize(440, 14).setPosition(15, 26);
    this.ganzhiLine = new TextView('–', 15, MaterialColors.text, 'center').setSize(440, 16).setPosition(15, 44);
    this.termLine = new TextView('–', 13, MaterialColors.textSoft, 'center').setSize(440, 14).setPosition(15, 62);
    this.stemsLine = new TextView('–', 11, MaterialColors.textSoft, 'center').setSize(440, 12).setPosition(15, 80);
    this.timeBar.addView(this.chronoLine);
    this.timeBar.addView(this.lunarLine);
    this.timeBar.addView(this.ganzhiLine);
    this.timeBar.addView(this.termLine);
    this.timeBar.addView(this.stemsLine);

    this.hintLine = new TextView(
      'WASD 移动 · Shift 奔跑 · 空格 跳跃 · 鼠标 视角 · ` 设置 · C 罗盘 · T 时间',
      11,
      MaterialColors.textSoft,
      'center',
    ).setSize(720, 14).setPosition(width / 2 - 360, 18);
    this.rootView.addView(this.hintLine);

    // 周转圆分组
    this.chainBackdrop = new BackgroundView({
      color: MaterialColors.panel,
      radius: 12,
      borderWidth: 1,
      borderColor: MaterialColors.borderSolid,
    }).setSize(340, 512).setPosition(14, 120);
    this.rootView.addView(this.chainBackdrop);
    this.chainGroup = new FrameLayout().setSize(340, 512).setPosition(14, 120);
    this.rootView.addView(this.chainGroup);

    // 三个页面
    this.buildTimePanel(width, height);
    this.buildSettingsPanel(width, height);
    this.buildCompassPanel(width, height);
  }

  private makeCornerButton(glyph: string, index: number, onClick: () => void): void {
    const button = new ButtonView({
      icon: glyph,
      foreground: MaterialColors.primaryStrong,
      background: MaterialColors.panel,
      radius: BUTTON_SIZE / 2,
      borderColor: MaterialColors.borderSolid,
    }).setSize(BUTTON_SIZE, BUTTON_SIZE).setPosition(index * (BUTTON_SIZE + 8), 0);
    button.onClick(onClick);
    this.cornerButtons.addView(button);
  }

  /* ---------- 与 main.ts 对接 ---------- */

  setGraph(graph: SignalGraph): void {
    this.graph = graph;
    this.rebuildHudChains();
    this.rebuildCompassCards();
    this.rebuildCompassEditor();
  }

  setCalendar(calendar: Calendar): void {
    this.calendar = calendar;
  }

  /** 调试/测试访问：设置面板滑杆（与 snapshot 字段顺序一致） */
  get sliders(): SeekView[] {
    return this.settingsSliders;
  }

  /** 调试/测试访问：设置面板下拉框（抗锯齿/画质/昼夜时长） */
  get dropdowns(): DropdownView[] {
    return this.settingsDropdowns;
  }

  /** 调试/测试访问：设置面板复选行（旋律 + 五个数学台面板） */
  get checkRows(): CheckRow[] {
    return this.settingsCheckRows;
  }

  toggleTimePanel(): void {
    this.setTimePanelOpen(!this.timePanelOpenFlag);
  }

  toggleSettingsPanel(): void {
    this.setSettingsPanelOpen(!this.settingsPanelOpenFlag);
  }

  toggleCompassPanel(): void {
    this.setCompassPanelOpen(!this.compassPanelOpenFlag);
  }

  syncSettings(snapshot: SettingsSnapshot): void {
    this.snapshot = snapshot;
    if (this.settingsPanelOpenFlag) {
      this.settingsGanzhiText.setText(snapshot.ganzhiText);
      this.pauseButton.setIconGlyph(snapshot.paused ? 'play_arrow' : 'pause', MaterialColors.primaryStrong, 20);
    }
    const sliderValues = [
      snapshot.resolution,
      snapshot.timeSpeed,
      snapshot.timeOfDay,
      snapshot.latitudeDegrees,
      snapshot.longitudeDegrees,
      snapshot.masterVolume,
    ];
    this.settingsSliders.forEach((slider, index) => {
      if (sliderValues[index] !== (void 0)) slider.setValue(sliderValues[index]);
    });
    if (this.settingsPanelOpenFlag) {
      const selected = [
        ['none', 'msaa', 'fxaa', 'smaa'].indexOf(snapshot.antialiasMode),
        ['low', 'medium', 'high'].indexOf(snapshot.quality),
        [4, 12, 24].indexOf(snapshot.dayLengthMinutes),
      ];
      this.settingsDropdowns.forEach((dropdown, index) => {
        if (selected[index] >= 0) dropdown.setSelectedIndex(selected[index]);
      });
      const checkStates = [
        snapshot.melodyEnabled,
        snapshot.panels.epicycle,
        snapshot.panels.spectrum,
        snapshot.panels.spectrogram,
        snapshot.panels.mellin,
        snapshot.panels.poles,
      ];
      this.settingsCheckRows.forEach((row, index) => {
        if (checkStates[index] !== (void 0)) row.setChecked(checkStates[index]);
      });
    }
  }

  resize(width: number, height: number): void {
    this.rootView.resize(width, height);
    this.timeBar.setPosition(width / 2 - 235, 8);
    this.hintLine.setPosition(width / 2 - 360, 18);
    this.layoutCompass();
  }

  update(deltaTime: number, update: OverlayUpdate): void {
    this.visualTime += deltaTime * REFERENCE_TIME_SPEED;
    this.lastTimestamp = update.timestamp;
    this.chronoLine.setText(update.chronoText);
    this.lunarLine.setText(update.lunarText);
    this.ganzhiLine.setText(update.ganzhiText);
    this.termLine.setText(update.termText);
    this.stemsLine.setText(update.stemsText);
    if (this.graph) {
      for (const chain of this.chains) {
        if (chain.view.layerCount() !== this.graph.componentLayerCount(chain.view.componentId)) {
          this.rebuildHudChains();
          break;
        }
        chain.view.updateChain(this.graph, this.visualTime);
      }
    }
    if (this.compassPanelOpenFlag) {
      this.compassAccumulator += deltaTime;
      for (const card of this.compassCards) {
        if (this.graph && card.chain.layerCount() !== this.graph.componentLayerCount(card.componentId)) {
          this.rebuildCompassCards();
          break;
        }
        if (this.graph) card.chain.updateChain(this.graph, this.visualTime);
      }
      if (this.compassDetailChain && this.graph) this.compassDetailChain.updateChain(this.graph, this.visualTime);
      if (this.compassAccumulator >= 0.25) {
        this.compassAccumulator = 0;
        this.refreshCompassTexts();
      }
    }
    this.rootView.update(deltaTime);
  }

  render(): void {
    this.rootView.render();
  }

  /* ---------- 页面开合 ---------- */

  private get anyPanelOpen(): boolean {
    return this.timePanelOpenFlag || this.settingsPanelOpenFlag || this.compassPanelOpenFlag;
  }

  private refreshHudVisibility(): void {
    const visible = !this.anyPanelOpen;
    this.cornerButtons.setVisible(visible);
    this.timeBar.setVisible(visible);
    this.hintLine.setVisible(visible);
    this.chainBackdrop.setVisible(visible);
    this.chainGroup.setVisible(visible);
  }

  private setTimePanelOpen(open: boolean): void {
    if (open === this.timePanelOpenFlag) return;
    this.timePanelOpenFlag = open;
    this.timePanel.setVisible(open);
    if (open) {
      this.setSettingsPanelOpen(false);
      this.setCompassPanelOpen(false);
      this.syncFromCalendar();
    }
    this.refreshHudVisibility();
    this.hooks?.onPanelToggle('time', open);
  }

  private setSettingsPanelOpen(open: boolean): void {
    if (open === this.settingsPanelOpenFlag) return;
    this.settingsPanelOpenFlag = open;
    this.settingsPanel.setVisible(open);
    if (open) {
      this.setTimePanelOpen(false);
      this.setCompassPanelOpen(false);
    }
    this.refreshHudVisibility();
    this.hooks?.onPanelToggle('settings', open);
  }

  private setCompassPanelOpen(open: boolean): void {
    if (open === this.compassPanelOpenFlag) return;
    this.compassPanelOpenFlag = open;
    this.compassPanel.setVisible(open);
    if (open) {
      this.setTimePanelOpen(false);
      this.setSettingsPanelOpen(false);
      this.compassAccumulator = 1;
    }
    this.refreshHudVisibility();
    this.hooks?.onPanelToggle('compass', open);
  }

  /* ---------- 时间调节面板 ---------- */

  private buildTimePanel(width: number, height: number): void {
    this.timePanel = new FrameLayout().setSize(width, height).setVisible(false);
    this.rootView.addView(this.timePanel);
    const wrap = new ConstraintLayout().setSize(width, height);
    this.timePanel.addView(wrap);
    const panel = new FrameLayout().setSize(720, 380);
    wrap.addConstrained(panel, { centerX: true, centerY: true });
    const backdrop = new BackgroundView({
      color: MaterialColors.panel,
      radius: 14,
      borderWidth: 1,
      borderColor: MaterialColors.borderSolid,
    });
    panel.addView(backdrop);
    panel.matchParent(backdrop);

    const place = (view: View, x: number, y: number): View => {
      view.setPosition(x + 360, y + 190);
      panel.addView(view);
      return view;
    };

    const title = new TextView('时间调节', 18, MaterialColors.text);
    place(title, -336, 166);
    const closeButton = new ButtonView({ icon: 'close', foreground: MaterialColors.primaryStrong, background: MaterialColors.panel }).setSize(32, 32);
    closeButton.onClick(() => this.setTimePanelOpen(false));
    place(closeButton, 336 - 16, 166 - 16);

    const chronoTitle = new TextView('chrono 历法', 13, MaterialColors.primary);
    place(chronoTitle, -330, 124);
    const chronoFields: Array<{ label: string; step: (delta: number) => void }> = [
      { label: '年', step: (delta) => this.stepChrono('year', delta) },
      { label: '月', step: (delta) => this.stepChrono('month', delta) },
      { label: '日', step: (delta) => this.stepChrono('day', delta) },
      { label: '时', step: (delta) => this.stepChrono('hour', delta) },
    ];
    const fieldX = [-330, -180, -30, 120];
    chronoFields.forEach((field, index) => {
      const row = new FieldRow(field.label, '0', () => field.step(-1), () => field.step(1));
      row.setSize(136, 26);
      this.chronoRows.push(row);
      place(row, fieldX[index], 88 - 13);
    });
    const applyChrono = new ButtonView({ icon: 'check', foreground: MaterialColors.primaryStrong, background: MaterialColors.primarySoft }).setSize(30, 30);
    applyChrono.onClick(() => this.applyChrono());
    place(applyChrono, 300 - 15, 88 - 15);

    const lunarTitle = new TextView('农历历法', 13, MaterialColors.primary);
    place(lunarTitle, -330, 34);
    const lunarFields: Array<{ label: string; step: (delta: number) => void }> = [
      { label: '年', step: (delta) => this.stepLunar('year', delta) },
      { label: '月', step: (delta) => this.stepLunar('month', delta) },
      { label: '日', step: (delta) => this.stepLunar('day', delta) },
      { label: '时', step: (delta) => this.stepLunar('hour', delta) },
    ];
    lunarFields.forEach((field, index) => {
      const row = new FieldRow(field.label, '0', () => field.step(-1), () => field.step(1));
      row.setSize(136, 26);
      this.lunarRows.push(row);
      place(row, fieldX[index], -2 - 13);
    });
    this.lunarLeapText = new TextView('闰月 关', 12, MaterialColors.textSoft);
    place(this.lunarLeapText, 244, -2 - 6);
    const leapButton = new ButtonView({ icon: 'autorenew', foreground: MaterialColors.primaryStrong, background: MaterialColors.panel }).setSize(26, 26);
    leapButton.onClick(() => this.toggleLunarLeap());
    place(leapButton, 294 - 13, -2 - 13);
    const applyLunar = new ButtonView({ icon: 'check', foreground: MaterialColors.primaryStrong, background: MaterialColors.primarySoft }).setSize(30, 30);
    applyLunar.onClick(() => this.applyLunar());
    place(applyLunar, 330 - 15, -2 - 15);

    const ganzhiTitle = new TextView('干支历法', 13, MaterialColors.primary);
    place(ganzhiTitle, -330, -56);
    const ganzhiFields: Array<{ label: string; step: (delta: number) => void }> = [
      { label: '年柱', step: (delta) => this.stepGanzhi('year', delta) },
      { label: '月柱', step: (delta) => this.stepGanzhi('month', delta) },
      { label: '日柱', step: (delta) => this.stepGanzhi('day', delta) },
      { label: '时', step: (delta) => this.stepGanzhi('hour', delta) },
    ];
    ganzhiFields.forEach((field, index) => {
      const row = new FieldRow(field.label, '甲寅', () => field.step(-1), () => field.step(1));
      row.setSize(136, 26);
      this.ganzhiRows.push(row);
      place(row, fieldX[index], -92 - 13);
    });
    const applyGanzhi = new ButtonView({ icon: 'check', foreground: MaterialColors.primaryStrong, background: MaterialColors.primarySoft }).setSize(30, 30);
    applyGanzhi.onClick(() => this.applyGanzhi());
    place(applyGanzhi, 300 - 15, -92 - 15);
  }

  private syncFromCalendar(): void {
    if (!this.calendar || !this.lastTimestamp) return;
    const chrono = this.calendar.chronoDate(this.lastTimestamp);
    this.chronoState = { year: chrono.year, month: chrono.month, day: chrono.day, hour: chrono.hour };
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
    const pillars = this.calendar.pillarIndices(this.lastTimestamp);
    this.ganzhiState = {
      yearIndex: pillars[0],
      monthIndex: pillars[1],
      dayIndex: pillars[2],
      hourDisplay: ((pillars[3] % 12) + 2) % 12,
    };
    this.refreshTimePanelTexts();
  }

  private stepChrono(field: 'year' | 'month' | 'day' | 'hour', delta: number): void {
    if (field === 'year') this.chronoState.year = this.wrap(this.chronoState.year + delta, 1800, 2200);
    if (field === 'month') this.chronoState.month = this.wrap(this.chronoState.month + delta, 1, 12);
    if (field === 'day') this.chronoState.day = this.wrap(this.chronoState.day + delta, 1, 31);
    if (field === 'hour') this.chronoState.hour = this.wrap(this.chronoState.hour + delta, 0, 23);
    this.refreshTimePanelTexts();
  }

  private stepLunar(field: 'year' | 'month' | 'day' | 'hour', delta: number): void {
    if (field === 'year') this.lunarState.year = this.wrap(this.lunarState.year + delta, 4000, 5000);
    if (field === 'month') this.lunarState.month = this.wrap(this.lunarState.month + delta, 1, 12);
    if (field === 'day') this.lunarState.day = this.wrap(this.lunarState.day + delta, 1, 30);
    if (field === 'hour') this.lunarState.hourDisplay = this.wrap(this.lunarState.hourDisplay + delta, 0, 11);
    this.refreshTimePanelTexts();
  }

  private stepGanzhi(field: 'year' | 'month' | 'day' | 'hour', delta: number): void {
    if (field === 'year') this.ganzhiState.yearIndex = this.wrap(this.ganzhiState.yearIndex + delta, 0, 59);
    if (field === 'month') this.ganzhiState.monthIndex = this.wrap(this.ganzhiState.monthIndex + delta, 0, 59);
    if (field === 'day') this.ganzhiState.dayIndex = this.wrap(this.ganzhiState.dayIndex + delta, 0, 59);
    if (field === 'hour') this.ganzhiState.hourDisplay = this.wrap(this.ganzhiState.hourDisplay + delta, 0, 11);
    this.refreshTimePanelTexts();
  }

  private toggleLunarLeap(): void {
    this.lunarState.leap = !this.lunarState.leap;
    this.refreshTimePanelTexts();
  }

  private wrap(value: number, minimum: number, maximum: number): number {
    const span = maximum - minimum + 1;
    return ((((value - minimum) % span) + span) % span) + minimum;
  }

  private refreshTimePanelTexts(): void {
    const chrono = this.chronoState;
    this.chronoRows[0].valueText.setText(String(chrono.year));
    this.chronoRows[1].valueText.setText(String(chrono.month));
    this.chronoRows[2].valueText.setText(String(chrono.day));
    this.chronoRows[3].valueText.setText(String(chrono.hour));
    const lunar = this.lunarState;
    this.lunarRows[0].valueText.setText(String(lunar.year));
    this.lunarRows[1].valueText.setText(LUNAR_MONTH_LABELS[lunar.month - 1]);
    this.lunarRows[2].valueText.setText(LUNAR_DAY_NAMES[lunar.day - 1]);
    this.lunarRows[3].valueText.setText(HOUR_BRANCH_LABELS[lunar.hourDisplay]);
    this.lunarLeapText.setText(lunar.leap ? '闰月 开' : '闰月 关');
    const ganzhi = this.ganzhiState;
    this.ganzhiRows[0].valueText.setText(Trees.at(ganzhi.yearIndex).toLabel());
    this.ganzhiRows[1].valueText.setText(Trees.at(ganzhi.monthIndex).toLabel());
    this.ganzhiRows[2].valueText.setText(Trees.at(ganzhi.dayIndex).toLabel());
    this.ganzhiRows[3].valueText.setText(HOUR_BRANCH_LABELS[ganzhi.hourDisplay]);
  }

  private applyChrono(): void {
    if (!this.calendar) return;
    const state = this.chronoState;
    this.hooks?.onSetTimestamp(this.calendar.chronoTimestamp(state.year, state.month, state.day, state.hour, 0));
  }

  private applyLunar(): void {
    if (!this.calendar) return;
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

  /* ---------- 设置面板 ---------- */

  private buildSettingsPanel(width: number, height: number): void {
    this.settingsPanel = new FrameLayout().setSize(width, height).setVisible(false);
    this.rootView.addView(this.settingsPanel);
    const wrap = new ConstraintLayout().setSize(width, height);
    this.settingsPanel.addView(wrap);
    const panel = new FrameLayout().setSize(680, 560);
    wrap.addConstrained(panel, { centerX: true, centerY: true });
    const backdrop = new BackgroundView({
      color: MaterialColors.panel,
      radius: 14,
      borderWidth: 1,
      borderColor: MaterialColors.borderSolid,
    });
    panel.addView(backdrop);
    panel.matchParent(backdrop);

    const place = (view: View, x: number, y: number): View => {
      view.setPosition(x + 340, y + 280);
      panel.addView(view);
      return view;
    };

    const title = new TextView('设置', 18, MaterialColors.text);
    place(title, -316, 248);
    const closeButton = new ButtonView({ icon: 'close', foreground: MaterialColors.primaryStrong, background: MaterialColors.panel }).setSize(32, 32);
    closeButton.onClick(() => this.setSettingsPanelOpen(false));
    place(closeButton, 316 - 16, 248 - 16);

    const sectionTitle = (text: string, x: number, y: number): void => {
      place(new TextView(text, 14, MaterialColors.primary), x, y);
    };
    const labelAt = (text: string, x: number, y: number): TextView => {
      const label = new TextView(text, 13, MaterialColors.textSoft);
      place(label, x, y);
      return label;
    };
    const addSlider = (
      label: string,
      x: number,
      y: number,
      minimum: number,
      maximum: number,
      step: number,
      value: number,
      format: (value: number) => string,
      onChange: (value: number) => void,
    ): void => {
      labelAt(label, x, y);
      const slider = new SeekView({ minimum, maximum, step, value, format, trackOffset: 0 });
      slider.setSize(200, 34);
      slider.onChange = onChange;
      this.settingsSliders.push(slider);
      place(slider, x + 90, y - 17);
    };

    const left = -316;
    const right = 24;
    sectionTitle('显示', left, 208);
    addSlider('内部分辨率', left, 170, 0, 1, 0.01, 1,
      (value) => `${Math.round(720 + (1440 - 720) * value)}p`,
      (value) => this.hooks?.onSettingChange('resolution', value));
    const antialias = new Select('抗锯齿', ['无', 'MSAA', 'FXAA', 'SMAA'], 1);
    antialias.onChange = (index) => this.hooks?.onSettingChange('antialiasMode', ['none', 'msaa', 'fxaa', 'smaa'][index]);
    antialias.setSize(250, 26);
    place(antialias, left, 132 - 13);
    this.settingsDropdowns.push(antialias.dropdown);
    const quality = new Select('画质档', ['低', '中', '高'], 2);
    quality.onChange = (index) => this.hooks?.onSettingChange('quality', ['low', 'medium', 'high'][index]);
    quality.setSize(250, 26);
    place(quality, left, 94 - 13);
    this.settingsDropdowns.push(quality.dropdown);
    const fullscreenButton = new ButtonView({ icon: 'fullscreen', foreground: MaterialColors.primaryStrong, background: MaterialColors.panel }).setSize(32, 32);
    fullscreenButton.onClick(() => this.hooks?.onFullscreenToggle());
    place(fullscreenButton, left + 84, 58 - 16);

    sectionTitle('时间', left, 16);
    const dayLength = new Select('昼夜时长', ['4 分钟', '12 分钟', '24 分钟'], 1);
    dayLength.onChange = (index) => this.hooks?.onSettingChange('dayLengthMinutes', [4, 12, 24][index]);
    dayLength.setSize(250, 26);
    place(dayLength, left, -22 - 13);
    this.settingsDropdowns.push(dayLength.dropdown);
    addSlider('速度', left, -60, 0, 8, 0.1, 1,
      (value) => `×${value.toFixed(1)}`,
      (value) => this.hooks?.onSettingChange('timeSpeed', value));
    addSlider('时刻', left, -98, 0, 1, 0.001, 0.5,
      () => this.snapshot?.clockText ?? '–',
      (value) => this.hooks?.onTimeOfDayChange(value));
    this.settingsGanzhiText = new TextView('–', 12, MaterialColors.textSoft);
    place(this.settingsGanzhiText, left + 84, -136 - 6);
    this.pauseButton = new ButtonView({ icon: 'pause', foreground: MaterialColors.primaryStrong, background: MaterialColors.panel }).setSize(32, 32);
    this.pauseButton.onClick(() => this.hooks?.onPauseToggle());
    place(this.pauseButton, left + 84, -174 - 16);

    sectionTitle('位置', right, 208);
    addSlider('纬度', right, 170, -90, 90, 1, 30,
      (value) => `${value}°`,
      (value) => this.hooks?.onSettingChange('latitudeDegrees', value));
    addSlider('经度', right, 132, -180, 180, 1, 0,
      (value) => `${value}°`,
      (value) => this.hooks?.onSettingChange('longitudeDegrees', value));
    sectionTitle('声音', right, 90);
    addSlider('总音量', right, 52, 0, 1, 0.05, 0.8,
      (value) => value.toFixed(2),
      (value) => this.hooks?.onSettingChange('masterVolume', value));
    const melodyRow = new CheckRow('周转圆旋律');
    melodyRow.onChange = (checked) => this.hooks?.onSettingChange('melodyEnabled', checked);
    melodyRow.setSize(220, 18);
    place(melodyRow, right, 14 - 9);
    this.settingsCheckRows.push(melodyRow);
    sectionTitle('数学台', right, -28);
    const panelLabels: Array<[string, string]> = [
      ['epicycle', '周转圆动画'],
      ['spectrum', '傅里叶频谱'],
      ['spectrogram', '小波时频图'],
      ['mellin', '梅林尺度谱'],
      ['poles', '拉普拉斯极点图'],
    ];
    panelLabels.forEach(([key, label], index) => {
      const row = new CheckRow(label);
      row.onChange = (checked) => this.hooks?.onSettingChange(`panels.${key}`, checked);
      row.setSize(220, 18);
      place(row, right, -66 - index * 34 - 9);
      this.settingsCheckRows.push(row);
    });
    const resetButton = new ButtonView({ icon: 'restart_alt', foreground: MaterialColors.primaryStrong, background: MaterialColors.panel }).setSize(32, 32);
    resetButton.onClick(() => this.hooks?.onSettingsReset());
    place(resetButton, 316 - 16, -248 - 16);
  }

  /* ---------- 罗盘面板 ---------- */

  private buildCompassPanel(width: number, height: number): void {
    this.compassPanel = new FrameLayout().setSize(width, height).setVisible(false);
    this.rootView.addView(this.compassPanel);
    const backdrop = new BackgroundView({
      color: MaterialColors.panel,
      borderWidth: 1,
      borderColor: MaterialColors.borderSolid,
    });
    this.compassPanel.addView(backdrop);
    this.compassPanel.matchParent(backdrop);
    this.compassGanzhiText = new TextView('–', 13, MaterialColors.textSoft, 'center').setSize(600, 14);
    this.compassPanel.addView(this.compassGanzhiText);
    for (let index = 0; index < 30; index++) {
      const text = new TextView('–', 10, MaterialColors.textSoft, 'center');
      this.compassScoreTexts.push(text);
      this.compassPanel.addView(text);
    }
    this.compassCardsGroup = new FrameLayout();
    this.compassPanel.addView(this.compassCardsGroup);
    this.compassDetailGroup = new FrameLayout();
    this.compassPanel.addView(this.compassDetailGroup);
    this.compassEditorGroup = new FrameLayout();
    this.compassPanel.addView(this.compassEditorGroup);
    this.layoutCompass();
  }

  private layoutCompass(): void {
    const width = this.rootView.width;
    const height = this.rootView.height;
    const halfWidth = width / 2 - 20;
    const halfHeight = height / 2 - 20;
    this.compassGanzhiText.setPosition(width / 2 - 300, halfHeight - 10);
    const scoreTop = halfHeight - 40;
    const columnWidth = (width - 120) / 10;
    for (let index = 0; index < 30; index++) {
      const column = Math.floor(index / 3);
      const row = index % 3;
      this.compassScoreTexts[index].setPosition(
        -halfWidth + 60 + column * columnWidth,
        scoreTop - row * 16 - 5,
      );
    }
    const cardWidth = 158;
    const cardHeight = 92;
    const gridTop = scoreTop - 64;
    const columns = Math.max(1, Math.floor((width - 120) / (cardWidth + 12)));
    const gridWidth = columns * (cardWidth + 12) - 12;
    for (let index = 0; index < this.compassCards.length; index++) {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const x = width / 2 - gridWidth / 2 + column * (cardWidth + 12);
      const y = gridTop - row * (cardHeight + 10) - cardHeight / 2;
      this.compassCards[index].card.setPosition(x, y);
    }
    const detailTop = gridTop - Math.ceil(this.compassCards.length / columns) * (cardHeight + 10) - 30;
    this.compassDetailGroup.setPosition(20, detailTop - 120);
    this.compassEditorGroup.setPosition(width - 400, detailTop - 120);
  }

  private rebuildCompassCards(): void {
    this.compassCardsGroup.removeAllViews();
    this.compassCards = [];
    if (!this.graph) return;
    for (const componentId of this.graph.componentIds()) {
      const card = new FrameLayout().setSize(158, 92).setInteractive(true);
      const backdrop = new BackgroundView({ color: MaterialColors.panel, radius: 10, borderWidth: 1, borderColor: MaterialColors.borderSolid });
      card.addView(backdrop);
      card.matchParent(backdrop);
      const chain = new ChainView(componentId, this.graph, 158, 92);
      card.addView(chain);
      const label = new TextView(this.graph.getLabel(componentId), 11, MaterialColors.textSoft, 'center').setSize(150, 12).setPosition(4, 76);
      card.addView(label);
      card.setOnPress(() => this.selectComponent(componentId));
      this.compassCardsGroup.addView(card);
      this.compassCards.push({ componentId, card, chain, backdrop });
    }
    if (!this.selectedComponentId && this.compassCards.length > 0) {
      this.selectedComponentId = this.compassCards[0].componentId;
    }
    this.refreshCardSelection();
    if (this.selectedComponentId) {
      this.rebuildCompassDetail();
      this.rebuildCompassEditor();
    }
    this.layoutCompass();
  }

  private selectComponent(componentId: string): void {
    this.selectedComponentId = componentId;
    this.refreshCardSelection();
    this.rebuildCompassDetail();
    this.rebuildCompassEditor();
  }

  private refreshCardSelection(): void {
    for (const card of this.compassCards) {
      card.backdrop.setColor(card.componentId === this.selectedComponentId ? MaterialColors.primarySoft : MaterialColors.panel);
    }
  }

  private rebuildCompassDetail(): void {
    this.compassDetailGroup.removeAllViews();
    this.compassDetailChain = null;
    if (!this.graph || !this.selectedComponentId) return;
    const chain = new ChainView(this.selectedComponentId, this.graph, 400, 230);
    this.compassDetailGroup.addView(chain);
    this.compassDetailChain = chain;
    const label = new TextView(
      `${this.graph.getLabel(this.selectedComponentId)} · 一整天笔尖轨迹`,
      12,
      MaterialColors.textSoft,
      'center',
    ).setSize(400, 12).setPosition(0, 120);
    this.compassDetailGroup.addView(label);
  }

  private rebuildCompassEditor(): void {
    this.compassEditorGroup.removeAllViews();
    if (!this.graph || !this.selectedComponentId) return;
    const title = new TextView(
      `${this.graph.getLabel(this.selectedComponentId)} · 周转圆分量`,
      13,
      MaterialColors.text,
    );
    title.setSize(680, 14).setPosition(0, -24);
    this.compassEditorGroup.addView(title);
    const count = this.graph.componentLayerCount(this.selectedComponentId);
    for (let index = 0; index < count; index++) {
      const layer = this.graph.componentLayer(this.selectedComponentId, index);
      if (!layer) continue;
      const rowY = -10 - index * 44;
      const layerLabel = new TextView(`层 ${index + 1}`, 12, MaterialColors.textSoft).setSize(44, 14).setPosition(0, rowY);
      this.compassEditorGroup.addView(layerLabel);
      this.addEditorSlider(60, rowY, 0, 12, 0.5, layer.frequency,
        (value) => value.toFixed(1),
        (value) => this.editLayer(index, value, layer.amplitude, layer.phase));
      this.addEditorSlider(230, rowY, 0, 1.5, 0.01, layer.amplitude,
        (value) => value.toFixed(2),
        (value) => this.editLayer(index, layer.frequency, value, layer.phase));
      this.addEditorSlider(400, rowY, 0, 6.283, 0.01, layer.phase,
        (value) => value.toFixed(2),
        (value) => this.editLayer(index, layer.frequency, layer.amplitude, value));
      const deleteButton = new ButtonView({ icon: 'delete', foreground: 0xc05a38, background: 0xfdf1ec }).setSize(24, 24);
      deleteButton.onClick(() => this.deleteLayer(index));
      deleteButton.setPosition(672, rowY + 2);
      this.compassEditorGroup.addView(deleteButton);
    }
    const addButton = new ButtonView({ icon: 'add', foreground: MaterialColors.primaryStrong, background: MaterialColors.primarySoft }).setSize(30, 30);
    addButton.onClick(() => this.addLayer());
    addButton.setPosition(620, -10 - count * 44 + 4);
    this.compassEditorGroup.addView(addButton);
    const resetButton = new ButtonView({ icon: 'restart_alt', foreground: MaterialColors.primaryStrong, background: MaterialColors.panel }).setSize(30, 30);
    resetButton.onClick(() => this.resetComponent());
    resetButton.setPosition(660, -10 - count * 44 + 4);
    this.compassEditorGroup.addView(resetButton);
  }

  private addEditorSlider(
    x: number,
    y: number,
    minimum: number,
    maximum: number,
    step: number,
    value: number,
    format: (value: number) => string,
    onChange: (value: number) => void,
  ): void {
    const slider = new SeekView({ minimum, maximum, step, value, format, trackOffset: 0, trackWidth: 130 });
    slider.setSize(160, 26);
    slider.onChange = onChange;
    slider.setPosition(x, y);
    this.compassEditorGroup.addView(slider);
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
    this.rebuildCompassDetail();
  }

  private addLayer(): void {
    if (!this.graph || !this.selectedComponentId) return;
    this.graph.addEpicycle(this.selectedComponentId, new Epicycle(1, 0.1, 0));
    this.hooks?.onCompassGraphEdit();
    this.rebuildCompassEditor();
    this.rebuildCompassDetail();
  }

  private resetComponent(): void {
    if (!this.graph || !this.selectedComponentId) return;
    this.graph.resetComponent(this.selectedComponentId);
    this.hooks?.onCompassGraphEdit();
    this.rebuildCompassEditor();
    this.rebuildCompassDetail();
  }

  private refreshCompassTexts(): void {
    if (!this.calendar || !this.lastTimestamp) return;
    const ganzhi = this.calendar.ganzhi(this.lastTimestamp);
    this.compassGanzhiText.setText(
      `${ganzhi.year}年 ${ganzhi.month}月 ${ganzhi.day}日 ${ganzhi.hour}时 ｜ ${ganzhi.termName} ｜ ${ganzhi.lunarMonthName}`,
    );
    const scores = this.calendar.stemScores(this.lastTimestamp);
    for (let stemIndex = 0; stemIndex < 10; stemIndex++) {
      this.compassScoreTexts[stemIndex * 3].setText(TrunkNames[stemIndex]);
      this.compassScoreTexts[stemIndex * 3 + 1].setText(this.formatComplex(scores.similarity[stemIndex]));
      this.compassScoreTexts[stemIndex * 3 + 2].setText(this.formatComplex(scores.tendency[stemIndex]));
    }
  }

  private formatComplex(value: { real: number; imaginary: number }): string {
    const imaginaryText = `${value.imaginary >= 0 ? '+' : ''}${value.imaginary.toFixed(2)}i`;
    return `${value.real.toFixed(2)}${imaginaryText}`;
  }

  /* ---------- 周转圆 HUD 分组 ---------- */

  private rebuildHudChains(): void {
    this.chainGroup.removeAllViews();
    this.chains = [];
    const graph = this.graph;
    if (!graph) return;
    const celestialIds = graph.componentIds().slice(0, 10);
    celestialIds.forEach((componentId, index) => {
      const column = index % CHAIN_COLUMN_COUNT;
      const row = Math.floor(index / CHAIN_COLUMN_COUNT);
      const x = 14 + column * (CHAIN_BOX_WIDTH + 8);
      const y = 14 + row * (CHAIN_BOX_HEIGHT + 8);
      const chain = new ChainView(componentId, graph, CHAIN_BOX_WIDTH, CHAIN_BOX_HEIGHT);
      chain.setSize(CHAIN_BOX_WIDTH, CHAIN_BOX_HEIGHT);
      chain.setPosition(x, y);
      this.chainGroup.addView(chain);
      const label = new TextView(graph.getLabel(componentId), 11, MaterialColors.textSoft, 'center')
        .setSize(CHAIN_BOX_WIDTH, 12)
        .setPosition(x, y + CHAIN_BOX_HEIGHT - 16);
      this.chainGroup.addView(label);
      this.chains.push({ view: chain, label });
    });
  }
}
