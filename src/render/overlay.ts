/**
 * 周期数学 · 全屏 UI（render/overlay.ts）—— 全部界面由 Three.js 绘制（无 HTML UI）。
 *
 * 组件：正交相机像素坐标 + 透明画布；文本 = troika-three-text 的 Text（强制透明材质，
 * 保证文字画在面板之上）；面板/按钮 = Group + PlaneGeometry + MeshBasicMaterial；
 * 交互 = Raycaster（点击/拖拽滑杆）。
 * 配色与之前 CSS 一致：明亮轻快浅色调（白面板 + 浅蓝描边、文字 #22303e/#5a7188、
 * 强调蓝 #2f86d8；面板内文字按背景亮度自动反色）。
 * 渲染分层（全部透明管线，renderOrder 严格排序）：
 *   面板底 10/11 → 面板控件 12+ → 滑杆组件 48~52 → 下拉弹出层 60+（最顶层，覆盖滑杆）。
 * 注意 three.js r185 起 Group.renderOrder 会覆盖其后代在透明排序中的主键（groupOrder），
 * 因此每个承载控件的 Group 都必须显式设置与所在层一致的 renderOrder，否则会被面板底盖住。
 * 下拉弹出层整组抬高 z（更靠近正交相机），保证展开时在射线检测中优先于同屏滑杆。
 *   左上：设置 / 罗盘 / 时间 三个图标按钮（`/C/T 键切换；打开任一页面时隐藏并屏蔽）；
 *   顶部居中：时间栏（chrono/农历/干支/节气）+ 十天干概率条；
 *   左上：天体公转周转圆分组动画（参考时钟 2 天/秒）；
 *   页面：设置（滑杆/下拉框/复选/按钮）、时间调节（三历法）、罗盘（全屏卡片 + 编辑器）。
 */
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import type { SignalGraph } from '../mathematics/signals';
import type { Calendar } from '../astronomy/calendar';
import { LUNAR_DAY_NAMES } from '../astronomy/calendar';
import { Trees, Branches, TrunkNames } from '../mathematics/itsing';
import { Epicycle } from '../mathematics/epicycle';
import type { Timestamp } from '../camera/time';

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
const PANEL_Z = -1;
const PANEL_RENDER_ORDER = 10;
/** 滑杆组件层（高于面板控件） */
const TOP_RENDER_ORDER = PANEL_RENDER_ORDER + 40;
/** 下拉弹出层（最顶层：不透明整块面板浮于面板控件与滑杆之上） */
const POPUP_RENDER_ORDER = PANEL_RENDER_ORDER + 50;

/** 明亮轻快浅色调（与 style.css :root 一致；面板不透明观感，透明管线渲染） */
const PALETTE = {
  panel: 0xffffff,
  /** 描边实色（rgba(47,134,216,0.28) 叠白底后的等效浅蓝） */
  borderSolid: 0xc9def4,
  border: 0x2f86d8,
  text: '#22303e',
  soft: '#5a7188',
  accent: '#2f86d8',
  accentStrong: '#1f6fbe',
  accentSoft: 0xe8f3fc,
  /** 滑轨边框：可见的浅蓝灰（白底上清晰） */
  trackBorder: 0x8fb4dd,
  /** 滑轨：可见的中浅蓝 */
  track: 0xa9c6e8,
};

/** 反色/对比色：按背景亮度自动给出可读文字色（浅底 → 深字 #22303e，深底 → 白字 #f0f0f0） */
const contrastText = (background: number): string => {
  const red = (background >> 16) & 0xff;
  const green = (background >> 8) & 0xff;
  const blue = background & 0xff;
  const luminance = 0.299 * red + 0.587 * green + 0.114 * blue;
  return luminance > 160 ? PALETTE.text : '#f0f0f0';
};

const LUNAR_MONTH_LABELS = [
  '正月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '冬月', '腊月',
];
const HOUR_BRANCH_LABELS = ['子时', '丑时', '寅时', '卯时', '辰时', '巳时', '午时', '未时', '申时', '酉时', '戌时', '亥时'];

interface ChainItem {
  componentId: string;
  group: THREE.Group;
  trace: THREE.Line;
  circles: THREE.Line[];
  circlePositions: Float32Array[];
  arms: THREE.Line[];
  armPositions: Float32Array[];
  joints: THREE.Points;
  jointPositions: Float32Array;
  scale: number;
}

interface SliderWidget {
  thumb: THREE.Mesh;
  trackLocalCenterX: number;
  trackWidth: number;
  minimum: number;
  maximum: number;
  step: number;
  value: number;
  valueText: Text;
  format: (value: number) => string;
  onChange: (value: number) => void;
  setValue: (value: number, fire: boolean) => void;
}

interface CheckboxWidget {
  checkMark: Text;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

interface DropdownWidget {
  valueBox: THREE.Group;
  valueText: Text;
  optionsGroup: THREE.Group;
  optionGroups: THREE.Group[];
  optionBackgrounds: THREE.Mesh[];
  optionTexts: Text[];
  selectedIndex: number;
  onChange: (index: number) => void;
  setSelected: (index: number) => void;
}

interface CompassCard {
  componentId: string;
  group: THREE.Group;
  backdrop: THREE.Mesh;
  chain: ChainItem;
  label: Text;
}

export class Overlay {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Overlay: symbol = Symbol.for('Overlay');
  readonly scene = new THREE.Scene();

  hooks: OverlayHooks | null = null;

  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private camera: THREE.OrthographicCamera;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private interactive: THREE.Object3D[] = [];
  private iconTextures = new Map<string, THREE.CanvasTexture>();
  private graph: SignalGraph | null = null;
  private calendar: Calendar | null = null;
  private lastTimestamp: Timestamp | null = null;
  private visualTime = 0;
  private width = 1;
  private height = 1;
  private compassAccumulator = 0;
  private compassEditorDirty = false;

  private cornerButtons = new THREE.Group();
  private timeBarBackdrop: THREE.Group;
  private hudTextGroup: THREE.Group;
  private chronoLine: Text;
  private lunarLine: Text;
  private ganzhiLine: Text;
  private termLine: Text;
  private stemsLine: Text;
  private hintLine: Text;
  private chainBackdrop: THREE.Group;
  private chainGroup = new THREE.Group();
  private chains: ChainItem[] = [];
  private chainLabels: Text[] = [];

  private timePanelGroup = new THREE.Group();
  private timePanelOpenFlag = false;
  private chronoValueTexts: Text[] = [];
  private lunarValueTexts: Text[] = [];
  private ganzhiValueTexts: Text[] = [];
  private lunarLeapText: Text | null = null;
  private chronoState = { year: 2025, month: 6, day: 21, hour: 12 };
  private lunarState = { year: 4722, month: 5, leap: false, day: 1, hourDisplay: 0 };
  private ganzhiState = { yearIndex: 26, monthIndex: 0, dayIndex: 4, hourDisplay: 0 };

  private settingsPanelGroup = new THREE.Group();
  private settingsPanelOpenFlag = false;
  private settingsGanzhiText: Text;
  private pauseIconMesh: THREE.Mesh | null = null;
  private sliders: SliderWidget[] = [];
  private dropdowns: DropdownWidget[] = [];
  private activeDropdown: DropdownWidget | null = null;
  private checkboxes: CheckboxWidget[] = [];
  private activeSlider: SliderWidget | null = null;
  private sliderOwnerGroup: THREE.Group = new THREE.Group();
  private snapshot: SettingsSnapshot | null = null;

  private compassPanelGroup = new THREE.Group();
  private compassPanelOpenFlag = false;
  private compassBackdrop: THREE.Group | null = null;
  private compassCards: CompassCard[] = [];
  private compassCardsGroup = new THREE.Group();
  private compassDetailGroup = new THREE.Group();
  private compassDetailChain: ChainItem | null = null;
  private compassEditorGroup = new THREE.Group();
  private compassEditorInteractive: THREE.Object3D[] = [];
  private compassEditorSliders: Array<{ widget: SliderWidget; localX: number }> = [];
  private compassEditorTitle: Text | null = null;
  private selectedComponentId = '';
  private compassScoreTexts: Text[] = [];
  private compassGanzhiText: Text | null = null;

  constructor() {
    this.canvas = document.querySelector<HTMLCanvasElement>('#ui-view')!;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, alpha: true, antialias: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(1);
    this.camera = new THREE.OrthographicCamera(0, 1, 1, 0, 0.1, 40);
    this.camera.position.z = 10;

    // 顶部时间栏底 + 四行 + 天干概率 + 操作提示
    this.timeBarBackdrop = this.makePanelMesh(this.scene, 470, 132, 1);
    this.chronoLine = this.makeText('–', 15, PALETTE.text, 'center', 3);
    this.lunarLine = this.makeText('–', 13, PALETTE.soft, 'center', 3);
    this.ganzhiLine = this.makeText('–', 15, PALETTE.text, 'center', 3);
    this.termLine = this.makeText('–', 13, PALETTE.soft, 'center', 3);
    this.stemsLine = this.makeText('–', 11, PALETTE.soft, 'center', 3);
    // 时间栏文本挂在独立分组并给分组渲染序：Group.renderOrder 是其后代的绘制主序，
    // 必须高于时间栏底（1），否则文字会被自己的底板盖住
    this.hudTextGroup = new THREE.Group();
    this.hudTextGroup.renderOrder = 2;
    this.hudTextGroup.add(this.chronoLine, this.lunarLine, this.ganzhiLine, this.termLine, this.stemsLine);
    this.scene.add(this.hudTextGroup);
    this.hintLine = this.makeText(
      'WASD 移动 · Shift 奔跑 · 空格 跳跃 · 鼠标 视角 · ` 设置 · C 罗盘 · T 时间',
      11,
      PALETTE.soft,
      'center',
      3,
    );

    // 左上角三个图标按钮（设置 / 罗盘 / 时间）
    this.scene.add(this.cornerButtons);
    this.makeButton('settings', BUTTON_SIZE, () => this.toggleSettingsPanel(), this.cornerButtons);
    this.makeButton('explore', BUTTON_SIZE, () => this.toggleCompassPanel(), this.cornerButtons);
    this.makeButton('schedule', BUTTON_SIZE, () => this.toggleTimePanel(), this.cornerButtons);

    // 周转圆分组底
    this.chainBackdrop = this.makePanelMesh(this.scene, 340, 512, 1);

    // three.js r185 起：Group.renderOrder 覆盖其后代在透明排序中的主键（groupOrder）。
    // 各页面/分组的 Group 必须与所在层一致，否则整组控件会被面板底（10/11）盖住。
    this.chainGroup.renderOrder = 3;
    this.timePanelGroup.renderOrder = PANEL_RENDER_ORDER + 2;
    this.settingsPanelGroup.renderOrder = PANEL_RENDER_ORDER + 2;
    this.compassPanelGroup.renderOrder = PANEL_RENDER_ORDER + 2;
    this.compassDetailGroup.renderOrder = PANEL_RENDER_ORDER + 2;
    this.compassEditorGroup.renderOrder = PANEL_RENDER_ORDER + 2;

    // 时间调节面板
    this.buildTimePanel();
    this.scene.add(this.timePanelGroup);
    this.timePanelGroup.visible = false;

    // 设置面板
    this.makePanelMesh(this.settingsPanelGroup, 680, 560, PANEL_RENDER_ORDER);
    this.settingsGanzhiText = this.makeText('–', 12, PALETTE.soft, 'left', PANEL_RENDER_ORDER + 2);
    this.buildSettingsPanel();
    this.scene.add(this.settingsPanelGroup);
    this.settingsPanelGroup.visible = false;

    // 罗盘面板（全屏）
    this.buildCompassPanel();
    this.scene.add(this.compassPanelGroup);
    this.compassPanelGroup.visible = false;

    document.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    document.addEventListener('pointermove', (event) => this.onPointerMove(event));
    document.addEventListener('pointerup', () => {
      this.activeSlider = null;
      if (this.compassEditorDirty) {
        this.compassEditorDirty = false;
        this.rebuildCompassEditor();
      }
    });
    // 触摸滚动/系统手势等会取消指针流：同步结束拖拽，避免残影状态
    document.addEventListener('pointercancel', () => {
      this.activeSlider = null;
    });
    this.resize(window.innerWidth, window.innerHeight);
  }

  setGraph(graph: SignalGraph): void {
    this.graph = graph;
    this.rebuildHudChains();
    this.rebuildCompassCards();
    // 编辑器拖拽滑杆期间不重建（避免销毁正在拖拽的控件）；拖拽结束后重建
    if (this.activeSlider) this.compassEditorDirty = true;
    else this.rebuildCompassEditor();
  }

  setCalendar(calendar: Calendar): void {
    this.calendar = calendar;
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

  /** 每帧同步设置面板显示值（来自 settings 数据与时钟） */
  syncSettings(snapshot: SettingsSnapshot): void {
    this.snapshot = snapshot;
    if (this.settingsPanelOpenFlag) {
      this.setTextObject(this.settingsGanzhiText, snapshot.ganzhiText);
      this.setPauseIcon(snapshot.paused);
    }
    for (const slider of this.sliders) {
      slider.setValue(this.snapshotValueOf(slider), false);
    }
    if (this.settingsPanelOpenFlag) {
      this.syncDropdowns();
      this.syncCheckboxes();
    }
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.camera.left = 0;
    this.camera.right = width;
    this.camera.top = height;
    this.camera.bottom = 0;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.layout();
  }

  update(deltaTime: number, update: OverlayUpdate): void {
    this.visualTime += deltaTime * REFERENCE_TIME_SPEED;
    this.lastTimestamp = update.timestamp;
    this.setTextObject(this.chronoLine, update.chronoText);
    this.setTextObject(this.lunarLine, update.lunarText);
    this.setTextObject(this.ganzhiLine, update.ganzhiText);
    this.setTextObject(this.termLine, update.termText);
    this.setTextObject(this.stemsLine, update.stemsText);
    this.updateHudChains();
    if (this.compassPanelOpenFlag) {
      this.compassAccumulator += deltaTime;
      this.updateCompassCardChains();
      if (this.compassDetailChain) this.updateChainDrawing(this.compassDetailChain);
      if (this.compassAccumulator >= 0.25) {
        this.compassAccumulator = 0;
        this.refreshCompassTexts();
      }
    }
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  /* ---------------- 内部：交互（Raycaster） ---------------- */

  /** 物体自身及其全部祖先都可见时才参与射线检测——
   *  Three.js 的 Raycaster 不跳过 visible=false 的物体，隐藏页面（时间/罗盘面板）的控件
   *  会与设置页控件同 z 平齐并在等距时抢先命中（interactive 数组序靠前者胜），
   *  导致滑杆/下拉框点击被隐藏按钮“偷走”。 */
  private isEffectivelyVisible(object: THREE.Object3D): boolean {
    let current: THREE.Object3D | null = object;
    while (current) {
      if (!current.visible) return false;
      current = current.parent;
    }
    return true;
  }

  private onPointerDown(event: PointerEvent): void {
    if (document.pointerLockElement) {
      // 页面打开而指针锁尚未释放完成（exitPointerLock 异步）：再请求一次退出，
      // 下一次按下即可正常命中 UI（本次按下坐标仍不可靠，直接忽略）
      if (this.anyPanelOpen) document.exitPointerLock();
      return;
    }
    this.pointer.set((event.clientX / this.width) * 2 - 1, -(event.clientY / this.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets = this.interactive
      .filter((object) => this.isEffectivelyVisible(object))
      .concat(this.compassEditorInteractive.filter((object) => this.isEffectivelyVisible(object)));
    const hits = this.raycaster.intersectObjects(targets, true);
    // 展开中的下拉框：点击其外部 → 收起
    if (this.activeDropdown) {
      const hitDropdown = hits.length > 0 ? this.findDropdownAncestor(hits[0].object) : null;
      if (hitDropdown !== this.activeDropdown) this.closeDropdown(this.activeDropdown);
      if (hits.length === 0) return;
    }
    if (hits.length === 0) return;
    let current: THREE.Object3D | null = hits[0].object;
    while (current) {
      // 角按钮隐藏时屏蔽其事件（打开页面后左上角按钮不可点）
      if (current === this.cornerButtons && !this.cornerButtons.visible) return;
      const onClick = (current.userData as { onClick?: () => void }).onClick;
      if (onClick) {
        onClick();
        return;
      }
      current = current.parent;
    }
  }

  private onPointerMove(event: PointerEvent): void {
    const slider = this.activeSlider;
    if (!slider) return;
    const ownerX = this.sliderOwnerGroup.position.x;
    const localX = event.clientX - ownerX;
    const fraction = Math.min(
      1,
      Math.max(0, (localX - (slider.trackLocalCenterX - slider.trackWidth / 2)) / slider.trackWidth),
    );
    let value = slider.minimum + fraction * (slider.maximum - slider.minimum);
    value = slider.minimum + Math.round((value - slider.minimum) / slider.step) * slider.step;
    value = Math.min(slider.maximum, Math.max(slider.minimum, value));
    slider.setValue(value, true);
  }

  /* ---------------- 内部：页面开合 ---------------- */

  private setTimePanelOpen(open: boolean): void {
    if (open === this.timePanelOpenFlag) return;
    this.timePanelOpenFlag = open;
    this.timePanelGroup.visible = open;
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
    this.settingsPanelGroup.visible = open;
    if (open) {
      this.setTimePanelOpen(false);
      this.setCompassPanelOpen(false);
    }
    if (!open && this.activeDropdown) this.closeDropdown(this.activeDropdown);
    this.refreshHudVisibility();
    this.hooks?.onPanelToggle('settings', open);
  }

  private setCompassPanelOpen(open: boolean): void {
    if (open === this.compassPanelOpenFlag) return;
    this.compassPanelOpenFlag = open;
    this.compassPanelGroup.visible = open;
    if (open) {
      this.setTimePanelOpen(false);
      this.setSettingsPanelOpen(false);
      this.compassAccumulator = 1;
    }
    this.refreshHudVisibility();
    this.hooks?.onPanelToggle('compass', open);
  }

  private get anyPanelOpen(): boolean {
    return this.timePanelOpenFlag || this.settingsPanelOpenFlag || this.compassPanelOpenFlag;
  }

  /** 打开任一页面：隐藏左上角全部按钮与 HUD（时间栏/天干概率/周转圆分组/提示） */
  private refreshHudVisibility(): void {
    const visible = !this.anyPanelOpen;
    this.cornerButtons.visible = visible;
    this.timeBarBackdrop.visible = visible;
    this.chronoLine.visible = visible;
    this.lunarLine.visible = visible;
    this.ganzhiLine.visible = visible;
    this.termLine.visible = visible;
    this.stemsLine.visible = visible;
    this.hintLine.visible = visible;
    this.chainBackdrop.visible = visible;
    this.chainGroup.visible = visible;
  }

  /* ---------------- 内部：布局 ---------------- */

  private layout(): void {
    const width = this.width;
    const height = this.height;
    // 左上角按钮（设置/罗盘/时间，横向排列）
    const buttonX = 16 + BUTTON_SIZE / 2;
    const buttonY = height - 16 - BUTTON_SIZE / 2;
    this.cornerButtons.position.set(buttonX, buttonY, 0);
    const corner = this.cornerButtons.children;
    for (let index = 0; index < corner.length; index++) {
      corner[index].position.set(index * (BUTTON_SIZE + 8), 0, 0);
    }

    // 顶部居中时间栏（浅色底）+ 天干概率
    const centerX = width / 2;
    this.timeBarBackdrop.position.set(centerX, height - 70, 0);
    this.chronoLine.position.set(centerX, height - 28, 0);
    this.lunarLine.position.set(centerX, height - 50, 0);
    this.ganzhiLine.position.set(centerX, height - 72, 0);
    this.termLine.position.set(centerX, height - 94, 0);
    this.stemsLine.position.set(centerX, height - 116, 0);

    this.hintLine.position.set(centerX, 18, 0);

    // 周转圆分组（第一组天体公转周期）：左上两列
    const chainStartX = 14 + CHAIN_BOX_WIDTH / 2;
    const chainStartTop = height - 156;
    this.chainBackdrop.position.set(184, height - 410, 0);
    for (let index = 0; index < this.chains.length; index++) {
      const column = index % CHAIN_COLUMN_COUNT;
      const row = Math.floor(index / CHAIN_COLUMN_COUNT);
      const x = chainStartX + column * (CHAIN_BOX_WIDTH + 8);
      const y = chainStartTop - row * (CHAIN_BOX_HEIGHT + 8) - CHAIN_BOX_HEIGHT / 2;
      this.chains[index].group.position.set(x, y, 0);
      this.chainLabels[index].position.set(x, y - CHAIN_BOX_HEIGHT / 2 + 6, 0);
    }

    // 各页面居中
    this.timePanelGroup.position.set(width / 2, height / 2, 0);
    this.settingsPanelGroup.position.set(width / 2, height / 2, 0);
    this.compassPanelGroup.position.set(width / 2, height / 2, 0);
    this.layoutCompass();
  }

  /* ---------------- 内部：文本与控件 ---------------- */

  private makeText(
    content: string,
    fontSize: number,
    color: string,
    anchorX: 'left' | 'center' = 'left',
    renderOrder = 2,
  ): Text {
    const text = new Text();
    text.text = content;
    text.fontSize = fontSize;
    text.color = color;
    text.anchorX = anchorX;
    text.anchorY = 'middle';
    text.renderOrder = renderOrder;
    text.sync();
    this.applyTextMaterial(text);
    this.scene.add(text);
    return text;
  }

  /** troika 文本强制透明 + 关闭深度：保证文字画在面板之上 */
  private applyTextMaterial(text: Text): void {
    const material = text.material as THREE.Material;
    material.transparent = true;
    material.depthTest = false;
    material.depthWrite = false;
    (material as { needsUpdate?: boolean }).needsUpdate = true;
  }

  private setTextObject(label: Text, content: string): void {
    if (label.text === content) return;
    label.text = content;
    label.sync();
    this.applyTextMaterial(label);
  }

  /** UI 材质统一走透明管线（transparent:true + renderOrder 严格分层）——
   *  渲染顺序由 groupOrder（继承自最近 Group 的 renderOrder）优先决定，再按物体自身
   *  renderOrder 排序；各控件的 Group 已在创建处设置与所在层一致的 renderOrder。 */
  private uiMaterial(color: number | string): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
  }

  private makeIconTexture(glyph: string): THREE.CanvasTexture {
    const cached = this.iconTextures.get(glyph);
    if (cached) return cached;
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext('2d')!;
    context.fillStyle = PALETTE.accent;
    context.font = '44px "Material Symbols Outlined"';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(glyph, 32, 32);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    this.iconTextures.set(glyph, texture);
    return texture;
  }

  private makeButton(
    glyph: string,
    size: number,
    onClick: () => void,
    parent: THREE.Object3D = this.scene,
    renderOrder = 3,
  ): THREE.Group {
    const group = new THREE.Group();
    const border = new THREE.Mesh(new THREE.PlaneGeometry(size, size), this.uiMaterial(PALETTE.borderSolid));
    border.renderOrder = renderOrder;
    const background = new THREE.Mesh(
      new THREE.PlaneGeometry(size - 4, size - 4),
      this.uiMaterial(PALETTE.panel),
    );
    background.renderOrder = renderOrder + 1;
    const icon = new THREE.Mesh(
      new THREE.PlaneGeometry(size * 0.66, size * 0.66),
      new THREE.MeshBasicMaterial({
        map: this.makeIconTexture(glyph),
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    icon.renderOrder = renderOrder + 2;
    group.add(border, background, icon);
    group.userData.onClick = onClick;
    group.renderOrder = renderOrder;
    this.interactive.push(group);
    parent.add(group);
    return group;
  }

  private makePanelMesh(
    parent: THREE.Object3D,
    width: number,
    height: number,
    renderOrder = PANEL_RENDER_ORDER,
  ): THREE.Group {
    const group = new THREE.Group();
    const border = new THREE.Mesh(new THREE.PlaneGeometry(width, height), this.uiMaterial(PALETTE.borderSolid));
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(width - 6, height - 6), this.uiMaterial(PALETTE.panel));
    border.position.z = PANEL_Z;
    panel.position.z = PANEL_Z + 0.0005;
    border.renderOrder = renderOrder;
    panel.renderOrder = renderOrder + 1;
    group.add(border, panel);
    group.renderOrder = renderOrder;
    parent.add(group);
    return group;
  }

  private setPauseIcon(paused: boolean): void {
    if (!this.pauseIconMesh) return;
    const material = this.pauseIconMesh.material as THREE.MeshBasicMaterial;
    material.map = this.makeIconTexture(paused ? 'play_arrow' : 'pause');
    material.needsUpdate = true;
  }

  /* ---------------- 内部：滑杆/下拉框/复选控件 ---------------- */

  private makeSlider(
    parent: THREE.Group,
    label: string,
    x: number,
    y: number,
    minimum: number,
    maximum: number,
    step: number,
    value: number,
    format: (value: number) => string,
    onChange: (value: number) => void,
    trackWidth = 130,
  ): SliderWidget {
    // 滑杆组件高于面板控件；下拉弹出层展开时覆盖滑杆（弹出层 60 > 滑杆 50）
    const labelText = this.makeText(label, 13, PALETTE.soft, 'left', TOP_RENDER_ORDER);
    labelText.position.set(x, y, 0);
    parent.add(labelText);
    const trackLocalCenterX = x + 90 + trackWidth / 2;
    const trackGroup = new THREE.Group();
    // 分组渲染序必须与滑杆层一致（Group.renderOrder 是后代绘制主序）
    trackGroup.renderOrder = TOP_RENDER_ORDER;
    const trackBorder = new THREE.Mesh(new THREE.PlaneGeometry(trackWidth, 12), this.uiMaterial(PALETTE.trackBorder));
    const track = new THREE.Mesh(new THREE.PlaneGeometry(trackWidth - 4, 6), this.uiMaterial(PALETTE.track));
    const thumbBorder = new THREE.Mesh(new THREE.PlaneGeometry(28, 34), this.uiMaterial(0xffffff));
    const thumb = new THREE.Mesh(new THREE.PlaneGeometry(22, 28), this.uiMaterial(PALETTE.accent));
    thumbBorder.renderOrder = TOP_RENDER_ORDER + 2;
    thumb.renderOrder = TOP_RENDER_ORDER + 3;
    trackBorder.renderOrder = TOP_RENDER_ORDER;
    track.renderOrder = TOP_RENDER_ORDER + 1;
    trackGroup.add(trackBorder, track, thumbBorder, thumb);
    trackGroup.position.set(x + 90 + trackWidth / 2, y, 0);
    parent.add(trackGroup);
    const valueText = this.makeText('–', 12, PALETTE.accentStrong, 'left', TOP_RENDER_ORDER + 4);
    valueText.position.set(x + 90 + trackWidth + 14, y, 0);
    parent.add(valueText);
    const setValue = (next: number, fire: boolean): void => {
      const fraction = maximum === minimum ? 0.5 : (next - minimum) / (maximum - minimum);
      thumb.position.x = (fraction - 0.5) * trackWidth;
      thumbBorder.position.x = thumb.position.x;
      this.setTextObject(valueText, format(next));
      if (fire) onChange(next);
    };
    const slider: SliderWidget = {
      thumb,
      trackLocalCenterX,
      trackWidth,
      minimum,
      maximum,
      step,
      value,
      valueText,
      format,
      onChange,
      setValue,
    };
    slider.setValue(value, false);
    const beginDrag = () => {
      this.activeSlider = slider;
      this.sliderOwnerGroup =
        parent === this.settingsPanelGroup ? this.settingsPanelGroup : this.compassPanelGroup;
    };
    track.userData.onClick = beginDrag;
    thumb.userData.onClick = beginDrag;
    // 轨道边框/滑块边框等子部件被点中时也走分组级点击，保证任意部位都能开始拖拽
    trackGroup.userData.onClick = beginDrag;
    this.interactive.push(trackGroup);
    this.sliders.push(slider);
    return slider;
  }

  /** 下拉框：点击展开选项列表、选择后收起；点击外部自动收起；弹出层为不透明整块面板 */
  private makeDropdown(
    parent: THREE.Group,
    label: string,
    x: number,
    y: number,
    options: string[],
    selectedIndex: number,
    onChange: (index: number) => void,
    renderOrder = PANEL_RENDER_ORDER + 2,
  ): DropdownWidget {
    const labelText = this.makeText(label, 13, PALETTE.soft, 'left', renderOrder);
    labelText.position.set(x, y, 0);
    parent.add(labelText);
    const boxWidth = 150;
    const boxHeight = 26;
    const boxCenterX = x + 90 + boxWidth / 2;
    const valueBox = new THREE.Group();
    // 分组渲染序与控件层一致，避免被面板底盖住
    valueBox.renderOrder = renderOrder;
    const valueBorder = new THREE.Mesh(new THREE.PlaneGeometry(boxWidth, boxHeight), this.uiMaterial(PALETTE.border));
    const valueBackground = new THREE.Mesh(
      new THREE.PlaneGeometry(boxWidth - 4, boxHeight - 4),
      this.uiMaterial(PALETTE.accentSoft),
    );
    valueBorder.renderOrder = renderOrder;
    valueBackground.renderOrder = renderOrder + 1;
    const valueText = this.makeText(
      `${options[selectedIndex]} ▾`,
      12,
      contrastText(PALETTE.accentSoft),
      'left',
      renderOrder + 2,
    );
    valueText.position.set(-boxWidth / 2 + 10, 0, 0);
    valueBox.add(valueBorder, valueBackground, valueText);
    valueBox.position.set(boxCenterX, y, 0);
    parent.add(valueBox);
    const optionsGroup = new THREE.Group();
    // 弹出层分组渲染序与弹出层一致：展开时整块面板与选项盖住面板控件与滑杆
    optionsGroup.renderOrder = POPUP_RENDER_ORDER;
    // 整组抬高 z 靠近正交相机：渲染顺序由 renderOrder 决定不受影响，
    // 射线检测按距离排序，弹出层因此优先命中，避免点穿到下层滑杆
    optionsGroup.position.z = 1;
    const optionGroups: THREE.Group[] = [];
    const optionBackgrounds: THREE.Mesh[] = [];
    const optionTexts: Text[] = [];
    const widget: DropdownWidget = {
      valueBox,
      valueText,
      optionsGroup,
      optionGroups,
      optionBackgrounds,
      optionTexts,
      selectedIndex,
      onChange,
      setSelected: () => (void 0),
    };
    widget.setSelected = (index: number) => {
      widget.selectedIndex = index;
      this.setTextObject(widget.valueText, `${options[index]} ▾`);
      for (let optionIndex = 0; optionIndex < optionGroups.length; optionIndex++) {
        const background = optionIndex === index ? PALETTE.accentSoft : PALETTE.panel;
        (optionBackgrounds[optionIndex].material as THREE.MeshBasicMaterial).color.set(background);
        optionTexts[optionIndex].color = contrastText(background);
        optionTexts[optionIndex].sync();
        this.applyTextMaterial(optionTexts[optionIndex]);
      }
    };
    // 弹出层：不透明整块面板（蓝色边框 + 白色底），不透出下层 UI
    const containerHeight = options.length * 31 + 13;
    const containerCenterY = y - 15.5 * options.length - 15.5;
    const containerBorder = new THREE.Mesh(
      new THREE.PlaneGeometry(boxWidth + 8, containerHeight),
      this.uiMaterial(PALETTE.border),
    );
    const containerPanel = new THREE.Mesh(
      new THREE.PlaneGeometry(boxWidth + 4, containerHeight - 4),
      this.uiMaterial(PALETTE.panel),
    );
    containerBorder.renderOrder = POPUP_RENDER_ORDER - 2;
    containerPanel.renderOrder = POPUP_RENDER_ORDER - 1;
    containerBorder.position.set(boxCenterX, containerCenterY, 0);
    containerPanel.position.set(boxCenterX, containerCenterY, 0);
    // 点击弹出层自身的空白处不算“点击外部”，不应收起
    containerBorder.userData.dropdown = widget;
    containerPanel.userData.dropdown = widget;
    optionsGroup.add(containerBorder, containerPanel);
    for (let index = 0; index < options.length; index++) {
      const optionGroup = new THREE.Group();
      // 选项行分组与弹出层一致，避免被弹出层整块面板盖住
      optionGroup.renderOrder = POPUP_RENDER_ORDER;
      const border = new THREE.Mesh(new THREE.PlaneGeometry(boxWidth, boxHeight), this.uiMaterial(PALETTE.border));
      const background = new THREE.Mesh(
        new THREE.PlaneGeometry(boxWidth - 4, boxHeight - 4),
        this.uiMaterial(index === selectedIndex ? PALETTE.accentSoft : PALETTE.panel),
      );
      border.renderOrder = POPUP_RENDER_ORDER;
      background.renderOrder = POPUP_RENDER_ORDER + 1;
      const optionText = this.makeText(
        options[index],
        12,
        contrastText(index === selectedIndex ? PALETTE.accentSoft : PALETTE.panel),
        'left',
        POPUP_RENDER_ORDER + 2,
      );
      optionText.position.set(-boxWidth / 2 + 10, 0, 0);
      optionGroup.add(border, background, optionText);
      optionGroup.position.set(boxCenterX, y - (index + 1) * (boxHeight + 5), 0);
      optionGroup.userData.onClick = () => {
        widget.setSelected(index);
        this.closeDropdown(widget);
        widget.onChange(index);
      };
      optionGroup.userData.dropdown = widget;
      optionsGroup.add(optionGroup);
      optionGroups.push(optionGroup);
      optionBackgrounds.push(background);
      optionTexts.push(optionText);
      // 选项仅在展开时注册进交互列表（隐藏选项不拦截其它控件的点击）
    }
    optionsGroup.visible = false;
    parent.add(optionsGroup);
    valueBox.userData.onClick = () => {
      if (this.activeDropdown === widget) {
        this.closeDropdown(widget);
        return;
      }
      // 打开新下拉框前先关闭其它下拉框
      if (this.activeDropdown) this.closeDropdown(this.activeDropdown);
      this.activeDropdown = widget;
      widget.optionsGroup.visible = true;
      for (const optionGroup of widget.optionGroups) this.interactive.push(optionGroup);
    };
    valueBox.userData.dropdown = widget;
    this.interactive.push(valueBox);
    this.dropdowns.push(widget);
    return widget;
  }

  private closeDropdown(widget: DropdownWidget): void {
    widget.optionsGroup.visible = false;
    if (this.activeDropdown === widget) this.activeDropdown = null;
    for (const optionGroup of widget.optionGroups) {
      const index = this.interactive.indexOf(optionGroup);
      if (index >= 0) this.interactive.splice(index, 1);
    }
  }

  private findDropdownAncestor(object: THREE.Object3D | null): DropdownWidget | null {
    let current = object;
    while (current) {
      const dropdown = (current.userData as { dropdown?: DropdownWidget }).dropdown;
      if (dropdown) return dropdown;
      current = current.parent;
    }
    return null;
  }

  private makeCheckbox(
    parent: THREE.Group,
    label: string,
    x: number,
    y: number,
    checked: boolean,
    onChange: (checked: boolean) => void,
    renderOrder = PANEL_RENDER_ORDER + 2,
  ): CheckboxWidget {
    const boxGroup = new THREE.Group();
    // 分组渲染序与控件层一致，避免被面板底盖住
    boxGroup.renderOrder = renderOrder;
    const border = new THREE.Mesh(new THREE.PlaneGeometry(18, 18), this.uiMaterial(PALETTE.borderSolid));
    const background = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), this.uiMaterial(PALETTE.panel));
    border.renderOrder = renderOrder;
    background.renderOrder = renderOrder + 1;
    const checkMark = this.makeText('✓', 14, PALETTE.accentStrong, 'center', renderOrder + 2);
    checkMark.visible = checked;
    boxGroup.add(border, background, checkMark);
    boxGroup.position.set(x + 80, y, 0);
    parent.add(boxGroup);
    const labelText = this.makeText(label, 13, PALETTE.soft, 'left', renderOrder);
    labelText.position.set(x + 96, y, 0);
    parent.add(labelText);
    const widget: CheckboxWidget = { checkMark, checked, onChange };
    boxGroup.userData.onClick = () => {
      widget.checked = !widget.checked;
      widget.checkMark.visible = widget.checked;
      widget.onChange(widget.checked);
    };
    this.interactive.push(boxGroup);
    this.checkboxes.push(widget);
    return widget;
  }

  /* ---------------- 内部：时间调节面板 ---------------- */

  private buildTimePanel(): void {
    // 面板底 renderOrder 10/11；面板内控件从 12 起（严格在面板之上）
    const renderOrder = PANEL_RENDER_ORDER + 2;
    this.makePanelMesh(this.timePanelGroup, 720, 380, PANEL_RENDER_ORDER);
    const title = this.makeText('时间调节', 18, PALETTE.text, 'left', renderOrder);
    title.position.set(-336, 166, 0);
    this.timePanelGroup.add(title);
    const closeButton = this.makeButton('close', 32, () => this.setTimePanelOpen(false), this.timePanelGroup, renderOrder);
    closeButton.position.set(336, 166, 0);

    const chronoTitle = this.makeText('chrono 历法', 13, PALETTE.accent, 'left', renderOrder);
    chronoTitle.position.set(-330, 124, 0);
    this.timePanelGroup.add(chronoTitle);
    for (let index = 0; index < 4; index++) {
      this.chronoValueTexts.push(this.makeText('0', 14, PALETTE.text, 'left', renderOrder));
    }
    const chronoFields: Array<{ label: string; step: (delta: number) => void }> = [
      { label: '年', step: (delta) => this.stepChrono('year', delta) },
      { label: '月', step: (delta) => this.stepChrono('month', delta) },
      { label: '日', step: (delta) => this.stepChrono('day', delta) },
      { label: '时', step: (delta) => this.stepChrono('hour', delta) },
    ];
    const fieldX = [-330, -180, -30, 120];
    for (let index = 0; index < chronoFields.length; index++) {
      this.makeFieldRow(
        chronoFields[index].label,
        fieldX[index],
        88,
        this.chronoValueTexts[index],
        () => chronoFields[index].step(-1),
        () => chronoFields[index].step(1),
        renderOrder,
      );
    }
    const applyChrono = this.makeButton('check', 30, () => this.applyChrono(), this.timePanelGroup, renderOrder);
    applyChrono.position.set(300, 88, 0);

    const lunarTitle = this.makeText('农历历法', 13, PALETTE.accent, 'left', renderOrder);
    lunarTitle.position.set(-330, 34, 0);
    this.timePanelGroup.add(lunarTitle);
    for (let index = 0; index < 5; index++) {
      this.lunarValueTexts.push(this.makeText('0', 14, PALETTE.text, 'left', renderOrder));
    }
    const lunarFields: Array<{ label: string; step: (delta: number) => void }> = [
      { label: '年', step: (delta) => this.stepLunar('year', delta) },
      { label: '月', step: (delta) => this.stepLunar('month', delta) },
      { label: '日', step: (delta) => this.stepLunar('day', delta) },
      { label: '时', step: (delta) => this.stepLunar('hour', delta) },
    ];
    for (let index = 0; index < lunarFields.length; index++) {
      this.makeFieldRow(
        lunarFields[index].label,
        fieldX[index],
        -2,
        this.lunarValueTexts[index],
        () => lunarFields[index].step(-1),
        () => lunarFields[index].step(1),
        renderOrder,
      );
    }
    this.lunarLeapText = this.makeText('闰月 关', 12, PALETTE.soft, 'left', renderOrder);
    this.lunarLeapText.position.set(244, -2, 0);
    this.timePanelGroup.add(this.lunarLeapText);
    const leapButton = this.makeButton('autorenew', 26, () => this.toggleLunarLeap(), this.timePanelGroup, renderOrder);
    leapButton.position.set(294, -2, 0);
    const applyLunar = this.makeButton('check', 30, () => this.applyLunar(), this.timePanelGroup, renderOrder);
    applyLunar.position.set(330, -2, 0);

    const ganzhiTitle = this.makeText('干支历法', 13, PALETTE.accent, 'left', renderOrder);
    ganzhiTitle.position.set(-330, -56, 0);
    this.timePanelGroup.add(ganzhiTitle);
    for (let index = 0; index < 4; index++) {
      this.ganzhiValueTexts.push(this.makeText('甲寅', 14, PALETTE.text, 'left', renderOrder));
    }
    const ganzhiFields: Array<{ label: string; step: (delta: number) => void }> = [
      { label: '年柱', step: (delta) => this.stepGanzhi('year', delta) },
      { label: '月柱', step: (delta) => this.stepGanzhi('month', delta) },
      { label: '日柱', step: (delta) => this.stepGanzhi('day', delta) },
      { label: '时', step: (delta) => this.stepGanzhi('hour', delta) },
    ];
    for (let index = 0; index < ganzhiFields.length; index++) {
      this.makeFieldRow(
        ganzhiFields[index].label,
        fieldX[index],
        -92,
        this.ganzhiValueTexts[index],
        () => ganzhiFields[index].step(-1),
        () => ganzhiFields[index].step(1),
        renderOrder,
      );
    }
    const applyGanzhi = this.makeButton('check', 30, () => this.applyGanzhi(), this.timePanelGroup, renderOrder);
    applyGanzhi.position.set(300, -92, 0);
  }

  private makeFieldRow(
    label: string,
    x: number,
    y: number,
    valueText: Text,
    onMinus: () => void,
    onPlus: () => void,
    renderOrder: number,
  ): void {
    const labelText = this.makeText(label, 13, PALETTE.soft, 'left', renderOrder);
    labelText.position.set(x, y, 0);
    this.timePanelGroup.add(labelText);
    valueText.position.set(x + 24, y, 0);
    this.timePanelGroup.add(valueText);
    const minus = this.makeButton('remove', 26, onMinus, this.timePanelGroup, renderOrder);
    minus.position.set(x + 78, y, 0);
    const plus = this.makeButton('add', 26, onPlus, this.timePanelGroup, renderOrder);
    plus.position.set(x + 108, y, 0);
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
    this.setTextObject(this.chronoValueTexts[0], String(chrono.year));
    this.setTextObject(this.chronoValueTexts[1], String(chrono.month));
    this.setTextObject(this.chronoValueTexts[2], String(chrono.day));
    this.setTextObject(this.chronoValueTexts[3], String(chrono.hour));
    const lunar = this.lunarState;
    this.setTextObject(this.lunarValueTexts[0], String(lunar.year));
    this.setTextObject(this.lunarValueTexts[1], LUNAR_MONTH_LABELS[lunar.month - 1]);
    this.setTextObject(this.lunarValueTexts[2], LUNAR_DAY_NAMES[lunar.day - 1]);
    this.setTextObject(this.lunarValueTexts[3], HOUR_BRANCH_LABELS[lunar.hourDisplay]);
    if (this.lunarLeapText) {
      this.setTextObject(this.lunarLeapText, lunar.leap ? '闰月 开' : '闰月 关');
    }
    const ganzhi = this.ganzhiState;
    this.setTextObject(this.ganzhiValueTexts[0], Trees.at(ganzhi.yearIndex).toLabel());
    this.setTextObject(this.ganzhiValueTexts[1], Trees.at(ganzhi.monthIndex).toLabel());
    this.setTextObject(this.ganzhiValueTexts[2], Trees.at(ganzhi.dayIndex).toLabel());
    this.setTextObject(this.ganzhiValueTexts[3], HOUR_BRANCH_LABELS[ganzhi.hourDisplay]);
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

  /* ---------------- 内部：设置面板 ---------------- */

  private buildSettingsPanel(): void {
    const renderOrder = PANEL_RENDER_ORDER + 2;
    const title = this.makeText('设置', 18, PALETTE.text, 'left', renderOrder);
    title.position.set(-316, 248, 0);
    this.settingsPanelGroup.add(title);
    const closeButton = this.makeButton('close', 32, () => this.setSettingsPanelOpen(false), this.settingsPanelGroup, renderOrder);
    closeButton.position.set(316, 248, 0);

    const left = -316;
    this.makeSectionTitle('显示', left, 208);
    this.makeSlider(this.settingsPanelGroup, '内部分辨率', left, 170, 0, 1, 0.01, 1,
      (value) => `${Math.round(720 + (1440 - 720) * value)}p`,
      (value) => this.hooks?.onSettingChange('resolution', value));
    this.makeDropdown(this.settingsPanelGroup, '抗锯齿', left, 132, ['无', 'MSAA', 'FXAA', 'SMAA'], 1,
      (index) => this.hooks?.onSettingChange('antialiasMode', ['none', 'msaa', 'fxaa', 'smaa'][index]), renderOrder);
    this.makeDropdown(this.settingsPanelGroup, '画质档', left, 94, ['低', '中', '高'], 2,
      (index) => this.hooks?.onSettingChange('quality', ['low', 'medium', 'high'][index]), renderOrder);
    const fullscreenButton = this.makeButton('fullscreen', 32, () => this.hooks?.onFullscreenToggle(), this.settingsPanelGroup, renderOrder);
    fullscreenButton.position.set(left + 84, 58, 0);
    this.makeSectionTitle('时间', left, 16);
    this.makeDropdown(this.settingsPanelGroup, '昼夜时长', left, -22, ['4 分钟', '12 分钟', '24 分钟'], 1,
      (index) => this.hooks?.onSettingChange('dayLengthMinutes', [4, 12, 24][index]), renderOrder);
    this.makeSlider(this.settingsPanelGroup, '速度', left, -60, 0, 8, 0.1, 1,
      (value) => `×${value.toFixed(1)}`,
      (value) => this.hooks?.onSettingChange('timeSpeed', value));
    this.makeSlider(this.settingsPanelGroup, '时刻', left, -98, 0, 1, 0.001, 0.5,
      () => this.snapshot?.clockText ?? '–',
      (value) => this.hooks?.onTimeOfDayChange(value));
    this.settingsGanzhiText.position.set(left + 84, -136, 0);
    this.settingsPanelGroup.add(this.settingsGanzhiText);
    const pauseButton = this.makeButton('pause', 32, () => this.hooks?.onPauseToggle(), this.settingsPanelGroup, renderOrder);
    pauseButton.position.set(left + 84, -174, 0);
    this.pauseIconMesh = pauseButton.children[2] as THREE.Mesh;

    const right = 24;
    this.makeSectionTitle('位置', right, 208);
    this.makeSlider(this.settingsPanelGroup, '纬度', right, 170, -90, 90, 1, 30,
      (value) => `${value}°`,
      (value) => this.hooks?.onSettingChange('latitudeDegrees', value));
    this.makeSlider(this.settingsPanelGroup, '经度', right, 132, -180, 180, 1, 0,
      (value) => `${value}°`,
      (value) => this.hooks?.onSettingChange('longitudeDegrees', value));
    this.makeSectionTitle('声音', right, 90);
    this.makeSlider(this.settingsPanelGroup, '总音量', right, 52, 0, 1, 0.05, 0.8,
      (value) => value.toFixed(2),
      (value) => this.hooks?.onSettingChange('masterVolume', value));
    this.makeCheckbox(this.settingsPanelGroup, '周转圆旋律', right, 14, true,
      (checked) => this.hooks?.onSettingChange('melodyEnabled', checked), renderOrder);
    this.makeSectionTitle('数学台', right, -28);
    const panelLabels: Array<[string, string]> = [
      ['epicycle', '周转圆动画'],
      ['spectrum', '傅里叶频谱'],
      ['spectrogram', '小波时频图'],
      ['mellin', '梅林尺度谱'],
      ['poles', '拉普拉斯极点图'],
    ];
    for (let index = 0; index < panelLabels.length; index++) {
      this.makeCheckbox(this.settingsPanelGroup, panelLabels[index][1], right, -66 - index * 34, true,
        (checked) => this.hooks?.onSettingChange(`panels.${panelLabels[index][0]}`, checked), renderOrder);
    }
    const resetButton = this.makeButton('restart_alt', 32, () => this.hooks?.onSettingsReset(), this.settingsPanelGroup, renderOrder);
    resetButton.position.set(316, -248, 0);
  }

  private makeSectionTitle(title: string, x: number, y: number): void {
    const text = this.makeText(title, 14, PALETTE.accent, 'left', PANEL_RENDER_ORDER + 2);
    text.position.set(x, y, 0);
    this.settingsPanelGroup.add(text);
  }

  private snapshotValueOf(slider: SliderWidget): number {
    const snapshot = this.snapshot;
    if (!snapshot) return slider.value;
    const index = this.sliders.indexOf(slider);
    const values: number[] = [
      snapshot.resolution,
      snapshot.timeSpeed,
      snapshot.timeOfDay,
      snapshot.latitudeDegrees,
      snapshot.longitudeDegrees,
      snapshot.masterVolume,
    ];
    return values[index] ?? slider.value;
  }

  private syncDropdowns(): void {
    if (!this.snapshot) return;
    const selected = [
      ['none', 'msaa', 'fxaa', 'smaa'].indexOf(this.snapshot.antialiasMode),
      ['low', 'medium', 'high'].indexOf(this.snapshot.quality),
      [4, 12, 24].indexOf(this.snapshot.dayLengthMinutes),
    ];
    for (let index = 0; index < this.dropdowns.length && index < selected.length; index++) {
      const dropdown = this.dropdowns[index];
      const target = selected[index] < 0 ? dropdown.selectedIndex : selected[index];
      if (target !== dropdown.selectedIndex) dropdown.setSelected(target);
    }
  }

  private syncCheckboxes(): void {
    if (!this.snapshot) return;
    const states = [
      this.snapshot.melodyEnabled,
      this.snapshot.panels.epicycle,
      this.snapshot.panels.spectrum,
      this.snapshot.panels.spectrogram,
      this.snapshot.panels.mellin,
      this.snapshot.panels.poles,
    ];
    for (let index = 0; index < this.checkboxes.length && index < states.length; index++) {
      const checkbox = this.checkboxes[index];
      if (checkbox.checked !== states[index]) {
        checkbox.checked = states[index];
        checkbox.checkMark.visible = states[index];
      }
    }
  }

  /* ---------------- 内部：罗盘面板（全屏） ---------------- */

  private buildCompassPanel(): void {
    const renderOrder = PANEL_RENDER_ORDER + 2;
    this.compassBackdrop = this.makePanelMesh(this.compassPanelGroup, 2, 2, PANEL_RENDER_ORDER);
    const title = this.makeText('罗盘 · 周转圆', 18, PALETTE.text, 'left', renderOrder);
    title.position.set(-480, 330, 0);
    this.compassPanelGroup.add(title);
    const closeButton = this.makeButton('close', 32, () => this.setCompassPanelOpen(false), this.compassPanelGroup, renderOrder);
    closeButton.position.set(480, 330, 0);
    this.compassGanzhiText = this.makeText('–', 13, PALETTE.soft, 'center', renderOrder);
    this.compassGanzhiText.position.set(0, 330, 0);
    this.compassPanelGroup.add(this.compassGanzhiText);

    for (let index = 0; index < 30; index++) {
      const text = this.makeText('–', 10, PALETTE.soft, 'center', renderOrder);
      this.compassScoreTexts.push(text);
      this.compassPanelGroup.add(text);
    }

    this.compassPanelGroup.add(this.compassCardsGroup);
    this.compassPanelGroup.add(this.compassDetailGroup);
    this.compassDetailGroup.add(this.compassEditorGroup);
  }

  private layoutCompass(): void {
    const halfWidth = this.width / 2 - 20;
    const halfHeight = this.height / 2 - 20;
    if (this.compassBackdrop) {
      this.compassBackdrop.scale.set(this.width / 2, this.height / 2, 1);
    }
    const title = this.compassPanelGroup.children.find(
      (child) => child instanceof Text && child.text === '罗盘 · 周转圆',
    ) as Text | undefined;
    if (title) title.position.set(-halfWidth, halfHeight - 4, 0);
    const closeButton = this.compassPanelGroup.children.find(
      (child) => child instanceof THREE.Group && (child.userData as { onClick?: unknown }).onClick,
    ) as THREE.Group | undefined;
    if (closeButton) closeButton.position.set(halfWidth, halfHeight - 4, 0);
    if (this.compassGanzhiText) {
      this.compassGanzhiText.position.set(0, halfHeight - 4, 0);
    }
    const scoreTop = halfHeight - 40;
    const columnWidth = (this.width - 120) / 10;
    for (let index = 0; index < 30; index++) {
      const column = Math.floor(index / 3);
      const row = index % 3;
      this.compassScoreTexts[index].position.set(
        -halfWidth + 60 + column * columnWidth,
        scoreTop - row * 16,
        0,
      );
    }
    const cardWidth = 158;
    const cardHeight = 92;
    const gridTop = scoreTop - 64;
    const columns = Math.max(1, Math.floor((this.width - 120) / (cardWidth + 12)));
    const gridWidth = columns * (cardWidth + 12) - 12;
    for (let index = 0; index < this.compassCards.length; index++) {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const x = -gridWidth / 2 + column * (cardWidth + 12) + cardWidth / 2;
      const y = gridTop - row * (cardHeight + 10) - cardHeight / 2;
      this.compassCards[index].group.position.set(x, y, 0);
      this.compassCards[index].label.position.set(x, y - cardHeight / 2 + 5, 0);
    }
    const detailTop = gridTop - Math.ceil(this.compassCards.length / columns) * (cardHeight + 10) - 30;
    this.compassDetailGroup.position.set(-halfWidth + 220, detailTop - 120, 0);
    // 分量修改组件：水平居中（内容宽约 700，组偏移 −350）并下移 50%（四分之一屏幕高）
    this.compassEditorGroup.position.set(-350, detailTop - 120 - this.height * 0.25, 0);
    // 编辑器滑杆的世界坐标随组位置变化——刷新射线拖拽基准
    for (const entry of this.compassEditorSliders) {
      entry.widget.trackLocalCenterX =
        this.compassPanelGroup.position.x + this.compassDetailGroup.position.x
        + this.compassEditorGroup.position.x + entry.localX;
    }
  }

  private rebuildCompassCards(): void {
    for (const card of this.compassCards) {
      this.compassCardsGroup.remove(card.group);
      card.group.clear();
    }
    this.compassCards = [];
    if (!this.graph) return;
    for (const componentId of this.graph.componentIds()) {
      const group = new THREE.Group();
      // 卡片分组渲染序与控件层一致，避免被罗盘全屏底盖住
      group.renderOrder = PANEL_RENDER_ORDER + 2;
      const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(158, 92), this.uiMaterial(PALETTE.panel));
      backdrop.renderOrder = PANEL_RENDER_ORDER + 2;
      group.add(backdrop);
      const chain = this.createChainDrawing(componentId, 158, 92, PANEL_RENDER_ORDER + 3);
      group.add(chain.group);
      const label = this.makeText(this.graph.getLabel(componentId), 11, PALETTE.soft, 'center', PANEL_RENDER_ORDER + 4);
      label.position.set(0, -42, 0);
      group.add(label);
      const card: CompassCard = { componentId, group, backdrop, chain, label };
      group.userData.onClick = () => this.selectComponent(componentId);
      this.interactive.push(group);
      this.compassCardsGroup.add(group);
      this.compassCards.push(card);
    }
    if (!this.selectedComponentId && this.compassCards.length > 0) {
      this.selectComponent(this.compassCards[0].componentId);
    }
    this.layoutCompass();
  }

  private selectComponent(componentId: string): void {
    this.selectedComponentId = componentId;
    for (const card of this.compassCards) {
      (card.backdrop.material as THREE.MeshBasicMaterial).color.set(
        card.componentId === componentId ? PALETTE.accentSoft : PALETTE.panel,
      );
    }
    this.rebuildCompassDetail();
    this.rebuildCompassEditor();
  }

  private rebuildCompassDetail(): void {
    for (const child of [...this.compassDetailGroup.children]) {
      if (child === this.compassEditorGroup) continue;
      this.compassDetailGroup.remove(child);
    }
    this.compassDetailChain = null;
    if (!this.graph || !this.selectedComponentId) return;
    const chain = this.createChainDrawing(this.selectedComponentId, 400, 230, PANEL_RENDER_ORDER + 3);
    this.compassDetailGroup.add(chain.group);
    this.compassDetailChain = chain;
    const label = this.makeText(
      `${this.graph.getLabel(this.selectedComponentId)} · 一整天笔尖轨迹`,
      12,
      PALETTE.soft,
      'center',
      PANEL_RENDER_ORDER + 4,
    );
    label.position.set(0, -110, 0);
    this.compassDetailGroup.add(label);
  }

  private rebuildCompassEditor(): void {
    for (const child of [...this.compassEditorGroup.children]) {
      this.compassEditorGroup.remove(child);
    }
    this.compassEditorInteractive = [];
    this.compassEditorSliders = [];
    if (!this.graph || !this.selectedComponentId) return;
    const renderOrder = PANEL_RENDER_ORDER + 2;
    if (this.compassEditorTitle) this.compassEditorTitle.dispose();
    this.compassEditorTitle = this.makeText(
      `${this.graph.getLabel(this.selectedComponentId)} · 周转圆分量`,
      13,
      PALETTE.text,
      'left',
      renderOrder,
    );
    this.compassEditorTitle.position.set(0, 40, 0);
    this.compassEditorGroup.add(this.compassEditorTitle);
    const count = this.graph.componentLayerCount(this.selectedComponentId);
    for (let index = 0; index < count; index++) {
      const layer = this.graph.componentLayer(this.selectedComponentId, index);
      if (!layer) continue;
      const rowY = 10 - index * 44;
      const layerLabel = this.makeText(`层 ${index + 1}`, 12, PALETTE.soft, 'left', renderOrder);
      layerLabel.position.set(0, rowY, 0);
      this.compassEditorGroup.add(layerLabel);
      this.makeCompactEditorSlider(
        60, rowY, 0, 12, 0.5, layer.frequency,
        (value) => value.toFixed(1),
        (value) => this.editLayer(index, value, layer.amplitude, layer.phase),
        renderOrder,
      );
      this.makeCompactEditorSlider(
        230, rowY, 0, 1.5, 0.01, layer.amplitude,
        (value) => value.toFixed(2),
        (value) => this.editLayer(index, layer.frequency, value, layer.phase),
        renderOrder,
      );
      this.makeCompactEditorSlider(
        400, rowY, 0, 6.283, 0.01, layer.phase,
        (value) => value.toFixed(2),
        (value) => this.editLayer(index, layer.frequency, layer.amplitude, value),
        renderOrder,
      );
      const deleteButton = this.makeButton('delete', 24, () => this.deleteLayer(index), this.compassEditorGroup, renderOrder);
      deleteButton.position.set(672, rowY, 0);
    }
    const addButton = this.makeButton('add', 30, () => this.addLayer(), this.compassEditorGroup, renderOrder);
    addButton.position.set(620, 10 - count * 44, 0);
    const resetButton = this.makeButton('restart_alt', 30, () => this.resetComponent(), this.compassEditorGroup, renderOrder);
    resetButton.position.set(660, 10 - count * 44, 0);
  }

  private makeCompactEditorSlider(
    x: number,
    y: number,
    minimum: number,
    maximum: number,
    step: number,
    value: number,
    format: (value: number) => string,
    onChange: (value: number) => void,
    renderOrder: number,
  ): SliderWidget {
    const trackWidth = 130;
    const localX = x + trackWidth / 2;
    const trackLocalCenterX = this.compassPanelGroup.position.x + this.compassDetailGroup.position.x
      + this.compassEditorGroup.position.x + localX;
    const trackGroup = new THREE.Group();
    // 分组渲染序与控件层一致，避免被面板底盖住
    trackGroup.renderOrder = renderOrder;
    const trackBorder = new THREE.Mesh(new THREE.PlaneGeometry(trackWidth, 7), this.uiMaterial(PALETTE.trackBorder));
    const track = new THREE.Mesh(new THREE.PlaneGeometry(trackWidth - 2, 3), this.uiMaterial(PALETTE.track));
    const thumbBorder = new THREE.Mesh(new THREE.PlaneGeometry(16, 22), this.uiMaterial(0xffffff));
    const thumb = new THREE.Mesh(new THREE.PlaneGeometry(12, 18), this.uiMaterial(PALETTE.accent));
    trackBorder.renderOrder = renderOrder;
    track.renderOrder = renderOrder + 1;
    thumbBorder.renderOrder = renderOrder + 2;
    thumb.renderOrder = renderOrder + 3;
    trackGroup.add(trackBorder, track, thumbBorder, thumb);
    trackGroup.position.set(x + trackWidth / 2, y, 0);
    this.compassEditorGroup.add(trackGroup);
    const valueText = this.makeText('–', 11, PALETTE.accentStrong, 'left', renderOrder);
    valueText.position.set(x + trackWidth + 10, y, 0);
    this.compassEditorGroup.add(valueText);
    const setValue = (next: number, fire: boolean): void => {
      const fraction = maximum === minimum ? 0.5 : (next - minimum) / (maximum - minimum);
      thumb.position.x = (fraction - 0.5) * trackWidth;
      thumbBorder.position.x = thumb.position.x;
      this.setTextObject(valueText, format(next));
      if (fire) onChange(next);
    };
    const slider: SliderWidget = {
      thumb,
      trackLocalCenterX,
      trackWidth,
      minimum,
      maximum,
      step,
      value,
      valueText,
      format,
      onChange,
      setValue,
    };
    slider.setValue(value, false);
    const beginDrag = () => {
      this.activeSlider = slider;
      this.sliderOwnerGroup = this.compassPanelGroup;
    };
    track.userData.onClick = beginDrag;
    thumb.userData.onClick = beginDrag;
    // 任意子部件被点中都能开始拖拽
    trackGroup.userData.onClick = beginDrag;
    this.compassEditorInteractive.push(trackGroup);
    this.compassEditorSliders.push({ widget: slider, localX });
    return slider;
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
    if (this.compassGanzhiText) {
      this.setTextObject(
        this.compassGanzhiText,
        `${ganzhi.year}年 ${ganzhi.month}月 ${ganzhi.day}日 ${ganzhi.hour}时 ｜ ${ganzhi.termName} ｜ ${ganzhi.lunarMonthName}`,
      );
    }
    const scores = this.calendar.stemScores(this.lastTimestamp);
    for (let stemIndex = 0; stemIndex < 10; stemIndex++) {
      this.setTextObject(this.compassScoreTexts[stemIndex * 3], TrunkNames[stemIndex]);
      this.setTextObject(
        this.compassScoreTexts[stemIndex * 3 + 1],
        this.formatComplex(scores.similarity[stemIndex]),
      );
      this.setTextObject(
        this.compassScoreTexts[stemIndex * 3 + 2],
        this.formatComplex(scores.tendency[stemIndex]),
      );
    }
  }

  private formatComplex(value: { real: number; imaginary: number }): string {
    const imaginaryText = `${value.imaginary >= 0 ? '+' : ''}${value.imaginary.toFixed(2)}i`;
    return `${value.real.toFixed(2)}${imaginaryText}`;
  }

  /* ---------------- 内部：周转圆链绘制 ---------------- */

  private createChainDrawing(componentId: string, boxWidth: number, boxHeight: number, renderOrder: number): ChainItem {
    const group = new THREE.Group();
    // 分组渲染序与所在卡片/分组层一致
    group.renderOrder = renderOrder;
    let extent = 0;
    const layerCount = this.graph!.componentLayerCount(componentId);
    for (let index = 0; index < layerCount; index++) {
      const layer = this.graph!.componentLayer(componentId, index);
      if (layer) extent += Math.abs(layer.amplitude);
    }
    const scale = (Math.min(boxWidth, boxHeight) * 0.42) / Math.max(extent, 1);

    const tracePositions = new Float32Array(TRACE_POINT_COUNT * 3);
    for (let index = 0; index < TRACE_POINT_COUNT; index++) {
      const trace = this.graph!.evaluate(componentId, index / (TRACE_POINT_COUNT - 1));
      tracePositions[index * 3] = trace.real * scale;
      tracePositions[index * 3 + 1] = trace.imaginary * scale;
      tracePositions[index * 3 + 2] = 0;
    }
    const traceGeometry = new THREE.BufferGeometry();
    traceGeometry.setAttribute('position', new THREE.BufferAttribute(tracePositions, 3));
    const trace = new THREE.Line(
      traceGeometry,
      new THREE.LineBasicMaterial({
        color: 0x1f7fc9,
        transparent: true,
        opacity: 0.5,
        depthTest: false,
        depthWrite: false,
      }),
    );
    trace.renderOrder = renderOrder;
    group.add(trace);

    const circles: THREE.Line[] = [];
    const circlePositions: Float32Array[] = [];
    const arms: THREE.Line[] = [];
    const armPositions: Float32Array[] = [];
    for (let index = 0; index < layerCount; index++) {
      const circlePositionsLayer = new Float32Array(CIRCLE_POINT_COUNT * 3);
      const circleGeometry = new THREE.BufferGeometry();
      circleGeometry.setAttribute('position', new THREE.BufferAttribute(circlePositionsLayer, 3));
      const circle = new THREE.Line(
        circleGeometry,
        new THREE.LineBasicMaterial({
          color: 0xd9951f,
          transparent: true,
          opacity: 0.9,
          depthTest: false,
          depthWrite: false,
        }),
      );
      circle.renderOrder = renderOrder + 1;
      circles.push(circle);
      circlePositions.push(circlePositionsLayer);
      group.add(circle);
      const armPositionsLayer = new Float32Array(6);
      const armGeometry = new THREE.BufferGeometry();
      armGeometry.setAttribute('position', new THREE.BufferAttribute(armPositionsLayer, 3));
      const arm = new THREE.Line(
        armGeometry,
        new THREE.LineBasicMaterial({
          color: 0x1f7fc9,
          transparent: true,
          opacity: 0.95,
          depthTest: false,
          depthWrite: false,
        }),
      );
      arm.renderOrder = renderOrder + 1;
      arms.push(arm);
      armPositions.push(armPositionsLayer);
      group.add(arm);
    }
    const jointPositions = new Float32Array(layerCount * 3);
    const jointGeometry = new THREE.BufferGeometry();
    jointGeometry.setAttribute('position', new THREE.BufferAttribute(jointPositions, 3));
    const joints = new THREE.Points(
      jointGeometry,
      new THREE.PointsMaterial({
        color: 0x22303e,
        size: 3.5,
        sizeAttenuation: false,
        depthTest: false,
        depthWrite: false,
      }),
    );
    joints.renderOrder = renderOrder + 2;
    group.add(joints);

    return {
      componentId,
      group,
      trace,
      circles,
      circlePositions,
      arms,
      armPositions,
      joints,
      jointPositions,
      scale,
    };
  }

  private rebuildHudChains(): void {
    for (const chain of this.chains) {
      this.chainGroup.remove(chain.group);
      chain.group.clear();
    }
    this.chains = [];
    for (const label of this.chainLabels) {
      this.chainGroup.remove(label);
      label.dispose();
    }
    this.chainLabels = [];
    if (!this.graph) return;
    const celestialIds = this.graph.componentIds().slice(0, 10);
    for (const componentId of celestialIds) {
      const chain = this.createChainDrawing(componentId, CHAIN_BOX_WIDTH, CHAIN_BOX_HEIGHT, 2);
      this.chains.push(chain);
      this.chainGroup.add(chain.group);
      const label = this.makeText(this.graph.getLabel(componentId), 11, PALETTE.soft, 'center', 3);
      this.chainGroup.add(label);
      this.chainLabels.push(label);
    }
    this.layout();
  }

  private updateHudChains(): void {
    if (!this.graph) return;
    for (const chain of this.chains) {
      const layerCount = this.graph.componentLayerCount(chain.componentId);
      if (layerCount !== chain.circlePositions.length) {
        this.rebuildHudChains();
        return;
      }
      this.updateChainDrawing(chain);
    }
  }

  private updateCompassCardChains(): void {
    for (const card of this.compassCards) {
      const layerCount = this.graph?.componentLayerCount(card.componentId) ?? 0;
      if (layerCount !== card.chain.circlePositions.length) {
        this.rebuildCompassCards();
        return;
      }
      this.updateChainDrawing(card.chain);
    }
  }

  private updateChainDrawing(chain: ChainItem): void {
    if (!this.graph) return;
    let jointX = 0;
    let jointY = 0;
    const layerCount = chain.circlePositions.length;
    for (let layerIndex = 0; layerIndex < layerCount; layerIndex++) {
      const contribution = this.graph.evaluateLayer(chain.componentId, layerIndex, this.visualTime);
      const radius = contribution.magnitude() * chain.scale;
      const circlePositions = chain.circlePositions[layerIndex];
      for (let pointIndex = 0; pointIndex < CIRCLE_POINT_COUNT; pointIndex++) {
        const angle = (pointIndex / CIRCLE_POINT_COUNT) * Math.PI * 2;
        circlePositions[pointIndex * 3] = jointX + Math.cos(angle) * radius;
        circlePositions[pointIndex * 3 + 1] = jointY + Math.sin(angle) * radius;
        circlePositions[pointIndex * 3 + 2] = 0;
      }
      (chain.circles[layerIndex].geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      const nextX = jointX + contribution.real * chain.scale;
      const nextY = jointY + contribution.imaginary * chain.scale;
      const armPositions = chain.armPositions[layerIndex];
      armPositions[0] = jointX;
      armPositions[1] = jointY;
      armPositions[2] = 0;
      armPositions[3] = nextX;
      armPositions[4] = nextY;
      armPositions[5] = 0;
      (chain.arms[layerIndex].geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      chain.jointPositions[layerIndex * 3] = nextX;
      chain.jointPositions[layerIndex * 3 + 1] = nextY;
      chain.jointPositions[layerIndex * 3 + 2] = 0;
      jointX = nextX;
      jointY = nextY;
    }
    (chain.joints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}
