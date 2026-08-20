# 周期数学 · 架构总纲

> 活文档。版本 v5.21。项目：Vite + TypeScript + Three.js。
> 一切光线与声音由周转圆信号图驱动；太阳/月亮/光线/声音/距离/天气等分量共用统一周转圆设置基准。

## 1. 命名规范（全项目强制）

| 规则 | 示例 |
|---|---|
| 类名 UpperCamelCase 全称单词 | `class Lake`、`class LakeSide`、`class Clock` |
| 函数/变量/方法 lowerCamelCase 全称单词 | `convolute`、`evaluate`、`deltaTime`、`elapsedSeconds` |
| 禁止缩写 | `response`（非 resp）、`frequency`（非 freq）、`material`（非 mat）、`geometry`（非 geo） |
| 序列化字段全称 | `{ frequency, amplitude, phase }` |
| 多类型参数使用重载声明 | `multiply(number)` / `multiply(Complex)` 两条重载 + 实现签名 |
| 方法独立实现 | 不写辅助函数/辅助方法；公开方法之间可以互调 |
| UI 文案不出现原神词汇 | 使用「草原 / 湖泊 / 风车 / 山峦」等中性词；代码内部注释可用 |

**项目名称**：「周期数学」（UI 显示名）。UI 中不得出现任何原神相关词汇（含地区名、角色名、地标名）。

## 2. 数学核心（epicycle.ts）

### class Complex

属性：`real: number`、`imaginary: number`。构造 `new Complex(real, imaginary)`。

| 方法 | 语义 |
|---|---|
| `add(other)` | 复数加法 |
| `multiply(value)` | 重载：`number` = 缩放；`Complex` = 复数乘积 |
| `divide(value)` | 重载：`number` = 倒数缩放；`Complex` = 复数商 z / value |
| `power(value)` | 重载：幂 z^value，`value` 为 `number` 或 `Complex` |
| `logarithm()` / `logarithm(base)` | 重载：默认自然对数 ln(z)；base 为 `number` 或 `Complex` 时返回以 base 为底的对数 |
| `exponent()` | 返回 e^z |
| `magnitude()` | 模长 \|z\| |
| `argument()` | 幅角 arg(z) |
| `modulize()` | 单位复数 z/\|z\| |
| `similarity(other)` | e^{i(θ2−θ1)}，单位复数（作为分布概率） |
| `tendency(other)` | \|z1\|·\|z2\|·e^{i(θ2−θ1)}（模长乘积缩放旋转，作为强度；v4.1 修正：real = \|z1\|·\|z2\|·cos(θ2−θ1)，imaginary = \|z1\|·\|z2\|·sin(θ2−θ1)） |
| `project(other)` | 投影到 other 方向上：(Re(z·conj(other))/\|other\|²)·other |
| `normal(other)` | 平面 = 过原点、方向 other 的直线；返回法向分量 z − project(z, other) |
| `reflect(other)` | 以 other 方向为平面做镜面反射：2·project − z |
| `refract(other, ratio)` | 以 other 方向为平面折射：切向分量(project)不变 + 法向分量 × 1/ratio |

### class Epicycle —— 单层复变函数

z(t) = r·e^{i(2π·frequency·t + phase)}

| 方法 | 结果 |
|---|---|
| `evaluate(t): Complex` | 复数值 z(t) |
| `derivative(): Epicycle` | frequency=0 → 零；否则 (frequency, 2πf·r, phase+π/2) |
| `integrate(): Epicycle` | 仅 frequency≠0：(frequency, r/(2πf), phase−π/2)；直流层抛错（斜坡项由 Waveform.drift 承载） |
| `convolute(other, delay = 0): Epicycle \| null` | 时延卷积：**同频** → (frequency, r1·r2, phase1+phase2 − 2πf·delay)；**异频 → null** |

### class Waveform —— 周转圆队列（复变函数）

W(t) = Σ zₖ(t) + drift·t（drift 为复数斜坡项，默认 0）

| 方法 | 结果 |
|---|---|
| `evaluate(t): Complex` / `evaluateScalar(t): number` | 复数 / 实部标量 |
| `derivative(): Waveform` | 逐层求导；drift 折为常数层 |
| `integrate(): Waveform` | 逐层积分；直流层与 drift 折入结果 drift |
| `convolute(other, delay = 0): Waveform` | 时延卷积：逐对相乘，只保留两波形共有频率，相位为两相位之和（再减 2πf·delay）；同频多对系数矢量相加；要求双方 drift = 0 |
| `window(centerAngle, period): Waveform` | 季节窗：波形 × (1 + cos(2πt/period − centerAngle))/2——频域位移波实现（每层 1/2 原波 + 1/4 频率 ±1/period 位移波）；在纬度压缩季节时间 τ = θ_c/2π 上求值即得天干节气窗（节气时长随纬度变化） |
| `addEpicycle / removeEpicycle / setEpicycle / clone` | 队列编辑（编辑器入口） |

**卷积 = 时延算子**：与单位冲激（全谐波系数 1 的有限近似）卷积 + delay，即为纯时延（每层相位平移 −2πf·delay）。
**滤波定理**：频域系数逐点相乘 = 时域卷积 ⇒ 滤波器的频域掩码实现 = `Waveform.convolute(响应波形)`。

### class Sample

采样信息：`points: Complex[]`（采样点）+ `rate: number`（采样率）；访问器 `length`、`duration`。

### class Sampler

持有并维护一个 `Sample`，对 Waveform 执行全部变换。**实例类，禁止 static；每个方法独立实现**（蝶形/卷积等算法内联于方法体内，方法之间只互调公开方法）。

| 方法 | 用途 |
|---|---|
| `capture(waveform): Sample` | 按采样率对波形采样，更新内部 Sample |
| `discreteFourierTransform(waveform): Spectrum` | 直接求和 DFT |
| `fastFourierTransform(waveform): Spectrum` | FFT：纯幂（2/3/5/7）分派到对应 radix 方法，其余走 blueStein |
| `radix2 / radix3 / radix5 / radix7(points): Spectrum` | 各自独立的迭代 radix 蝶形（要求 N 为该基的纯幂） |
| `blueStein(points): Spectrum` | Bluestein 算法（任意/质数 N），内部内联 radix-2 蝶形 |
| `chirpZTransform(waveform, startFrequency, endFrequency, binCount): Spectrum` | 频谱局部放大（谐波频率约定与 DFT 一致） |
| `meilinTransform(sample, sValues): Complex[]` | 梅林变换（尺度谱） |
| `laplacianTransform(sample, sValues): Complex[]` | 拉普拉斯变换（衰减谱） |
| `waveletTransform(sample, scales): number[][]` | 小波变换（时频矩阵） |
| `convolute(first: Sample, second: Sample): Sample` | FFT 快速卷积（循环卷积：补零线性卷积再折叠） |
| `resample(rate): Sample` | 重采样 |

### class Spectral / Spectrum

`Spectral` 为频谱基本单元：`frequency` / `magnitude` / `phase`。`Spectrum` 持有 `bins: Spectral[]`。

### 变换的系统性用途（每种变换各司其职）

地形海拔 = 变换栈：基高（radix-2 频谱合成）+ 投影能量 × 动态层（GPU 顶点着色器逐顶点计算，CPU `heightAt` 同式镜像）。CPU 端 `Sampler` 各变换在构建时逐项标定动态层常数：

| 变换 | 用途 |
|---|---|
| `radix2` | 基高场合成：厄米谱可分逆 FFT（行→列，128 栅格，IFFT = conj(FFT(conj))/N 按厄米对称补全半谱） |
| `convolute` | 高斯核 FFT 快速卷积平滑基高栅格（每行循环卷积） |
| `resample` | 栅格重采样 128→161（行、列方向各一次，保持时长线性插值） |
| `radix3` / `radix5` / `radix7` | 行剖面 243 / 125、列剖面 49 的频谱 → 傅里叶层前三项（频率/幅度/相位） |
| `discreteFourierTransform` | 行波形（radix3 谱重构）谐波 → 傅里叶层第四项 |
| `fastFourierTransform` | 列波形（radix7 谱重构）峰值 → 小波层幅度标定 |
| `blueStein` | 233 点对角剖面频谱 → 山脊主频带 |
| `chirpZTransform` | 对角波形频带局部放大（±3 谐波）→ 山脊中心频率（chirp-z 层 f0） |
| `meilinTransform` | 径向剖面尺度谱（s ∈ [0.6, 2.4]）→ 梅林层八度幅度（尺度自相似） |
| `laplacianTransform` | 径向剖面衰减谱（s ∈ [0.8, 4.0]）→ 拉普拉斯层衰减常数与幅度（绵延起伏） |
| `waveletTransform` | 行剖面 Morlet 时频矩阵（scales 6/12/24）→ 小波层频率/宽度/幅度 |

动态层五层（GLSL `TERRAIN_VERTEX_CHUNK` 与 `Mountain.elevationLayer` 同式）：拉普拉斯层 `Σ±e^{−s·r_k}`（6 指数衰减核）、梅林层 `Σ0.55^j·sin(2^j·x)·cos(2^j·z)`、小波层 `cos(f·d)·e^{−(d/w)²}`（4 Morlet 斑）、chirp-z 层 `sin(f0·d+½μ·d²)·e^{−d²/c²}`（对角频率扫描山脊）、傅里叶层 `ΣA_k·sin(F_k·x+φ_k)·cos(0.8·F_k·z)`。渲染器按用户规格创建：`new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })`（MSAA 模式 antialias=true）。

### 评分机制（mathematics/scoring.ts；原始求和，禁止平均数）

四柱干支映射为 4 个基于角度的单位复数 z_p = e^{i·2π·index/60}；**每个周期的每个相位**（阳/阴、天/人/地、少阳/青龙、无极、天干、地支、节气……逐个）作为研究基准，与四柱逐一计算 similarity 与 tendency 并**原始求和**（不做任何除法）：

| 总评分 | 定义 | 语义 |
|---|---|---|
| similarity 总和 S | Σ_十二基准 `phase.similarity(term)`（单位方向求和，模 ≤ 12） | S.real ∈ [−12,12]——正分 = 生长、负分 = 死/绝（十二项全反相 = 绝）。**概率 = S.real 原始和**（禁止 max、禁止任何除法/平均） |
| tendency 总和 T | Σ_十二基准 `phase.tendency(term)`（单位复数下 = similarity，同域 [−12,12]） | **强度 = T.real 原始和**（禁止 max/平均） |
| 风暴等级 | S.real ≤ 0 → 0；否则按强度阈值分级：real+\|imaginary\| ≥ 10 → 3、≥ 6 → 2、≥ 2 → 1（无除法） | 雷暴/暴雨等级 |

**四柱十二基准**（每柱分解为三个单位复数：干 10 分度 / 支 12 分度 / 柱 60 分度——**禁止加权、禁止平均数**，原始求和）：研究基准 = 日干时跳过「日干」项（共 11 项：甲.similarity(年干/年支/年柱/月干/月支/月柱/日支/日柱/时干/时支/时柱)），其余相位 12 项——**和域为 [−12,12]（日干为 [−11,11]），而非 [−1,1]**（每项才在 [−1,1]）。概率/强度/能量一律返回**原始和**（负分即死/绝，数值不再是被 12 平均的小数）；天气/地理的渲染层在最后一步做饱和边界（死/绝负分 → 0、旺 ≥1 → 1，仅渲染解释，评分保持原始）。

### 天气/地理系统（黄帝内经十天干象）

**统一公式**：现象 = **概率（similarity 评分）× 强度（tendency 评分）× 纬度压缩节气窗（Waveform.window 在 τ = θ_c/2π 上求值）× 昼夜**。θ_c = 2·atan(tan(θ_local/2)/cosφ)——经纬度算子使**节气时长随纬度变化**（高纬年中压缩、至点拉长；极点 ±π 奇点、半年定格）。

| 干 | 天气系统 weather.ts | 地理系统 geography/geometry.ts |
|---|---|---|
| 甲·木 | 雷暴事件（每小时按概率掷骰，等级 = 强度） | 树（密度/冠幅 ∝ 能量） |
| 乙·木 | 风（风速） | 草（密度/高度） |
| 丙·火 | 日/夏（日照增益、升温） | 地面暖调 |
| 丁·火 | 灯（夜间灯火） | 花（开花率） |
| 戊·土 | — | 山（海拔能量）、田（田土色） |
| 己·土 | 云/雾（云量、近地雾） | — |
| 庚·金 | — | 秋（叶黄 uAutumnTint）、金（岩面金反光） |
| 辛·金 | 露（晨露）、霜（低温白霜） | 霜（草尖白 uFrostTint） |
| 壬·水 | 水/冬（冷量、水位） | 水位 |
| 癸·水 | 雨/雪（气温 < 0 → 雪） | 雨雪（地面湿色 uWetTint） |

**极夜无木（自然涌现）**：极圈冬季 θ_c → π 与甲（0°）反相 → 甲窗 = 0 → 无树无雷；乙/丁窗同步归零 → 无草无花；癸/壬恰盛 → 雪。地形与植被材质新增 uAutumnTint/uFrostTint/uWetTint 季节色。

**经纬度算子拆分（v4.3）**：
- **经度算子**（日，`createEarthTimeFunction`）= **时差偏移**：w_φ(t) = tan(π/24·(t + λ/15 − 12))/cosφ——经度只以 λ/15 小时进入日时差；
- **纬度算子**（年，`createSeasonalFunction`）= **节气缩放与偏移**：w_z(θ) = tan(θ/2)/cosφ——cosφ 压缩/拉长节气时长（节气时长随纬度变化），极点 cosφ→0 → w_z = ±∞ → θ_c = ±π（全年节气被偏移定格于至点，半年一态）。**经度不进入节气**（节气 = 全球太阳真黄经，与经度无关）；季节窗在 τ = θ_c/2π 上求值。

### class Color —— 基于周转圆的颜色（色相环 + 滤波器）

| 成员 | 语义 |
|---|---|
| `red / green / blue: Waveform` | 三通道各为一条波形（时变颜色），evaluate 取实部映射 0..1 |
| `evaluate(time)` | 采样三通道（0..1） |
| `hue(angle)` | 色相环取样：角度（周期 2π）→ 标准 hue→RGB，写入直流层 |
| `filter(other)` | 作为滤波器：逐通道 `convolute`（频域系数相乘 = 时域卷积） |
| `modulate(other)` | 时域调制：逐通道逐点相乘（要求双方 drift = 0） |

## 3. 统一周转圆设置基准

| 基准项 | 规则 |
|---|---|
| 时间基准 | t 以「天」为单位；基频 = 1 圈/天 |
| 频率阶梯 | 整数谐波 {0, 1, 2, …, 12}（0 = 直流，供滤波器响应） |
| 空间基准 | 距离/深度滤波器定义在归一化坐标 u ∈ [0,1) 上 |
| 相位基准 | φ 以 t = 0（黎明 06:00）为参考 |
| 采样公式 | signal(t) = Σ rₖ·e^{i(2πfₖt+φₖ)} + drift·t；标量取实部 |
| 统一结构 | 每分量 = { id, kind: complex/scalar, domain: time/distance/depth, layers: [{frequency, amplitude, phase}], gain, offset } |
| 统一编辑器 | 一个编辑器服务全部分量，同一序列化 schema 进 localStorage |

## 4. 信号图（signals.ts）

**图 = 唯一真相（v4.0 定案）**：天体位置不再由天文引擎硬编码——天体物理引擎只负责把天体物理定律**标定**成周转圆分量链（主层 + 每个速度因子的两个边带），注入信号图作为初始预设；运行时每帧从信号图的天体分量链**重建周期因子**（主层 → 平黄经轮；上边带层 → 速度因子），天空位置/太阳黄经/月相全部由图求和得出——**罗盘编辑某颗行星的分量，立即改变天空里的它**。太阳 = sun.year 链反相；月球 = moon.orbit 链（新增第 10 个天体分量）。

```
时间 t（唯一主源）→ 发生器 Waveform ──► 滤波器（= convolute + drive 调制）──► 汇
     sunPath / moonPath      云 / 雨 / 距离 / 深度       太阳位置、天空色、风场、音量…
```

- 频域模式：掩码 = 响应波形卷积 + drive 调制 `eff = 1 − drive·(1 − R)`，编辑时预计算
- 时域模式（可切换）：逐点 `evaluate` 相乘
- 编辑入口：`addEpicycle / setEpicycle / removeEpicycle` → 版本号递增 → 缓存失效
- 分量顺序：九大天体周转圆分量（sun.year + 八大行星轨道）恒居罗盘首位，其后为地球组/天空/风/天气/距离

## 5. 模块架构

```
src/
  main.ts · world.ts(场景组装) · ui.ts(UI/罗盘) · settings.ts · style.css
  mathematics/   mathematics.ts(类型化单位+复数) · epicycle.ts(周转圆八类核心) · signals.ts(信号图) · itsing.ts(十二周期族) · earth.ts(黎曼地球/季节函数) · scoring.ts(评分机制)
  astronomy/     aster.ts(天文系统) · calendar.ts(历法/物候) · sky.ts(NDC 动态天空)
  camera/        camera.ts(第一人称相机+地形碰撞) · time.ts(Clock/Timestamp 纳秒时间)
  geography/     mountain.ts(变换栈海拔/地形) · plant.ts(草) · tree.ts(树) · flower.ts(花/蒲公英)
  shader/        chunks.ts(GLSL 块库)
  material/      material.ts(材质工厂+调色板)
  render/        pipeline.ts(渲染器/后处理/分辨率/抗锯齿)
```

依赖单向：main → world → 模块；全部经 time.ts + signals.ts 取数据，模块间不互相引用。

## 6. 运行流程

**每帧**：真实 deltaTime → `Clock.advance` → tDays → 各分量 `evaluate`（经滤波器）→ 汇更新（太阳位置/天空 uniform/雾色/风场/水波/声景增益/天气）→ 渲染 + WebAudio。

**设置面板冻结语义**：点击左上角设置按钮或按 `` ` ``（反引号）键弹出设置面板；点击罗盘按钮或按 **C** 键打开罗盘面板。任一打开 → **暂停全部计算与渲染**（时间停止推进、信号停止求值、渲染器不重绘、画面保留最后一帧、音频静默）；罗盘的周转圆轨迹按参考时钟在 DOM 画布上继续旋转。关闭后恢复并重新请求指针锁定。ESC 仅退出指针锁定（浏览器原生行为）；锁定丢失时显示「点击画面继续」小提示（全屏覆盖层仅首次进入时出现），点击画面重新锁定；面板打开时鼠标可见，否则 canvas 光标隐藏。

**罗盘面板（周转圆编辑器）**：总览网格（全部分量的迷你动态圆链动画，天体分量居首）+ 点选展开大图与参数编辑器——每层 频率/振幅/相位 滑杆、删层、新增层、重置预设；改动即时生效并经 `settings.epicycles` 持久化。面板头部显示「年月日时干支｜节气｜农历月」信息行（设置面板时间区同步显示）。

**主页面顶部历法 HUD**：游戏主页面顶部常驻三行——chrono 历法「YYYY年MM月DD日 HH:MM:SS」（UT，day 0 = 2000-01-01）；农历「黄帝纪年 XXXX年 正月~腊月 初一~三十 子时~亥时」（年 = 公元年 + 2697 偏移，自正月朔更岁：2026 = 4723；日 = 朔望月内序日；时 = 十二时辰）；干支「X年 X月 X日 X时」四柱（甲寅锚定轮）。随游戏时钟每 0.25 秒刷新。

**编辑**：设置面板/数学台 → 图编辑 API → 版本号++ → 缓存失效 → 下一帧自动生效。

**分析**：数学台选中节点 → `Sampler`（持有 Sample）→ FFT / Chirp-Z / Mellin / Laplace / Wavelet → 五面板渲染。

## 7. 里程碑

| 阶段 | 内容 |
|---|---|
| M0 | 骨架：数学核心全量（Complex/Epicycle/Waveform/Sample/Spectral/Spectrum/Color/Sampler）+ time.ts(Clock) + signals.ts + settings.ts + shader.ts + player.ts + world.ts + ui.ts + main.ts（含设置冻结语义、分辨率 1K-2K、第一人称） |
| M1 | aster.ts 天文系统（v2.9 全部天文统一于此）：玩家在地球上（经纬度可调），真实恒星时+轴倾角+地球自转 → 昼夜/季节/极昼极夜；太阳/月亮/行星真实轨道投影到地平坐标；行星自转=周转圆分量（负频率逆行）；凌日/日食/月食真实几何；星空随地球自转；天空 = sky.palette 周转圆滤波器（真实太阳高度驱动亮度/透明度，夜晚透明透出星空）；云朵随风场漂移 |
| M2 | mountain/lake：地形 + 湖盆 + 远景山 + 风车地标 |
| M3 | field/plant/grass/flower：植被 + 风场 + 距离滤波器 LOD/剔除 |
| M4 | water：Gerstner 波 + 深度泡沫 + 拉普拉斯涟漪 + 游泳 |
| M5 | weather/rain：连续参数天气 + 雨粒子 + 时域/频域滤波切换 |
| M6 | sound：全程序化声景 + 周转圆旋律 + 分析器 |
| M7 | animal：萤火虫/飞鸟 |
| M8 | 数学台五面板（全息线条+磨砂玻璃、跟随视角弧形、全节点可查）+ 周转圆编辑器 |
| M9 | 性能调优 + 打磨 |

## 8. 变更记录

- v5.21：撤销上一次修改（v5.20 透明管线改动）——uiMaterial 恢复为 v5.19 的不透明实色材质（transparent:false、depthWrite:true），其余全部保持 v5.19 状态。构建通过、冒烟测试 268 项全通过。
- v5.20：滑杆彻底修复（根因：不透明排序）——全部 UI 材质统一改走**透明管线**（新增 uiMaterial 工厂：transparent:true、depthTest/depthWrite:false，renderOrder 严格分层）：此前面板/控件都是不透明材质，Three.js 不透明列表按 z 排序、面板（z=−1，更远）先画、控件（z=0，更近）后画导致**面板盖住控件**——滑杆轨道/滑块/按钮底等全部被面板遮住，只剩 troika 文字浮在上面（正是「组件和文字一起透明」「滑杆没绘制」的真相）。现在所有 UI 都进透明列表、按 renderOrder 从低到高绘制：面板底 10/11 → 面板控件 12+ → 下拉弹出层 48~52 → 滑杆组件 60+。overlay.ts 因文件损坏已完整重写（含此修复与全部现有功能：时间栏/天干概率/角按钮/三页面/下拉框/全屏罗盘/链动画）。构建通过、冒烟测试 268 项全通过。
- v5.19：下拉弹出层不透明 + 滑杆最顶层——下拉框弹出层改为**不透明整块面板**（蓝边框 + 白底容器盖住下层，选项浮于其上，POPUP_RENDER_ORDER = 面板 +40）；六个设置滑杆（分辨率/速度/时刻/纬度/经度/音量）提升到**全局最顶层**（TOP_RENDER_ORDER = 面板 +50，标签/轨道/滑块/数值全在弹出层之上优先渲染）。构建通过、冒烟测试 268 项全通过。
- v5.18：下拉框外观 + 分辨率滑杆修复——下拉框值框与选项加**显眼边框（强调蓝 0x2f86d8）与背景色**（值框浅蓝 0xe8f3fc、选项白底/选中浅蓝，文字反色计算）；**分辨率滑杆缺失修复**（makeSlider 默认 renderOrder 11 与面板面同层——统一抬到 12+，与其它滑杆一致）；滑杆整体加粗（轨道边框 12px、轨面 6px、滑块 22×28 蓝 + 28×34 白描边）。构建通过、冒烟测试 268 项全通过。
- v5.17：罗盘删除按钮右移 20%（560→672）+ 下拉框交互修复——下拉框展开时选项列表渲染层级抬到全局最高（PANEL_RENDER_ORDER+40~42，浮于所有 UI 之上），打开新下拉框自动关闭其它下拉框；**修复画质下拉框点击失效**（根因：隐藏的选项组仍注册在 Raycaster 交互列表里，抗锯齿下拉框的隐形选项挡住了画质框——选项组改为展开时注册、收起时移除交互列表）；关闭设置面板时自动收起展开的下拉框。构建通过、冒烟测试 268 项全通过。
- v5.16：滑杆可见性根治 + 下拉框——面板内控件 renderOrder 统一抬到面板之上（面板底 10/11、控件 12+，消除与面板同值的绘制顺序歧义——这是滑杆时隐时现的根因之一）；滑杆样式加粗（轨道边框 0x8fb4dd、轨面 0xa9c6e8、蓝色滑块 + 白描边）；**抗锯齿/画质档/昼夜时长改为下拉框**（makeDropdown：点击展开选项列表、选中收起、点击外部自动收起；替换原单选组，syncDropdowns 回显）。构建通过、冒烟测试 268 项全通过。
- v5.15：滑杆可见性修复——旧滑轨 #cfe0ef 在白色面板上几乎不可见（只剩小蓝点）；滑轨边框改为可见浅蓝灰 0x8fb4dd、轨面 0xa9c6e8，滑块加大（16×22）并加白色描边（20×26 白底垫），罗盘编辑器紧凑滑杆同步同款（12×18 蓝 + 16×22 白描边）。构建通过、冒烟测试 268 项全通过。
- v5.14：面板改不透明浅色（场景不再透入）——白色玻璃 rgba 0.88 的半透明让 3D 场景透进 UI、组件与文字像被浸透；全部面板/按钮/滑轨/复选/卡片改为**不透明实色**（面板纯白 0xffffff、描边取 rgba(47,134,216,0.28) 叠白底等效浅蓝 0xc9def4，transparent:false、depthWrite:true），保持 CSS 明亮浅色观感但完全遮住背景；文字反色计算（contrastText）保留。构建通过、冒烟测试 268 项全通过。
- v5.13：UI 配色回到 CSS 明亮浅色调 + 文字反色计算——PALETTE 恢复与 style.css 完全一致的浅色系（白玻璃 rgba(255,255,255,0.88) + 浅蓝描边 rgba(47,134,216,0.28)、文字 #22303e/#5a7188、强调 #2f86d8/#1f6fbe、选中 #e8f3fc、滑轨 #cfe0ef）；新增 contrastText(背景色) 按亮度自动反色（亮度 >160 → 深字 #22303e，否则白字）——单选选项、罗盘选中卡片等可变背景处的文字颜色全部由此计算；左侧周转圆分组区修复可读性（链轨迹透明度 0.3→0.5、关节色回深色 0x22303e、标签深灰蓝——浅色玻璃底上清晰可读）；按钮/图标恢复白玻璃底 + 蓝色图标（Material Symbols 字形改画 accent 蓝）。时间面板宽度 720 与罗盘全屏背景保留。构建通过、冒烟测试 268 项全通过。
- v5.12：UI 铁律落地（不透明信息板）+ 面板尺寸修正——全部 UI 面板按「观测器之实」铁律重做：面板 = 深灰**不透明**（0x1b1b1b，transparent:false、depthWrite:true、FrontSide）+ 不透明蓝描边；按钮底 0x23272e、图标白色；文字 #f0f0f0（乾德显象）/ 次级 #b8c4d0，滑轨 0x3a3f45、拇指白色；选中高亮 0x2a3a2a；链关节改浅色 0xd8e2ec——彻底解决「白玻璃 + 浅字看不清」。**时间调节面板宽度 +20%**（600→720）并重排字段列（列距 150、闰月/应用按钮内收），修复内部文字溢出；**罗盘页面背景全屏**（1×1 基准面板按窗口尺寸缩放铺满，卡片网格按窗口宽度自适应列数、水平居中，详情区大链居左、编辑器居右）。构建通过、冒烟测试 268 项全通过。
- v5.11：罗盘 Three.js 化（全屏）+ 文字被面板遮挡修复 + 页面互斥——**修复文字看不清**（根因：troika Text 是不透明材质，不透明物体先于透明面板渲染被盖住——makeText 后强制 material.transparent/depthTest=false/depthWrite=false，每次 setTextObject 重设；链线 renderOrder 提到面板之上）；**罗盘面板全屏 Three.js 化**（浅色玻璃全屏面板：十天干评分 10 列×3 行 troika 文本、全部分量卡片网格（迷你周转圆链 + 标签，点击选中）、详情区大链 + 参数编辑器（每层频率/振幅/相位紧凑滑杆拖拽 + 删除/新增/重置），编辑即时持久化并经 world.invalidateCelestialWaveforms 保证天体边带重注入——修复历史遗留的「罗盘编辑后边带丢失」；拖拽期间延迟重建编辑器防控件销毁；HTML 罗盘面板与 ui.ts 全部删除，main.ts 移除 UI 依赖）；**打开任一页面时隐藏左上角全部按钮并屏蔽其事件**（refreshHudVisibility + Raycaster 祖先守卫；页面互斥开关 + 状态守卫，切换页面时延迟一拍恢复指针锁定避免过渡误锁）。构建通过、冒烟测试 268 项全通过。
- v5.10：设置面板 Three.js 化 + 全 UI 浅色主题 + 两个 bug 修复——设置面板全部改为 Three.js 控件（滑杆拖拽/单选/复选/按钮，Raycaster 点击 + pointermove 拖拽滑杆；字段与 HTML 版一致：分辨率/抗锯齿/画质/全屏/昼夜时长/速度/时刻/干支/暂停/纬度/经度/音量/旋律/数学台五开关/重置），main 经 OverlayHooks.onSettingChange/onSettingsReset/onTimeOfDayChange 等回写 settings/clock，每帧 syncSettings 快照回显（HTML 设置面板与 ui.ts 设置逻辑全部移除，ui.ts 精简为纯罗盘面板）；时间调节面板与全部 Three.js UI 改为**明亮轻快浅色调**（白玻璃 rgba(255,255,255,0.88) + 浅蓝描边 rgba(47,134,216,0.28)、文字 #22303e/#5a7188、强调 #2f86d8——与 style.css 一致）；**修复周转圆不动**（参考时钟 0.1 → 2 天/秒：月球链 14 秒一周、太阳年 3 分钟一周，全链可见运动）；**修复 T 键不显示鼠标**（syncCursor 纳入时间/设置面板开合标志）；顶部时间栏加浅色玻璃底；罗盘面板仍为 HTML（下一步转换）。构建通过、冒烟测试 268 项全通过。
- v5.9：全部 UI 改 Three.js 绘制（render/overlay.ts 全面重写）——文本 = troika-three-text 的 Text（新增依赖 + 本地类型声明 src/render/troika-three-text.d.ts），面板/按钮 = Group + PlaneGeometry + MeshBasicMaterial，点击交互 = Raycaster（document pointerdown，指针锁定时不拦截、HTML 面板打开时 blockInput）。顶部时间栏（chrono/农历/干支/节气）与十天干概率条、左上角三个图标按钮（设置/罗盘/时间，Material Symbols 字形 Canvas 贴图）、操作提示全部由 Three.js 绘制；**时间按钮 + T 键**弹出居中时间调节面板（chrono/农历/干支三组：−/+ 步进循环选择、闰月开关、✓ 应用；打开时从当前时间同步三组字段初值、冻结世界并退出指针锁定，关闭恢复指针锁定）；设置面板移除「时间调节」段（时间调节逻辑仍在 Calendar 反解方法中）；HTML 移除 #corner-buttons/#hud-calendar/#hud-stems。构建通过、冒烟测试 268 项全通过。
- v5.8：Three.js 全屏仪表盘 + 三种历法调时——新增 render/overlay.ts 仪表盘（独立透明画布叠于主画布、正交相机像素坐标、Canvas 贴图文本按变化重绘；左上历法头部 chrono/农历/干支 + 节气信息与进度、右侧地球信息面板（雷/风/云/雾/雨/雪/露/霜/火/气温强度条与数值）、左下周转圆分组动画（第一组天体公转周期：十大天体周转圆链按参考时钟旋转——轨迹/圆环/臂/关节逐帧更新；冻结时链仍旋转）；HTML HUD（#hud-calendar/#hud）全部移除，操作提示并入仪表盘；设置面板新增「时间调节」：chrono/农历/干支三种历法设定年月日时（Calendar 新增 chronoTimestamp/lunarTimestamp/ganzhiTimestamp 反解——农历扫描逐朔望月、干支在 near ±5 年内按日柱 60 天步进搜索，均随经纬度当地时间换算；Clock.setTimestamp 直接替换总纳秒）；修复农历日序历史 bug（bigint 整除恒为 1 → 永远显示初一，改为按 30/29.53 换算 1..30）与朔时刻边界 bug（扫描在月起点 + 半天避开 previousNewMoon 边界回退）；农历日期/时辰随经纬度当地时间。冒烟测试新增 5 项断言（chrono/农历/干支反解往返、农历日序 27），共 268 项断言全通过（0 失败）。
- v5.7：三个 bug 修复 + 平滑过渡 + 干支当地时间——**树消失**（移除植被密度门控：树/草/花常驻，荣枯仅由 shader 物候连续缩放，死/绝收敛于干顶不再整株移除）；**夜间白色闪烁方块**（露珠夜间完全隐没——dawnGate 平滑阶跃日出前后才可见并缩小粒子；风气流线夜间淡出）；**视角重置/漂移**（相机碰撞改用静态基高 Mountain.baseHeightAt——旧实现 groundHeightAt 含天气驱动的动态地形层，评分变化时玩家脚下地面跳动；world.staticGroundHeightAt 供相机、动态 heightAt 仍供降水/闪电/露珠落点）；**干支四柱 = 经纬度当地时间**（Calendar.localTimestampOf：UT + λ/15h，年月日时柱同源偏移，节气仍保持全球黄经不变——东经 120° 时柱 +4 时辰）；**平滑过渡**（world 对天气/地理输出做时间常数 ~2.5s 的指数平滑，评分/节气/昼夜变化时颜色、天气、地形缓慢过渡；雷暴等级等离散事件直通）；Clock 新增 setTimestamp（整体放缩语义：直接替换 Timestamp 总纳秒，保证一致性）；移除三角形远山（buildMountainRing 与 HAZE 着色块/材质工厂全部删除）。冒烟测试新增 3 项断言（夜无露珠、时柱随经度偏移、setTimestamp），共 264 项断言全通过（0 失败）。
- v5.6：篝火/风/纬度生物群落——新增 astronomy/fire.ts 营地篝火（丙·火现象 summerEnergy 驱动火势等级 1..3，交错原木 + 石环 + 程序化 DataTexture 火光晕 + 上升火星粒子，夜间更盛；weather 输出新增 summerEnergy）；新增 astronomy/wind.ts 乙·风气流线粒子（等级 1..3 长度/速度/不透明度分档、出盒回卷），植被摆动按风等级换算加强（0.7+0.15L）；新增 geography/biome.ts 纬度生物群落（|纬度| 分带：北极 >66°/寒温带 50°~66°/温带 23°~50°/亚热带 10°~23°/热带 0°~10°，高山带海拔 >26 压过纬度，中纬度癸·雨概率 <0.25 → 干旱灌丛）；植被重写为群落驱动——tree.ts 六种树冠变体（单锥/三层锥/球冠/伞冠/层叠球冠/灌丛，Cylinder/Cone/Sphere 低分段 + toNonIndexed 平直法线、群落色板无贴图、锚定干顶 4.0）、plant.ts 草高/色随群落、flower.ts 重制为 Torus 花瓣环小花 + 蒲公英绒球；**缓慢重绘**：群落（纬度/干湿）变化经 Task 高优先级（rAF 帧预算）分批重建、甲/乙/丁评分变化越过迟滞 0.08 经 Task 低优先级（requestIdleCallback）密度翻转（1e-4 缩放渐隐/复现），world 汇聚 climate = {纬度, 癸·雨概率饱和} 传入三植被系统。冒烟测试新增 18 项断言（篝火/风/群落判定/Task 重建与渐隐），共 261 项断言全通过（0 失败）。
- v5.5：分等级粒子与调度基建——罗盘月球绕地公转周转圆组紧随地球（moon.orbit 组件前移、标签「月球·绕地公转」）；修复树冠落地真 bug（VEGETATION_VERTEX_CHUNK 物候缩放改为全部顶点统一绕 uPhenologyAnchor 缩放——旧实现对锚点以下顶点按 y·scale 贴地缩放，能量低时树冠下半球被压向地面）；新增 render/task.ts Task 优先级任务队列（高优先级 rAF 帧预算耗尽顺延下一帧、每帧至少一项防饿死；低优先级 requestIdleCallback、无环境回退 setTimeout；clear/pendingCount）；新增 SPARKLE 着色块与 createSparkleMaterial（点精灵 + aPhase 相位闪烁 + 加色），星星接入相位闪烁（星星眨眼，暮光淡出保留）；新增 astronomy/dew.ts 露水粒子（240 颗贴地微光，辛·露 × 白昼，黎明带草地露珠）；降水与闪电分等级——雨 3 级（雨丝长度 0.9+0.4L、下落 0.7+0.2L、不透明 0.28+0.14L）/雪 3 级（0.6+0.25L 长度、0.45+0.15L 不透明）/闪电 3 级（闪光强度 0.6+0.2L、电光位移 8+5L、2 级以上带分叉、1/2/3 级颜色 c8d8ff/dce8ff/f2ecff、等级越高越密集）。冒烟测试新增 12 项断言（罗盘排序、树冠悬空、雨雪分级、闪电分级密度、露珠、任务调度保序与 clear），共 243 项断言全通过（0 失败）。
- v5.4：七大天气视觉·第二批+第三批——事件层与丁达尔：新增 astronomy/precipitation.ts（320 条双顶点雨丝 LineSegments，加色混合+顶点色拖尾，下落 × 癸·雨、漂移 × 乙·风、雪模式慢速摇曳；落到地形高度即确定性散列回收重生，相机跟随，无粒子内存）与 astronomy/lightning.ts（甲·雷事件等级 1..3 排程闪光：指数衰减主脉冲 + 0.09s 二次脉冲双闪；中点位移折线闪电云底→地形落点含分叉，时间戳种子确定性；闪光强度返回驱动全场光照 (1+2.2·flash) 与天空/云体提亮）；新增 astronomy/godray.ts（16 片太阳方位散布的加色软边光束面，顶点权重 × 全局强度 × 风驱闪烁，贴地形落点、相机跟随）与 GOD_RAY 着色块/材质工厂；信号图新增 sky.godray 通道（丁达尔强度 = saturated(己·雾+癸·雨) × 白昼 × 太阳低角窗 0°~35° × 通道）；AsterAtmosphereInputs 增 flashStrength。冒烟测试新增 9 项事件层/丁达尔断言（雨幕显隐与回收有界、无雷暴永不闪光、雷暴 2 级 20 秒闪光 > 0.5、折线顶点有限、光束跟随相机），共 231 项断言全通过（0 失败）。
- v5.3：七大天气视觉·第一批（天空层：黎明/黄昏 + 彩虹 + 阴天乌云）——纯场景内渲染，无后处理：SKY_FRAGMENT_CHUNK 新增反日点双虹（主虹 40.4°~42.4° 红外紫内、副虹 50.4°~53.5° 颜色反转，色相环取色，强度 = 癸·雨 × 白昼 × 太阳高度门 0°~42° × sky.rainbow 通道 × 云遮蔽）与暮光着色（黎明色贴地平线暖橙、黄昏色落日橙、航海暮光把天顶推深蓝紫）；aster 新增太阳高度变化率分色（升日 = 黎明 × 辛·露、落日 = 黄昏 × 丁·灯）、民用/航海暮光余弦窗（地平线处 1 向带底衰减）、阴天灰化（天顶/地平线向 OVERCAST 混色、白昼压暗、云体白→灰→雷暴深板岩色）与低空层云环（22 片宽扁深色层云，opacity = 己·云 × sky.overcast）；信号图新增可编辑通道 sky.twilight / sky.rainbow / sky.overcast（罗盘可调，默认直流 ~0.5）；world 汇聚天气输出与通道为 AsterAtmosphereInputs，光照调制并入阴天压暗 (1−0.35·云·昼·通道)；星空在暮光期间淡出。冒烟测试新增 8 项天空天气视觉断言（北极圈午夜黎明色、正午无暮光、晨雨彩虹门、通道归零彩虹消失、深夜无虹），共 222 项断言全通过。
- v5.2：itsing.ts 全面迁移至 Cycle/Boundary 周期轮 API——用户重写 itsing.ts（移除旧 Itsing 类与全部旧常量，新增冻结单例周期轮 Unary/Binary/Ternary/Quaternary/Quinary/Octonary/Trunks/Branches/Climates/Nayins/Trees/Hexagrams 与 *Names 常量、leak/对齐式 resample、Boundary.toPeriod/toPrimitive、Phase.toComplex(幅度)），据此修复其它文件逻辑：calendar.ts 改用 Trunks/Branches/Trees（sexagenaryIndex/conceptStemIndex/stemOffsetAngle 内联私有方法，天干象意表移至 calendar）；ui.ts 改用 TrunkNames；测试改为新 API（周期轮定序、冻结单例、Boundary 相位投影、resample 新语义、Phase.toComplex(幅度)）。修复 Cycle.pool 只读类型（ReadonlyArray）。冒烟测试 242 项断言全通过。
- v5.1：itsing 高级类优化（Cycle/Boundary）——修复用户草稿的多处问题并按符号标识/重载机制补全：Boundary 冻结时机修正（先赋值后 freeze，冻结后再赋值在严格模式抛错）、标识属性 readonly、similarity/tendency 数组求和改带初始值 reduce（空数组不再抛错、去掉无意义的 null 判别）、新增 toPeriod 与 [Symbol.toPrimitive]（bigint→序号 / string→标签）；Cycle 补符号标识与 toPrimitive、argument() 去副作用（不再修改自身 index）、toComplex() 修正为 e^{iθ}（原式用 magnitude=1 代入 sin/cos 恒为常数）、next/previous 默认步长由 0n 修正为 1n、负序号回卷归一化、cycle() 数值入参 trunc 保护（非整数 BigInt 会抛错）、toPool 返回副本、混合 bigint/number 比较修正（TS2365）、at() 重载分派修正（TS2769）、resample 余数归一化。旧 Itsing 类保持兼容（历法/评分/罗盘仍在使用），新类为替代实现。冒烟测试扩至 242 项断言全通过（新增 15 项周期轮/边界断言）。
- v5.0：符号标识与重载机制全面铺开 + mathematics.ts 完善修复——修复用户草稿中的三处问题：Phase.toComplex 与 Period.toComplex 的角度公式误用除法（应为 e^{i·2π·phase/period}）；Period.toComplex 的符号判别误用 Symbol.for('Period')（应为 Symbol.for('Phase')）；Phase 回卷取模未对负值归一化（改为 ((phase%period)+period)%period，period=0 保护）。完善：五个基础类的标识属性全部 readonly、toPrimitive 的 bigint 转换加四舍五入保护（非整数 BigInt 会抛错）。重载机制铺开：Epicycle 新增类型化构造重载 (Frequency, amplitude, Phase)；Waveform/Sample/Color 补声明重载（含零参）、Sample 修复零参构造缺失（TS2554）；Timestamp 新增单参总纳秒重载（判别：nano 未传即总纳秒）。符号标识铺开至全部核心类（Epicycle/Waveform/Sample/Spectral/Spectrum/Color/Sampler/Timestamp/Clock/Itsing/Scoring/SignalGraph/AsterSystem/Sky/Calendar/WeatherSystem/GeographySystem/Mountain/PlantSystem/Tree/Flower——readonly Symbol.for 类名标识）。冒烟测试扩至 227 项断言全通过（新增：Phase 回卷、Period.toComplex 双路、符号标识铺开、Epicycle 类型化构造、Timestamp 单参重载）。
- v4.9：类型化单位的符号标识与构造函数/方法重载——五个基础类（Frequency/Omega/Phase/Period/Complex）全部带 `Symbol.for` 类名标识实例属性（构造函数/方法重载的判别依据）；构造函数重载：数值或本类实例复制（`new Frequency(number|Frequency)`、`new Complex() | (real) | (real, imaginary) | (Complex)`）；Phase 按用户草稿补全五条重载（`(phase: number)` / `(phase: Phase)` / `(phase: number, period: number)` / `(phase: Phase, period: Period)` / `(phase: Phase, frequency: Frequency)`——角度 + 周期/频率组合仅作类型约束）与 `toComplex(): Complex`（e^{iφ}）；Complex 构造函数按符号标识分派复制构造。冒烟测试扩至 221 项断言全通过（新增 5 项：符号标识、本类实例复制、Phase 重载约束、toComplex、Complex 复制/单参构造）。
- v4.8：数学核心拆分（mathematics.ts + epicycle.ts）——新增类型化单位类作为 Epicycle 及后续类的基础，保证类型计算的正确性：`Frequency`（圈/天，基频 1 圈/天）/`Omega`（弧度/天，ω=2πf）/`Period`（天，T=1/f）/`Phase`（弧度），互转方法 toPeriod/toFrequency/toOmega，`[Symbol.toPrimitive]` 支持 number/string/bigint；`Complex` 与 `MAX_HARMONIC` 移入 mathematics.ts；epicycle.ts 保留周转圆八类核心（Epicycle/Waveform/Sample/Spectral/Spectrum/Color/Sampler）并再导出基础类型（既有导入路径兼容）；Epicycle.derivative/integrate 改用 `Frequency(f).toOmega()` 做类型化换算（振幅 ×ω / ÷ω）。冒烟测试扩至 216 项断言全通过（新增 10 项类型单位断言：互转公式、往返恒等、toPrimitive、再导出兼容）。
- v4.7：评分移除 max 与除法（禁止平均）——用户定则：**概率/强度/能量 = 十二基准 similarity/tendency 总和的原始实部**（∈ [−12,12]，负分 = 死/墓/绝），不再 max(0,·) 也不再 ÷12（÷12 即被 12 平均——这正是分数总是小数的原因）；风暴等级改为无除法阈值分级（real+|imaginary| ≥ 10/6/2 → 3/2/1，real ≤ 0 → 0）；罗盘显示原始复数和的真实数值。天气/地理渲染层在最后一步做饱和边界（死/绝负分 → 0、旺 ≥1 → 1；`phenomenon` 方法，仅渲染解释——评分本身保持原始和，无任何除法）。断言：同相 = 12、反相 = −12、正交 ≈ 0、己亥反相能量/强度为负（死/绝）且等级 = 0、概率/强度 = 原始和恒等。冒烟测试扩至 206 项断言全通过。
- v4.6：评分改为四柱十二基准、禁止加权（撤销 v4.5 的阴阳纯度加权）——用户定式：研究基准（如日干甲）对 年干/年支/年柱/月干/月支/月柱/日支/日柱/时干/时支/时柱 逐一 similarity/tendency 求和（日干自比跳过，共 11 项；其余相位 12 项）；**和域为 [−12,12]（日干 [−11,11]）而非 [−1,1]**——每项才是 [−1,1]。四柱十二基准 = 每柱分解为 干（10 分度）/支（12 分度）/柱（60 分度）三个单位复数，全部原始求和、禁止加权/平均数；概率 = max(0, S.real)/12、强度 = max(0, T.real)/12、风暴等级 = S.real ≤ 0 → 0 否则 round(3·(S.real+|S.imaginary|)/12)；Calendar 全部接口带日干跳过；单位复数下 tendency = similarity（数学恒等，两行数值相同为必然——用户禁止加权后接受此事实）。断言：同相 (12,0)/反相 (−12,0)、日干跳过 11 项、死/绝（己亥）概率/强度/等级 = 0、和域 [−12,12]。冒烟测试扩至 206 项断言全通过。
- v4.5：similarity 与 tendency 分离（修复罗盘两行数值相同）——根因：四柱与相位皆为**单位复数**时 |z1||z2| = 1，tendency = |z1||z2|·e^{iΔ} 退化为 similarity，两行完全相同。修复：四柱复数改为**干支两向量之和** z_p = e^{i·2π·干/10} + e^{i·2π·支/12}——模长 = |z_p| ∈ [0,2]（干支阴阳纯度：干与支同角 = 2、正交 = √2、相消 = 0），幅角 = 两角中点；similarity 保持单位方向求和（概率），tendency 被阴阳纯度加权（强度），两者真正分离（同相 S = (4,0) ≠ T = (8,0)）；强度归一化改为 max(0, T.real)/8（四柱模长 ≤ 2 × 4 柱 = 8）。断言：S ≠ T、tendency 甲寅同相 (8,0)/反相 (−8,0)、死/绝（己亥 arg −135°）概率/强度/等级全 0。冒烟测试扩至 205 项断言全通过。（v4.6 按用户「禁止加权」撤销，改十二基准。）
- v4.4：死/绝语义（修复「南极北极仍有树有草」）——严格根因分析：① 概率仿射映射 (S.real+4)/8 使负分（死）仍给出正概率（仅四柱全反相才为 0）；② 植被渲染下限：树干 phenologyMinimum=1（永不缩小）、树冠 0.15、草 0.08——能量为 0 时树干仍 100% 可见、草仍 8% 高度；③ 高纬（80°–89°）季节窗只是趋近 0（约 0.03），仅恰好 90° 才为 0。三者叠加 → 极地仍有树草。修复：概率 = **max(0, S.real)/4**、强度 = max(0, T.real)/4、风暴等级 S.real ≤ 0 → 0（similarity 每柱最小 −1，负分即死/绝，四柱全反相 −4 即绝）；植被物候下限全部归零（草 0.08→0、树冠 0.15→0、树干 1→0）——死/绝 → 能量 0 → 树草花**整体消亡**（树干随生命能量缩放至 0，锚点机制保留：树冠绕干顶缩放、树干绕地面缩放）。断言：反相四柱 → 概率/强度/等级全 0；同相 = 1、正交 = 0、反相 = 0。冒烟测试扩至 204 项断言全通过。
- v4.3：移除手调纬度生物群系因子 + 经纬度算子拆分（修复经度影响节气的 bug）——上一版把经度误带入年算子（θ_local = θ − λ，导致东经 120° 节气相位偏移 120°）；撤销全部手调生物群系阈值（树线/冻原/冰雪 smoothstep 与 uLatitudeScale/uBiomeBrown/uIceAmount），改为纯算子计算：**经度算子 = 时差偏移**（只入日算子 createEarthTimeFunction，λ/15 小时）；**纬度算子 = 节气缩放与偏移**（createSeasonalFunction 移除经度项，w_z(θ) = tan(θ/2)/cosφ——高纬节气缩放、极点奇点 θ_c = ±π 半年定格，极地树窗恒 0 → 无树）；节气 = 全球太阳真黄经（Calendar.localTermAngleRadians/localSolarTerm 删除，改 termAngleRadians + solarTerm，与经度无关）。断言：纬度算子不含经度（θ=1.2 处经度 0 与 120 输出相同）、东经 120° 节气相位与名称不变。冒烟测试扩至 204 项断言全通过。
- v4.2：纬度生物群系（种群过渡）——修复「南极/北极依旧有树有草且仍是绿色」：根因 = 季节窗在极地夏季回到 1（θ_c=0），且植被无纬度因子。地理系统 geography/geometry.ts 新增纬度生物群系：树线 58.5°→66.5°、草 68°→78°（冻原）、花 50°→60°、绿色度 55°→75° 消退、冻原黄褐 55°→80°、冰雪覆盖 68°→85° 渐白（全部 smoothstep 连续过渡）；树/草/花能量 × 纬度允许度；植被材质新增 uLatitudeScale（高度按纬度缩放至 0——极地无此物种，树干也不例外）与 uBiomeBrown（黄褐过渡），地形材质新增 uBiomeBrown 与 uIceAmount（冰雪渐白）；world 按树/草/花/地形分别下发纬度缩放与季节色。断言：62°N 树线渐变（0<树<1、草=1）、北极夏季（窗全 1）树/草/花能量 = 0、冰雪覆盖 > 0.99、绿色度 = 0。冒烟测试扩至 207 项断言全通过。（v4.3 已按用户要求移除本机制，改由经纬度算子动态计算。）
- v4.1：天气/地理系统重写（黄帝内经十天干象）+ tendency 公式修正——**tendency 修正为 |z1|·|z2|·(cos(θ2−θ1) + i·sin(θ2−θ1))**（模长乘积缩放旋转；similarity 保持单位复数 e^{iΔ} 作概率）；四柱干支 = 60 分度单位圆角度复数（甲寅 0° 起）；**Waveform 新增 window(centerAngle, period)**（季节窗：频域位移波实现，在纬度压缩季节时间 τ = θ_c/2π 上求值——节气时长随纬度变化，高纬年中压缩、极点半年定格）。天气系统 weather.ts 重写：甲=雷暴事件（每小时按概率掷确定性骰子，等级 = tendency 强度）、乙=风、丙=日/夏（升温/日照增益）、丁=灯、己=云/雾、辛=露/霜、壬=水/冬（冷量/水位）、癸=雨/雪（气温<0 雨转雪）；地理系统 geography/geometry.ts 落实：甲=树、乙=草、丁=花、戊=山/田、庚=秋/金、辛=霜、壬=水、癸=湿色，地形与植被材质新增 uAutumnTint/uFrostTint/uWetTint 季节色；**极夜没有木自然涌现**（θ_c=π 与甲反相 → 甲窗=0 → 无树无雷，断言通过）；world.ts 数据链 = 四柱评分（概率×强度）→ 经纬度算子 θ_c → 十天干窗 → weather/geography 逐项合成 → 天文/植被消费。冒烟测试扩至 201 项断言全通过。
- v4.0：架构重梳（六项定案）+ 评分机制修正——**评分 bug 根因**：similarity 总和除以柱数（平均数）且概念能量取模长（模对相位旋转不变 → 十天干能量完全相同）。修正：新建独立评分模块 `mathematics/scoring.ts`——四柱干支映射为 4 个基于角度的单位复数，**每个周期的每个相位**（阳/阴、天/人/地、少阳/青龙、无极……逐个）作为研究基准做 similarity 与 tendency 的**原始求和（禁止一切平均数）**；概念能量 = 自洽度仿射 (S.real + 4)/8（随相位而变，十天干互不相同）；雷暴/暴雨等级 = round(0.5·(max(0, S.real) + |S.imaginary|))；罗盘十天干评分图改为 自洽 S.real / 强度 S.imag / 倾向 T.real 三横条。六项架构定案：① **图 = 唯一真相**——天体分量链注入信号图（含新增 moon.orbit 第 10 分量），每帧从分量链重建速度因子，罗盘编辑即刻改变天空；② **模块三拆**——astronomy/ephemeris（天体力学）+ observation（地平观测）+ weather（天气）逐步拆分，weather.ts 已落地；③ **独立评分模块** scoring.ts；④ **时间基准统一为 J2000 天数**（图求值输入 = 自 2000-01-01 起的天数，相位显式写在分量里，sun.year 默认相位修正为地球平黄经 100.46°）；⑤ **天气 = 连续场 + 概率事件**——WeatherSystem 每个模拟小时以甲/癸能量为概率掷确定性骰子，命中触发等级 = similarity 总评分（0..3）的风暴事件，持续 2+等级 小时；⑥ 罗盘结构待定（用户先指正评分）。冒烟测试扩至 188 项断言全通过。
- v3.6：公转 = 多个速度因子（严格天体物理）——每个天体的公转不再是单个周转圆，而是**平黄经 + Σ Aᵢ·sin(ωᵢ·t + φᵢ)**：每一个分量都是一个**影响公转速度的周期因子**（角速度 dλ/dt = n + Σ Aᵢ·ωᵢ·cos(ωᵢ·t + φᵢ)）。因子表（`OrbitalSpeedFactor`）：每颗行星中心差两项（2e·sinM + 1.25e²·sin2M，开普勒方程一阶展开；水星中心差主项频率 = n − n_aps 内含近日点进动 22.57 万年）+ 木土大不等式（木土会合周期 19.86 年：木星 20.5′、土星 49.3′）；月球（`MOON_SPEED_FACTORS`）：中心差 6.289°（近点月 27.55 天，拱线进动内含）+ 出差 1.274°（31.8 天）+ 二均差 0.658°（14.77 天）+ 周年差 −0.186°（近点年）+ 视差 −0.036°，月黄纬 β = 5.145°·sinF（交点月 27.21 天，交点退行内含）、月地距 r = 4(1 − 0.0549·cosM′)、升交点 Ω(t) 线性退行；日心距 r = a(1 − e·cosM)（开普勒等面积）。章动（Δψ = −17.2″·sinΩ、Δε = 9.2″·cosΩ，18.6 年）与岁差（25772 年）作为**地球自转轴指向的周期因子**接入地平框架（赤道框架绕黄极旋转 + 交角章动）。太阳地心视黄经改为**真黄经**（含中心差——定气法）；朔望历法仍用平朔。轨道周转圆分量链 = 主层 + 每个速度因子的两个边带（e^{iλ} 一阶展开：{n+ω, aA/2, λ₀+φ} 与 {n−ω, −aA/2, λ₀−φ}），world 首次更新时经 `applyCelestialWaveforms` 注入信号图——**罗盘里每颗天体的卡片都是多周转圆分量链**。新增 `orbitalAngularSpeed` / `moonEclipticLongitude` / `moonEclipticLatitude` / `precessionRadians` / `nutationLongitudeRadians` 公开观测接口。冒烟测试扩至 182 项断言全通过。
- v3.5：天体轨迹多周期分量（不再单周转圆）——每个天体的轨迹 = 全部周期分量逐层求和（`OrbitComponent`：周期/振幅/相位纳秒 + 面外比例），天空方向 = 天体轨迹 − 地球轨迹（把周转圆轨迹投影到地球轨迹）。地球：年 + 偏心率（周期 = 公转/2，近日点相位）+ **章动**（18.6 年，面外）+ **岁差**（25772 年，面外）；月球：恒星月 + 出差（31.8 天）+ 二均差（14.8 天）+ 周年差（365.3 天）+ 拱线进动（8.85 年）+ 交点退行（18.6 年，面外）+ 岁差；每颗行星：公转 + 偏心率（水星 0.2056/金星 0.0068/火星 0.0934/木星 0.0489/土星 0.0565/天王 0.0457/海王 0.0113，近日点黄经真实值）+ 水星拱线进动（22.57 万年）+ 木土大不等式（883 天）；轨道周转圆波形同步为全部分量层（罗盘可查分量链）；新增 `geocentricDirection`（空间方向 = 轨迹差）并重构 `skyDirection`；`rotateOrbitToSpace` 升级为 `rotateOrbitVector`（面外分量沿轨道面法向）。节气/朔望仍锚定平黄经主分量（日历稳定）。冒烟测试扩至 179 项断言全通过。
- v3.4：评分机制（tendency / similarity 总和）——每个周期的每个相位与年月日时四柱干支相位（甲寅锚定轮序号 = 相位）逐一计算 tendency 与 similarity 并求和：tendency 总和 = 复数评分（模 / 4 = 概念能量强度，驱动天气概率分布：甲旺 → 雷暴概率大、癸旺 → 暴雨概率大、己旺 → 云多、乙旺 → 草/风旺…，替代原节气轮投影能量）；similarity 总和 = 归一化复数评分（模 ≤ 1，real = 自洽度——多少能量与自己相似、imaginary = 强度——多少能量契合自己探索的方向），雷暴/暴雨等级（0..3）由 similarity 总评分决定（round(2·(max(0,real)+|imag|))）；Itsing 新增 sexagenaryIndex（中国剩余定理干支柱序号）/ tendencyScore / similarityScore / cycleScores，Calendar 新增 pillarIndices（四柱轮序号）/ stemScores / stormLevel，conceptEnergy 改为 tendency 模评分；罗盘面板新增十天干评分图（自洽 S.real · 强度 S.imag · 能量 |T| 三横条 + 能量数值），世界接线：雷暴 = 雨量信号 × 雨能量 × 雷能量 × 等级。修复树冠留在地上的 bug：根因 = 物候缩放把树冠整体压向地面（绕 y=0 缩放）——新增 uPhenologyAnchor 缩放锚点，锚点以上绕锚点缩放（树冠锚定干顶 4.0，荣枯不落地）。冒烟测试扩至 171 项断言全通过。
- v3.3：变换栈海拔——「山的高度」重构为「海拔」：海拔 = 基高 + 投影能量（山·戊）× 变换栈动态层，覆盖当前可视范围的整片地形。基高改为 radix-2 频谱合成（厄米谱 1/f^1.5、128 栅格可分逆 FFT）→ 高斯核 FFT 卷积平滑（Sampler.convolute）→ 行/列重采样 128→161（Sampler.resample）→ 烘焙入几何。动态层五层全部由 Sampler 变换逐项标定：radix3/radix5/radix7 与 DFT/FFT 标定傅里叶层四项、blueStein + chirpZTransform 标定 chirp-z 山脊层、meilinTransform 标定梅林八度层、laplacianTransform 标定拉普拉斯衰减层、waveletTransform 标定小波细节层——每一种变换各司其职；GPU 顶点着色器（TERRAIN_VERTEX_CHUNK）逐顶点计算海拔（uElevationEnergy 等 uniform，CPU heightAt 同式镜像供碰撞），拉普拉斯指数衰减核群带来绵延起伏；渲染器确认按规格创建（canvas + antialias: true + powerPreference: 'high-performance'）。冒烟测试扩至 165 项断言全通过。
- v3.2：主页面顶部历法 HUD + 树干/山修复——新增 Calendar.chronoDate（UT 年月日时分秒，day 0 = 2000-01-01）与 Calendar.lunarDate（年 = 黄帝纪年，公元年 + 2697 偏移、自正月朔更岁，2026 = 4723；月 = 正月…腊月/闰月；日 = 朔望月内序日 初一…三十；时 = 十二时辰），主页面顶部常驻三行历法条（chrono/农历/干支四柱）随时钟刷新。修复树干被画没的 bug：根因 = 植被 shader 的物候缩放把树干与树冠同样缩到 8%（夏至树能量 0.146 时树干仅剩 0.2 高）——新增 uPhenologyMinimum 物候缩放下限，树干（常年结构）取 1 不随能量缩放、树冠取 0.15；树干加高至 4.0、树冠主球半径 1.9 上移至干顶，树干不再被树冠吞没。山的高度接入投影：山 = 戊（土），远景山环高度 = 0.45 + 0.55 × 山能量（土旺于长夏，山随土气升降，下限避免山形消失）。冒烟测试扩至 163 项断言全通过。
- v3.1：易经周期族定序与相位投影——十二周期按定序重排：无极（太极为无极）/阴阳（阳·阴）/三才（天·人·地）/四象（少阳·青龙·木、老阳·朱雀·火、少阴·白虎·金、老阴·玄武·水）/五行（木火土金水）/八卦（震巽艮离乾坤兑坎）/天干/地支（寅起丑止）/二十四节气（立春…大寒）/纳音 30（甲寅乙卯大溪水起…壬子癸丑桑柘木止）/干支 60（甲寅…癸丑）/六十四卦（按八卦顺序上卦×下卦）；新增 cycleNames/nayinName 名表。概念能量改为相位投影：当地节气轮相位（定气法太阳黄经 − 观测经度、立春归零，即黎曼算子经度旋转的当地节气）对每个周期扇区偏移角做单位圆投影 (1+cosΔ)/2 ∈ [0,1]——树/雷（甲·立春旺）、草/风（乙·36°）、花/灯（丁）、云/雾（己）、雨/雪（癸）等即五行旺相休囚死的平滑连续形式；Calendar 由窗口式 phenologyProgress 改为投影式 conceptEnergy + localTermAngleRadians/localSolarTerm；ganzhi() 四柱按甲寅锚定轮换算（日柱 2000-01-01=戊午·轮内第 4 位、年柱甲子锚定 +10 换算、时柱 23:00 起壬子、月柱正月=寅·轮内 0）；雷暴 = 雨量信号 × 雨能量（癸）× 雷能量（甲）——甲木旺（立春前后）易有雷暴，驱动天空转暗与云层增减；风场 × 乙木能量调制草树摆动。冒烟测试扩至 153 项断言全通过。
- v3.0：易经周期族与干支历法落地——新增 mathematics/itsing.ts 十二周期系统（太极1/阴阳2/三才3/四象4/五行5/八卦8/天干10/地支12/二十四节气24/纳音30/干支60/六十四卦64）：扇区 = 周转圆均分相位、偏移角 2πk/n；天干象意表（甲=树/雷、乙=草/风、丙=日/夏、丁=花/灯、戊=山/田、己=云/雾、庚=金/秋、辛=露/霜、壬=水/冬、癸=雨/雪），角度对应「甲=天干轮 0°=立春=节气轮 0°」，概念相位从二十四节气轮动态换算。新增黎曼年结构（earth.ts）：季节复变函数 w_z(θ)=tan(θ/2)/cosφ（极点 cosφ→0 季节定格为奇点）、太阳赤纬 δ=asin(sin23.44°·sinθ)、季节强度 Q=tanh(sinθ·cosφ/√(1+|tan(θ/2)|²))；aster 天空暖度接入 seasonStrength（×(0.6+0.4Q)）。物候改为天干窗——概念相位 = 其天干在节气轮的偏移角，窗口 [偏移, 偏移+180°)（草=乙 36° 起、树=甲 0° 起…），15° 平滑起落；world 改用中文概念 id（草/花/树/云）。历法新增干支四柱 ganzhi(timestamp)（年=(year−4)%60、日=2000-01-01 戊午锚定、时=23:00 起子时、月=正月寅月），罗盘头部与设置面板显示「年月日时干支｜节气｜农历月」。信号图九大天体周转圆分量（sun.year + 八大行星轨道）居罗盘首位。冒烟测试扩至 137 项断言全通过。
- v2.15：修复 0°0° 昼夜反转真 bug——daylightFactor 的 smoothstep 在 [0,1] 域外求值（正午 elevationRaw≈6.2 代入 x²(3−2x) 得负值被钳为 0、午夜反而钳为 1），改为先钳后求值；新增 astronomy/calendar.ts 历法——由天体周转圆轨迹角度判定 24 节气（太阳地心视黄经每 15° 一节气，偶数位为中气）、朔望月（月球伸角归零为朔，29.53 天自动涌现，伸角含太阳地心黄经 +π）、月序（以 2025 冬至所在月锚定，立春所在为正月/寅月）、闰月（朔望月内无中气 → 闰上月）、物候（草立春发芽立秋凋谢、花春分→霜降、树清明→寒露、云雨水→白露、雨谷雨→处暑、雷暴芒种→秋分、山全年，平滑包络驱动植被生长/凋谢）；信号图恢复地球周转圆组（earth.daylight 1/天、earth.season 1/365.256）；太阳黄经/伸角解析求解（均匀圆周运动精确解）；黎曼地球函数经纬度变更自动重建。
- v2.14：Earth 概念不再维护周转圆组——新增 mathematics/earth.ts 黎曼球面地球复变函数：传入经纬度复数 z=λ+iφ，返回新的复变函数（时间→纬度压缩复时间 w_φ=tan(π/24·(t+λ/15−12))/cosφ）；经度以时差进入、极点 cosφ→0 时时间坍缩为常值映射（极昼/极夜为自然奇点），黎曼高度 2/(1+|w|²)−1（无分支，|w|→∞→−1）、夜因子 ½(1−tanh(k·h))；信号图移除 light.tone/ambience.night/ambience.birds，昼夜由「黎曼夜因子 × 真实天文」驱动（地面光照调制随之接入）；罗盘画布按振幅总和动态缩放防溢出（小信号自动放大）；天空移除移动的太阳/月亮光晕（纯渐变天幕+暖色带）。
- v2.13：时间基准纳秒化——time.ts 迁入 camera/，新增 class Timestamp（day: bigint 绝对天数 + nano: bigint 当日纳秒；nextMicro/nextMilli/nextSecond/nextMinute/nextHour/nextDay 均返回新 Clock；[Symbol.toPrimitive] 支持 bigint/string/number 转换）；Clock 以 Timestamp 为基准（speed 加速、相位、时钟方法全委托）；所有天体公转/自转周期以纳秒大整数存储，相位由 (elapsed + offset) % period 的精确 bigint 模运算得到（无浮点漂移，精度到纳秒），周期仍以周转圆表示（frequency = NANOS_PER_DAY / periodNanoseconds，逆行负频率）；GMST 纪元修正为 00:00 UT 基准（GMST₀−π）与初始日 2025-06-21（day 9303）；树木重构——圆柱树干 + 球簇树冠（树干顶部一个球、表面随机半球、其外表面再随机半球、最多三层，5 套变体实例化，mergeGeometries 合并）；草叶重构——越往上越细的圆柱（CylinderGeometry 收尖）+ 顶点 shader 随机位置弯折（aParams.w 弯折高度 × 随机方位，叠加风摆）。
- v2.12：项目重构——移除 core 文件夹，建立 mathematics/（epicycle、signals）、astronomy/（aster、sky、time）、camera/（camera，第一人称+地形碰撞）、geography/（mountain、plant、tree、flower）、shader/（chunks GLSL 块库）、material/（材质工厂+调色板）、render/（pipeline 渲染管线）七目录；**天空根因修复**（用户诊断正确）：旧天空球未设 BackSide、相机在球内背面被裁剪，天空从未渲染——改为 NDC 全屏三角天空（钉在远裁剪面，方向由 inverse(projection×view) 反投影，depthWrite:false + renderOrder −1000）；新增原神风地形与植被——mountain.ts（fBm 起伏草原+东南湖盆+西北观景高坡+边缘渐平+坡度/高度顶点色+远景山霭剪影环）、plant.ts（12 万实例草叶+风场摆动）、tree.ts（实例化树干+交叉面片贴图树冠 cutout）、flower.ts（五瓣小花+蒲公英绒球，几何烘焙顶点色）；相机踩地形高度场。
- v2.11：轨道倾角——每颗行星含真实轨道倾角与升交点黄经（水星 7.0°/金星 3.4°/火星 1.85°/木星 1.3°/土星 2.49°/天王 0.77°/海王 1.77°/月球 5.145°），轨道三维化（离面分量），天体落下地平线后持续按真实时间运行、从他处升起（不可见隐藏）；设置新增抗锯齿算法选择（无/MSAA/FXAA/SMAA radio 组，FXAA/SMAA 走 EffectComposer 后处理管线，切换时重建渲染器与管线）；新建 sky.ts：shader 绘制的不透明动态天幕（修复"天空总是透明、无法渐变"——彻底移除透明混合路径，白天=天顶→地平线渐变+暖色带+光晕，夜晚/日食=深色渐变天幕，星空移至穹顶内按门控浮现）。
- v2.10：UI 改为明亮轻快浅色主题（白色玻璃面板/浅蓝描边/浅色 HUD 与罗盘），自定义滚动条覆盖默认样式（webkit + firefox thin）；内部分辨率上限从 1080p 提高到 2K（720p~1440p 滑杆）；新增抗锯齿选项（切换时重建渲染器）；WebGL 开启浏览器 GPU 加速（powerPreference: high-performance）；月球与八大行星公转/自转周期更新为精确到小时的实测值（金星/天王星逆行负频率）；修复白天天空透明/星空可见——新增 Epicycle.filter / Waveform.filter 频域掩码滤波方法（信号图滤波改用它），星空改为硬门控：白天天空完全不透明、星空仅在地平线下夜晚或日食（月面覆盖日面 → effectiveDaylight 衰减 → 天空转暗透出星空）时出现。
- v2.9：天文统一——移除 sun.ts，全部天文类与逻辑并入 aster.ts(AsterSystem)；玩家拥有经纬度（设置面板可调，默认 30°N/0°E），站在地球上：真实恒星时+轴倾角 23.44°+地球自转（周期 0.99727 天）→ 真实昼夜轮替、季节、极昼/极夜；每颗天体自转也是周转圆分量（frequency = 1/自转周期，金星/天王星负频率=逆行自转），太阳黑子/行星表面标记随自转可见；太阳/月亮/行星位置由真实轨道几何投影到玩家地平坐标（+X 东、+Y 天顶、+Z 北），星空随地球自转刚性旋转；凌日/日食/月食按真实几何逐帧检测；时钟改为真实天文时间（J2000 起算，speed 倍率加速，默认 120× = 12 分钟/天，初始 2025 夏至）；天空颜色仍为 sky.palette 周转圆滤波器，亮度/透明度由真实太阳高度驱动；信号图移除人工的 sun.path/moon.path/moon.phase 分量；冒烟测试新增 8 项真实天文断言（正午高度、极昼、轨道周期等）。
- v2.8：天体系统真实化——距离按真实天文单位缩放（1 AU = 26 单位，水星 0.387 → 海王星 30.07 AU），周期真实恒星周期 + J2000 平黄经，天体尺寸取最小可视尺寸；新增凌日/日食（地球—太阳连线上经过天体 → 日面暗斑）与月食（月球进入地球本影 → 血月变暗红，材质新增 uEclipse）真实几何检测；天空太阳缩小（半径 4.5 / 月亮 3）并沿 sun.path 日行；天空改为"周转圆滤波器"语义——白天颜色 = 太阳光经 sky.palette 三通道滤波输出，亮度与不透明度直接由太阳高度驱动（dayFactor smoothstep，白天永不黑、黑夜透明透出星空），不再依赖 light.tone；设置存储键升级 v2 一次性清空旧预设；全部按钮图标化（close/fullscreen/pause↔play_arrow/restart_alt/add/delete，Material Symbols，配 title 提示）；下拉框复查确认已全部为 radio 组。
- v2.7：星空修正——星点移至天空穹顶之外（1000），天空材质改为透明（uSkyOpacity = 白天 1 / 夜晚 ~0.02），白天不透明遮住星空、夜晚透明透出；天空颜色改为 Color 类周转圆渐变（graph.buildColor 将 sky.palette.r/g/b 映射后作为染色叠加昼夜渐变）；新增云朵（42 朵程序化 puff 精灵，随风场漂移，夜间/雨天淡出）；设置面板两个下拉框全部换成 radio 组（画质档、昼夜时长）；新增 aster.ts 天体系统（真实天象：十体日心模型、真实恒星周期与 J2000 平黄经、压缩轨道半径、中心太阳照射相位阴影、月球绕地球、土星环、参考钟 88 倍加速）；信号图新增 buildColor。
- v2.6：UI 重构——设置按钮移至左上角（与罗盘按钮成簇，Google Material Symbols 图标）；新增罗盘面板（C 键）：总览网格全分量动态圆链动画 + 展开参数编辑器（增/删/改周转圆层、重置预设、即时持久化）；打开时世界完全冻结、轨迹按参考时钟继续旋转、鼠标可见，关闭隐藏鼠标。月亮圆缺：新增 moon.phase 亚谐波分量（周期 2 天、频率 0.5，谐波阶梯唯一例外）+ 月亮材质按真实太阳方向照射。移除天上圆链指示物（太阳/月亮本体保留）。天空大地自然化：修复昼夜插值方向颠倒的真 bug（正午最暗）；天空三层渐变+地平线暖色随太阳高度；地面 value-noise 草色起伏与土色斑驳、柔化赛璐璐边缘；雾色与天际线融合；夜间地面改用月光方向照明。signal 图新增 componentLayerCount/componentLayer；loadSerialized 改为按 key 覆盖（允许删空分量）。
- v2.5：M1 落地——sun.ts(SunSystem) 天空周转圆链（太阳/月亮同链反相、圆环+臂+关节真实绘制）、星空按夜因子淡入、天空月亮光晕、DAY/NIGHT 调色板共享；信号图新增 evaluateLayer（逐层贡献）；预设相位对齐（光峰正午 0.25、夜峰午夜 0.75，修复初始时刻过暗）；输入交互修复——设置改为 `` ` `` 键，ESC 仅退出指针锁定，锁定丢失显示「点击画面继续」小提示而非全屏覆盖层，点击画面重新锁定。
- v2.4：TimeSystem 重命名为 Clock；多类型参数改为重载声明（multiply/divide/power/logarithm）；移除全部辅助函数/辅助方法（FFT 引擎内联进 Sampler 各方法，radix2/3/5/7 为迭代蝶形，convolute 为补零线性卷积折叠循环卷积）；SpectrumBin 接口移除，新增 class Spectral；新增 class Color（色相环 hue + 滤波器 filter + 时域调制 modulate）；修复设置面板构造顺序导致 addEventListener 报 undefined 的 bug；修复迭代 radix 蝶形旋转因子（中间级分母应为当前级长 length 而非全长 count）。
- v2.3：数学核心数值修正——卷积闭式相位为两相位之和（φ₁+φ₂−2πf·delay）；chirp-z 核心 W 取共轭（e^{−i·angleStep}）；chirpZTransform 频率约定对齐 DFT（角度除以采样点数 N）。冒烟测试 34 项断言全通过。
- v2.2：确认全部语义——光学位移（平面=other 方向；normal=z−project；reflect=2·project−z；refract=切向不变+法向×1/ratio）、logarithm(base=e)、convolute 时延作用于 other（相位 −2πf·delay）、tendency 公式。
- v2.1：新增 Complex 类完整规格；卷积改为时延算子 `convolute(other, delay)`；删除 classicalConvolute；项目名改为「周期数学」；新增设置面板冻结语义；Sample/Sampler 实例化设计。
- v2.0：统一信号图（发生器/滤波器/汇）；滤波器 = 频域掩码；距离/深度空间滤波器；全自定义 shader；游泳；数学台五面板。
- v1.0：首版设定书（形态/渲染/时间/模块清单/里程碑）。
