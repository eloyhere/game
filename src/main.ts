/**
 * 周期数学 · 入口 —— 架构总纲 v2.12
 *
 * 冻结语义：设置/罗盘/时间调节页面打开时暂停全部计算与渲染——
 * 时间停止推进、信号停止求值、渲染器不重绘（画面保留最后一帧）；
 * 仪表盘周转圆链与罗盘卡片按参考时钟继续旋转。
 * 全部 UI 由 Three.js 仪表盘绘制（render/overlay.ts，无 HTML UI）。
 */
import * as THREE from 'three';
import './style.css';
import { SettingsStore } from './settings';
import type { SettingsData } from './settings';
import { Clock } from './camera/time';
import { SignalGraph } from './mathematics/signals';
import { TrunkNames } from './mathematics/itsing';
import { World } from './world';
import { CameraController } from './camera/camera';
import type { InputState } from './camera/camera';
import { RenderPipeline } from './render/pipeline';
import { Overlay } from './render/overlay';
import type { SettingsSnapshot } from './render/overlay';

const settings = new SettingsStore();
const clock = new Clock();
clock.setPhase(settings.data.timeOfDay);
clock.speed = (1440 / settings.data.dayLengthMinutes) * settings.data.timeSpeed;

const graph = new SignalGraph();
graph.loadSerialized(settings.data.epicycles);

const world = new World();
world.setPlayerLocation(settings.data.latitudeDegrees, settings.data.longitudeDegrees);

const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 1800);
const cameraController = new CameraController(camera);
cameraController.groundSampler = { heightAt: (x, z) => world.staticGroundHeightAt(x, z) };

const appElement = document.querySelector<HTMLDivElement>('#app')!;
const pipeline = new RenderPipeline(settings, world.scene, camera, appElement);
pipeline.onCanvasChanged = (canvas) => bindCanvasClick(canvas);
pipeline.applyResolution();

// 全屏仪表盘（Three.js UI：时间栏/天干概率/角按钮/三个页面/周转圆分组）
const dashboardOverlay = new Overlay();
dashboardOverlay.setGraph(graph);
dashboardOverlay.setCalendar(world.calendar);
const panelOpenFlags = { time: false, settings: false, compass: false };
const anyPanelOpen = (): boolean => panelOpenFlags.time || panelOpenFlags.settings || panelOpenFlags.compass;
dashboardOverlay.hooks = {
  onSetTimestamp: (timestamp) => clock.setTimestamp(timestamp),
  onPanelToggle: (kind, open) => {
    panelOpenFlags[kind] = open;
    if (open && document.pointerLockElement) document.exitPointerLock();
    // 切换页面时旧面板先关、新面板后开——延迟一拍再尝试锁定，避免过渡期间误锁
    if (!open && !anyPanelOpen()) {
      window.setTimeout(() => {
        if (!anyPanelOpen() && !document.pointerLockElement) pipeline.canvas.requestPointerLock();
      }, 0);
    }
    syncCursor();
    updateResumeHint();
  },
  onSettingChange: (key, value) => {
    if (key.startsWith('panels.')) {
      const panelKey = key.slice('panels.'.length) as keyof SettingsData['panels'];
      settings.set('panels', { ...settings.data.panels, [panelKey]: value as boolean });
    } else {
      settings.set(key as keyof SettingsData, value as never);
    }
  },
  onSettingsReset: () => settings.reset(),
  onFullscreenToggle: () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void document.documentElement.requestFullscreen();
    }
  },
  onPauseToggle: () => settings.set('paused', !settings.data.paused),
  onTimeOfDayChange: (phase) => clock.setPhase(phase),
  onCompassGraphEdit: () => settings.set('epicycles', graph.toJSON()),
};
window.addEventListener('resize', () => {
  pipeline.applyResolution();
  dashboardOverlay.resize(window.innerWidth, window.innerHeight);
});

let lastEpicycles = settings.data.epicycles;
let lastAntialiasMode = settings.data.antialiasMode;
settings.subscribe((data) => {
  clock.speed = (1440 / data.dayLengthMinutes) * data.timeSpeed;
  clock.paused = data.paused;
  world.setPlayerLocation(data.latitudeDegrees, data.longitudeDegrees);
  if (data.epicycles !== lastEpicycles) {
    lastEpicycles = data.epicycles;
    graph.loadSerialized(data.epicycles);
    world.invalidateCelestialWaveforms();
    dashboardOverlay.setGraph(graph);
  }
  if (data.antialiasMode !== lastAntialiasMode) {
    lastAntialiasMode = data.antialiasMode;
    pipeline.rebuildForAntialiasMode();
    return;
  }
  pipeline.applyResolution();
});

const input: InputState = { forward: 0, right: 0, run: false, jump: false };
const keys = new Set<string>();

const syncCursor = (): void => {
  pipeline.canvas.style.cursor =
    document.pointerLockElement === pipeline.canvas || anyPanelOpen() ? 'default' : 'none';
};

const resumeHint = document.querySelector<HTMLDivElement>('#resume-hint')!;
const startOverlay = document.querySelector<HTMLDivElement>('#overlay')!;
let hasEntered = false;
const updateResumeHint = (): void => {
  resumeHint.classList.toggle(
    'hidden',
    !(!document.pointerLockElement && !anyPanelOpen() && hasEntered),
  );
};
startOverlay.addEventListener('click', () => pipeline.canvas.requestPointerLock());

window.addEventListener('keydown', (event) => {
  // 任一窗口打开期间屏蔽其它按键：仅对话框原生 ESC 与右上角关闭按钮有效
  if (anyPanelOpen()) {
    keys.clear();
    return;
  }
  if (event.code === 'Backquote') {
    event.preventDefault();
    dashboardOverlay.toggleSettingsPanel();
    return;
  }
  if (event.code === 'KeyC') {
    event.preventDefault();
    dashboardOverlay.toggleCompassPanel();
    return;
  }
  if (event.code === 'KeyT') {
    event.preventDefault();
    dashboardOverlay.toggleTimePanel();
    return;
  }
  if (event.code === 'Space') event.preventDefault();
  keys.add(event.code);
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', () => keys.clear());

document.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement === pipeline.canvas) {
    cameraController.addLook(event.movementX, event.movementY);
  }
});

document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === pipeline.canvas;
  startOverlay.classList.add('hidden');
  if (locked) hasEntered = true;
  updateResumeHint();
  syncCursor();
});

const bindCanvasClick = (canvas: HTMLCanvasElement): void => {
  canvas.addEventListener('click', () => {
    if (document.pointerLockElement !== canvas && !anyPanelOpen()) {
      canvas.requestPointerLock();
    }
  });
};
bindCanvasClick(pipeline.canvas);

document.addEventListener('fullscreenchange', () => {
  settings.set('fullscreen', document.fullscreenElement !== null);
});

let lastTimestamp = performance.now();
const frame = (timestamp: number): void => {
  requestAnimationFrame(frame);
  const deltaTime = Math.min((timestamp - lastTimestamp) / 1000, 0.1);
  lastTimestamp = timestamp;

  // 冻结语义：任一页面打开时暂停全部计算与渲染
  if (!anyPanelOpen()) {
    clock.advance(deltaTime);
    input.forward = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
    input.right = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    input.run = keys.has('ShiftLeft') || keys.has('ShiftRight');
    input.jump = keys.has('Space');
    cameraController.update(deltaTime, input);
    world.update(deltaTime, clock.timestamp, graph, camera.position);
    pipeline.render();
  }

  updateOverlay(deltaTime);
  dashboardOverlay.syncSettings(buildSnapshot());
  dashboardOverlay.render();
}

/** 组装仪表盘数据（时间栏 + 天干概率 + 时间戳） */
const updateOverlay = (deltaTime: number): void => {
  const chrono = world.calendar.chronoDate(clock.timestamp);
  const lunar = world.calendar.lunarDate(clock.timestamp);
  const ganzhi = world.calendar.ganzhi(clock.timestamp);
  const probabilities = world.calendar.stemProbabilities(clock.timestamp);
  dashboardOverlay.update(deltaTime, {
    timestamp: clock.timestamp,
    chronoText:
      `${chrono.year}年${String(chrono.month).padStart(2, '0')}月${String(chrono.day).padStart(2, '0')}日 `
      + `${String(chrono.hour).padStart(2, '0')}:${String(chrono.minute).padStart(2, '0')}:${String(chrono.second).padStart(2, '0')}`,
    lunarText: `农历 ${lunar.yearNumber}年 ${lunar.monthName}${lunar.dayName} ${lunar.hourName}`,
    ganzhiText: `干支 ${ganzhi.year}年 ${ganzhi.month}月 ${ganzhi.day}日 ${ganzhi.hour}时`,
    termText: `节气 ${ganzhi.termName}`,
    stemsText: probabilities
      .map((value, index) => `${TrunkNames[index]} ${value.toFixed(2)}`)
      .join('　'),
  });
}

/** 设置面板显示快照（滑杆/单选/复选/暂停图标/时刻文本） */
const buildSnapshot = (): SettingsSnapshot => {
  const ganzhi = world.calendar.ganzhi(clock.timestamp);
  return {
    resolution: settings.data.resolution,
    antialiasMode: settings.data.antialiasMode,
    quality: settings.data.quality,
    dayLengthMinutes: settings.data.dayLengthMinutes,
    timeSpeed: settings.data.timeSpeed,
    timeOfDay: clock.phase,
    latitudeDegrees: settings.data.latitudeDegrees,
    longitudeDegrees: settings.data.longitudeDegrees,
    masterVolume: settings.data.masterVolume,
    melodyEnabled: settings.data.melodyEnabled,
    paused: settings.data.paused,
    panels: { ...settings.data.panels },
    clockText: clock.clockText(),
    ganzhiText: `${ganzhi.year}年 ${ganzhi.month}月 ${ganzhi.day}日 ${ganzhi.hour}时 ｜ ${ganzhi.termName} ｜ ${ganzhi.lunarMonthName}`,
  };
}
requestAnimationFrame(frame);
