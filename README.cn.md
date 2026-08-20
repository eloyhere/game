# 周期数学

周期数学（Periodicity）是一个基于 Three.js 的实时天体与历法沙盒：玩家在世界中漫游，观察由周转圆（Epicycle）信号合成的天象与气候，并随时打开 HTML 面板调节世界参数。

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

## 界面架构

界面全部使用 **HTML + `<dialog>` + CSS** 的全屏窗口（原生 `range`/`select`/`checkbox`/`button` 控件），事件交给 Three.js 与 HTML 默认处理；周转圆链用 2D Canvas 绘制。

- `render/overlay.ts` —— 仪表盘：HUD（角按钮、顶部历法栏、十天干概率、周转圆分组动画、操作提示）+ 设置 / 时间调节 / 罗盘三个 `<dialog>` 窗口
- `render/pipeline.ts` —— 渲染管线（分辨率 + 抗锯齿 none/msaa/fxaa/smaa）
- `render/bind.ts` —— Proxy 数据绑定：`useReference` / `useAttribute` / `useFunction`

## 项目结构

```
src/
  render/
    overlay.ts     # HTML 仪表盘（HUD + 三个 <dialog> 窗口）
    pipeline.ts    # 渲染管线（分辨率 + 抗锯齿）
    bind.ts        # Proxy 数据绑定（useReference/useAttribute/useFunction）
    task.ts        # 任务/调度工具
  astronomy/       # 天象：天空、日历、天气、降水、风、火、闪电、神光、露水
  mathematics/     # 数学：复数、周转圆、信号图、伊辛/干支、周期函数、评分
  geography/       # 地理：生物群系、地形、树木、植物、花朵、山脉
  camera/          # 相机与时间
  material/        # Shader 材质
  main.ts          # 入口（冻结语义、设置持久化、输入绑定）
scripts/
  math-smoke.ts    # 数学核心冒烟测试
```

## 编码约定

- 一律使用**箭头函数**（禁止 `function` 关键字，避免 `this` 二义性）
- 用 `(void 0)` 表示 undefined 值（如 `a === (void 0)`）
- 不使用兼容旧拼写的导出别名；拼写错误直接修正

## 验证

- `npm run test:math`：数学核心（复数/周转圆/信号/日历/生物群系）冒烟测试
- `npm run build`：`tsc --noEmit` + Vite 生产构建
