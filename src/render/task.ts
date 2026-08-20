/**
 * 周期数学 · 任务调度（render/task.ts）—— 优先级队列 + rAF 帧预算 + requestIdleCallback。
 *
 * 高优先级任务在 requestAnimationFrame 帧内按剩余预算执行：帧预算耗尽时把
 * 队列剩余部分顺延到下一帧提交（每帧至少执行一项，防饿死）；
 * 低优先级任务提交 requestIdleCallback（环境缺失时回退 setTimeout(0)）。
 * 天象与地形随干支评分变化的缓慢重绘经此分摊，避免单帧卡顿。
 */
export type TaskPriority = 'high' | 'low';

export interface TaskOptions {
  /** 高优先级每帧执行预算（毫秒；耗尽即顺延下一帧） */
  frameBudgetMilliseconds?: number;
}

export class Task {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly Task: symbol = Symbol.for('Task');

  private highQueue: Array<() => void> = [];
  private lowQueue: Array<() => void> = [];
  private frameBudgetMilliseconds: number;
  private frameHandle: number | null = null;
  private idleHandle: number | null = null;

  constructor(options: TaskOptions = {}) {
    this.frameBudgetMilliseconds = options.frameBudgetMilliseconds ?? 8;
  }

  /** 待执行任务数（高低优先级合计） */
  pendingCount(): number {
    return this.highQueue.length + this.lowQueue.length;
  }

  /** 入队：high → rAF 帧内按预算执行；low → requestIdleCallback */
  add(job: () => void, priority: TaskPriority): void {
    if (priority === 'high') {
      this.highQueue.push(job);
      this.scheduleFrame();
    } else {
      this.lowQueue.push(job);
      this.scheduleIdle();
    }
  }

  /** 清空全部待执行任务（已开始执行的任务无法撤回） */
  clear(): void {
    this.highQueue.length = 0;
    this.lowQueue.length = 0;
  }

  /* ---------------- 高优先级：rAF 帧预算 ---------------- */

  private scheduleFrame(): void {
    if (this.frameHandle !== null) return;
    const requestFrame =
      (globalThis as { requestAnimationFrame?: (callback: (time: number) => void) => number }).requestAnimationFrame;
    this.frameHandle = requestFrame
      ? requestFrame((time) => this.runFrame(time))
      : (globalThis.setTimeout(() => this.runFrame(this.nowMilliseconds() + 16), 16) as unknown as number);
  }

  private runFrame(time: number): void {
    this.frameHandle = null;
    const deadline = time + this.frameBudgetMilliseconds;
    do {
      const job = this.highQueue.shift();
      if (!job) break;
      job();
      // 帧内剩余时间耗尽 → 剩余任务顺延下一帧提交
    } while (this.highQueue.length > 0 && this.nowMilliseconds() < deadline);
    if (this.highQueue.length > 0) this.scheduleFrame();
  }

  /* ---------------- 低优先级：requestIdleCallback ---------------- */

  private scheduleIdle(): void {
    if (this.idleHandle !== null) return;
    const requestIdle =
      (globalThis as {
        requestIdleCallback?: (
          callback: (deadline: { timeRemaining: () => number; didTimeout: boolean }) => void,
          options?: { timeout: number },
        ) => number;
      }).requestIdleCallback;
    this.idleHandle = requestIdle
      ? requestIdle((deadline) => this.runIdle(deadline), { timeout: 1000 })
      : (globalThis.setTimeout(
          () => this.runIdle({ timeRemaining: () => 0, didTimeout: true }),
          0,
        ) as unknown as number);
  }

  private runIdle(deadline: { timeRemaining: () => number; didTimeout: boolean }): void {
    this.idleHandle = null;
    do {
      const job = this.lowQueue.shift();
      if (!job) break;
      job();
    } while (this.lowQueue.length > 0 && (deadline.timeRemaining() > 1 || deadline.didTimeout));
    if (this.lowQueue.length > 0) this.scheduleIdle();
  }

  private nowMilliseconds(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }
}
