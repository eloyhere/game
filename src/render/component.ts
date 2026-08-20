/**
 * 周期数学 · MaterialUI 组件系统（render/component.ts）
 *
 * 根容器就是 View / ViewGroup 本身（无独立根容器类）：任意 View 调用 attachHost()
 * 即成为根视图，接管 场景/相机/渲染器/指针事件/层级分配；其余视图通过 addView
 * 挂进树。图标统一使用 Google Material Symbols 字体（画布纹理，IconView）。
 *
 * 组件：
 *   基础   View、ViewGroup
 *   布局   FrameLayout（重叠布局：children 数组即层级队列，后添加覆盖先添加，
 *          bringToFront 移队尾）、LinearLayout、ConstraintLayout、
 *          CoordinatorLayout（SnackBar 停靠浮动按钮上方等协调行为）
 *   视觉   IconView（Google 图标字体）、ImageView（位图）、TextView（文字）、
 *          BackgroundView、ForegroundView、RippleView、CardView、SpinnerView（旋转加载环）
 *   控件   ButtonView、TextInputView、NumberPicker、SeekView（滑杆）、DropdownView、
 *          Select、AutoCompleteView、FloatButtonView（圆形悬浮按钮）、SnackBar（底部提示条）、
 *          TabLayout（页签条）、ViewPager（可滑动页面）
 *   集合   RecyclerView（虚拟化滚动列表）、TableView（ColumnView/RowView/CellView）、
 *          DialogView（模态对话框）、ThemeView（主题颜色配置存储 + 主题下拉框）
 *
 * 事件（render/event.ts）：鼠标/触摸统一为 单击/双击/右键/拖拽/长按，绑定到组件。
 *
 * 通用能力：
 *   - 除 IconView 外所有组件都有 icon 属性（IconView），setIcon/setIconGlyph 便捷设置；
 *   - BackgroundView / ForegroundView 提供 setColor / setImage / setImageSource /
 *     setImageBase64；两者（及所有 View）还提供 setRipple（按压涟漪）；
 *   - 所有 View 都有 measure()（wrap_content）、setVisible/setInteractive、
 *     setOnPress/setOnClickListener/setOnDragListener。
 *
 * 层级模型（队列语义，无 raiseToTop）：
 *   1. three r185 起 Group.renderOrder 覆盖后代透明排序主键：View.node 是 Group，
 *      层级 layer 赋给 node.renderOrder，后代网格整体继承。
 *   2. 层级顺序 = 父容器 children 数组顺序（队列）：addView 追加到队尾并分配
 *      最高层；FrameLayout.bringToFront(view) 把成员移到队尾并提升整棵子树——
 *      这就是处理层级冲突的全部机制；弹出层通过“门户”（临时挂到根 FrameLayout
 *      队尾）盖住所有先建控件。
 *   3. Raycaster 不跳过 visible=false：命中平面挂在场景根上，逐视图按“自身及全部
 *      祖先可见”过滤；标记透明背景（setTransparentBackground）的视图命中时穿透到
 *      其背后的视图，直到命中不透明视图（绘制侧本就按透明管线逐层混合，即
 *      “画到背后直到不透明”）。
 *   4. 统一输入事件见 render/event.ts：单击/双击/右键/拖拽/长按，绑定到组件。
 *   5. Window.resize 事件被宿主捕获并派发（Resize 事件）：注册的组件重新 measure，
 *      同时整棵视图树重新布局（layoutTree → 各布局器重新 measure 子组件）。
 * 数据绑定（render/bind.ts）：Proxy 实现 useReference / useAttribute / useFunction。
 *
 * 编码约定：一律使用箭头函数（禁止 function 关键字，避免 this 二义性）；
 * 用 (void 0) 表示 undefined 值（如 a === (void 0)）。
 *
 * 坐标系：布局内部用屏幕像素（左上角原点，y 向下）；写入节点时翻转为
 * OpenGL 世界坐标（相机 top=height，+y 向上），文字/图标/曲线保持正向。
 */
import * as THREE from 'three';
import { Text } from 'troika-three-text';
import { UnifiedInput } from './event.ts';

/* ================= 文本后端（默认 troika；可注入 mock 用于无头测试） ================= */

export interface TextHandle {
  readonly node: THREE.Object3D;
  setText(text: string): void;
  setColor(color: string | number): void;
  measure(): { width: number; height: number };
  dispose(): void;
}

export type TextAnchorX = 'left' | 'center';
export type TextAnchorY = 'top' | 'middle' | 'bottom';

export interface TextBackend {
  create(
    text: string,
    fontSize: number,
    color: string | number,
    anchorX: TextAnchorX,
    anchorY: TextAnchorY,
  ): TextHandle;
}

/** 默认后端：troika-three-text（透明、关深度） */
export const troikaTextBackend: TextBackend = {
  create(text, fontSize, color, anchorX, anchorY) {
    const label = new Text();
    label.text = text;
    label.fontSize = fontSize;
    label.color = color;
    label.anchorX = anchorX;
    label.anchorY = anchorY;
    label.sync();
    const material = label.material as THREE.Material;
    material.transparent = true;
    material.depthTest = false;
    material.depthWrite = false;
    (material as { needsUpdate?: boolean }).needsUpdate = true;
    return {
      node: label,
      setText(next) {
        if (label.text === next) return;
        label.text = next;
        label.sync();
        (label.material as { needsUpdate?: boolean }).needsUpdate = true;
      },
      setColor(next) {
        if (label.color === next) return;
        label.color = next;
        label.sync();
      },
      measure() {
        label.sync();
        const info = (label as unknown as { textRenderInfo?: { visibleBounds?: number[] } }).textRenderInfo;
        if (info?.visibleBounds) {
          return {
            width: info.visibleBounds[2] - info.visibleBounds[0],
            height: info.visibleBounds[3] - info.visibleBounds[1],
          };
        }
        return { width: text.length * fontSize * 0.6, height: fontSize };
      },
      dispose() {
        label.dispose();
      },
    };
  },
};

/* ================= 图标工厂（Google Material Symbols 画布纹理；可注入 mock） ================= */

export type IconFactory = (glyph: string, color: string) => THREE.Texture;

const defaultIconCache = new Map<string, THREE.CanvasTexture>();
/** Google 图标字体工厂：Material Symbols Outlined（index.html 已预载） */
export const canvasIconFactory: IconFactory = (glyph, color) => {
  const key = `${glyph}:${color}`;
  const cached = defaultIconCache.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d')!;
  context.fillStyle = color;
  context.font = '44px "Material Symbols Outlined"';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(glyph, 32, 32);
  // 图标字体可能尚未就绪：尝试显式加载（不阻塞渲染）
  if (typeof document !== 'undefined' && document.fonts?.load) {
    void document.fonts.load('44px "Material Symbols Outlined"').catch(() => (void 0));
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  defaultIconCache.set(key, texture);
  return texture;
};

/* ================= 调色板 ================= */

export const MaterialColors = {
  primary: 0x2f86d8,
  primaryStrong: 0x1f6fbe,
  primarySoft: 0xe8f3fc,
  panel: 0xffffff,
  borderSolid: 0xc9def4,
  border: 0x2f86d8,
  text: '#22303e',
  textSoft: '#5a7188',
  track: 0xa9c6e8,
  trackBorder: 0x8fb4dd,
  overlay: 0x000000,
} as const;

export const colorToCss = (color: string | number): string =>
  typeof color === 'string' ? color : `#${color.toString(16).padStart(6, '0')}`;

/* ================= 基础工具 ================= */

const Z_STEP = 0.004;

const uiMaterial = (color: number | string, opacity = 1): THREE.MeshBasicMaterial =>
  new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthTest: false,
    depthWrite: false,
  });

const roundedRectGeometry = (width: number, height: number, radius: number): THREE.BufferGeometry => {
  if (radius <= 0) return new THREE.PlaneGeometry(width, height);
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const r = Math.max(0, Math.min(radius, halfWidth, halfHeight));
  const shape = new THREE.Shape();
  shape.moveTo(-halfWidth + r, -halfHeight);
  shape.lineTo(halfWidth - r, -halfHeight);
  shape.quadraticCurveTo(halfWidth, -halfHeight, halfWidth, -halfHeight + r);
  shape.lineTo(halfWidth, halfHeight - r);
  shape.quadraticCurveTo(halfWidth, halfHeight, halfWidth - r, halfHeight);
  shape.lineTo(-halfWidth + r, halfHeight);
  shape.quadraticCurveTo(-halfWidth, halfHeight, -halfWidth, halfHeight - r);
  shape.lineTo(-halfWidth, -halfHeight + r);
  shape.quadraticCurveTo(-halfWidth, -halfHeight, -halfWidth + r, -halfHeight);
  return new THREE.ShapeGeometry(shape);
};

export interface Size {
  width: number;
  height: number;
}

export interface DragListener {
  onDragStart(clientX: number, clientY: number): void;
  onDragMove(dx: number, dy: number, clientX: number, clientY: number): void;
  onDragEnd(): void;
}

/* ================= 宿主（根视图持有；无独立根容器类） ================= */

export interface HostOptions {
  canvas?: HTMLCanvasElement;
  width?: number;
  height?: number;
  renderer?: THREE.WebGLRenderer;
  camera?: THREE.OrthographicCamera;
  scene?: THREE.Scene;
  texts?: TextBackend;
  iconFactory?: IconFactory;
  /** 指针锁定时忽略 UI 事件（嵌入游戏时开启） */
  ignoreWhenPointerLocked?: boolean;
}

/** 根视图创建的宿主上下文（内部使用；通过 attachHost 注入到整棵视图树） */
export interface HostContext {
  root: View;
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer | null;
  camera: THREE.OrthographicCamera;
  canvas: HTMLCanvasElement | null;
  texts: TextBackend;
  iconFactory: IconFactory;
  width: number;
  height: number;
  layerCounter: number;
  interactiveViews: Set<View>;
  outsideClickListeners: Set<(hit: View | null) => void>;
  resizeListeners: Set<(width: number, height: number) => void>;
  hoveredView: View | null;
  unified: UnifiedInput;
  ignoreWhenPointerLocked: boolean;
  listeners: Array<[EventTarget, string, EventListener]>;
  disposed: boolean;
  layingOut: boolean;
}

const createHost = (root: View, options: HostOptions): HostContext => {
  const canvas = options.canvas ?? null;
  const width = options.width ?? (canvas?.clientWidth || 1);
  const height = options.height ?? (canvas?.clientHeight || 1);
  const camera = options.camera ?? new THREE.OrthographicCamera(0, width, height, 0, 0.1, 40);
  camera.position.z = 10;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  const renderer = options.renderer ?? (canvas
    ? new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true })
    : null);
  if (renderer) {
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
  }
  const host: HostContext = {
    root,
    scene: options.scene ?? new THREE.Scene(),
    renderer,
    camera,
    canvas,
    texts: options.texts ?? troikaTextBackend,
    iconFactory: options.iconFactory ?? canvasIconFactory,
    width,
    height,
    layerCounter: 0,
    interactiveViews: new Set(),
    outsideClickListeners: new Set(),
    resizeListeners: new Set(),
    hoveredView: null,
    unified: new UnifiedInput(root, { ignoreWhenPointerLocked: options.ignoreWhenPointerLocked ?? true }),
    ignoreWhenPointerLocked: options.ignoreWhenPointerLocked ?? true,
    listeners: [],
    disposed: false,
    layingOut: false,
  };
  host.scene.add(root.node);
  bindHostEvents(host);
  return host;
}

const bindHostEvents = (host: HostContext): void => {
  if (typeof window === 'undefined') return;
  const bind = (target: EventTarget, type: string, listener: EventListener): void => {
    target.addEventListener(type, listener);
    host.listeners.push([target, type, listener]);
  };
  bind(window, 'pointerdown', (event) => host.unified.handlePointerDown(event as PointerEvent));
  bind(window, 'pointermove', (event) => host.unified.handlePointerMove(event as PointerEvent));
  bind(window, 'pointerup', (event) => host.unified.handlePointerUp(event as PointerEvent));
  bind(window, 'pointercancel', () => host.unified.handlePointerCancel());
  bind(window, 'wheel', (event) => host.unified.handleWheel(event as WheelEvent));
  // 捕获 Window.resize 并派发 Resize 事件：根视图重设尺寸 → 全树重新 measure；
  // 注册了 onResize 的组件再收到一次通知
  bind(window, 'resize', () => {
    host.root.resize(window.innerWidth, window.innerHeight);
  });
};

const hitTestHost = (host: HostContext, clientX: number, clientY: number): View | null => {
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const planes: THREE.Mesh[] = [];
  for (const view of host.interactiveViews) {
    if (!view.isEffectivelyVisible()) continue;
    const plane = view.getHitPlane();
    if (plane) planes.push(plane);
  }
  if (planes.length === 0) return null;
  // 相机 top=height/bottom=0（世界 +y 向上）：NDC y = 1 − 2·clientY/height
  // （屏幕顶部 NDC +1）；命中平面按世界坐标摆放，两者一致
  pointer.set((clientX / host.width) * 2 - 1, -(clientY / host.height) * 2 + 1);
  raycaster.setFromCamera(pointer, host.camera);
  const hits = raycaster.intersectObjects(planes, false);
  if (hits.length === 0) return null;
  // 透明背景穿透：命中透明视图时继续向下找，直到不透明视图
  for (const hit of hits) {
    const view = (hit.object.userData as { view?: View }).view;
    if (!view) continue;
    if (!view.transparentBackground) return view;
  }
  return null;
}

/* ================= View（根容器能力 + 通用组件基类） ================= */

export class View {
  readonly node = new THREE.Group();
  parent: View | null = null;
  /** 相对父容器左上角 */
  x = 0;
  y = 0;
  width = 0;
  height = 0;
  /** 布局后写入的绝对屏幕坐标（左上角） */
  absX = 0;
  absY = 0;
  /** 全局层级：决定绘制顺序与射线优先级（越大越靠前） */
  layer = 0;
  /** 相对父容器的层差（raiseToTop 时保持子层相对关系） */
  layerOffset = 0;
  visible = true;
  interactive = false;
  /** 透明背景：命中时穿透到背后的视图（直到不透明） */
  transparentBackground = false;
  /** 通用图标属性（除 IconView 外所有组件都有） */
  icon: IconView | null = null;
  rippleView: RippleView | null = null;
  /** 命中回调：按下即触发 */
  onPress: (() => void) | null = null;
  /** 命中回调：在视图内按下并松开（标准点击语义） */
  onRelease: (() => void) | null = null;
  dragListener: DragListener | null = null;
  onWheel: ((deltaY: number) => void) | null = null;
  /** 统一事件（render/event.ts）：单击（鼠标左键 + 触摸单击） */
  onSingleClick: (() => void) | null = null;
  /** 统一事件：双击（鼠标左键双击 + 触摸双击） */
  onDoubleClick: (() => void) | null = null;
  /** 统一事件：右键点击 */
  onRightClick: (() => void) | null = null;
  /** 统一事件：长按 */
  onLongPress: (() => void) | null = null;
  /** Resize 事件（Window.resize 派发，注册后组件随全树重新 measure 并收到通知） */
  onResize: ((width: number, height: number) => void) | null = null;

  /** 根视图的宿主上下文（attach 后由根注入） */
  protected hostCtx: HostContext | null = null;
  private hitPlane: THREE.Mesh | null = null;
  private disposed = false;
  /** 子树是否已挂载宿主（内部：addView 转移挂载时判断） */
  treeAttached = false;

  /* ---------- 根容器能力（任意 View/ViewGroup 都能成为根） ---------- */

  /** 让当前视图成为根容器：接管场景/相机/渲染器/输入（替代旧 MaterialUI 类） */
  attachHost(options: HostOptions = {}): this {
    if (this.hostCtx) throw new Error('视图已挂载宿主');
    this.hostCtx = createHost(this, options);
    this.attachTree(this.hostCtx);
    this.requestLayout();
    return this;
  }

  resize(width: number, height: number): void {
    const host = this.hostCtx;
    if (!host) return;
    host.width = width;
    host.height = height;
    host.camera.left = 0;
    host.camera.right = width;
    host.camera.top = height;
    host.camera.bottom = 0;
    host.camera.updateProjectionMatrix();
    host.camera.updateMatrixWorld(true);
    host.renderer?.setSize(width, height, false);
    this.setSize(width, height);
    // 全树重新 measure（layoutTree → 各布局器重新 measure 子组件）
    this.requestLayout();
    // 派发 Resize 事件：注册了 onResize 的组件收到通知
    for (const listener of [...host.resizeListeners]) listener(width, height);
  }

  render(): void {
    const host = this.hostCtx;
    host?.renderer?.render(host.scene, host.camera);
  }

  update(deltaTime: number): void {
    const host = this.hostCtx;
    if (host) host.root.updateTree(deltaTime);
  }

  hitTest(clientX: number, clientY: number): View | null {
    const host = this.hostCtx;
    return host ? hitTestHost(host, clientX, clientY) : null;
  }

  dispatchPointer(type: 'down' | 'move' | 'up', clientX: number, clientY: number, button = 0): void {
    this.hostCtx?.unified.simulate(type, clientX, clientY, button);
  }

  /** 通知弹出层等外部点击监听器（内部：UnifiedInput 使用） */
  emitOutsideClick(hit: View | null): void {
    for (const listener of [...(this.hostCtx?.outsideClickListeners ?? [])]) listener(hit);
  }

  addOutsideClickListener(listener: (hit: View | null) => void): void {
    this.hostCtx?.outsideClickListeners.add(listener);
  }

  removeOutsideClickListener(listener: (hit: View | null) => void): void {
    this.hostCtx?.outsideClickListeners.delete(listener);
  }

  /** 销毁宿主（仅根视图）；普通视图请用 detach() */
  disposeHost(): void {
    const host = this.hostCtx;
    if (!host || host.root !== this) return;
    for (const [target, type, listener] of host.listeners) target.removeEventListener(type, listener);
    host.listeners = [];
    host.disposed = true;
    this.detachTree();
    host.scene.remove(this.node);
    host.renderer?.dispose();
    this.hostCtx = null;
  }

  /** 请求整树布局（根视图执行；布局期间调用只跳过不重入） */
  requestLayout(): void {
    const host = this.hostCtx;
    if (!host || host.disposed || host.layingOut) return;
    host.layingOut = true;
    try {
      host.root.layoutTree(0, 0);
      host.scene.updateMatrixWorld(true);
    } finally {
      host.layingOut = false;
    }
  }

  private allocateLayer(host: HostContext): number {
    host.layerCounter += 1;
    return host.layerCounter;
  }

  /** 上下文快捷访问（attach 后有效） */
  protected get ctx(): HostContext {
    if (!this.hostCtx) throw new Error('视图尚未挂载');
    return this.hostCtx;
  }

  /* ---------- 挂载 / 布局 / 更新 ---------- */

  /** 整棵子树挂载到宿主：分配层级、构建内容（内部使用；幂等：build 期间 addView 的子视图已挂载） */
  attachTree(host: HostContext): void {
    if (this.treeAttached) return;
    this.treeAttached = true;
    this.hostCtx = host;
    this.layer = this.parent ? this.allocateLayer(host) : 0;
    this.layerOffset = this.layer - (this.parent?.layer ?? 0);
    this.build(host);
    this.refreshHitPlane();
    if (this.interactive) host.interactiveViews.add(this);
    if (this.onResize) host.resizeListeners.add(this.onResize);
    if (this.icon) this.attachExtra(host, this.icon);
    if (this.rippleView) this.attachExtra(host, this.rippleView);
    if (this instanceof ViewGroup) {
      for (const child of this.children) child.attachTree(host);
    }
  }

  private attachExtra(host: HostContext, extra: View): void {
    extra.parent = this;
    this.node.add(extra.node);
    extra.attachTree(host);
  }

  /** 整棵子树卸载并销毁（内部使用） */
  detachTree(): void {
    if (!this.treeAttached) return;
    this.treeAttached = false;
    if (this.hostCtx && this.interactive) this.hostCtx.interactiveViews.delete(this);
    if (this.hostCtx && this.onResize) this.hostCtx.resizeListeners.delete(this.onResize);
    if (this.icon) {
      this.icon.detachTree();
      this.icon.parent = null;
    }
    if (this.rippleView) {
      this.rippleView.detachTree();
      this.rippleView.parent = null;
    }
    if (this instanceof ViewGroup) {
      for (const child of [...this.children]) {
        child.detachTree();
        child.parent = null;
      }
    }
    this.dispose();
    this.hostCtx = null;
  }

  /** 从树上摘除并销毁（自动从父容器移除） */
  detach(): void {
    if (this.parent instanceof ViewGroup) {
      this.parent.removeView(this);
      return;
    }
    if (this.parent) {
      // 由 icon/ripple 槽位持有：从父节点移除并清理槽位
      this.parent.node.remove(this.node);
      this.parent.clearExtra(this);
      this.parent = null;
    }
    this.detachTree();
  }

  /** icon/ripple 槽位被 detach 时回调（基类清理对应槽位；ViewGroup 转移挂载时使用） */
  clearExtra(extra: View): void {
    if (this.icon === extra) this.icon = null;
    if (this.rippleView === extra) this.rippleView = null;
  }

  protected build(_host: HostContext): void {}

  /** 子类在自身定位后可追加的自定义布局（如居中前景/图标） */
  protected onLayout(): void {}

  /** 定位 icon 与 ripple（默认：icon 居中、ripple 充满视图） */
  protected layoutExtras(): void {
    if (this.icon) {
      const size = this.icon.measure();
      this.icon.setSize(Math.max(size.width, 1), Math.max(size.height, 1));
      this.icon.setPosition((this.width - this.icon.width) / 2, (this.height - this.icon.height) / 2);
    }
    if (this.rippleView) {
      this.rippleView.setSize(Math.max(this.width, 1), Math.max(this.height, 1));
      this.rippleView.setPosition(0, 0);
    }
  }

  /** 递归布局：节点位置 = 自身中心相对父容器左上角 */
  layoutTree(absX: number, absY: number): void {
    this.absX = absX + this.x;
    this.absY = absY + this.y;
    this.node.visible = this.visible;
    this.node.renderOrder = this.layer;
    const parentCenterX = this.parent ? this.parent.width / 2 : 0;
    const parentCenterY = this.parent ? this.parent.height / 2 : 0;
    const hostHeight = this.hostCtx?.height ?? 0;
    // 世界坐标采用 OpenGL 约定（+y 向上，相机 top=height）：写入节点时把
    // 屏幕坐标（y 向下）翻转为世界坐标；根视图用绝对屏幕中心，子视图用相对中心
    this.node.position.set(
      this.absX + this.width / 2 - (absX + parentCenterX),
      this.parent
        ? -((this.absY + this.height / 2) - (absY + parentCenterY))
        : hostHeight - (this.absY + this.height / 2),
      this.layer * Z_STEP,
    );
    // 命中平面挂在场景根上（世界坐标 = OpenGL 坐标）：隐藏子树不会穿透
    if (this.hitPlane) {
      this.hitPlane.position.set(
        this.absX + this.width / 2,
        hostHeight - (this.absY + this.height / 2),
        this.layer * Z_STEP,
      );
    }
    this.layoutExtras();
    if (this.icon) this.icon.layoutTree(this.absX, this.absY);
    if (this.rippleView) this.rippleView.layoutTree(this.absX, this.absY);
    this.onLayout();
  }

  updateTree(deltaTime: number): void {
    this.onUpdate(deltaTime);
    this.icon?.updateTree(deltaTime);
    this.rippleView?.updateTree(deltaTime);
  }

  protected onUpdate(_deltaTime: number): void {}

  /** 视图自身及其全部祖先都可见（three 射线不跳过 invisible，命中前必须过滤） */
  isEffectivelyVisible(): boolean {
    let current: View | null = this;
    while (current) {
      if (!current.visible) return false;
      current = current.parent;
    }
    return true;
  }

  /** 以 base 作为本视图的新层级，向下按各自 layerOffset 递归（bringToFront/转移挂载使用） */
  applyLayerFromBase(base: number): void {
    this.layer = base;
    this.node.renderOrder = this.layer;
    this.node.position.z = this.layer * Z_STEP;
    if (this.hitPlane) this.hitPlane.position.z = this.layer * Z_STEP;
    if (this.icon) this.icon.applyLayerFromBase(this.layer + this.icon.layerOffset);
    if (this.rippleView) this.rippleView.applyLayerFromBase(this.layer + this.rippleView.layerOffset);
    if (this instanceof ViewGroup) {
      for (const child of this.children) child.applyLayerFromBase(this.layer + child.layerOffset);
    }
  }

  /* ---------- 通用 API ---------- */

  setPosition(x: number, y: number): this {
    this.x = x;
    this.y = y;
    this.requestLayout();
    return this;
  }

  setSize(width: number, height: number): this {
    this.width = width;
    this.height = height;
    this.refreshHitPlane();
    this.requestLayout();
    return this;
  }

  setVisible(visible: boolean): this {
    this.visible = visible;
    this.node.visible = visible;
    return this;
  }

  setInteractive(interactive: boolean): this {
    if (this.interactive === interactive) return this;
    this.interactive = interactive;
    if (interactive && this.hostCtx) this.hostCtx.interactiveViews.add(this);
    else if (!interactive && this.hostCtx) this.hostCtx.interactiveViews.delete(this);
    this.refreshHitPlane();
    return this;
  }

  setOnPress(callback: (() => void) | null): this {
    this.onPress = callback;
    return this;
  }

  setOnClickListener(callback: (() => void) | null): this {
    this.onRelease = callback;
    return this;
  }

  /** 绑定统一事件：单击（鼠标左键 + 触摸单击） */
  setOnSingleClickListener(callback: (() => void) | null): this {
    this.onSingleClick = callback;
    return this;
  }

  /** 绑定统一事件：双击（鼠标左键双击 + 触摸双击） */
  setOnDoubleClickListener(callback: (() => void) | null): this {
    this.onDoubleClick = callback;
    return this;
  }

  /** 绑定统一事件：右键点击 */
  setOnRightClickListener(callback: (() => void) | null): this {
    this.onRightClick = callback;
    return this;
  }

  /** 绑定统一事件：长按 */
  setOnLongPressListener(callback: (() => void) | null): this {
    this.onLongPress = callback;
    return this;
  }

  /** 注册 Resize 事件：Window.resize 派发时回调（全树会自动重新 measure） */
  setOnResizeListener(callback: ((width: number, height: number) => void) | null): this {
    if (this.onResize && this.hostCtx) this.hostCtx.resizeListeners.delete(this.onResize);
    this.onResize = callback;
    if (callback && this.hostCtx) this.hostCtx.resizeListeners.add(callback);
    return this;
  }

  /** 透明背景：命中时穿透到背后的视图（直到不透明） */
  setTransparentBackground(transparent: boolean): this {
    this.transparentBackground = transparent;
    return this;
  }

  setOnDragListener(listener: DragListener | null): this {
    this.dragListener = listener;
    return this;
  }

  setOnWheelListener(listener: ((deltaY: number) => void) | null): this {
    this.onWheel = listener;
    return this;
  }

  /** 设置通用 icon 属性（IconView） */
  setIcon(iconView: IconView | null): this {
    if (this.icon) {
      const old = this.icon;
      this.icon = null;
      this.node.remove(old.node);
      if (this.hostCtx) old.detachTree();
      old.parent = null;
    }
    this.icon = iconView;
    if (iconView) {
      iconView.parent = this;
      this.node.add(iconView.node);
      if (this.hostCtx) iconView.attachTree(this.hostCtx);
    }
    this.requestLayout();
    return this;
  }

  /** 便捷：用 Google 图标字体字形创建并设置 icon */
  setIconGlyph(glyph: string, color: string | number = MaterialColors.primaryStrong, size = 18): this {
    return this.setIcon(new IconView(glyph, color, size));
  }

  /** 按压涟漪（BackgroundView/ForegroundView 等所有组件可用） */
  setRipple(options: { color?: number; duration?: number } | boolean = {}): this {
    const opts = typeof options === 'boolean' ? (options ? {} : null) : options;
    if (!opts) {
      if (this.rippleView) {
        const old = this.rippleView;
        this.rippleView = null;
        this.node.remove(old.node);
        if (this.hostCtx) old.detachTree();
        old.parent = null;
      }
      return this;
    }
    if (!this.rippleView) {
      this.rippleView = new RippleView(opts);
      this.rippleView.parent = this;
      this.node.add(this.rippleView.node);
      if (this.hostCtx) this.rippleView.attachTree(this.hostCtx);
    }
    this.requestLayout();
    return this;
  }

  /** 自然尺寸（wrap_content 布局时询问） */
  measure(): Size {
    return { width: this.width, height: this.height };
  }

  getHitPlane(): THREE.Mesh | null {
    return this.hitPlane;
  }

  private refreshHitPlane(): void {
    if (!this.interactive) {
      if (this.hitPlane) {
        this.hostCtx?.scene.remove(this.hitPlane);
        this.hitPlane.geometry.dispose();
        (this.hitPlane.material as THREE.Material).dispose();
        this.hitPlane = null;
      }
      return;
    }
    if (!this.hitPlane) {
      this.hitPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), uiMaterial(0xffffff, 0));
      this.hitPlane.name = 'hit-plane';
      this.hitPlane.userData.view = this;
    }
    this.hitPlane.scale.set(Math.max(this.width, 1), Math.max(this.height, 1), 1);
    if (this.hostCtx) this.hostCtx.scene.add(this.hitPlane);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.hitPlane) {
      this.hostCtx?.scene.remove(this.hitPlane);
      this.hitPlane.geometry.dispose();
      (this.hitPlane.material as THREE.Material).dispose();
      this.hitPlane = null;
    }
    this.node.clear();
  }
}

/* ================= ViewGroup ================= */

export class ViewGroup extends View {
  readonly children: View[] = [];

  /**
   * 追加子视图到队尾（children 数组即层级队列：队尾 = 最顶层）。
   * 若视图已有父容器则“转移”挂载（不销毁、不重建内容），并分配新的最高层级。
   */
  addView(view: View, index?: number): View {
    if (view.parent instanceof ViewGroup) {
      const siblings = view.parent.children;
      const oldIndex = siblings.indexOf(view);
      if (oldIndex >= 0) siblings.splice(oldIndex, 1);
      view.parent.node.remove(view.node);
    } else if (view.parent) {
      view.parent.node.remove(view.node);
      view.parent.clearExtra(view);
    }
    view.parent = this;
    if (index === (void 0) || index >= this.children.length) this.children.push(view);
    else this.children.splice(index, 0, view);
    this.node.add(view.node);
    if (this.hostCtx) {
      if (!view.treeAttached) {
        view.attachTree(this.hostCtx);
      } else {
        // 已是挂载视图：转移到新父后重分配最高层级（保持队列语义）
        this.assignTopLayer(view);
      }
    }
    this.requestLayout();
    return view;
  }

  removeView(view: View): void {
    const index = this.children.indexOf(view);
    if (index < 0) return;
    this.children.splice(index, 1);
    this.node.remove(view.node);
    view.parent = null;
    if (this.hostCtx) view.detachTree();
    this.requestLayout();
  }

  removeAllViews(): void {
    for (const child of [...this.children]) this.removeView(child);
  }

  /** 队列重排：把成员移到队尾并提升整棵子树到最高层（处理层级冲突的唯一机制） */
  bringToFront(view: View): this {
    const index = this.children.indexOf(view);
    if (index < 0 || index === this.children.length - 1) return this;
    this.children.splice(index, 1);
    this.children.push(view);
    this.node.add(view.node); // three 的 add 自动从旧位置移除并追加到末尾
    if (this.hostCtx) this.assignTopLayer(view);
    this.requestLayout();
    return this;
  }

  /** 给子树分配一个新的全局最高层级（layer 顺序始终与 children 队列顺序一致） */
  private assignTopLayer(view: View): void {
    const host = this.hostCtx;
    if (!host) return;
    host.layerCounter += 1;
    const base = host.layerCounter;
    view.layerOffset = base - this.layer;
    view.applyLayerFromBase(base);
    host.scene.updateMatrixWorld(true);
  }

  /** 子类实现：计算每个 child 的 x/y/width/height（相对自身左上角） */
  protected layoutChildren(): void {}

  override layoutTree(absX: number, absY: number): void {
    super.layoutTree(absX, absY);
    this.layoutChildren();
    for (const child of this.children) child.layoutTree(this.absX, this.absY);
  }

  override updateTree(deltaTime: number): void {
    super.updateTree(deltaTime);
    for (const child of this.children) child.updateTree(deltaTime);
  }

  override dispose(): void {
    for (const child of [...this.children]) {
      child.parent = null;
      child.detachTree();
    }
    this.children.length = 0;
    super.dispose();
  }
}

/* ================= FrameLayout（重叠布局：后添加覆盖先添加） ================= */

export class FrameLayout extends ViewGroup {
  protected matchParentChildren: View[] = [];
  protected padding = 0;

  setPadding(padding: number): this {
    this.padding = padding;
    this.requestLayout();
    return this;
  }

  matchParent(view: View): this {
    if (!this.matchParentChildren.includes(view)) this.matchParentChildren.push(view);
    this.requestLayout();
    return this;
  }

  override removeView(view: View): void {
    const index = this.matchParentChildren.indexOf(view);
    if (index >= 0) this.matchParentChildren.splice(index, 1);
    super.removeView(view);
  }

  protected override layoutChildren(): void {
    for (const child of this.children) {
      if (this.matchParentChildren.includes(child)) {
        child.setSize(Math.max(0, this.width - this.padding * 2), Math.max(0, this.height - this.padding * 2));
        child.setPosition(this.padding, this.padding);
      }
    }
  }
}

/* ================= LinearLayout ================= */

export class LinearLayout extends ViewGroup {
  orientation: 'horizontal' | 'vertical' = 'vertical';
  gap = 0;
  protected padding = 0;
  stretchCross = false;

  setOrientation(orientation: 'horizontal' | 'vertical'): this {
    this.orientation = orientation;
    this.requestLayout();
    return this;
  }

  setGap(gap: number): this {
    this.gap = gap;
    this.requestLayout();
    return this;
  }

  setPadding(padding: number): this {
    this.padding = padding;
    this.requestLayout();
    return this;
  }

  setStretchCross(stretch: boolean): this {
    this.stretchCross = stretch;
    this.requestLayout();
    return this;
  }

  override measure(): Size {
    if (this.width > 0 || this.height > 0) return { width: this.width, height: this.height };
    let main = this.padding * 2;
    let cross = 0;
    for (const child of this.children) {
      const size = child.measure();
      main += (this.orientation === 'vertical' ? size.height : size.width) + this.gap;
      cross = Math.max(cross, this.orientation === 'vertical' ? size.width : size.height);
    }
    if (this.children.length > 0) main -= this.gap;
    return {
      width: this.orientation === 'vertical' ? cross + this.padding * 2 : main,
      height: this.orientation === 'vertical' ? main : cross + this.padding * 2,
    };
  }

  protected override layoutChildren(): void {
    let cursor = this.padding;
    for (const child of this.children) {
      const size = child.measure();
      const main = this.orientation === 'vertical' ? size.height : size.width;
      const cross = this.orientation === 'vertical' ? size.width : size.height;
      if (this.orientation === 'vertical') {
        child.setPosition(this.padding, cursor);
        child.setSize(
          this.stretchCross ? Math.max(0, this.width - this.padding * 2) : cross,
          size.height,
        );
      } else {
        child.setPosition(cursor, this.padding);
        child.setSize(main, this.stretchCross ? Math.max(0, this.height - this.padding * 2) : cross);
      }
      cursor += main + this.gap;
    }
  }
}

/* ================= ConstraintLayout ================= */

export interface ViewConstraints {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  centerX?: boolean;
  centerY?: boolean;
  leftToRightOf?: View;
  topToBottomOf?: View;
  alignLeftWith?: View;
  alignRightWith?: View;
  alignTopWith?: View;
  alignBottomWith?: View;
  marginLeft?: number;
  marginRight?: number;
  marginTop?: number;
  marginBottom?: number;
}

export class ConstraintLayout extends ViewGroup {
  private constraints = new Map<View, ViewConstraints>();

  addConstrained(view: View, constraints: ViewConstraints): View {
    this.constraints.set(view, constraints);
    return this.addView(view);
  }

  setConstraints(view: View, constraints: ViewConstraints): void {
    this.constraints.set(view, constraints);
    this.requestLayout();
  }

  override removeView(view: View): void {
    this.constraints.delete(view);
    super.removeView(view);
  }

  protected override layoutChildren(): void {
    for (const child of this.children) {
      const c = this.constraints.get(child) ?? {};
      const size = child.measure();
      const width = c.left !== (void 0) && c.right !== (void 0)
        ? Math.max(0, this.width - c.left - c.right - (c.marginLeft ?? 0) - (c.marginRight ?? 0))
        : size.width;
      const height = c.top !== (void 0) && c.bottom !== (void 0)
        ? Math.max(0, this.height - c.top - c.bottom - (c.marginTop ?? 0) - (c.marginBottom ?? 0))
        : size.height;

      let x = 0;
      if (c.left !== (void 0)) x = c.left + (c.marginLeft ?? 0);
      else if (c.leftToRightOf) x = c.leftToRightOf.x + c.leftToRightOf.width + (c.marginLeft ?? 0);
      else if (c.alignLeftWith) x = c.alignLeftWith.x + (c.marginLeft ?? 0);
      else if (c.alignRightWith) x = c.alignRightWith.x + c.alignRightWith.width - width - (c.marginRight ?? 0);
      else if (c.right !== (void 0)) x = this.width - width - c.right - (c.marginRight ?? 0);
      else if (c.centerX) x = (this.width - width) / 2;

      let y = 0;
      if (c.top !== (void 0)) y = c.top + (c.marginTop ?? 0);
      else if (c.topToBottomOf) y = c.topToBottomOf.y + c.topToBottomOf.height + (c.marginTop ?? 0);
      else if (c.alignTopWith) y = c.alignTopWith.y + (c.marginTop ?? 0);
      else if (c.alignBottomWith) y = c.alignBottomWith.y + c.alignBottomWith.height - height - (c.marginBottom ?? 0);
      else if (c.bottom !== (void 0)) y = this.height - height - c.bottom - (c.marginBottom ?? 0);
      else if (c.centerY) y = (this.height - height) / 2;

      child.setPosition(x, y);
      child.setSize(width, height);
    }
  }
}

/* ================= CoordinatorLayout（协调子视图行为） ================= */

export class CoordinatorLayout extends FrameLayout {
  /** 底部边距（SnackBar/悬浮按钮停靠区） */
  dockMargin = 24;

  protected override layoutChildren(): void {
    super.layoutChildren();
    // 默认协调行为：FloatButtonView 停靠右下角，SnackBar 停靠其上方
    const fab = this.children.find(
      (child) => child instanceof FloatButtonView && child.visible,
    ) as FloatButtonView | undefined;
    const snack = this.children.find(
      (child) => child instanceof SnackBar && child.visible,
    ) as SnackBar | undefined;
    if (fab) {
      fab.setPosition(this.width - fab.width - this.dockMargin, this.height - fab.height - this.dockMargin);
    }
    if (snack) {
      const above = fab ? fab.height + 16 : 0;
      snack.setPosition(
        (this.width - snack.width) / 2,
        this.height - snack.height - this.dockMargin - above,
      );
    }
  }
}


/* ================= IconView（Google 图标字体） ================= */

export class IconView extends View {
  private glyph: string;
  private color: string | number;
  private size: number;
  private mesh: THREE.Mesh | null = null;

  constructor(glyph: string, color: string | number = 'transparent', size = 18) {
    super();
    this.glyph = glyph;
    this.color = color;
    this.size = size;
  }

  override measure(): Size {
    return { width: this.width || this.size, height: this.height || this.size };
  }

  setGlyph(glyph: string, color?: string | number): void {
    this.glyph = glyph;
    if (color !== (void 0)) this.color = color;
    if (this.mesh && this.hostCtx) {
      (this.mesh.material as THREE.MeshBasicMaterial).map = this.hostCtx.iconFactory(
        this.glyph,
        colorToCss(this.color),
      );
      (this.mesh.material as THREE.MeshBasicMaterial).needsUpdate = true;
    }
    this.requestLayout();
  }

  setColor(color: string | number): void {
    this.color = color;
    this.setGlyph(this.glyph, color);
  }

  protected override build(host: HostContext): void {
    const size = Math.max(this.width || this.size, 1);
    const texture = host.iconFactory(this.glyph, colorToCss(this.color));
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size),
      new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false }),
    );
    this.mesh.name = 'icon';
    this.node.add(this.mesh);
  }

  override dispose(): void {
    this.mesh = null;
    super.dispose();
  }
}

/* ================= ImageView（位图显示） ================= */

export class ImageView extends View {
  private mesh: THREE.Mesh | null = null;
  private imageTexture: THREE.Texture | null = null;

  setImage(source: THREE.Texture | TexImageSource): this {
    const texture = source instanceof THREE.Texture ? source : new THREE.Texture(source);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    this.imageTexture = texture;
    if (this.mesh) {
      const material = this.mesh.material as THREE.MeshBasicMaterial;
      material.map = texture;
      material.needsUpdate = true;
    }
    return this;
  }

  setImageSource(url: string): this {
    // 空地址或无 DOM 环境（无头测试）时跳过
    if (!url || typeof document === 'undefined') return this;
    new THREE.TextureLoader().load(url, (texture) => this.setImage(texture));
    return this;
  }

  setImageBase64(base64: string): this {
    return this.setImageSource(base64);
  }

  protected override build(_host: HostContext): void {
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.max(this.width, 1), Math.max(this.height, 1)),
      new THREE.MeshBasicMaterial({
        map: this.imageTexture,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.mesh.name = 'image';
    this.node.add(this.mesh);
  }

  override dispose(): void {
    this.mesh = null;
    this.imageTexture = null;
    super.dispose();
  }
}

/* ================= TextView（文字） ================= */

export class TextView extends View {
  private handle: TextHandle | null = null;
  private anchor: TextAnchorX;
  private text: string;
  private fontSize: number;
  private color: string | number;
  /** 图标与文字间距（icon 属性存在时生效） */
  iconGap = 6;

  constructor(text: string, fontSize = 13, color: string | number = MaterialColors.text, anchor: TextAnchorX = 'left') {
    super();
    this.text = text;
    this.fontSize = fontSize;
    this.color = color;
    this.anchor = anchor;
  }

  getText(): string {
    return this.text;
  }

  setText(text: string): void {
    this.text = text;
    this.handle?.setText(text);
    this.requestLayout();
  }

  setColor(color: string | number): void {
    this.color = color;
    this.handle?.setColor(color);
  }

  override measure(): Size {
    if (this.width > 0 || this.height > 0) return { width: this.width || 0, height: this.height || 0 };
    if (this.handle) return this.handle.measure();
    return { width: this.text.length * this.fontSize * 0.6, height: this.fontSize };
  }

  protected override build(host: HostContext): void {
    this.handle = host.texts.create(this.text, this.fontSize, this.color, this.anchor, 'middle');
    this.node.add(this.handle.node);
    this.syncHandlePosition();
  }

  private syncHandlePosition(): void {
    if (!this.handle) return;
    if (this.anchor === 'left') {
      this.handle.node.position.x = -this.width / 2;
    } else {
      this.handle.node.position.x = 0;
    }
  }

  /** 有 icon 时：图标靠左、文字让位 */
  protected override layoutExtras(): void {
    super.layoutExtras();
    if (this.icon) {
      const size = this.icon.measure();
      this.icon.setSize(Math.max(size.width, 1), Math.max(size.height, 1));
      this.icon.setPosition(0, (this.height - this.icon.height) / 2);
    }
  }

  protected override onLayout(): void {
    this.syncHandlePosition();
    if (this.icon && this.anchor === 'left') {
      this.handle?.node.position.set(
        this.icon.width + this.iconGap - this.width / 2,
        (this.handle.node.position as THREE.Vector3).y,
        (this.handle.node.position as THREE.Vector3).z,
      );
    }
  }

  override dispose(): void {
    this.handle?.dispose();
    this.handle = null;
    super.dispose();
  }
}

/* ================= BackgroundView ================= */

export interface BackgroundOptions {
  color?: number | string;
  radius?: number;
  borderWidth?: number;
  borderColor?: number | string;
  opacity?: number;
  shadow?: { offsetX?: number; offsetY?: number; color?: number; opacity?: number };
}

export class BackgroundView extends View {
  private fillMesh: THREE.Mesh | null = null;
  private options: BackgroundOptions;
  private imageTexture: THREE.Texture | null = null;

  constructor(options: BackgroundOptions = {}) {
    super();
    this.options = options;
  }

  /** 当前背景色（未设置时返回 null —— 即透明背景） */
  getColor(): string | number | null {
    return this.options.color ?? null;
  }

  setColor(color: number | string): this {
    this.options.color = color;
    if (this.fillMesh) {
      const material = this.fillMesh.material as THREE.MeshBasicMaterial;
      material.color.set(color);
      material.map = this.imageTexture;
      material.needsUpdate = true;
    }
    return this;
  }

  /** setRipple 继承自 View：BackgroundView 按压涟漪直接可用 */
  setImage(source: THREE.Texture | TexImageSource): this {
    const texture = source instanceof THREE.Texture ? source : new THREE.Texture(source);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    this.imageTexture = texture;
    if (this.fillMesh) {
      const material = this.fillMesh.material as THREE.MeshBasicMaterial;
      material.map = texture;
      material.color.set(0xffffff);
      material.needsUpdate = true;
    }
    return this;
  }

  setImageSource(url: string): this {
    if (!url || typeof document === 'undefined') return this;
    new THREE.TextureLoader().load(url, (texture) => this.setImage(texture));
    return this;
  }

  setImageBase64(base64: string): this {
    return this.setImageSource(base64);
  }

  protected override build(_host: HostContext): void {
    const {
      color = (void 0),
      radius = 0,
      borderWidth = 0,
      borderColor = MaterialColors.borderSolid,
      opacity = 1,
      shadow,
    } = this.options;
    // 未设置颜色 → 背景为透明色（默认规则）
    const hasColor = color !== (void 0);
    if (shadow) {
      const shadowMesh = new THREE.Mesh(
        roundedRectGeometry(Math.max(this.width, 1), Math.max(this.height, 1), radius),
        uiMaterial(shadow.color ?? 0x000000, shadow.opacity ?? 0.12),
      );
      shadowMesh.position.set(shadow.offsetX ?? 3, -(shadow.offsetY ?? 3), 0);
      shadowMesh.name = 'shadow';
      this.node.add(shadowMesh);
    }
    if (borderWidth > 0) {
      const border = new THREE.Mesh(
        roundedRectGeometry(Math.max(this.width, 1), Math.max(this.height, 1), radius),
        uiMaterial(borderColor, opacity),
      );
      border.name = 'border';
      this.node.add(border);
    }
    this.fillMesh = new THREE.Mesh(
      roundedRectGeometry(
        Math.max(this.width - borderWidth * 2, 1),
        Math.max(this.height - borderWidth * 2, 1),
        Math.max(0, radius - borderWidth),
      ),
      uiMaterial(hasColor && !this.imageTexture ? (color as number | string) : 0xffffff, hasColor ? opacity : 0),
    );
    if (this.imageTexture) {
      (this.fillMesh.material as THREE.MeshBasicMaterial).map = this.imageTexture;
      (this.fillMesh.material as THREE.MeshBasicMaterial).needsUpdate = true;
    }
    this.fillMesh.name = 'background';
    this.node.add(this.fillMesh);
  }

  override dispose(): void {
    this.fillMesh = null;
    this.imageTexture = null;
    super.dispose();
  }
}

/* ================= ForegroundView（文字/图标/位图，加在背景后即覆盖） ================= */

export interface ForegroundOptions {
  text?: string;
  icon?: string;
  color?: string | number;
  fontSize?: number;
  iconSize?: number;
}

export class ForegroundView extends View {
  private handle: TextHandle | null = null;
  private mesh: THREE.Mesh | null = null;
  private options: ForegroundOptions;
  private imageTexture: THREE.Texture | null = null;

  constructor(options: ForegroundOptions = {}) {
    super();
    this.options = options;
  }

  override measure(): Size {
    if (this.handle) {
      const size = this.handle.measure();
      return { width: size.width, height: size.height };
    }
    if (this.options.icon) {
      const iconSize = this.options.iconSize ?? 18;
      return { width: this.width || iconSize, height: this.height || iconSize };
    }
    return { width: this.width, height: this.height };
  }

  setText(text: string): this {
    this.options.text = text;
    this.handle?.setText(text);
    this.requestLayout();
    return this;
  }

  setColor(color: string | number): this {
    this.options.color = color;
    this.handle?.setColor(color);
    if (this.mesh && this.options.icon) {
      const material = this.mesh.material as THREE.MeshBasicMaterial;
      if (!this.imageTexture) {
        material.map = this.hostCtx?.iconFactory(this.options.icon, colorToCss(color)) ?? material.map;
        material.needsUpdate = true;
      }
    }
    return this;
  }

  setImage(source: THREE.Texture | TexImageSource): this {
    const texture = source instanceof THREE.Texture ? source : new THREE.Texture(source);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    this.imageTexture = texture;
    if (this.mesh) {
      const material = this.mesh.material as THREE.MeshBasicMaterial;
      material.map = texture;
      material.needsUpdate = true;
    }
    return this;
  }

  setImageSource(url: string): this {
    if (!url || typeof document === 'undefined') return this;
    new THREE.TextureLoader().load(url, (texture) => this.setImage(texture));
    return this;
  }

  setImageBase64(base64: string): this {
    return this.setImageSource(base64);
  }

  protected override build(host: HostContext): void {
    const { text, icon, color = (void 0), fontSize = 13, iconSize = 18 } = this.options;
    // 未设置颜色 → 前景为透明色（默认规则）
    const colorString = color === (void 0) ? 'rgba(0,0,0,0)' : colorToCss(color);
    if (this.imageTexture) {
      this.mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(Math.max(this.width, 1), Math.max(this.height, 1)),
        new THREE.MeshBasicMaterial({ map: this.imageTexture, transparent: true, depthTest: false, depthWrite: false }),
      );
      this.mesh.name = 'foreground-image';
      this.node.add(this.mesh);
    } else if (icon) {
      const texture = host.iconFactory(icon, colorString);
      this.mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(Math.max(this.width || iconSize, 1), Math.max(this.height || iconSize, 1)),
        new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false }),
      );
      this.mesh.name = 'foreground-icon';
      this.node.add(this.mesh);
    } else if (text) {
      this.handle = host.texts.create(text, fontSize, colorString, 'center', 'middle');
      this.node.add(this.handle.node);
    }
  }

  override dispose(): void {
    this.handle?.dispose();
    this.handle = null;
    this.mesh = null;
    this.imageTexture = null;
    super.dispose();
  }
}

/* ================= RippleView ================= */

export class RippleView extends View {
  private mesh: THREE.Mesh | null = null;
  private material: THREE.MeshBasicMaterial | null = null;
  private active = false;
  private elapsed = 0;
  private duration: number;
  private color: number;
  private maxRadius = 0;

  constructor(options: { color?: number; duration?: number } = {}) {
    super();
    this.duration = options.duration ?? 0.4;
    this.color = options.color ?? MaterialColors.primary;
  }

  pulse(): void {
    this.active = true;
    this.elapsed = 0;
    if (this.mesh) this.mesh.visible = true;
  }

  protected override build(_host: HostContext): void {
    this.maxRadius = Math.max(this.width, this.height, 1) * 0.6;
    this.material = uiMaterial(this.color, 0.4);
    this.mesh = new THREE.Mesh(new THREE.CircleGeometry(1, 48), this.material);
    this.mesh.visible = false;
    this.mesh.name = 'ripple';
    this.node.add(this.mesh);
  }

  protected override onUpdate(deltaTime: number): void {
    if (!this.active || !this.mesh) return;
    this.elapsed += deltaTime;
    const progress = Math.min(1, this.elapsed / this.duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    const radius = Math.max(this.maxRadius * eased, 0.001);
    this.mesh.scale.set(radius, radius, 1);
    if (this.material) this.material.opacity = 0.4 * (1 - progress);
    if (progress >= 1) {
      this.active = false;
      this.mesh.visible = false;
    }
  }
}

/* ================= ButtonView ================= */

export interface ButtonOptions {
  text?: string;
  icon?: string;
  iconView?: IconView;
  background?: number | string;
  foreground?: number | string;
  fontSize?: number;
  radius?: number;
  borderColor?: number | string;
  /** 按下即触发（默认 true）；false 时松开触发 */
  fireOnPress?: boolean;
}

export class ButtonView extends FrameLayout {
  private backgroundView: BackgroundView;
  private foregroundView: ForegroundView;
  private options: ButtonOptions;
  private clickCallback: (() => void) | null = null;

  constructor(options: ButtonOptions = {}) {
    super();
    this.options = options;
    this.backgroundView = new BackgroundView({
      color: options.background,
      radius: options.radius ?? 6,
      borderWidth: 1,
      borderColor: options.borderColor ?? MaterialColors.borderSolid,
    });
    this.foregroundView = new ForegroundView({
      text: options.text,
      icon: options.icon,
      color: options.foreground,
      fontSize: options.fontSize ?? 13,
    });
    if (options.iconView) this.setIcon(options.iconView);
  }

  setText(text: string): this {
    this.options.text = text;
    this.foregroundView.setText(text);
    return this;
  }

  setForegroundColor(color: string | number): this {
    this.foregroundView.setColor(color);
    return this;
  }

  override measure(): Size {
    if (this.width > 0 && this.height > 0) return { width: this.width, height: this.height };
    const content = this.foregroundView.measure();
    return { width: content.width + 20, height: Math.max(content.height, 18) + 10 };
  }

  onClick(callback: () => void): this {
    this.clickCallback = callback;
    return this;
  }

  protected override build(host: HostContext): void {
    this.addView(this.backgroundView);
    this.matchParent(this.backgroundView);
    this.addView(this.foregroundView);
    this.setRipple({});
    this.setInteractive(true);
    this.setOnPress(() => {
      if (this.options.fireOnPress !== false) this.clickCallback?.();
    });
    if (this.options.fireOnPress === false) {
      this.setOnClickListener(() => this.clickCallback?.());
    }
    super.build(host);
  }

  protected override layoutChildren(): void {
    super.layoutChildren();
    const content = this.foregroundView.measure();
    this.foregroundView.setSize(Math.max(content.width, 1), Math.max(content.height, 1));
    this.foregroundView.setPosition(
      (this.width - this.foregroundView.width) / 2,
      (this.height - this.foregroundView.height) / 2,
    );
  }
}

/* ================= FloatButtonView（圆形悬浮按钮） ================= */

export class FloatButtonView extends FrameLayout {
  private backgroundView: BackgroundView;
  private foregroundView: ForegroundView;
  private elevation: number;
  private clickCallback: (() => void) | null = null;

  constructor(options: { icon?: string; iconView?: IconView; size?: number; color?: number | string; foreground?: string | number; elevation?: number } = {}) {
    super();
    const size = options.size ?? 56;
    this.width = size;
    this.height = size;
    this.elevation = options.elevation ?? 8;
    this.backgroundView = new BackgroundView({
      color: options.color ?? MaterialColors.primary,
      radius: size / 2,
      shadow: { offsetX: 0, offsetY: this.elevation, opacity: 0.22 },
    });
    this.foregroundView = new ForegroundView({
      icon: options.icon ?? 'add',
      color: options.foreground ?? 0xffffff,
      iconSize: 24,
    });
    if (options.iconView) this.setIcon(options.iconView);
  }

  onClick(callback: () => void): this {
    this.clickCallback = callback;
    return this;
  }

  protected override build(host: HostContext): void {
    this.addView(this.backgroundView);
    this.matchParent(this.backgroundView);
    this.addView(this.foregroundView);
    this.setRipple({ color: 0xffffff });
    this.setInteractive(true);
    this.setOnPress(() => this.clickCallback?.());
    super.build(host);
  }

  protected override layoutChildren(): void {
    super.layoutChildren();
    const content = this.foregroundView.measure();
    this.foregroundView.setSize(Math.max(content.width, 1), Math.max(content.height, 1));
    this.foregroundView.setPosition(
      (this.width - this.foregroundView.width) / 2,
      (this.height - this.foregroundView.height) / 2,
    );
  }
}

/* ================= TextInputView ================= */

export class TextInputView extends FrameLayout {
  private backgroundView: BackgroundView;
  private label: TextView;
  private input: HTMLInputElement | null = null;
  private _value = '';
  private placeholder: string;
  private fontSize: number;

  onChange: ((value: string) => void) | null = null;

  constructor(placeholder = '', fontSize = 13) {
    super();
    this.placeholder = placeholder;
    this.fontSize = fontSize;
    this.backgroundView = new BackgroundView({ color: MaterialColors.panel, radius: 6, borderWidth: 1, borderColor: MaterialColors.borderSolid });
    this.label = new TextView(placeholder, fontSize, MaterialColors.textSoft);
  }

  getValue(): string {
    return this._value;
  }

  setValue(value: string): void {
    this._value = value;
    this.label.setText(value || this.placeholder);
    this.label.setColor(value ? MaterialColors.text : MaterialColors.textSoft);
  }

  /** 聚焦后创建真实 DOM input 承接键盘/输入法 */
  private focus(): void {
    if (!this.hostCtx?.canvas || typeof document === 'undefined') return;
    this.dismissInput();
    const input = document.createElement('input');
    input.type = 'text';
    input.value = this._value;
    input.placeholder = this.placeholder;
    const rect = this.hostCtx.canvas.getBoundingClientRect();
    input.style.position = 'absolute';
    input.style.left = `${rect.left + this.absX + 6}px`;
    input.style.top = `${rect.top + this.absY}px`;
    input.style.width = `${Math.max(this.width - 12, 20)}px`;
    input.style.height = `${this.height}px`;
    input.style.fontSize = `${this.fontSize}px`;
    input.style.border = 'none';
    input.style.outline = 'none';
    input.style.background = 'transparent';
    input.style.zIndex = '10';
    const commit = () => {
      this.setValue(input.value);
      this.onChange?.(input.value);
      this.dismissInput();
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') commit();
      if (event.key === 'Escape') this.dismissInput();
    });
    input.addEventListener('blur', commit);
    this.hostCtx.canvas.parentElement?.appendChild(input);
    input.focus();
    this.input = input;
  }

  private dismissInput(): void {
    this.input?.remove();
    this.input = null;
  }

  protected override build(host: HostContext): void {
    this.addView(this.backgroundView);
    this.matchParent(this.backgroundView);
    this.label.setSize(Math.max(this.width - 12, 0), this.fontSize);
    this.label.setPosition(6, (this.height - this.fontSize) / 2);
    this.addView(this.label);
    this.setInteractive(true);
    this.setOnPress(() => this.focus());
    super.build(host);
  }

  protected override layoutChildren(): void {
    super.layoutChildren();
    this.label.setSize(Math.max(this.width - 12, 0), this.fontSize);
    this.label.setPosition(6, (this.height - this.fontSize) / 2);
  }

  override dispose(): void {
    this.dismissInput();
    super.dispose();
  }
}

/* ================= NumberPicker ================= */

export class NumberPicker extends LinearLayout {
  private minusButton: ButtonView;
  private plusButton: ButtonView;
  private valueLabel: TextView;
  private _value: number;

  onChange: ((value: number) => void) | null = null;
  format: (value: number) => string;

  minimum: number;
  maximum: number;
  step: number;

  constructor(
    options: {
      minimum?: number;
      maximum?: number;
      step?: number;
      value?: number;
      format?: (value: number) => string;
    } = {},
  ) {
    super();
    this.minimum = options.minimum ?? 0;
    this.maximum = options.maximum ?? 100;
    this.step = options.step ?? 1;
    this._value = options.value ?? this.minimum;
    this.format = options.format ?? ((value) => String(value));
    this.setOrientation('horizontal');
    this.setGap(6);
    this.minusButton = new ButtonView({ icon: 'remove', foreground: MaterialColors.primaryStrong }).setSize(26, 26);
    this.plusButton = new ButtonView({ icon: 'add', foreground: MaterialColors.primaryStrong }).setSize(26, 26);
    this.valueLabel = new TextView(this.format(this._value), 13, MaterialColors.primaryStrong, 'center').setSize(44, 26);
  }

  getValue(): number {
    return this._value;
  }

  setValue(value: number): void {
    this._value = Math.min(this.maximum, Math.max(this.minimum, value));
    this.valueLabel.setText(this.format(this._value));
  }

  protected override build(host: HostContext): void {
    this.minusButton.onClick(() => {
      this.setValue(this._value - this.step);
      this.onChange?.(this._value);
    });
    this.plusButton.onClick(() => {
      this.setValue(this._value + this.step);
      this.onChange?.(this._value);
    });
    this.addView(this.minusButton);
    this.addView(this.valueLabel);
    this.addView(this.plusButton);
    super.build(host);
  }
}

/* ================= SeekView（滑杆） ================= */

export class SeekView extends FrameLayout {
  private trackGroup = new THREE.Group();
  private thumb: THREE.Mesh;
  private thumbBorder: THREE.Mesh;
  private valueText: TextView;
  private _value: number;
  private trackWidth = 130;
  private trackOffset = 90;

  onChange: ((value: number) => void) | null = null;
  format: (value: number) => string;

  minimum: number;
  maximum: number;
  step: number;

  constructor(
    options: {
      minimum?: number;
      maximum?: number;
      step?: number;
      value?: number;
      format?: (value: number) => string;
      trackWidth?: number;
      /** 轨道相对视图左缘的偏移（默认 90，给前置 icon/标签留位；标签在外部时可设 0） */
      trackOffset?: number;
    } = {},
  ) {
    super();
    this.minimum = options.minimum ?? 0;
    this.maximum = options.maximum ?? 1;
    this.step = options.step ?? 0.01;
    this._value = options.value ?? this.minimum;
    this.trackWidth = options.trackWidth ?? 130;
    this.trackOffset = options.trackOffset ?? 90;
    this.format = options.format ?? ((value) => String(value));
    this.thumbBorder = new THREE.Mesh(new THREE.PlaneGeometry(28, 34), uiMaterial(0xffffff));
    this.thumb = new THREE.Mesh(new THREE.PlaneGeometry(22, 28), uiMaterial(MaterialColors.primary));
    this.valueText = new TextView(this.format(this._value), 12, MaterialColors.primaryStrong);
  }

  getValue(): number {
    return this._value;
  }

  setValue(value: number): void {
    this._value = Math.min(this.maximum, Math.max(this.minimum, value));
    const fraction = this.maximum === this.minimum ? 0.5 : (this._value - this.minimum) / (this.maximum - this.minimum);
    this.thumb.position.x = (fraction - 0.5) * this.trackWidth;
    this.thumbBorder.position.x = this.thumb.position.x;
    this.valueText.setText(this.format(this._value));
  }

  override measure(): Size {
    const leading = this.icon ? this.icon.measure().width + 8 : 0;
    return { width: this.width || leading + this.trackOffset + this.trackWidth + 60, height: this.height || 34 };
  }

  protected override build(host: HostContext): void {
    const trackBorder = new THREE.Mesh(new THREE.PlaneGeometry(this.trackWidth, 12), uiMaterial(MaterialColors.trackBorder));
    const track = new THREE.Mesh(new THREE.PlaneGeometry(this.trackWidth - 4, 6), uiMaterial(MaterialColors.track));
    trackBorder.name = 'track-border';
    track.name = 'track';
    this.thumbBorder.name = 'thumb-border';
    this.thumb.name = 'thumb';
    this.trackGroup.add(trackBorder, track, this.thumbBorder, this.thumb);
    this.trackGroup.position.set(this.trackWidth / 2, 0, 0);
    this.node.add(this.trackGroup);
    this.addView(this.valueText);
    this.setInteractive(true);
    this.setOnDragListener({
      onDragStart: () => {},
      onDragMove: (_dx, _dy, clientX) => {
        const leading = this.icon ? this.icon.width + 8 : 0;
        const trackStart = this.absX + leading + this.trackOffset;
        const fraction = Math.min(1, Math.max(0, (clientX - trackStart) / this.trackWidth));
        let value = this.minimum + fraction * (this.maximum - this.minimum);
        value = this.minimum + Math.round((value - this.minimum) / this.step) * this.step;
        this.setValue(Math.min(this.maximum, Math.max(this.minimum, value)));
        this.onChange?.(this._value);
      },
      onDragEnd: () => {},
    });
    this.setValue(this._value);
    super.build(host);
  }

  /** icon 靠左，轨道与读数让位 */
  protected override layoutExtras(): void {
    super.layoutExtras();
    if (this.icon) {
      const size = this.icon.measure();
      this.icon.setSize(Math.max(size.width, 1), Math.max(size.height, 1));
      this.icon.setPosition(0, (this.height - this.icon.height) / 2);
    }
  }

  protected override layoutChildren(): void {
    super.layoutChildren();
    const leading = this.icon ? this.icon.width + 8 : 0;
    this.trackGroup.position.set(leading + this.trackOffset + this.trackWidth / 2, 0, 0);
    this.valueText.setSize(56, 14);
    this.valueText.setPosition(leading + this.trackOffset + this.trackWidth + 10, (this.height - 14) / 2);
  }
}

/* ================= CardView ================= */

export class CardView extends FrameLayout {
  private backgroundView: BackgroundView;
  private contentPadding = 10;
  private autoPadContent = true;

  constructor(options: { radius?: number; color?: number | string; elevation?: number } = {}) {
    super();
    this.backgroundView = new BackgroundView({
      color: options.color,
      radius: options.radius ?? 10,
      borderWidth: 1,
      borderColor: MaterialColors.borderSolid,
      shadow: { offsetX: 0, offsetY: options.elevation ?? 6, opacity: 0.14 },
    });
  }

  setContentPadding(padding: number): this {
    this.contentPadding = padding;
    this.requestLayout();
    return this;
  }

  setAutoPadContent(auto: boolean): this {
    this.autoPadContent = auto;
    this.requestLayout();
    return this;
  }

  protected override build(host: HostContext): void {
    this.addView(this.backgroundView);
    this.matchParent(this.backgroundView);
    super.build(host);
  }

  protected override layoutChildren(): void {
    super.layoutChildren();
    if (!this.autoPadContent) return;
    for (const child of this.children) {
      if (child === this.backgroundView) continue;
      child.setPosition(this.contentPadding, this.contentPadding);
      child.setSize(Math.max(0, this.width - this.contentPadding * 2), child.measure().height);
    }
  }
}

/* ================= RecyclerView（虚拟化滚动列表） ================= */

export class RecyclerView extends ViewGroup {
  private rowPool: View[] = [];
  private rows = new Map<number, View>();
  private _scrollOffset = 0;
  private dragStartClientY = 0;

  itemCount: number;
  rowHeight: number;
  onBindRow: (row: View, index: number) => void;
  onCreateRow?: (index: number) => View;

  constructor(itemCount: number, rowHeight: number, onBindRow: (row: View, index: number) => void, onCreateRow?: (index: number) => View) {
    super();
    this.itemCount = itemCount;
    this.rowHeight = rowHeight;
    this.onBindRow = onBindRow;
    this.onCreateRow = onCreateRow;
  }

  get scrollOffset(): number {
    return this._scrollOffset;
  }

  scrollTo(offset: number): void {
    const maxOffset = Math.max(0, this.itemCount * this.rowHeight - this.height);
    this._scrollOffset = Math.min(maxOffset, Math.max(0, offset));
    this.requestLayout();
  }

  scrollBy(delta: number): void {
    this.scrollTo(this._scrollOffset + delta);
  }

  setItemCount(count: number): void {
    this.itemCount = count;
    this.scrollTo(this._scrollOffset);
  }

  protected override build(host: HostContext): void {
    super.build(host);
    this.setInteractive(true);
    this.setOnDragListener({
      onDragStart: (_clientX, clientY) => {
        this.dragStartClientY = clientY;
      },
      onDragMove: (_dx, _dy, _clientX, clientY) => {
        this.scrollBy(this.dragStartClientY - clientY);
      },
      onDragEnd: () => {},
    });
    this.setOnWheelListener((deltaY) => this.scrollBy(deltaY));
  }

  protected override layoutChildren(): void {
    const firstVisible = Math.floor(this._scrollOffset / this.rowHeight);
    const lastVisible = Math.ceil((this._scrollOffset + this.height) / this.rowHeight) - 1;
    const visibleIndexes = new Set<number>();
    for (let index = Math.max(0, firstVisible); index <= Math.min(this.itemCount - 1, lastVisible); index++) {
      visibleIndexes.add(index);
    }
    for (const [index, row] of [...this.rows]) {
      if (!visibleIndexes.has(index)) {
        row.setVisible(false);
        this.rows.delete(index);
        this.rowPool.push(row);
      }
    }
    for (const index of visibleIndexes) {
      let row = this.rows.get(index);
      if (!row) {
        row = this.rowPool.pop() ?? this.onCreateRow?.(index) ?? new FrameLayout();
        if (!this.children.includes(row)) this.addView(row, this.children.length);
        row.setVisible(true);
        this.rows.set(index, row);
      }
      row.setSize(Math.max(this.width, 1), this.rowHeight);
      row.setPosition(0, index * this.rowHeight - this._scrollOffset);
      this.onBindRow(row, index);
    }
  }
}

/* ================= DropdownView ================= */

export class DropdownView extends FrameLayout {
  private boxBackground: BackgroundView;
  private boxLabel: TextView;
  private popup: FrameLayout;
  private popupList: LinearLayout;
  private popupBackground: BackgroundView;
  private optionRows: FrameLayout[] = [];
  private optionRowBackgrounds: BackgroundView[] = [];
  private optionRowLabels: TextView[] = [];
  private _options: string[] = [];
  private _selectedIndex = -1;
  private isOpen = false;
  private boxWidth: number;
  private boxHeight: number;

  onChange: ((index: number, option: string) => void) | null = null;

  constructor(options: string[], selectedIndex = 0, boxWidth = 150, boxHeight = 26) {
    super();
    this.boxWidth = boxWidth;
    this.boxHeight = boxHeight;
    this._options = [...options];
    this._selectedIndex = selectedIndex;
    this.boxBackground = new BackgroundView({ color: MaterialColors.primarySoft, radius: 4, borderWidth: 1, borderColor: MaterialColors.border });
    this.boxLabel = new TextView(this.currentLabel(), 12, MaterialColors.text);
    this.popup = new FrameLayout();
    this.popupList = new LinearLayout().setOrientation('vertical').setGap(3).setPadding(5).setStretchCross(true);
    this.popupBackground = new BackgroundView({ color: MaterialColors.panel, radius: 6, borderWidth: 1, borderColor: MaterialColors.border });
  }

  private currentLabel(): string {
    const option = this._options[this._selectedIndex];
    return `${option ?? ''} ▾`;
  }

  override measure(): Size {
    return { width: this.boxWidth, height: this.boxHeight };
  }

  getSelectedIndex(): number {
    return this._selectedIndex;
  }

  setOptions(options: string[], selectedIndex = 0): void {
    this._options = [...options];
    this._selectedIndex = selectedIndex;
    this.boxLabel.setText(this.currentLabel());
    this.rebuildPopup();
  }

  setSelectedIndex(index: number, notify = false): void {
    if (index < 0 || index >= this._options.length) return;
    this._selectedIndex = index;
    this.boxLabel.setText(this.currentLabel());
    this.refreshSelectedRow();
    if (notify) this.onChange?.(index, this._options[index]);
  }

  open(): void {
    if (this.isOpen || !this.hostCtx) return;
    this.isOpen = true;
    // 门户：弹出层临时挂到根 FrameLayout 队尾（children 数组即层级队列，队尾最顶层）
    const rootView = this.hostCtx.root;
    if (rootView instanceof ViewGroup && this.popup.parent !== rootView) {
      rootView.addView(this.popup);
      this.popup.setPosition(this.absX - 2, this.absY + this.boxHeight + 4);
    }
    this.popup.setVisible(true);
    this.addOutsideClickListener(this.handleOutsideClick);
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.popup.setVisible(false);
    // 门户回收：弹层移回下拉框自身（位置恢复为相对坐标）
    if (this.popup.parent !== this) {
      this.addView(this.popup);
      this.popup.setPosition(-2, this.boxHeight + 4);
    }
    this.removeOutsideClickListener(this.handleOutsideClick);
  }

  private handleOutsideClick = (hit: View | null): void => {
    let current: View | null = hit;
    while (current) {
      if (current === this) return;
      current = current.parent;
    }
    this.close();
  };

  private rebuildPopup(): void {
    for (const row of this.optionRows) this.popupList.removeView(row);
    this.optionRows = [];
    this.optionRowBackgrounds = [];
    this.optionRowLabels = [];
    this._options.forEach((option, index) => {
      const row = new FrameLayout().setSize(this.boxWidth, 26).setInteractive(true);
      const background = new BackgroundView({
        color: index === this._selectedIndex ? MaterialColors.primarySoft : MaterialColors.panel,
      });
      const label = new TextView(option, 12, MaterialColors.text);
      row.addView(background);
      row.matchParent(background);
      label.setPosition(8, 7);
      label.setSize(this.boxWidth - 16, 12);
      row.addView(label);
      row.setOnPress(() => {
        this.setSelectedIndex(index, true);
        this.close();
      });
      this.optionRows.push(row);
      this.optionRowBackgrounds.push(background);
      this.optionRowLabels.push(label);
      this.popupList.addView(row);
    });
    const popupHeight = this._options.length * 26 + (this._options.length - 1) * 3 + 10;
    this.popup.setSize(this.boxWidth + 4, popupHeight);
  }

  private refreshSelectedRow(): void {
    this.optionRowBackgrounds.forEach((background, index) => {
      background.setColor(index === this._selectedIndex ? MaterialColors.primarySoft : MaterialColors.panel);
    });
    this.optionRowLabels.forEach((label, index) => {
      label.setColor(index === this._selectedIndex ? MaterialColors.primaryStrong : MaterialColors.text);
    });
  }

  protected override build(host: HostContext): void {
    this.setSize(this.boxWidth, this.boxHeight);
    this.addView(this.boxBackground);
    this.matchParent(this.boxBackground);
    this.boxLabel.setPosition(8, (this.boxHeight - 12) / 2);
    this.boxLabel.setSize(this.boxWidth - 20, 12);
    this.addView(this.boxLabel);
    this.setInteractive(true);
    this.setOnPress(() => (this.isOpen ? this.close() : this.open()));
    this.popup.setPosition(-2, this.boxHeight + 4);
    this.popup.addView(this.popupBackground);
    this.popup.matchParent(this.popupBackground);
    this.popup.addView(this.popupList);
    this.popup.matchParent(this.popupList);
    this.popup.setVisible(false);
    this.addView(this.popup);
    this.rebuildPopup();
    super.build(host);
  }
}

/* ================= Select（标签 + 下拉框） ================= */

export class Select extends LinearLayout {
  readonly label: TextView;
  readonly dropdown: DropdownView;

  onChange: ((index: number, option: string) => void) | null = null;

  constructor(labelText: string, options: string[], selectedIndex = 0, labelWidth = 90, boxWidth = 150) {
    super();
    this.setOrientation('horizontal');
    this.setGap(10);
    this.label = new TextView(labelText, 13, MaterialColors.textSoft).setSize(labelWidth, 26);
    this.dropdown = new DropdownView(options, selectedIndex, boxWidth, 26);
  }

  protected override build(host: HostContext): void {
    this.dropdown.onChange = (index, option) => this.onChange?.(index, option);
    this.addView(this.label);
    this.addView(this.dropdown);
    super.build(host);
  }
}

/* ================= AutoCompleteView ================= */

export class AutoCompleteView extends FrameLayout {
  private inputView: TextInputView;
  private popup: FrameLayout;
  private popupList: LinearLayout;
  private popupBackground: BackgroundView;
  private optionRows: FrameLayout[] = [];
  private _options: string[] = [];
  private boxWidth: number;
  private boxHeight: number;

  onChange: ((option: string) => void) | null = null;

  constructor(options: string[], placeholder = '', boxWidth = 200, boxHeight = 28) {
    super();
    this.boxWidth = boxWidth;
    this.boxHeight = boxHeight;
    this._options = [...options];
    this.inputView = new TextInputView(placeholder);
    this.popup = new FrameLayout();
    this.popupList = new LinearLayout().setOrientation('vertical').setGap(2).setPadding(4).setStretchCross(true);
    this.popupBackground = new BackgroundView({ color: MaterialColors.panel, radius: 6, borderWidth: 1, borderColor: MaterialColors.border });
  }

  getValue(): string {
    return this.inputView.getValue();
  }

  setOptions(options: string[]): void {
    this._options = [...options];
  }

  private refresh(query: string): void {
    const matches = this._options
      .filter((option) => option.toLowerCase().includes(query.toLowerCase()))
      .slice(0, 6);
    this.optionRows.forEach((row, index) => {
      const label = row.children[1] as TextView | undefined;
      if (index < matches.length) {
        label?.setText(matches[index]);
        row.setVisible(true);
      } else {
        row.setVisible(false);
      }
    });
    if (matches.length === 0) {
      this.hidePopup();
    } else {
      this.showPopup();
    }
  }

  private showPopup(): void {
    const rootView = this.hostCtx?.root;
    if (rootView instanceof ViewGroup && this.popup.parent !== rootView) {
      rootView.addView(this.popup);
      this.popup.setPosition(this.absX - 2, this.absY + this.boxHeight + 4);
    }
    this.popup.setVisible(true);
    this.addOutsideClickListener(this.handleOutsideClick);
  }

  private hidePopup(): void {
    this.popup.setVisible(false);
    if (this.popup.parent !== this) {
      this.addView(this.popup);
      this.popup.setPosition(-2, this.boxHeight + 4);
    }
    this.removeOutsideClickListener(this.handleOutsideClick);
  }

  private handleOutsideClick = (hit: View | null): void => {
    let current: View | null = hit;
    while (current) {
      if (current === this) return;
      current = current.parent;
    }
    this.hidePopup();
  };

  protected override build(host: HostContext): void {
    this.inputView.setSize(this.boxWidth, this.boxHeight);
    this.inputView.setPosition(0, 0);
    this.inputView.onChange = (value) => this.refresh(value);
    this.addView(this.inputView);
    const popupHeight = 6 * 28 + 5 * 2 + 8;
    this.popup.setSize(this.boxWidth + 4, popupHeight);
    this.popup.setPosition(-2, this.boxHeight + 4);
    this.popup.addView(this.popupBackground);
    this.popup.matchParent(this.popupBackground);
    this.popup.addView(this.popupList);
    this.popup.matchParent(this.popupList);
    this.popup.setVisible(false);
    this.addView(this.popup);
    for (let index = 0; index < 6; index++) {
      const row = new FrameLayout().setSize(this.boxWidth, 28).setInteractive(true);
      const background = new BackgroundView({ color: MaterialColors.panel });
      const label = new TextView('', 12, MaterialColors.text);
      row.addView(background);
      row.matchParent(background);
      label.setPosition(8, 8);
      label.setSize(this.boxWidth - 16, 12);
      row.addView(label);
      row.setOnPress(() => {
        const value = (row.children[1] as TextView | undefined)?.getText() ?? '';
        this.inputView.setValue(value);
        this.popup.setVisible(false);
        this.removeOutsideClickListener(this.handleOutsideClick);
        this.onChange?.(value);
      });
      row.setVisible(false);
      this.optionRows.push(row);
      this.popupList.addView(row);
    }
    super.build(host);
  }
}

/* ================= PopUpView（浮层门户：显示时挂到根 FrameLayout 队尾） ================= */

export class PopUpView extends FrameLayout {
  private anchorParent: ViewGroup | null = null;
  private anchorX = 0;
  private anchorY = 0;
  private isShown = false;

  onDismiss: (() => void) | null = null;

  /** 在屏幕坐标 (x, y) 处显示：挂到根 FrameLayout 队尾（最高层），点击外部自动收起 */
  showAt(x: number, y: number): this {
    if (this.isShown || !this.hostCtx) return this;
    this.isShown = true;
    this.anchorParent = this.parent instanceof ViewGroup ? this.parent : null;
    this.anchorX = this.x;
    this.anchorY = this.y;
    const rootView = this.hostCtx.root;
    if (rootView instanceof ViewGroup) {
      if (this.parent === rootView) rootView.bringToFront(this);
      else rootView.addView(this); // 转移挂载：自动分配队尾最高层级
    }
    this.setPosition(x, y);
    this.setVisible(true);
    this.addOutsideClickListener(this.handleOutsideClick);
    return this;
  }

  dismiss(): this {
    if (!this.isShown) return this;
    this.isShown = false;
    this.setVisible(false);
    this.removeOutsideClickListener(this.handleOutsideClick);
    // 门户回收：移回原父容器并恢复锚点坐标
    if (this.anchorParent && this.parent !== this.anchorParent) {
      this.anchorParent.addView(this);
      this.setPosition(this.anchorX, this.anchorY);
    }
    this.onDismiss?.();
    return this;
  }

  private handleOutsideClick = (hit: View | null): void => {
    let current: View | null = hit;
    while (current) {
      if (current === this) return;
      current = current.parent;
    }
    this.dismiss();
  };
}

/* ================= MenuView（菜单：PopUpView + 纵向菜单项） ================= */

export interface MenuItem {
  text?: string;
  icon?: string | IconView;
  onClick?: () => void;
}

export class MenuView extends PopUpView {
  private list: LinearLayout;
  private backgroundView: BackgroundView;
  private rowViews: FrameLayout[] = [];

  onItemSelected: ((index: number, item: MenuItem) => void) | null = null;

  constructor(items: MenuItem[] = [], width = 180) {
    super();
    this.backgroundView = new BackgroundView({
      color: MaterialColors.panel,
      radius: 8,
      borderWidth: 1,
      borderColor: MaterialColors.borderSolid,
      shadow: { offsetX: 0, offsetY: 6, opacity: 0.16 },
    });
    this.list = new LinearLayout().setOrientation('vertical').setGap(2).setPadding(6).setStretchCross(true);
    this.setSize(width, 10);
    if (items.length > 0) this.setItems(items);
  }

  setItems(items: MenuItem[]): this {
    for (const row of this.rowViews) this.list.removeView(row);
    this.rowViews = [];
    items.forEach((item, index) => {
      const row = new FrameLayout().setSize(this.width - 12, 32).setInteractive(true);
      const background = new BackgroundView({ color: MaterialColors.panel });
      row.addView(background);
      row.matchParent(background);
      if (typeof item.icon === 'string') {
        const icon = new IconView(item.icon, MaterialColors.primaryStrong, 18);
        icon.setPosition(8, 7);
        row.addView(icon);
      } else if (item.icon) {
        item.icon.setPosition(8, 7);
        row.addView(item.icon);
      }
      const label = new TextView(item.text ?? '', 13, MaterialColors.text);
      label.setPosition(34, 10);
      label.setSize(this.width - 46, 14);
      row.addView(label);
      row.setOnPress(() => {
        item.onClick?.();
        this.onItemSelected?.(index, item);
        this.dismiss();
      });
      this.rowViews.push(row);
      this.list.addView(row);
    });
    const height = items.length * 32 + Math.max(items.length - 1, 0) * 2 + 12;
    this.setSize(this.width, height);
    return this;
  }

  protected override build(host: HostContext): void {
    this.addView(this.backgroundView);
    this.matchParent(this.backgroundView);
    this.list.setSize(Math.max(this.width - 12, 1), Math.max(this.height - 12, 1));
    this.list.setPosition(6, 6);
    this.addView(this.list);
    super.build(host);
  }

  protected override layoutChildren(): void {
    super.layoutChildren();
    this.list.setSize(Math.max(this.width - 12, 1), Math.max(this.height - 12, 1));
    this.list.setPosition(6, 6);
  }
}

/* ================= SnackBar（底部提示条） ================= */

export class SnackBar extends FrameLayout {
  private backgroundView: BackgroundView;
  private messageLabel: TextView;
  private actionButton: ButtonView | null = null;
  private remaining = 0;
  private fadePhase: 'in' | 'hold' | 'out' = 'in';
  private phaseTime = 0;
  private onShownCallback: (() => void) | null = null;

  constructor(message = '', actionLabel: string | null = null, action: (() => void) | null = null) {
    super();
    this.backgroundView = new BackgroundView({ color: 0x323232, radius: 6 });
    this.messageLabel = new TextView(message, 13, 0xffffff);
    if (actionLabel && action) {
      this.actionButton = new ButtonView({
        text: actionLabel,
        background: 0x323232,
        foreground: MaterialColors.primarySoft,
        borderColor: 0x323232,
      }).setSize(56, 24);
      this.actionButton.onClick(action);
    }
  }

  override measure(): Size {
    return { width: this.width || 320, height: this.height || 48 };
  }

  /** 显示并自动计时消失；重复调用重置计时 */
  show(message?: string, duration = 3000): this {
    if (message !== (void 0)) this.messageLabel.setText(message);
    if (this.parent instanceof ViewGroup) this.parent.bringToFront(this);
    this.setVisible(true);
    this.remaining = duration;
    this.fadePhase = 'in';
    this.phaseTime = 0;
    this.onShownCallback?.();
    return this;
  }

  dismiss(): void {
    this.setVisible(false);
  }

  onShown(callback: () => void): this {
    this.onShownCallback = callback;
    return this;
  }

  protected override build(host: HostContext): void {
    this.addView(this.backgroundView);
    this.matchParent(this.backgroundView);
    this.messageLabel.setPosition(12, (this.height - 14) / 2);
    this.messageLabel.setSize(Math.max(this.width - 80, 20), 14);
    this.addView(this.messageLabel);
    if (this.actionButton) {
      this.actionButton.setPosition(this.width - 68, (this.height - 24) / 2);
      this.addView(this.actionButton);
    }
    super.build(host);
  }

  protected override layoutChildren(): void {
    super.layoutChildren();
    this.messageLabel.setSize(Math.max(this.width - 80, 20), 14);
    this.messageLabel.setPosition(12, (this.height - 14) / 2);
    this.actionButton?.setPosition(this.width - 68, (this.height - 24) / 2);
  }

  protected override onUpdate(deltaTime: number): void {
    if (!this.visible) return;
    if (this.fadePhase === 'in') {
      this.phaseTime += deltaTime;
      this.backgroundView.setVisible(true);
      if (this.phaseTime >= 0.2) {
        this.fadePhase = 'hold';
        this.phaseTime = 0;
      }
    } else if (this.fadePhase === 'hold') {
      this.remaining -= deltaTime * 1000;
      if (this.remaining <= 0) {
        this.fadePhase = 'out';
        this.phaseTime = 0;
      }
    } else {
      this.phaseTime += deltaTime;
      if (this.phaseTime >= 0.2) this.dismiss();
    }
  }
}

/* ================= SpinnerView（旋转加载环） ================= */

export class SpinnerView extends View {
  private ring: THREE.Mesh | null = null;
  private angle = 0;
  private color: number;
  private thickness: number;

  constructor(options: { color?: number; size?: number; thickness?: number } = {}) {
    super();
    this.color = options.color ?? MaterialColors.primary;
    this.thickness = options.thickness ?? 3;
    if (options.size) this.width = this.height = options.size;
  }

  override measure(): Size {
    return { width: this.width || 28, height: this.height || 28 };
  }

  protected override build(_host: HostContext): void {
    const size = Math.max(this.width || 28, 1);
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(size / 2 - this.thickness, size / 2, 40, 1, 0, Math.PI * 1.45),
      uiMaterial(this.color),
    );
    this.ring.name = 'spinner';
    this.node.add(this.ring);
  }

  protected override onUpdate(deltaTime: number): void {
    if (!this.visible || !this.ring) return;
    this.angle = (this.angle + deltaTime * 6) % (Math.PI * 2);
    this.ring.rotation.z = this.angle;
  }

  override dispose(): void {
    this.ring = null;
    super.dispose();
  }
}

/* ================= CellView / ColumnView / RowView / TableView ================= */

export class CellView extends FrameLayout {
  readonly label: TextView;

  constructor(text = '', options: { background?: number | string; color?: string | number; border?: boolean } = {}) {
    super();
    this.label = new TextView(text, 12, options.color ?? MaterialColors.text);
    if (options.border !== false) {
      const bg = new BackgroundView({ color: options.background, borderWidth: 1, borderColor: MaterialColors.borderSolid });
      this.addView(bg);
      this.matchParent(bg);
    }
  }

  setText(text: string): void {
    this.label.setText(text);
  }

  protected override build(host: HostContext): void {
    this.label.setPosition(8, (this.height - 12) / 2);
    this.label.setSize(Math.max(this.width - 16, 0), 12);
    this.addView(this.label);
    super.build(host);
  }

  protected override layoutChildren(): void {
    super.layoutChildren();
    this.label.setSize(Math.max(this.width - 16, 0), 12);
    this.label.setPosition(8, (this.height - 12) / 2);
  }
}

export class ColumnView extends FrameLayout {
  title: string;
  columnWidth: number;

  constructor(title: string, columnWidth: number) {
    super();
    this.title = title;
    this.columnWidth = columnWidth;
    this.width = columnWidth;
  }

  override measure(): Size {
    return { width: this.columnWidth, height: this.height || 28 };
  }
}

export class RowView extends FrameLayout {
  readonly cells: CellView[] = [];

  addCell(cell: CellView): CellView {
    this.cells.push(cell);
    this.addView(cell);
    return cell;
  }
}

export class TableView extends FrameLayout {
  readonly columns: ColumnView[] = [];
  readonly rows: RowView[] = [];
  private rowHeight = 28;

  constructor(options: { rowHeight?: number } = {}) {
    super();
    this.rowHeight = options.rowHeight ?? 28;
  }

  /** 定义列（标题 + 宽度），并构建表头 */
  setColumns(defs: Array<{ title: string; width: number }>): this {
    for (const column of this.columns) this.removeView(column);
    this.columns.length = 0;
    defs.forEach((def) => {
      const column = new ColumnView(def.title, def.width).setSize(def.width, this.rowHeight);
      const cell = new CellView(def.title, { color: MaterialColors.primaryStrong, background: MaterialColors.primarySoft });
      column.addView(cell);
      column.matchParent(cell);
      this.columns.push(column);
      this.addView(column);
    });
    return this;
  }

  /** 数据行：每行一个 RowView（cells 与列一一对应） */
  setRows(data: string[][]): this {
    for (const row of this.rows) this.removeView(row);
    this.rows.length = 0;
    data.forEach((cells) => {
      const row = new RowView().setSize(this.totalWidth(), this.rowHeight);
      cells.forEach((text, columnIndex) => {
        const cell = new CellView(text).setSize(this.columns[columnIndex]?.columnWidth ?? 80, this.rowHeight);
        row.addCell(cell);
      });
      this.rows.push(row);
      this.addView(row);
    });
    this.requestLayout();
    return this;
  }

  private totalWidth(): number {
    return this.columns.reduce((sum, column) => sum + column.columnWidth, 0);
  }

  protected override layoutChildren(): void {
    super.layoutChildren();
    // 表头行 + 数据行纵向排列；行内单元格按列宽横向排布
    let cursorX = 0;
    this.columns.forEach((column) => {
      column.setPosition(cursorX, 0);
      cursorX += column.columnWidth;
    });
    let cursorY = this.rowHeight;
    for (const row of this.rows) {
      row.setPosition(0, cursorY);
      row.setSize(this.totalWidth(), this.rowHeight);
      let cellX = 0;
      for (const cell of row.cells) {
        cell.setPosition(cellX, 0);
        cell.setSize(this.columns[row.cells.indexOf(cell)]?.columnWidth ?? 80, this.rowHeight);
        cellX += cell.width;
      }
      cursorY += this.rowHeight;
    }
  }
}

/* ================= TabLayout（页签条） ================= */

export interface TabItem {
  text?: string;
  /** 图标字形（Google 图标字体）或现成 IconView */
  icon?: string | IconView;
}

export class TabLayout extends LinearLayout {
  readonly tabs: ButtonView[] = [];
  private indicator: BackgroundView;
  private _selectedIndex = 0;

  onTabSelected: ((index: number) => void) | null = null;

  constructor(items: TabItem[] = []) {
    super();
    this.setOrientation('horizontal');
    this.setGap(0);
    this.indicator = new BackgroundView({ color: MaterialColors.primary, radius: 2 });
    if (items.length > 0) this.setTabs(items);
  }

  get selectedIndex(): number {
    return this._selectedIndex;
  }

  setTabs(items: TabItem[]): this {
    for (const tab of this.tabs) this.removeView(tab);
    this.tabs.length = 0;
    items.forEach((item, index) => {
      const tab = new ButtonView({
        text: item.text,
        icon: typeof item.icon === 'string' ? item.icon : (void 0),
        iconView: item.icon instanceof IconView ? item.icon : (void 0),
        background: 0xffffff,
        foreground: index === this._selectedIndex ? MaterialColors.primaryStrong : MaterialColors.textSoft,
        radius: 0,
        borderColor: 0xffffff,
      });
      tab.onClick(() => this.selectTab(index, true));
      this.tabs.push(tab);
      this.addView(tab);
    });
    this.addView(this.indicator);
    this.refreshSelection();
    return this;
  }

  selectTab(index: number, notify = false): void {
    if (index < 0 || index >= this.tabs.length) return;
    this._selectedIndex = index;
    this.refreshSelection();
    if (notify) this.onTabSelected?.(index);
  }

  private refreshSelection(): void {
    this.tabs.forEach((tab, index) => {
      tab.setForegroundColor(index === this._selectedIndex ? MaterialColors.primaryStrong : MaterialColors.textSoft);
    });
    this.requestLayout();
  }

  protected override build(host: HostContext): void {
    if (!this.children.includes(this.indicator)) this.addView(this.indicator);
    super.build(host);
  }

  protected override layoutChildren(): void {
    if (this.tabs.length > 0) {
      const tabWidth = Math.max(64, this.width / this.tabs.length);
      this.tabs.forEach((tab) => tab.setSize(tabWidth, this.height));
    }
    super.layoutChildren();
    if (this.tabs.length > 0) {
      const tabWidth = Math.max(64, this.width / this.tabs.length);
      this.indicator.setSize(tabWidth - 16, 3);
      this.indicator.setPosition(this._selectedIndex * tabWidth + 8, this.height - 3);
      this.indicator.setVisible(true);
    } else {
      this.indicator.setVisible(false);
    }
  }
}

/* ================= ViewPager（可滑动页面容器） ================= */

export class ViewPager extends FrameLayout {
  readonly pages: View[] = [];
  private _currentIndex = 0;
  private animatedOffset = 0;
  private settling = false;
  private dragStartX = 0;
  private dragStartOffset = 0;

  onPageChanged: ((index: number) => void) | null = null;

  get currentIndex(): number {
    return this._currentIndex;
  }

  addPage(page: View): this {
    this.pages.push(page);
    this.addView(page);
    this.requestLayout();
    return this;
  }

  /** 切换页面；animate=true 时平滑滑动（update(dt) 驱动动画） */
  setCurrentItem(index: number, animate = true): void {
    if (index < 0 || index >= this.pages.length || index === this._currentIndex) return;
    if (animate) {
      this.animatedOffset += (this._currentIndex - index) * this.width;
      this.settling = true;
    } else {
      this.animatedOffset = 0;
      this.settling = false;
    }
    this._currentIndex = index;
    this.onPageChanged?.(this._currentIndex);
    this.requestLayout();
  }

  protected override build(host: HostContext): void {
    this.setInteractive(true);
    this.setOnDragListener({
      onDragStart: (clientX) => {
        this.settling = false;
        this.dragStartX = clientX;
        this.dragStartOffset = this.animatedOffset;
      },
      onDragMove: (_dx, _dy, clientX) => {
        const minOffset = -(this.pages.length - 1 - this._currentIndex) * this.width;
        const maxOffset = this._currentIndex * this.width;
        this.animatedOffset = Math.max(
          minOffset,
          Math.min(maxOffset, this.dragStartOffset + (clientX - this.dragStartX)),
        );
        this.requestLayout();
      },
      onDragEnd: () => {
        // 落定到最近的页，并把残余偏移平滑收拢
        const step = Math.round(this.animatedOffset / Math.max(this.width, 1));
        this._currentIndex = Math.max(
          0,
          Math.min(this.pages.length - 1, this._currentIndex - step),
        );
        this.settling = true;
        this.onPageChanged?.(this._currentIndex);
      },
    });
    super.build(host);
  }

  protected override layoutChildren(): void {
    super.layoutChildren();
    this.pages.forEach((page, index) => {
      page.setSize(Math.max(this.width, 1), Math.max(this.height, 1));
      page.setPosition((index - this._currentIndex) * this.width + this.animatedOffset, 0);
    });
  }

  protected override onUpdate(deltaTime: number): void {
    if (!this.settling) return;
    this.animatedOffset -= this.animatedOffset * Math.min(1, deltaTime * 10);
    if (Math.abs(this.animatedOffset) < 1) {
      this.animatedOffset = 0;
      this.settling = false;
    }
    this.requestLayout();
  }
}

/* ================= ContrastView（上层元素对比色） ================= */

export interface ContrastViewOptions {
  /** 是否绘制背景（默认 true）；绘制时颜色 = 上层元素的对比色 */
  background?: boolean;
  /** 内部文字（颜色 = 对比色） */
  text?: string;
  /** 内部前景图标（颜色 = 对比色） */
  icon?: string;
  fontSize?: number;
  radius?: number;
  /** 对比倍率：effective = 0.5 + (luma − 0.5) × ratio（默认 1） */
  ratio?: number;
}

/** 背景（如果设置）、内部文字、前景（如果设置）都取上层元素的对比色 */
export class ContrastView extends FrameLayout {
  private backgroundView: BackgroundView | null = null;
  private textView: TextView | null = null;
  private iconView: IconView | null = null;
  private options: ContrastViewOptions;
  private ratio: number;
  private radius: number;

  constructor(options: ContrastViewOptions = {}) {
    super();
    this.options = options;
    this.ratio = options.ratio ?? 1;
    this.radius = options.radius ?? 0;
  }

  setRatio(ratio: number): this {
    this.ratio = ratio;
    this.applyContrast();
    return this;
  }

  /** 向上找最近的有色背景（默认白面板） */
  private underlyingColor(): number {
    let current: View | null = this.parent;
    while (current) {
      if (current instanceof BackgroundView) {
        const color = current.getColor();
        if (color !== null) return typeof color === 'string' ? new THREE.Color(color).getHex() : color;
      }
      current = current.parent;
    }
    return MaterialColors.panel as number;
  }

  /** 上层元素的对比色（ratio 调整对比倍率） */
  contrastColor(): number {
    const base = this.underlyingColor();
    const luminance = ((base >> 16) & 0xff) * 0.299 + ((base >> 8) & 0xff) * 0.587 + (base & 0xff) * 0.114;
    const effective = 0.5 + (luminance / 255 - 0.5) * this.ratio;
    return effective > 0.5 ? 0x22303e : 0xf5f5f5;
  }

  applyContrast(): void {
    const color = this.contrastColor();
    this.backgroundView?.setColor(color);
    this.textView?.setColor(colorToCss(color));
    this.iconView?.setColor(colorToCss(color));
  }

  protected override build(host: HostContext): void {
    if (this.options.background !== false) {
      this.backgroundView = new BackgroundView({ radius: this.radius });
      this.addView(this.backgroundView);
      this.matchParent(this.backgroundView);
    }
    if (this.options.icon) {
      this.iconView = new IconView(this.options.icon, 'transparent', 18);
      this.addView(this.iconView);
    }
    if (this.options.text) {
      this.textView = new TextView(this.options.text, this.options.fontSize ?? 13, 'rgba(0,0,0,0)');
      this.addView(this.textView);
    }
    this.applyContrast();
    super.build(host);
  }

  protected override layoutChildren(): void {
    super.layoutChildren();
    const gap = 6;
    if (this.iconView) {
      const size = this.iconView.measure();
      this.iconView.setSize(Math.max(size.width, 1), Math.max(size.height, 1));
      this.iconView.setPosition(10, (this.height - this.iconView.height) / 2);
    }
    if (this.textView) {
      const size = this.textView.measure();
      this.textView.setSize(Math.max(size.width, 1), Math.max(size.height, 1));
      const leading = this.iconView ? this.iconView.width + 10 + gap : 10;
      this.textView.setPosition(leading, (this.height - this.textView.height) / 2);
    }
    // 上层颜色可能随层级/布局变化：每次布局重新取对比色
    this.applyContrast();
  }
}

/* ================= ThemeView（主题配置存储 + 主题下拉框） ================= */

export interface ThemePalette {
  name: string;
  panel: number | string;
  primary: number | string;
  primaryStrong: number | string;
  primarySoft: number | string;
  text: string | number;
  textSoft: string | number;
  border: number | string;
  borderSolid: number | string;
  overlay: number;
}

export class ThemeView extends FrameLayout {
  /** 内部主题下拉框 */
  readonly dropdown: DropdownView;
  private themes: ThemePalette[];
  private _palette: ThemePalette;

  onChange: ((theme: ThemePalette) => void) | null = null;

  constructor(themes: ThemePalette[], initialIndex = 0) {
    super();
    this.themes = themes;
    this._palette = themes[Math.max(0, Math.min(initialIndex, themes.length - 1))];
    this.dropdown = new DropdownView(themes.map((theme) => theme.name), initialIndex, 150, 26);
  }

  /** 当前生效的主题配置 */
  get palette(): ThemePalette {
    return this._palette;
  }

  /** colors 别名：当前颜色配置 */
  get colors(): ThemePalette {
    return this._palette;
  }

  get themeNames(): string[] {
    return this.themes.map((theme) => theme.name);
  }

  setTheme(nameOrIndex: string | number, notify = true): this {
    const index = typeof nameOrIndex === 'number'
      ? nameOrIndex
      : this.themes.findIndex((theme) => theme.name === nameOrIndex);
    if (index < 0 || index >= this.themes.length) return this;
    this._palette = this.themes[index];
    this.dropdown.setSelectedIndex(index);
    if (notify) this.onChange?.(this._palette);
    return this;
  }

  protected override build(host: HostContext): void {
    this.dropdown.onChange = (index) => this.setTheme(index);
    this.addView(this.dropdown);
    super.build(host);
  }
}

/* ================= DialogView（模态对话框） ================= */

export interface DialogAction {
  label: string;
  onClick: () => void;
}

export class DialogView extends FrameLayout {
  private dimView: BackgroundView;
  private card: CardView;
  private titleLabel: TextView;
  private contentLayout: LinearLayout;
  private actionsLayout: LinearLayout;
  private actionButtons: ButtonView[] = [];
  private content: View | null;
  private actions: DialogAction[];
  private cardWidth: number;

  cancelable = true;

  constructor(title = '', content: View | null = null, actions: DialogAction[] = [], cardWidth = 360) {
    super();
    this.content = content;
    this.actions = actions;
    this.cardWidth = cardWidth;
    this.dimView = new BackgroundView({ color: MaterialColors.overlay, opacity: 0.4 });
    this.card = new CardView({ radius: 12, elevation: 10 });
    this.titleLabel = new TextView(title, 16, MaterialColors.text);
    this.contentLayout = new LinearLayout().setOrientation('vertical').setGap(8);
    this.actionsLayout = new LinearLayout().setOrientation('horizontal').setGap(10);
  }

  show(): void {
    if (this.parent instanceof ViewGroup) this.parent.bringToFront(this);
    this.setVisible(true);
  }

  dismiss(): void {
    this.setVisible(false);
  }

  protected override build(host: HostContext): void {
    this.card.setAutoPadContent(false);
    this.dimView.setInteractive(true);
    this.dimView.setOnPress(() => {
      if (this.cancelable) this.dismiss();
    });
    this.addView(this.dimView);
    this.matchParent(this.dimView);
    this.card.setSize(this.cardWidth, 120 + (this.content ? 40 : 0));
    this.addView(this.card);
    this.titleLabel.setSize(this.cardWidth - 32, 18);
    this.titleLabel.setPosition(16, 16);
    this.card.addView(this.titleLabel);
    if (this.content) {
      this.contentLayout.setPosition(16, 44);
      this.contentLayout.setSize(this.cardWidth - 32, 40);
      this.contentLayout.addView(this.content);
      this.card.addView(this.contentLayout);
    }
    this.actionsLayout.setPosition(16, this.card.height - 44);
    this.actionsLayout.setSize(this.cardWidth - 32, 28);
    for (const action of this.actions) {
      const button = new ButtonView({
        text: action.label,
        background: MaterialColors.primarySoft,
        foreground: MaterialColors.primaryStrong,
      }).setSize(72, 28);
      button.onClick(() => {
        action.onClick();
        this.dismiss();
      });
      this.actionButtons.push(button);
      this.actionsLayout.addView(button);
    }
    this.card.addView(this.actionsLayout);
    super.build(host);
  }

  protected override layoutChildren(): void {
    super.layoutChildren();
    this.card.setPosition((this.width - this.card.width) / 2, (this.height - this.card.height) / 2);
  }

  override dispose(): void {
    this.actionButtons = [];
    super.dispose();
  }
}
