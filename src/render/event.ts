/**
 * 周期数学 · 统一输入事件（render/event.ts）
 *
 * 把鼠标与触摸（Pointer Events）统一封装为可以绑定到组件上的语义事件：
 *   - 单击     鼠标左键点击 + 触摸单击     → View.onSingleClick
 *   - 双击     鼠标左键双击 + 触摸双击     → View.onDoubleClick
 *   - 右键点击 鼠标右键按下                → View.onRightClick
 *   - 拖拽     鼠标左键拖拽 + 触摸拖拽     → View.dragListener
 *   - 长按     触摸/鼠标按住超时           → View.onLongPress
 *
 * 判定规则：
 *   - 单击/双击：按下与释放在同一视图内、位移不超过 doubleClickRadius、
 *     两次释放间隔不超过 doubleClickDelayMs 判定为双击（第二次释放触发 onDoubleClick，
 *     不再触发 onSingleClick；第一次释放仍触发 onSingleClick）。
 *   - 右键：按下即派发（并可按需阻止浏览器上下文菜单）。
 *   - 拖拽：位移超过 dragThreshold 后进入拖拽（onDragStart→onDragMove→onDragEnd），
 *     该手势不再产生点击事件。
 *   - 长按：按住超过 longPressDelayMs 且未位移时触发一次。
 *   - 触摸通过 Pointer Events 统一进入（pointerType === 'touch'），单指手势生效。
 *
 * 与 View 的对接：构造时传入根视图（root.hitTest 解析命中、root.emitOutsideClick
 * 通知弹出层收起）；同一时刻只跟踪一根指针，多点触摸忽略后续手指。
 */
import type { View } from './component';

export interface UnifiedInputOptions {
  /** 指针锁定时忽略输入（嵌入游戏时开启） */
  ignoreWhenPointerLocked?: boolean;
  /** 阻止浏览器右键菜单（默认 true） */
  preventContextMenu?: boolean;
  /** 双击判定时间窗（毫秒，默认 400） */
  doubleClickDelayMs?: number;
  /** 双击判定半径（像素，默认 32） */
  doubleClickRadius?: number;
  /** 进入拖拽的最小位移（像素，默认 5） */
  dragThreshold?: number;
  /** 长按判定时长（毫秒，默认 600） */
  longPressDelayMs?: number;
}

interface GestureState {
  pointerId: number;
  kind: 'mouse' | 'touch' | 'pen' | 'sim';
  button: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  startTime: number;
  view: View | null;
  dragging: boolean;
  longPressFired: boolean;
  longPressTimer: ReturnType<typeof setTimeout> | null;
}

export class UnifiedInput {
  /** 当前悬停视图（滚轮事件路由目标） */
  hoveredView: View | null = null;

  private root: View;
  private options: {
    ignoreWhenPointerLocked: boolean;
    preventContextMenu: boolean;
    doubleClickDelayMs: number;
    doubleClickRadius: number;
    dragThreshold: number;
    longPressDelayMs: number;
  };
  private gesture: GestureState | null = null;
  private lastClick: { time: number; x: number; y: number; view: View | null } | null = null;
  private contextMenuHandler = (event: Event): void => {
    if (this.options.preventContextMenu) event.preventDefault();
  };

  constructor(root: View, options: UnifiedInputOptions = {}) {
    this.root = root;
    this.options = {
      ignoreWhenPointerLocked: options.ignoreWhenPointerLocked ?? true,
      preventContextMenu: options.preventContextMenu ?? true,
      doubleClickDelayMs: options.doubleClickDelayMs ?? 400,
      doubleClickRadius: options.doubleClickRadius ?? 32,
      dragThreshold: options.dragThreshold ?? 5,
      longPressDelayMs: options.longPressDelayMs ?? 600,
    };
    if (typeof window !== 'undefined' && this.options.preventContextMenu) {
      window.addEventListener('contextmenu', this.contextMenuHandler);
    }
  }

  private now(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  /* ---------- 真实事件入口（HostContext 绑定） ---------- */

  handlePointerDown(event: PointerEvent): void {
    this.down(event.pointerId, pointerKindOf(event), event.button, event.clientX, event.clientY);
  }

  handlePointerMove(event: PointerEvent): void {
    this.move(event.pointerId, event.clientX, event.clientY);
  }

  handlePointerUp(event: PointerEvent): void {
    this.up(event.pointerId, event.clientX, event.clientY);
  }

  handlePointerCancel(): void {
    this.cancel();
  }

  handleWheel(event: WheelEvent): void {
    this.hoveredView?.onWheel?.(event.deltaY);
  }

  /* ---------- 核心语义（真实事件与无头仿真共用） ---------- */

  down(pointerId: number, kind: GestureState['kind'], button: number, x: number, y: number): void {
    if (this.options.ignoreWhenPointerLocked && typeof document !== 'undefined' && document.pointerLockElement) return;
    if (this.gesture) return; // 已有手势：忽略多点
    const view = this.root.hitTest(x, y);
    this.root.emitOutsideClick(view);
    if (!view) return;
    if (button === 2) {
      view.onRightClick?.();
      return;
    }
    this.gesture = {
      pointerId,
      kind,
      button,
      startX: x,
      startY: y,
      lastX: x,
      lastY: y,
      startTime: this.now(),
      view,
      dragging: false,
      longPressFired: false,
      longPressTimer: null,
    };
    view.rippleView?.pulse();
    view.onPress?.();
    if (typeof setTimeout !== 'undefined') {
      this.gesture.longPressTimer = setTimeout(() => {
        if (this.gesture && !this.gesture.dragging && this.gesture.view && !this.gesture.longPressFired) {
          this.gesture.longPressFired = true;
          this.gesture.view.onLongPress?.();
        }
      }, this.options.longPressDelayMs);
    }
  }

  move(pointerId: number, x: number, y: number): void {
    this.hoveredView = this.root.hitTest(x, y);
    const gesture = this.gesture;
    if (!gesture || gesture.pointerId !== pointerId) return;
    if (gesture.button !== 0) return;
    if (!gesture.dragging) {
      const distance = Math.hypot(x - gesture.startX, y - gesture.startY);
      if (distance <= this.options.dragThreshold) return;
      gesture.dragging = true;
      if (gesture.longPressTimer) clearTimeout(gesture.longPressTimer);
      gesture.view?.dragListener?.onDragStart(gesture.startX, gesture.startY);
    }
    gesture.view?.dragListener?.onDragMove(x - gesture.lastX, y - gesture.lastY, x, y);
    gesture.lastX = x;
    gesture.lastY = y;
  }

  up(pointerId: number, x: number, y: number): void {
    const gesture = this.gesture;
    if (!gesture || gesture.pointerId !== pointerId) return;
    if (gesture.longPressTimer) clearTimeout(gesture.longPressTimer);
    this.gesture = null;
    const view = gesture.view;
    if (!view) return;
    if (gesture.dragging) {
      view.dragListener?.onDragEnd();
      return;
    }
    if (gesture.longPressFired || gesture.button !== 0) return;
    // 释放点必须仍在原视图内
    if (this.root.hitTest(x, y) !== view) return;
    const now = this.now();
    const isDouble = this.lastClick !== null
      && this.lastClick.view === view
      && now - this.lastClick.time <= this.options.doubleClickDelayMs
      && Math.hypot(x - this.lastClick.x, y - this.lastClick.y) <= this.options.doubleClickRadius;
    view.onRelease?.();
    if (isDouble) {
      view.onDoubleClick?.();
      this.lastClick = null;
    } else {
      view.onSingleClick?.();
      this.lastClick = { time: now, x, y, view };
    }
  }

  cancel(): void {
    if (this.gesture?.longPressTimer) clearTimeout(this.gesture.longPressTimer);
    if (this.gesture?.dragging) this.gesture.view?.dragListener?.onDragEnd();
    this.gesture = null;
  }

  /** 无头仿真入口：与真实事件同一套语义（button 0=左键/触摸，2=右键） */
  simulate(type: 'down' | 'move' | 'up', x: number, y: number, button = 0, pointerId = 1): void {
    if (type === 'down') this.down(pointerId, 'sim', button, x, y);
    else if (type === 'move') this.move(pointerId, x, y);
    else this.up(pointerId, x, y);
  }

  dispose(): void {
    this.cancel();
    if (typeof window !== 'undefined' && this.options.preventContextMenu) {
      window.removeEventListener('contextmenu', this.contextMenuHandler);
    }
  }
}

const pointerKindOf = (event: PointerEvent): GestureState['kind'] => {
  if (event.pointerType === 'touch') return 'touch';
  if (event.pointerType === 'pen') return 'pen';
  return 'mouse';
};
