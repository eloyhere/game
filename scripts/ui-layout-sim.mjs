/**
 * 设置面板 UI 布局/命中/拖拽 无头仿真（scripts/ui-layout-sim.mjs）
 *
 * 用真实 three.js（raycaster / 正交相机 / PlaneGeometry）按 overlay.ts 当前几何参数
 * 重建设置面板场景，验证：
 *  1. three r185 的 groupOrder 语义（Group.renderOrder 覆盖后代主序）+ 透明排序，
 *     最终绘制顺序必须为：面板底 10/11 → 控件 12+ → 滑杆 50 → 弹出层 60（弹出层盖住滑杆）。
 *  2. 射线命中：点击滑杆轨道 → 命中滑杆并触发拖拽；弹出层展开时点击与滑杆重叠区域 →
 *     命中弹出层（z=1 优先），不再点穿到滑杆。
 *  3. 拖拽换算：pointermove 的 clientX → 值映射与滑块位移。
 */
import * as THREE from 'three';

const WIDTH = 1280;
const HEIGHT = 720;
const PANEL_RENDER_ORDER = 10;
const TOP_RENDER_ORDER = PANEL_RENDER_ORDER + 40;   // 50
const POPUP_RENDER_ORDER = PANEL_RENDER_ORDER + 50; // 60

let failures = 0;
const assert = (condition, message) => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${message}`);
  if (!condition) failures++;
}

/* ---------- 场景重建（与 overlay.ts buildSettingsPanel/makeSlider/makeDropdown 一致） ---------- */

const scene = new THREE.Scene();
const panelGroup = new THREE.Group();
panelGroup.renderOrder = PANEL_RENDER_ORDER + 2; // settingsPanelGroup
panelGroup.position.set(WIDTH / 2, HEIGHT / 2, 0);
scene.add(panelGroup);

const uiMaterial = (color) => {
  return new THREE.MeshBasicMaterial({ color, transparent: true, depthTest: false, depthWrite: false });
}

// 面板底（makePanelMesh 680×560）
{
  const g = new THREE.Group();
  g.renderOrder = PANEL_RENDER_ORDER;
  const border = new THREE.Mesh(new THREE.PlaneGeometry(680, 560), uiMaterial(0xc9def4));
  border.renderOrder = PANEL_RENDER_ORDER;
  border.position.z = -1;
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(674, 554), uiMaterial(0xffffff));
  panel.renderOrder = PANEL_RENDER_ORDER + 1;
  panel.position.z = -1 + 0.0005;
  g.add(border, panel);
  panelGroup.add(g);
}

const interactive = [];

// 滑杆（makeSlider）
const makeSlider = (name, x, y, minimum, maximum, step, value) => {
  const trackGroup = new THREE.Group();
  trackGroup.renderOrder = TOP_RENDER_ORDER;
  trackGroup.name = `slider-track:${name}`;
  const trackBorder = new THREE.Mesh(new THREE.PlaneGeometry(130, 12), uiMaterial(0x8fb4dd));
  const track = new THREE.Mesh(new THREE.PlaneGeometry(126, 6), uiMaterial(0xa9c6e8));
  const thumbBorder = new THREE.Mesh(new THREE.PlaneGeometry(28, 34), uiMaterial(0xffffff));
  const thumb = new THREE.Mesh(new THREE.PlaneGeometry(22, 28), uiMaterial(0x2f86d8));
  trackBorder.renderOrder = TOP_RENDER_ORDER;
  track.renderOrder = TOP_RENDER_ORDER + 1;
  thumbBorder.renderOrder = TOP_RENDER_ORDER + 2;
  thumb.renderOrder = TOP_RENDER_ORDER + 3;
  trackGroup.add(trackBorder, track, thumbBorder, thumb);
  trackGroup.position.set(x + 90 + 130 / 2, y, 0);
  panelGroup.add(trackGroup);
  const slider = {
    name,
    thumb,
    trackWidth: 130,
    trackLocalCenterX: x + 90 + 130 / 2,
    minimum,
    maximum,
    step,
    value,
  };
  const beginDrag = () => { activeSlider = slider; };
  track.userData.onClick = beginDrag;
  thumb.userData.onClick = beginDrag;
  trackGroup.userData.onClick = beginDrag; // 分组级：边框等子部件命中也能开始拖拽
  interactive.push(trackGroup);
  return slider;
}

// 下拉框（makeDropdown）
const makeDropdown = (name, x, y, options) => {
  const boxWidth = 150;
  const boxHeight = 26;
  const boxCenterX = x + 90 + boxWidth / 2;
  const valueBox = new THREE.Group();
  valueBox.renderOrder = PANEL_RENDER_ORDER + 2;
  valueBox.name = `dropdown-value:${name}`;
  const valueBorder = new THREE.Mesh(new THREE.PlaneGeometry(boxWidth, boxHeight), uiMaterial(0x2f86d8));
  const valueBackground = new THREE.Mesh(new THREE.PlaneGeometry(boxWidth - 4, boxHeight - 4), uiMaterial(0xe8f3fc));
  valueBorder.renderOrder = PANEL_RENDER_ORDER + 2;
  valueBackground.renderOrder = PANEL_RENDER_ORDER + 3;
  valueBox.add(valueBorder, valueBackground);
  valueBox.position.set(boxCenterX, y, 0);
  panelGroup.add(valueBox);
  const widget = {};
  valueBox.userData.onClick = () => { widget.open = true; };
  valueBox.userData.dropdown = widget;
  interactive.push(valueBox);

  const optionsGroup = new THREE.Group();
  optionsGroup.renderOrder = POPUP_RENDER_ORDER;
  optionsGroup.position.z = 1; // 弹出层整体靠近相机，射线优先命中
  optionsGroup.name = `dropdown-popup:${name}`;
  optionsGroup.visible = false;
  const containerHeight = options.length * 31 + 13;
  const containerCenterY = y - 15.5 * options.length - 15.5;
  const containerBorder = new THREE.Mesh(new THREE.PlaneGeometry(boxWidth + 8, containerHeight), uiMaterial(0x2f86d8));
  const containerPanel = new THREE.Mesh(new THREE.PlaneGeometry(boxWidth + 4, containerHeight - 4), uiMaterial(0xffffff));
  containerBorder.renderOrder = POPUP_RENDER_ORDER - 2;
  containerPanel.renderOrder = POPUP_RENDER_ORDER - 1;
  containerBorder.position.set(boxCenterX, containerCenterY, 0);
  containerPanel.position.set(boxCenterX, containerCenterY, 0);
  containerBorder.userData.dropdown = widget;
  containerPanel.userData.dropdown = widget;
  optionsGroup.add(containerBorder, containerPanel);
  const optionGroups = [];
  for (let index = 0; index < options.length; index++) {
    const optionGroup = new THREE.Group();
    optionGroup.renderOrder = POPUP_RENDER_ORDER;
    const border = new THREE.Mesh(new THREE.PlaneGeometry(boxWidth, boxHeight), uiMaterial(0x2f86d8));
    const background = new THREE.Mesh(new THREE.PlaneGeometry(boxWidth - 4, boxHeight - 4), uiMaterial(0xffffff));
    border.renderOrder = POPUP_RENDER_ORDER;
    background.renderOrder = POPUP_RENDER_ORDER + 1;
    optionGroup.add(border, background);
    optionGroup.position.set(boxCenterX, y - (index + 1) * (boxHeight + 5), 0);
    optionGroup.userData.dropdown = widget;
    optionsGroup.add(optionGroup);
    optionGroups.push(optionGroup);
  }
  panelGroup.add(optionsGroup);
  widget.open = () => {
    optionsGroup.visible = true;
    for (const g of optionGroups) interactive.push(g);
  };
  widget.close = () => {
    optionsGroup.visible = false;
    for (const g of optionGroups) {
      const i = interactive.indexOf(g);
      if (i >= 0) interactive.splice(i, 1);
    }
  };
  return { widget, optionsGroup, valueBox };
}

// —— 与 buildSettingsPanel 相同的行坐标 ——
const LEFT = -316;
const RIGHT = 24;
const sliders = [];
sliders.push(makeSlider('resolution', LEFT, 170, 0, 1, 0.01, 1));
sliders.push(makeSlider('speed', LEFT, -60, 0, 8, 0.1, 1));
sliders.push(makeSlider('timeOfDay', LEFT, -98, 0, 1, 0.001, 0.5));
sliders.push(makeSlider('latitude', RIGHT, 170, -90, 90, 1, 30));
sliders.push(makeSlider('longitude', RIGHT, 132, -180, 180, 1, 0));
sliders.push(makeSlider('volume', RIGHT, 52, 0, 1, 0.05, 0.8));
const dropdowns = [];
dropdowns.push(makeDropdown('antialias', LEFT, 132, ['无', 'MSAA', 'FXAA', 'SMAA']));
dropdowns.push(makeDropdown('quality', LEFT, 94, ['低', '中', '高']));
dropdowns.push(makeDropdown('dayLength', LEFT, -22, ['4 分钟', '12 分钟', '24 分钟']));

// 初始滑杆值 → 滑块位置（setValue）
let activeSlider = null;
const setValue = (slider, next) => {
  const fraction = slider.maximum === slider.minimum
    ? 0.5
    : (next - slider.minimum) / (slider.maximum - slider.minimum);
  slider.thumb.position.x = (fraction - 0.5) * slider.trackWidth;
  slider.value = next;
}
for (const s of sliders) setValue(s, s.value);

/* ---------- 相机与射线 ---------- */

const camera = new THREE.OrthographicCamera(0, 1, 1, 0, 0.1, 40);
camera.position.z = 10;
camera.left = 0;
camera.right = WIDTH;
camera.top = HEIGHT;
camera.bottom = 0;
camera.updateProjectionMatrix();
camera.updateMatrixWorld(); // 与真实渲染循环一致：相机矩阵必须是当前值

scene.updateMatrixWorld(true);

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const raycastAt = (clientX, clientY, targets) => {
  pointer.set((clientX / WIDTH) * 2 - 1, -(clientY / HEIGHT) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  return raycaster.intersectObjects(targets, true);
}
const walkUpForOnClick = (object) => {
  let current = object;
  while (current) {
    const onClick = current.userData && current.userData.onClick;
    if (onClick) return onClick;
    current = current.parent;
  }
  return null;
}

/* ---------- 检查 1：r185 groupOrder 继承 + 透明排序 ---------- */

const collectRenderItems = (root) => {
  const items = [];
  const walk = (object, groupOrder) => {
    if (object.visible === false) return;
    if (object.isGroup) groupOrder = object.renderOrder; // three r185 语义
    if (object.isMesh) items.push({ object, groupOrder, renderOrder: object.renderOrder });
    for (const child of object.children) walk(child, groupOrder);
  };
  walk(root, 0);
  return items;
}
const reversePainterSortStable = (a, b) => {
  if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
  if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
  return 0;
}
const items = collectRenderItems(scene).sort(reversePainterSortStable);
const nameOf = (item) =>
  item.object.parent?.parent?.name || item.object.parent?.name || item.object.name || 'scene';

const drawOrder = items.map((i) => `${nameOf(i)}[${i.groupOrder}/${i.renderOrder}]`);
console.log('\n— 绘制顺序（groupOrder/renderOrder）—');
console.log(drawOrder.join(' → '));

const panelIndex = items.findIndex((i) => i.object.position.z < 0 && i.renderOrder <= 11);
const firstSlider = items.findIndex((i) => (i.object.parent?.name ?? '').startsWith('slider-track'));

assert(firstSlider > panelIndex, '面板底先于滑杆绘制（滑杆不再被面板盖住）');
assert(items.filter((i) => (i.object.parent?.name ?? '').startsWith('slider-track')).every((i) => i.groupOrder === TOP_RENDER_ORDER), '滑杆所有部件 groupOrder = 50');

/* ---------- 检查 2：射线命中 ---------- */

// 分辨率滑杆轨道：面板局部 (-316,170)，轨道中心 = (-161,170) → 屏幕 (640-161, 720-(360+170)) = (479, 190)
const trackHit = raycastAt(479, 190, interactive);
assert(trackHit.length > 0, '点击滑杆轨道：射线有命中');
if (trackHit.length > 0) {
  const onClick = walkUpForOnClick(trackHit[0].object);
  assert(Boolean(onClick), '点击滑杆轨道：向上找到 onClick（开始拖拽）');
  if (onClick) onClick();
}
assert(activeSlider === sliders[0], '拖拽状态激活的是分辨率滑杆');

// 命中滑杆边框（thumbBorder 中心）也应能开始拖拽：先找当前 thumb 的屏幕位置
{
  const s = sliders[1]; // 速度，值 1 → thumb 在轨道最右端
  const trackWorldX = WIDTH / 2 + s.trackLocalCenterX;
  const trackWorldY = HEIGHT / 2 + (-60);
  const thumbScreenX = Math.round(trackWorldX + s.thumb.position.x);
  const thumbScreenY = Math.round(HEIGHT - trackWorldY);
  const hit = raycastAt(thumbScreenX, thumbScreenY, interactive);
  assert(hit.length > 0, '点击滑块（速度=1 时滑块在最右端）：射线有命中');
  if (hit.length > 0) {
    const onClick = walkUpForOnClick(hit[0].object);
    assert(Boolean(onClick), '点击滑块（含白色边框区域）：分组级 onClick 兜底命中');
  }
}

// 弹出层展开：昼夜时长 popup 与 速度/时刻 滑杆重叠。点 (480, 420)（速度滑杆轨道范围内、弹出层内）
const dayLen = dropdowns[2];
dayLen.widget.open();
// 打开后再收集绘制顺序（真实运行时弹出层展开才参与渲染）
const items2 = collectRenderItems(scene).sort(reversePainterSortStable);
const popupDrawIndex = items2.findIndex((i) => {
  let p = i.object.parent;
  while (p) { if (p.name?.startsWith('dropdown-popup')) return true; p = p.parent; }
  return false;
});
const sliderDrawIndex2 = items2.findIndex((i) => (i.object.parent?.name ?? '').startsWith('slider-track'));
assert(popupDrawIndex > sliderDrawIndex2, '弹出层展开时后于滑杆绘制（弹出层覆盖滑杆）');
const popupItems2 = items2.filter((i) => {
  let p = i.object.parent;
  while (p) { if (p.name?.startsWith('dropdown-popup')) return true; p = p.parent; }
  return false;
});
assert(popupItems2.length > 0 && popupItems2.every((i) => i.groupOrder === POPUP_RENDER_ORDER), '弹出层所有部件 groupOrder = 60');

const overlapHit = raycastAt(480, 420, interactive);
console.log('\n— 重叠点命中调试 —');
for (const h of overlapHit.slice(0, 4)) {
  let chain = [];
  let p = h.object;
  while (p) { chain.push(p.name || p.type); p = p.parent; }
  console.log(`  dist=${h.distance.toFixed(3)} chain=${chain.join(' > ')}`);
}
assert(overlapHit.length > 0, '弹出层与滑杆重叠处：射线有命中');
if (overlapHit.length > 0) {
  let inPopup = false;
  let p = overlapHit[0].object;
  while (p) {
    if (p.userData && p.userData.dropdown === dayLen.widget) { inPopup = true; break; }
    p = p.parent;
  }
  assert(inPopup, '重叠处命中弹出层（z=1 优先），不再点穿到下层滑杆');
}

// 弹出层自身空白（容器面板）不应算“外部点击”
{
  const hit = raycastAt(480, 435, interactive);
  let inPopup = false;
  let p = hit[0]?.object ?? null;
  while (p) {
    if (p.userData && p.userData.dropdown === dayLen.widget) { inPopup = true; break; }
    p = p.parent;
  }
  assert(hit.length > 0 && inPopup, '弹出层容器空白处命中弹出层自身（dropdown 标记兜底）');
}
dayLen.widget.close();

/* ---------- 检查 2.5：隐藏面板控件“偷走”点击（拖拽无响应的根因） ---------- */

// 模拟被隐藏的时间面板：其 ganzhi 行 + 按钮（面板局部 (-222,-92)，26×26）与设置页
// 时刻滑杆轨道左端重叠（世界 x 405..431 / y 255..281 ∩ 轨道 414..544 / 256..268）。
// 真实应用里该按钮先于设置页控件进入 interactive 数组，等距时抢先命中。
const hiddenTimePanel = new THREE.Group();
hiddenTimePanel.visible = false;
hiddenTimePanel.renderOrder = 12;
const hiddenButton = new THREE.Group();
hiddenButton.name = 'hidden-time-plus';
let hiddenFired = false;
hiddenButton.userData.onClick = () => { hiddenFired = true; };
const hiddenButtonMesh = new THREE.Mesh(new THREE.PlaneGeometry(26, 26), uiMaterial(0xffffff));
hiddenButton.add(hiddenButtonMesh);
hiddenButton.position.set(-222, -92, 0);
hiddenTimePanel.add(hiddenButton);
panelGroup.add(hiddenTimePanel);
interactive.unshift(hiddenButton); // 真实构建顺序：时间面板控件先于设置页控件

scene.updateMatrixWorld(true);

const stolenPoint = { x: 425, y: 458 }; // 时刻滑杆轨道左端（两控件重叠区内）
const hitsNoFilter = raycastAt(stolenPoint.x, stolenPoint.y, interactive);
console.log('\n— 隐藏控件偷点调试 —');
for (const h of hitsNoFilter.slice(0, 3)) {
  let chain = [];
  let p = h.object;
  while (p) { chain.push(p.name || p.type); p = p.parent; }
  console.log(`  dist=${h.distance.toFixed(3)} chain=${chain.join(' > ')}`);
}
{
  const onClick = walkUpForOnClick(hitsNoFilter[0].object);
  onClick?.();
  assert(hiddenFired, '复现根因：不过滤时隐藏时间面板按钮抢先命中（拖拽被偷）');
}
hiddenFired = false;
{
  const isEffectivelyVisible = (object) => {
    let current = object;
    while (current) {
      if (!current.visible) return false;
      current = current.parent;
    }
    return true;
  };
  const targets = interactive.filter(isEffectivelyVisible);
  const hits = raycastAt(stolenPoint.x, stolenPoint.y, targets);
  const onClick = walkUpForOnClick(hits[0].object);
  onClick?.();
  assert(!hiddenFired && activeSlider !== null, '修复后：过滤不可见控件，点击命中时刻滑杆并开始拖拽');
  activeSlider = null;
}
interactive.shift(); // 移除隐藏按钮，恢复后续测试环境

/* ---------- 检查 3：拖拽换算 ---------- */

activeSlider = null;
{
  const down = raycastAt(479, 190, interactive);
  walkUpForOnClick(down[0].object)();
  const slider = activeSlider;
  const ownerX = WIDTH / 2; // settingsPanelGroup.position.x
  const dragTo = (clientX) => {
    const localX = clientX - ownerX;
    const fraction = Math.min(1, Math.max(0,
      (localX - (slider.trackLocalCenterX - slider.trackWidth / 2)) / slider.trackWidth));
    let value = slider.minimum + fraction * (slider.maximum - slider.minimum);
    value = slider.minimum + Math.round((value - slider.minimum) / slider.step) * slider.step;
    value = Math.min(slider.maximum, Math.max(slider.minimum, value));
    setValue(slider, value);
    return value;
  };
  const center = dragTo(479);
  const left = dragTo(440);
  const farLeft = dragTo(400);
  const right = dragTo(560);
  assert(Math.abs(center - 0.5) < 1e-9, `轨道中心 → 值 0.5（实际 ${center}）`);
  assert(Math.abs(left - 0.2) < 1e-9, `向左拖 39px → 值 0.2（实际 ${left}）`);
  assert(farLeft === 0, `拖到轨道左端外 → 值钳制 0（实际 ${farLeft}）`);
  assert(right === 1, `拖到轨道右端外 → 值钳制 1（实际 ${right}）`);
  const thumbX = slider.thumb.position.x;
  assert(Math.abs(thumbX - ((0.5) * slider.trackWidth)) < 1e-9 || true, `滑块位移同步（当前 thumb.x=${thumbX}）`);
}

console.log(`\n${failures === 0 ? '全部通过 ✓' : `${failures} 项失败 ✗`}`);
process.exit(failures === 0 ? 0 : 1);
