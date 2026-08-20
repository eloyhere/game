/**
 * 周期数学 · Proxy 数据绑定（render/bind.ts）
 *
 *   useReference<T> —— 代理任意值，内部是 { value: T }：
 *       ref.value = next 时派发 change 事件（值相等则不派发）。
 *   useAttribute<T>  —— 代理一个对象，内部就是 T：
 *       任意属性（含深层嵌套对象属性）变化时派发 change 事件。
 *   useFunction<T>   —— 代理一个函数：
 *       每次调用的参数序列作为缓存键，最多缓存 5 条（队列）；参数相同直接返回
 *       缓存结果，否则计算、缓存（淘汰最旧）并派发 change 事件。
 *   三者都可以添加事件：on(listener) / off(listener)。
 *
 * 编码约定：一律使用箭头函数（禁止 function 关键字，避免 this 二义性）；
 * 用 (void 0) 表示 undefined 值（如 a === (void 0)）。
 */

export type BindListener = (...args: unknown[]) => void;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** 参数序列的稳定缓存键（对象按 JSON 序列化，函数按源码文本） */
const stableKeyOf = (args: unknown[]): string =>
  args
    .map((arg) => {
      if (typeof arg === 'function') return `fn:${String(arg)}`;
      if (isPlainObject(arg) || Array.isArray(arg)) {
        try {
          return JSON.stringify(arg);
        } catch {
          return String(arg);
        }
      }
      return String(arg);
    })
    .join('\u0001');

/* ================= 事件槽 ================= */

interface BindEmitter {
  on(listener: BindListener): () => void;
  off(listener: BindListener): void;
  emit(...args: unknown[]): void;
  clear(): void;
}

const createEmitter = (): BindEmitter => {
  const listeners: BindListener[] = [];
  return {
    on: (listener) => {
      listeners.push(listener);
      return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) listeners.splice(index, 1);
      };
    },
    off: (listener) => {
      const index = listeners.indexOf(listener);
      if (index >= 0) listeners.splice(index, 1);
    },
    emit: (...args) => {
      for (const listener of [...listeners]) listener(...args);
    },
    clear: () => {
      listeners.length = 0;
    },
  };
};

/* ================= useReference ================= */

export interface Reference<T> {
  value: T;
  on(listener: BindListener): () => void;
  off(listener: BindListener): void;
  /** 移除全部监听 */
  clearListeners(): void;
}

/** 代理任意值，内部 { value: T }；value 变化派发 change(value, previous) */
export const useReference = <T>(initial: T): Reference<T> => {
  const emitter = createEmitter();
  const target: { value: T } = { value: initial };
  const proxy = new Proxy(target, {
    set: (t, prop, next) => {
      if (prop === 'value') {
        const previous = t.value;
        if (previous !== next) {
          t.value = next as T;
          emitter.emit('change', next, previous);
        }
        return true;
      }
      return Reflect.set(t, prop, next);
    },
  }) as Reference<T>;
  proxy.on = (listener) => emitter.on(listener);
  proxy.off = (listener) => emitter.off(listener);
  proxy.clearListeners = () => emitter.clear();
  return proxy;
};

/* ================= useAttribute ================= */

export interface AttributeBinding {
  on(listener: BindListener): () => void;
  off(listener: BindListener): void;
  clearListeners(): void;
}

export type BoundAttribute<T extends object> = T & AttributeBinding;

/** 代理一个对象，内部就是 T；任意（含深层）属性变化派发 change(prop, next, previous) */
export const useAttribute = <T extends object>(initial: T): BoundAttribute<T> => {
  const emitter = createEmitter();
  const proxyCache = new WeakMap<object, object>();

  const makeProxy = (target: object): object => {
    const cached = proxyCache.get(target);
    if (cached) return cached;
    const proxy = new Proxy(target, {
      get: (t, prop) => {
        const value = Reflect.get(t, prop);
        if (isPlainObject(value)) return makeProxy(value);
        return value;
      },
      set: (t, prop, next) => {
        const previous = Reflect.get(t, prop);
        if (previous !== next) {
          Reflect.set(t, prop, next);
          emitter.emit('change', prop, next, previous);
        }
        return true;
      },
    });
    proxyCache.set(target, proxy);
    return proxy;
  };

  const proxy = makeProxy(initial) as BoundAttribute<T>;
  Object.defineProperty(proxy, 'on', {
    value: (listener: BindListener) => emitter.on(listener),
    enumerable: false,
  });
  Object.defineProperty(proxy, 'off', {
    value: (listener: BindListener) => emitter.off(listener),
    enumerable: false,
  });
  Object.defineProperty(proxy, 'clearListeners', {
    value: () => emitter.clear(),
    enumerable: false,
  });
  return proxy;
};

/* ================= useFunction ================= */

interface MemoEntry {
  key: string;
  args: unknown[];
  result: unknown;
}

export interface MemoizedFunction<T extends (...args: any[]) => any> {
  (...args: Parameters<T>): ReturnType<T>;
  /** 缓存命中次数（累计） */
  readonly hitCount: number;
  /** 缓存未命中（计算）次数（累计） */
  readonly missCount: number;
  on(listener: BindListener): () => void;
  off(listener: BindListener): void;
  clearCache(): void;
  clearListeners(): void;
}

/**
 * 代理一个函数：参数作为缓存键，最多缓存 5 条（队列）；
 * 参数相同 → 返回缓存（派发 change('hit', args, result)），
 * 否则计算并缓存（淘汰最旧，派发 change('miss', args, result)）。
 */
export const useFunction = <T extends (...args: any[]) => any>(fn: T): MemoizedFunction<T> => {
  const emitter = createEmitter();
  const queue: MemoEntry[] = [];
  let hitCount = 0;
  let missCount = 0;

  const memoized = ((...args: Parameters<T>): ReturnType<T> => {
    const key = stableKeyOf(args);
    const entry = queue.find((item) => item.key === key);
    if (entry) {
      hitCount += 1;
      // LRU：命中条目移到队首
      const index = queue.indexOf(entry);
      if (index > 0) {
        queue.splice(index, 1);
        queue.unshift(entry);
      }
      emitter.emit('change', 'hit', args, entry.result);
      return entry.result as ReturnType<T>;
    }
    const result = fn(...args) as ReturnType<T>;
    missCount += 1;
    queue.unshift({ key, args, result });
    if (queue.length > 5) queue.pop(); // 队列最多缓存 5 条
    emitter.emit('change', 'miss', args, result);
    return result;
  }) as MemoizedFunction<T>;

  Object.defineProperty(memoized, 'hitCount', { get: () => hitCount });
  Object.defineProperty(memoized, 'missCount', { get: () => missCount });
  memoized.on = (listener) => emitter.on(listener);
  memoized.off = (listener) => emitter.off(listener);
  memoized.clearCache = () => {
    queue.length = 0;
  };
  memoized.clearListeners = () => emitter.clear();
  return memoized;
};

