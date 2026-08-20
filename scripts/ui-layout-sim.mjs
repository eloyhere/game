/**
 * 组件化仪表盘（render/overlay.ts）无头仿真 —— scripts/ui-layout-sim.mjs
 *
 * 用 mock 文本/图标后端构造 Overlay（无画布），验证：
 *   1. 三个页面开合与 HUD 隐藏（冻结语义对应的可见性）
 *   2. 设置面板：滑杆/下拉框/复选与 snapshot 双向同步、滑杆拖拽回调
 *   3. 时间调节面板：字段行步进
 *   4. 罗盘面板：卡片网格按信号图重建、详情/编辑器联动
 */
import * as THREE from 'three';
import { Overlay } from '../src/render/overlay.ts';
import { SignalGraph } from '../src/mathematics/signals.ts';

let failures = 0;
const assert = (condition, message) => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${message}`);
  if (!condition) failures++;
};
const press = (root, x, y) => {
  root.dispatchPointer('down', x, y);
  root.dispatchPointer('up', x, y);
};

const mockTexts = {
  create(text, fontSize, color) {
    const node = new THREE.Group();
    let current = { text, fontSize, color };
    return {
      node,
      setText(t) { current.text = t; },
      setColor(c) { current.color = c; },
      measure() { return { width: current.text.length * current.fontSize * 0.6, height: current.fontSize }; },
      dispose() {},
    };
  },
};
const mockIcons = () => new THREE.Texture();

const graph = new SignalGraph();
const overlay = new Overlay(null, { texts: mockTexts, iconFactory: mockIcons });
const root = overlay.rootView;
overlay.setGraph(graph);

assert(root.width === 1280 && root.height === 720, 'Overlay：根容器挂载组件宿主');

/* ---------- 1. 页面开合与 HUD ---------- */
{
  overlay.toggleSettingsPanel();
  const panelVisible = overlay['settingsPanel'].visible;
  const hudHidden = overlay['cornerButtons'].visible === false;
  assert(panelVisible && hudHidden, '设置面板打开：面板可见、HUD 隐藏');
  overlay.toggleSettingsPanel();
  assert(overlay['settingsPanel'].visible === false && overlay['cornerButtons'].visible === true, '设置面板关闭：HUD 恢复');
}

/* ---------- 2. 设置面板同步与交互 ---------- */
{
  overlay.toggleSettingsPanel();
  const snapshot = {
    resolution: 0.5,
    antialiasMode: 'fxaa',
    quality: 'medium',
    dayLengthMinutes: 24,
    timeSpeed: 2,
    timeOfDay: 0.25,
    latitudeDegrees: 45,
    longitudeDegrees: 120,
    masterVolume: 0.4,
    melodyEnabled: false,
    paused: true,
    panels: { epicycle: false, spectrum: true, spectrogram: false, mellin: true, poles: false },
    clockText: '12:00:00',
    ganzhiText: '甲子年 甲子月 甲子日 子时',
  };
  overlay.syncSettings(snapshot);
  assert(overlay.sliders[0].getValue() === 0.5, '设置同步：分辨率滑杆 = 0.5');
  assert(overlay.sliders[1].getValue() === 2, '设置同步：速度滑杆 = 2');
  assert(overlay.sliders[5].getValue() === 0.4, '设置同步：总音量滑杆 = 0.4');
  assert(overlay.dropdowns[0].getSelectedIndex() === 2, '设置同步：抗锯齿下拉 = FXAA');
  assert(overlay.dropdowns[2].getSelectedIndex() === 2, '设置同步：昼夜时长下拉 = 24 分钟');
  assert(overlay.checkRows[0].isChecked() === false, '设置同步：旋律复选 = 关');

  // 拖拽分辨率滑杆到最右端 → onChange 回调到 hooks
  const changes = [];
  overlay.hooks = {
    onSetTimestamp: () => {},
    onPanelToggle: () => {},
    onSettingChange: (key, value) => changes.push([key, value]),
    onSettingsReset: () => {},
    onFullscreenToggle: () => {},
    onPauseToggle: () => {},
    onTimeOfDayChange: () => {},
    onCompassGraphEdit: () => {},
  };
  const slider = overlay.sliders[0];
  const trackX = slider.absX + 10; // trackOffset 0：轨道起点即视图左缘（留 10px 避免浮点边界）
  const trackY = slider.absY + slider.height / 2;
  root.dispatchPointer('down', trackX, trackY);
  root.dispatchPointer('move', trackX + 120, trackY);
  root.dispatchPointer('up', trackX + 120, trackY);
  assert(changes.some(([key, value]) => key === 'resolution' && value === 1), '设置交互：拖拽分辨率滑杆回调 onSettingChange');

  // 下拉框展开选第一项
  const dropdown = overlay.dropdowns[0];
  const boxX = dropdown.absX + dropdown.width / 2;
  const boxY = dropdown.absY + dropdown.height / 2;
  press(root, boxX, boxY);
  press(root, boxX, boxY + 26 + 8 + 13); // 弹出层第一行中心（门户挂根队尾）
  assert(changes.some(([key, value]) => key === 'antialiasMode' && value === 'none'), '设置交互：下拉框选择回调');
  overlay.toggleSettingsPanel();
}

/* ---------- 3. 时间调节面板 ---------- */
{
  overlay.toggleTimePanel();
  const chronoRows = overlay['chronoRows'];
  const yearBefore = chronoRows[0].valueText.getText();
  const row = chronoRows[0];
  // 行内 + 按钮：label(34) + gap6 + value(64) + gap6 + minus(26) + gap6 → plus 中心 x 偏移 = 34+6+64+6+26+6+13
  const plusX = row.absX + 34 + 6 + 64 + 6 + 26 + 6 + 13;
  const plusY = row.absY + 13;
  press(root, plusX, plusY);
  assert(chronoRows[0].valueText.getText() !== yearBefore, '时间面板：点击 + 步进年份');
  overlay.toggleTimePanel();
}

/* ---------- 4. 罗盘面板 ---------- */
{
  overlay.toggleCompassPanel();
  const cards = overlay['compassCards'];
  assert(cards.length === graph.componentIds().length, `罗盘面板：卡片按信号图组件重建（${cards.length}）`);
  const detailChain = overlay['compassDetailChain'];
  assert(detailChain !== null, '罗盘面板：默认选中第一个组件并生成详情链');
  overlay.toggleCompassPanel();
}

/* ---------- 5. resize ---------- */
{
  overlay.resize(1000, 600);
  assert(root.width === 1000 && root.height === 600, 'Overlay.resize：根容器尺寸更新');
  overlay.resize(1280, 720);
}

console.log(`\n${failures === 0 ? '全部通过 ✓' : `${failures} 项失败 ✗`}`);
process.exit(failures === 0 ? 0 : 1);
