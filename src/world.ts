/**
 * 周期数学 · 场景组装（world.ts）—— 地形 + 植被 + 天文 + 天气 + 地理，全部消费时钟与信号图。
 *
 * 每帧数据链（黄帝内经十天干象的完整落实）：
 *   Timestamp → 四柱评分：十天干概率（similarity 评分）× 强度（tendency 评分）
 *   → 经纬度算子：当地节气相位 θ_local − π/4（春分 0）→ 纬度压缩季节角
 *     θ_c = 2·atan(tan(θ_local/2)/cosφ)（极点奇点；节气时长随纬度变化）
 *   → 十天干节气窗 = Waveform.window(2πk/10, 1) 在季节时间 τ = θ_c/2π 上求值
 *   → 天气系统（weather.ts：雷/风/日夏/灯/云雾/露霜/水冬/雨雪）+ 地理系统
 *     （geometry.ts：树/草/花/山田/金秋/霜/水/湿色）逐项合成
 *   → 天文天空与植被/海拔消费输出（极夜木窗归零 → 无树无雷，自然涌现）。
 *   → 天空天气视觉（第一批）：天文系统消费天气输出与天空效果信号通道
 *     （sky.twilight 暮光 / sky.rainbow 彩虹 / sky.overcast 阴云）——
 *     黎明黄昏分色、反日点双虹、阴天灰化与低空层云。
 *   → 事件层视觉（第二批）：闪电（甲·雷事件 → 全场光照与天空提亮、折线电光）
 *     与降水雨幕（癸·雨/雪下落、乙·风漂移、雪模式慢速摇曳）。
 *   → 丁达尔光束（第三批）：己·雾/癸·雨 × 白昼 × 太阳低角窗 × sky.godray 通道
 *     → 太阳方位散布的加色软边光束（风驱闪烁、贴地落点）。
 */
import * as THREE from 'three';
import { Complex, Epicycle, Waveform } from './mathematics/epicycle';
import { createSeasonalFunction } from './mathematics/earth';
import { Mountain } from './geography/mountain';
import { PlantSystem } from './geography/plant';
import { Tree } from './geography/tree';
import { Flower } from './geography/flower';
import { GeographySystem } from './geography/geometry';
import type { SeasonTints, GeographyOutputs } from './geography/geometry';
import { Task } from './render/task';
import { AsterSystem } from './astronomy/aster';
import { Calendar } from './astronomy/calendar';
import { WeatherSystem } from './astronomy/weather';
import type { WeatherOutputs } from './astronomy/weather';
import { Precipitation } from './astronomy/precipitation';
import { Lightning } from './astronomy/lightning';
import { GodRaySystem } from './astronomy/godray';
import { Dew } from './astronomy/dew';
import { Fire } from './astronomy/fire';
import { Wind } from './astronomy/wind';
import type { SignalGraph } from './mathematics/signals';
import type { Timestamp } from './camera/time';

const DEGREES_TO_RADIANS = Math.PI / 180;

export class World {
  readonly scene = new THREE.Scene();
  /** 历法（节气/朔望/干支/评分） */
  readonly calendar: Calendar;

  private mountain: Mountain;
  private plants: PlantSystem;
  private trees: Tree;
  private flowers: Flower;
  /** 缓慢重绘调度器（植被群落重建与密度翻转经此分摊） */
  private task = new Task();
  private asterSystem: AsterSystem;
  private weatherSystem = new WeatherSystem();
  private geographySystem = new GeographySystem();
  private precipitation: Precipitation;
  private lightning: Lightning;
  private godRaySystem: GodRaySystem;
  private dew: Dew;
  private fire: Fire;
  private wind: Wind;
  private celestialWaveformsApplied = false;
  private lastDaylight = 1;
  /** 平滑过渡：天气/地理输出的时间常数平滑（避免评分/节气变化时突变） */
  private smoothedWeather: WeatherOutputs | null = null;
  private smoothedGeography: GeographyOutputs | null = null;
  private seasonalFunction: ((thetaRadians: number) => Complex) | null = null;
  private lastSeasonalLatitudeDegrees = Number.NaN;
  private stemWindowWaveforms: Waveform[] = [];

  constructor() {
    this.mountain = new Mountain();
    this.scene.add(this.mountain.group);

    this.plants = new PlantSystem(this.mountain, { task: this.task });
    this.trees = new Tree(this.mountain, { task: this.task });
    this.flowers = new Flower(this.mountain, { task: this.task });
    this.scene.add(this.plants.group, this.trees.group, this.flowers.group);

    this.asterSystem = new AsterSystem();
    this.asterSystem.setScene(this.scene);
    this.scene.add(this.asterSystem.group);
    this.calendar = new Calendar(this.asterSystem);

    // 事件层视觉：降水（癸·雨/雪 + 乙·风漂移）与闪电（甲·雷事件电光），均以地形高度为落点
    this.precipitation = new Precipitation((x, z) => this.mountain.heightAt(x, z));
    this.lightning = new Lightning((x, z) => this.mountain.heightAt(x, z));
    this.scene.add(this.precipitation.group, this.lightning.group);

    // 丁达尔光束（己·雾/癸·雨体积光，太阳低角 + sky.godray 通道）
    this.godRaySystem = new GodRaySystem((x, z) => this.mountain.heightAt(x, z));
    this.scene.add(this.godRaySystem.group);

    // 露水粒子（辛·露现象，黎明带草地露珠闪烁）
    this.dew = new Dew((x, z) => this.mountain.heightAt(x, z));
    this.scene.add(this.dew.group);

    // 篝火（丙·火现象，营地火光与火星）与风（乙·风可见气流线）
    this.fire = new Fire((x, z) => this.mountain.heightAt(x, z));
    this.scene.add(this.fire.group);
    this.wind = new Wind();
    this.scene.add(this.wind.group);

    // 十天干节气窗（Waveform.window：单位波形 × 余弦窗，频域位移波实现）
    const unitWindowWaveform = new Waveform([new Epicycle(0, 1, 0)]);
    for (let stemIndex = 0; stemIndex < 10; stemIndex++) {
      this.stemWindowWaveforms.push(unitWindowWaveform.window((2 * Math.PI * stemIndex) / 10, 1));
    }
  }

  /** 玩家地面高度（静态基高——相机碰撞；不含天气驱动的动态地形层，避免视角漂移） */
  staticGroundHeightAt(x: number, z: number): number {
    return this.mountain.baseHeightAt(x, z);
  }

  /** 玩家地面高度（动态：基高 + 投影能量层；供降水/闪电/露珠等落点） */
  groundHeightAt(x: number, z: number): number {
    return this.mountain.heightAt(x, z);
  }

  /** 玩家经纬度（度） */
  setPlayerLocation(latitudeDegrees: number, longitudeDegrees: number): void {
    this.asterSystem.latitudeDegrees = latitudeDegrees;
    this.asterSystem.longitudeDegrees = longitudeDegrees;
  }

  /** 信号图被外部重载（罗盘编辑持久化/重置）后：下一帧重新注入天体周转圆边带 */
  invalidateCelestialWaveforms(): void {
    this.celestialWaveformsApplied = false;
  }

  /** 平滑后的天气输出（全屏仪表盘地球信息面板显示） */
  get currentWeather(): WeatherOutputs | null {
    return this.smoothedWeather;
  }

  update(deltaTime: number, timestamp: Timestamp, graph: SignalGraph, cameraPosition: THREE.Vector3): void {
    // 首次更新时把天体轨道周转圆分量链注入信号图（主层 + 各速度因子边带，罗盘可查）
    if (!this.celestialWaveformsApplied) {
      this.celestialWaveformsApplied = true;
      this.asterSystem.applyCelestialWaveforms(graph);
    }
    const daysFloat = Number(timestamp.totalNanoseconds()) / 86400000000000;

    // 十天干评分：概率（similarity 评分）与强度（tendency 评分）
    const probabilities = this.calendar.stemProbabilities(timestamp);
    const intensities = this.calendar.stemIntensities(timestamp);

    // 经纬度算子拆分：经度算子 = 时差偏移（仅入日算子，λ/15 小时——aster 内部）；
    // 纬度算子 = 节气缩放与偏移（θ_c = 2·atan(tan(θ/2)/cosφ)，节气相位为全球太阳黄经，与经度无关）
    if (
      !this.seasonalFunction ||
      this.asterSystem.latitudeDegrees !== this.lastSeasonalLatitudeDegrees
    ) {
      this.seasonalFunction = createSeasonalFunction(
        new Complex(0, this.asterSystem.latitudeDegrees * DEGREES_TO_RADIANS),
      );
      this.lastSeasonalLatitudeDegrees = this.asterSystem.latitudeDegrees;
    }
    const thetaEquinox = this.asterSystem.sunEclipticLongitude(timestamp) * DEGREES_TO_RADIANS;
    const compressedSeason = 2 * Math.atan(this.seasonalFunction(thetaEquinox).real);
    const seasonalTime = compressedSeason / (2 * Math.PI);
    const windows: number[] = [];
    for (let stemIndex = 0; stemIndex < 10; stemIndex++) {
      windows.push(this.stemWindowWaveforms[stemIndex].evaluateScalar(seasonalTime));
    }

    // 天气系统（黄帝内经十天干象·天气侧）：概率 × 强度 × 节气窗 × 昼夜
    const weather = this.weatherSystem.update(deltaTime, timestamp, {
      daylight: this.lastDaylight,
      probabilities,
      intensities,
      windows,
      rainSignal: graph.evaluateScalar('weather.rain', daysFloat),
      windSignal: graph.evaluateScalar('wind.strength', daysFloat),
    });

    // 平滑过渡：评分/节气/昼夜变化时颜色、天气、地形缓慢过渡（时间常数约 2.5 秒），而非逐帧突变
    const blend = 1 - Math.exp(-deltaTime / 2.5);
    this.smoothedWeather = this.blendWeather(weather, blend);
    const smoothWeather = this.smoothedWeather;

    // 地理系统（黄帝内经十天干象·地理侧）——消费平滑后的天气
    const geography = this.geographySystem.update({
      daylight: this.lastDaylight,
      probabilities,
      intensities,
      windows,
      temperatureCelsius: smoothWeather.temperatureCelsius,
      rain: smoothWeather.rain,
    });
    this.smoothedGeography = this.blendGeography(geography, blend);
    const smoothGeography = this.smoothedGeography;

    // 事件层：闪电闪光（甲·雷事件 → 全场光照/天空提亮）与降水雨幕（癸·雨/雪 + 乙·风）
    const flashStrength = this.lightning.update(
      deltaTime,
      timestamp,
      weather.thunderstormLevel,
      smoothWeather.thunder,
      cameraPosition,
    );
    this.precipitation.update(deltaTime, cameraPosition, smoothWeather.rain, smoothWeather.snow, smoothWeather.wind);

    // 天文/天空（天气输出 + 天空效果信号通道驱动云/雨/雷/暮光/彩虹/阴云）
    const twilightChannel = graph.evaluateScalar('sky.twilight', daysFloat);
    const rainbowChannel = graph.evaluateScalar('sky.rainbow', daysFloat);
    const overcastChannel = graph.evaluateScalar('sky.overcast', daysFloat);
    this.asterSystem.update(
      deltaTime,
      timestamp,
      graph,
      smoothWeather.cloud,
      smoothWeather.rain,
      smoothWeather.thunder,
      weather.thunderstormLevel,
      {
        fogAmount: smoothWeather.fog,
        dewAmount: smoothWeather.dew,
        lampGlow: smoothWeather.lampGlow,
        twilightChannel,
        rainbowChannel,
        overcastChannel,
        flashStrength,
      },
    );
    this.lastDaylight = this.asterSystem.daylightFactor;

    // 丁达尔光束：saturated(己·雾 + 癸·雨) × 白昼 × 太阳低角窗(0°~35°) × sky.godray 通道
    const godRayChannel = graph.evaluateScalar('sky.godray', daysFloat);
    const altitudeDegrees = this.asterSystem.sunAltitude * (180 / Math.PI);
    const lowSunWindow = altitudeDegrees > 0 ? Math.min(1, Math.max(0, 1 - altitudeDegrees / 35)) : 0;
    const godRayStrength =
      Math.min(1, smoothWeather.fog + smoothWeather.rain)
      * this.asterSystem.daylightFactor
      * lowSunWindow
      * godRayChannel;
    this.godRaySystem.update(
      deltaTime,
      cameraPosition,
      this.asterSystem.sunDirection,
      godRayStrength,
      smoothWeather.wind,
    );

    // 露水粒子：辛·露量 × 白昼（露量已含黎明带门控）
    this.dew.update(deltaTime, cameraPosition, smoothWeather.dew, this.asterSystem.daylightFactor);

    // 篝火：丙·火现象能量 → 火势等级；风：乙·风气流线
    this.fire.update(deltaTime, smoothWeather.summerEnergy, this.asterSystem.nightFactor);
    this.wind.update(deltaTime, cameraPosition, smoothWeather.wind, this.asterSystem.daylightFactor);

    const daylight = this.asterSystem.daylightFactor;
    const nightFactor = this.asterSystem.nightFactor;
    // 光照调制：夜间 −60%；阴天（己·云 × sky.overcast）白昼再压暗；闪电闪光全场提亮
    const lightModulation =
      (1 - 0.6 * nightFactor) * (1 - 0.35 * smoothWeather.cloud * daylight * overcastChannel) * (1 + 2.2 * flashStrength);
    const lightDirection =
      daylight > 0.02 ? this.asterSystem.sunDirection : this.asterSystem.moonDirection;
    const tints: SeasonTints = {
      autumn: smoothGeography.autumnTint,
      frost: smoothGeography.frostTint,
      wet: smoothGeography.wetTint,
    };

    this.mountain.update(
      daylight,
      lightDirection,
      this.asterSystem.moonDirection,
      cameraPosition,
      lightModulation,
      smoothGeography.elevationEnergy,
      tints,
    );
    // 摆动分级：风等级 1..3 越高植被弯折越强（乙·风）
    const windLevel = smoothWeather.wind <= 0.01 ? 0 : smoothWeather.wind < 0.25 ? 1 : smoothWeather.wind < 0.6 ? 2 : 3;
    const windSwayStrength = smoothWeather.wind * (0.7 + 0.15 * windLevel);
    // 纬度生物群落：|纬度| + 干湿（癸·雨概率）→ 群落色板与形态；评分荣枯经 Task 缓慢重绘
    const climate = {
      latitudeDegrees: this.asterSystem.latitudeDegrees,
      wetness: Math.min(1, Math.max(0, probabilities[9])),
    };
    this.plants.update(deltaTime, windSwayStrength, daylight, lightDirection, cameraPosition, smoothGeography.grassEnergy, tints, climate);
    this.trees.update(deltaTime, windSwayStrength, daylight, lightDirection, cameraPosition, smoothGeography.treeEnergy, tints, climate);
    this.flowers.update(deltaTime, windSwayStrength, daylight, lightDirection, cameraPosition, smoothGeography.flowerEnergy, tints, climate);
  }

  /** 天气输出平滑（离散事件量雷暴等级直通；其余逐项向目标过渡） */
  private blendWeather(target: WeatherOutputs, blend: number): WeatherOutputs {
    const current = this.smoothedWeather ?? target;
    return {
      wind: current.wind + (target.wind - current.wind) * blend,
      cloud: current.cloud + (target.cloud - current.cloud) * blend,
      fog: current.fog + (target.fog - current.fog) * blend,
      rain: current.rain + (target.rain - current.rain) * blend,
      snow: current.snow + (target.snow - current.snow) * blend,
      dew: current.dew + (target.dew - current.dew) * blend,
      frost: current.frost + (target.frost - current.frost) * blend,
      thunder: current.thunder + (target.thunder - current.thunder) * blend,
      thunderstormLevel: target.thunderstormLevel,
      summerEnergy: current.summerEnergy + (target.summerEnergy - current.summerEnergy) * blend,
      summerGain: current.summerGain + (target.summerGain - current.summerGain) * blend,
      winterCold: current.winterCold + (target.winterCold - current.winterCold) * blend,
      lampGlow: current.lampGlow + (target.lampGlow - current.lampGlow) * blend,
      waterLevel: current.waterLevel + (target.waterLevel - current.waterLevel) * blend,
      temperatureCelsius:
        current.temperatureCelsius + (target.temperatureCelsius - current.temperatureCelsius) * blend,
    };
  }

  /** 地理输出平滑（树/草/花能量、海拔能量与季色逐项向目标过渡） */
  private blendGeography(target: GeographyOutputs, blend: number): GeographyOutputs {
    const current = this.smoothedGeography ?? target;
    return {
      treeEnergy: current.treeEnergy + (target.treeEnergy - current.treeEnergy) * blend,
      grassEnergy: current.grassEnergy + (target.grassEnergy - current.grassEnergy) * blend,
      flowerEnergy: current.flowerEnergy + (target.flowerEnergy - current.flowerEnergy) * blend,
      elevationEnergy: current.elevationEnergy + (target.elevationEnergy - current.elevationEnergy) * blend,
      fieldEnergy: current.fieldEnergy + (target.fieldEnergy - current.fieldEnergy) * blend,
      autumnTint: current.autumnTint + (target.autumnTint - current.autumnTint) * blend,
      goldTint: current.goldTint + (target.goldTint - current.goldTint) * blend,
      frostTint: current.frostTint + (target.frostTint - current.frostTint) * blend,
      wetTint: current.wetTint + (target.wetTint - current.wetTint) * blend,
      waterLevel: current.waterLevel + (target.waterLevel - current.waterLevel) * blend,
      lampGlow: current.lampGlow + (target.lampGlow - current.lampGlow) * blend,
    };
  }
}
