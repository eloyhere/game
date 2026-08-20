# 周期数学

周期数学（Periodicity）是一个基于 Three.js 的实时天体与历法沙盒：玩家在世界中漫游，观察由周转圆（Epicycle）信号合成的天象与气候，并随时打开纯程序化绘制的仪表盘界面（无 HTML UI）调节世界参数。

## 快速开始

```bash
npm install
npm run dev          # Vite 开发服务器
npm run build        # tsc 类型检查 + 生产构建
npm run test:math    # 数学核心冒烟测试（tsx）
```

进入游戏后：

- `WASD` 移动、`Shift` 奔跑、`空格` 跳跃、鼠标视角
- `` ` `` 设置面板 · `C` 罗盘面板 · `T` 时间调节面板
- 任意面板打开时世界冻结（时间与渲染暂停），关闭后恢复

## 项目结构

```
src/
  render/
    component.ts   # MaterialUI 组件系统（根容器 = View/ViewGroup，attachHost 接管宿主）
    event.ts       # 统一输入事件：单击/双击/右键/拖拽/长按（鼠标与触摸统一）
    bind.ts        # Proxy 数据绑定：useReference / useAttribute / useFunction
    overlay.ts     # 全屏仪表盘（组件化的 HUD + 设置/时间/罗盘三个页面）
    pipeline.ts    # 渲染管线（分辨率 + 抗锯齿 none/msaa/fxaa/smaa）
    task.ts        # 任务/调度工具
  astronomy/       # 天象：天空、日历、天气、降水、风、火、闪电、神光、露水
  mathematics/     # 数学：复数、周转圆、信号图、伊辛/干支、周期函数、评分
  geography/       # 地理：生物群系、地形、树木、植物、花朵、山脉
  camera/          # 相机与时间
  material/        # Shader 材质
  main.ts          # 入口（冻结语义、设置持久化、输入绑定）
scripts/
  math-smoke.ts    # 数学核心冒烟测试
  component-sim.mjs# MaterialUI 组件系统无头仿真
  ui-layout-sim.mjs# 仪表盘无头仿真
```

## MaterialUI 组件系统（render/component.ts）

根容器就是 `View` / `ViewGroup` 本身：任意视图调用 `attachHost()` 即成为根，接管场景、相机、渲染器、指针事件与层级分配。组件包括：

- **布局**：`FrameLayout`（重叠布局，children 数组即层级队列，后添加覆盖先添加，`bringToFront` 移队尾）、`LinearLayout`、`ConstraintLayout`、`CoordinatorLayout`、`ViewPager`、`TabLayout`
- **视觉**：`IconView`（Google Material Symbols 图标字体）、`ImageView`、`TextView`、`BackgroundView`、`ForegroundView`、`RippleView`、`CardView`、`SpinnerView`、`ContrastView`（背景/文字/前景取上层元素的对比色，`ratio` 调整对比倍率）
- **控件**：`ButtonView`、`TextInputView`、`NumberPicker`、`SeekView`、`DropdownView`、`Select`、`AutoCompleteView`、`FloatButtonView`、`SnackBar`、`MenuView`、`PopUpView`、`DialogView`
- **集合**：`RecyclerView`（虚拟化滚动列表）、`TableView`（ColumnView/RowView/CellView）、`ThemeView`（主题配置 + 内置下拉框）

约定：

- 除 `IconView` 外所有组件都有 `icon` 属性（`IconView`）
- 只要没有设置背景/前景的颜色，背景/前景即为**透明色**
- 透明背景视图（`setTransparentBackground`）命中时穿透到其背后的视图，直到不透明
- `Window.resize` 被捕获并派发 Resize 事件，注册的组件重新 measure
- 统一输入事件（event.ts）可直接绑定到组件：`setOnSingleClickListener` / `setOnDoubleClickListener` / `setOnRightClickListener` / `setOnLongPressListener` / `setOnDragListener`

## 编码约定

- 一律使用**箭头函数**（禁止 `function` 关键字，避免 `this` 二义性）
- 用 `(void 0)` 表示 undefined 值（如 `a === (void 0)`）
- 不使用兼容旧拼写的导出别名；拼写错误直接修正

## 验证

- `npm run test:math`：数学核心（复数/周转圆/信号/日历/生物群系）冒烟测试
- `node scripts/component-sim.mjs`：组件系统无头仿真（层级队列、命中、布局、统一事件、数据绑定）
- `node node_modules/tsx/dist/cli.mjs scripts/ui-layout-sim.mjs`：仪表盘无头仿真（页面开合、设置同步与交互、罗盘重建）
- `npm run build`：`tsc --noEmit` + Vite 生产构建
