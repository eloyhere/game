/**
 * 周期数学 · 天文系统（aster.ts）—— 全部天文类与逻辑（v2.13）。
 *
 * 时间基准：Timestamp（纳秒级绝对时间）。每颗天体的公转/自转周期以纳秒大整数存储，
 * 相位由 (elapsed + offset) % period 的精确模运算得到（无浮点漂移），
 * 周期仍以周转圆表示（frequency = NANOS_PER_DAY / periodNanoseconds，负频率 = 逆行自转）。
 *
 * 玩家站在地球上（纬度/经度可设），天空为真实天象：地球自转 + 轴倾角 + 经纬度 → 昼夜/季节/极昼极夜；
 * 凌日/日食/月食真实几何逐帧检测；天空颜色 = sky.palette 周转圆滤波器。
 */
import * as THREE from 'three';
import { Complex, Epicycle, Waveform } from '../mathematics/epicycle';
import { createEarthTimeFunction, riemannNightFactor, riemannSeasonStrength } from '../mathematics/earth';
import {
  createMoonMaterial,
  createIlluminatedMaterial,
  createSparkleMaterial,
  DAY_PALETTE,
  NIGHT_PALETTE,
  TWILIGHT_PALETTE,
  OVERCAST_PALETTE,
  CLOUD_PALETTE,
} from '../material/material';
import { Sky } from './sky';
import type { Color } from '../mathematics/epicycle';
import type { SignalGraph } from '../mathematics/signals';
import { Timestamp, NANOS_PER_DAY, NANOS_PER_HOUR, createTimestampFromNanoseconds } from '../camera/time';

const DEGREES_TO_RADIANS = Math.PI / 180;
const AU_SCALE = 26;
const EARTH_AXIAL_TILT = 23.44 * DEGREES_TO_RADIANS;
const GMST_AT_J2000_RADIANS = 4.8949612;
const GMST_AT_EPOCH_MIDNIGHT_RADIANS = GMST_AT_J2000_RADIANS - Math.PI; // 纪元 00:00 UT 的恒星时
const TWO_PI = Math.PI * 2;

const SUN_DISC_RADIUS = 4.5;
const SUN_SKY_DISTANCE = 470;
const MOON_DISC_RADIUS = 3;
const MOON_SKY_DISTANCE = 460;
const MOON_INCLINATION_DEGREES = 5.145;
const MOON_ASCENDING_NODE_LONGITUDE = 125.08;
const PLANET_SKY_DISTANCE = 700;
const STAR_DISTANCE = 700;
const STAR_COUNT = 320;
const CLOUD_COUNT = 42;
const STRATUS_COUNT = 22;
const LUNAR_ECLIPSE_ANGLE = 0.09;

/** 天 → 纳秒（周期精确到纳秒存储） */
const nanosecondsFromDays = (days: number): bigint => {
  return BigInt(Math.round(days * 86400 * 1e9));
}

/** 相位偏移（弧度）→ 周期内纳秒偏移（非负归一化） */
const nanosecondsFromRadians = (periodNanoseconds: bigint, radians: number): bigint => {
  const offset = BigInt(Math.round((radians / TWO_PI) * Number(periodNanoseconds)));
  return ((offset % periodNanoseconds) + periodNanoseconds) % periodNanoseconds;
}

/**
 * 天体公转速度的周期性因子（严格天体物理）：每个分量都是一个影响公转速度的周期项——
 * 黄经 λ(t) = 平黄经 + Σ Aᵢ·sin(ωᵢ·t + φᵢ)，角速度 dλ/dt = n + Σ Aᵢ·ωᵢ·cos(ωᵢ·t + φᵢ)。
 * 中心差（2e·sinM + 1.25e²·sin2M，开普勒方程一阶展开）与行星摄动（大不等式等）皆为因子。
 */
export interface OrbitalSpeedFactor {
  /** 因子周期（纳秒） */
  periodNanoseconds: bigint;
  /** 黄经扰动幅度（弧度） */
  amplitudeRadians: number;
  phaseNanoseconds: bigint;
}

const YEAR_NANOS = nanosecondsFromDays(365.256363004);
const NUTATION_PERIOD_NANOS = nanosecondsFromDays(6793.477); // 月球交点退行周期 18.6 年（章动）
const PRECESSION_PERIOD_NANOS = nanosecondsFromDays(25772 * 365.2425); // 岁差 25772 年
const SUN_ANOMALISTIC_PERIOD_NANOS = nanosecondsFromDays(365.25964); // 太阳近点年
const MOON_SIDEREAL_PERIOD_NANOS = nanosecondsFromDays(27.321661); // 恒星月
const MOON_ANOMALISTIC_PERIOD_NANOS = nanosecondsFromDays(27.55455); // 近点月（拱线进动内含）
const MOON_DRACONIC_PERIOD_NANOS = nanosecondsFromDays(27.212221); // 交点月（交点退行内含）
const MOON_DISTANCE_SCENE = 4;
const ARCSECONDS_TO_RADIANS = DEGREES_TO_RADIANS / 3600;

const MOON_MEAN_LONGITUDE_NANOS = nanosecondsFromRadians(MOON_SIDEREAL_PERIOD_NANOS, 218.316 * DEGREES_TO_RADIANS);
const MOON_MEAN_ANOMALY_NANOS = nanosecondsFromRadians(MOON_ANOMALISTIC_PERIOD_NANOS, 134.963 * DEGREES_TO_RADIANS);
const MOON_ARGUMENT_OF_LATITUDE_NANOS = nanosecondsFromRadians(MOON_DRACONIC_PERIOD_NANOS, 93.272 * DEGREES_TO_RADIANS);
const MOON_NODE_LONGITUDE_NANOS = nanosecondsFromRadians(NUTATION_PERIOD_NANOS, 125.08 * DEGREES_TO_RADIANS);
const SUN_MEAN_ANOMALY_NANOS = nanosecondsFromRadians(SUN_ANOMALISTIC_PERIOD_NANOS, 357.529 * DEGREES_TO_RADIANS);

/**
 * 月球公转速度因子（月黄经扰动，J2000 平根数）：
 * 中心差 6.289°·sinM′（近点月）+ 出差 1.274°·sin(2D−M′) + 二均差 0.658°·sin2D
 * − 周年差 0.186°·sinM☉ − 视差 0.036°·sin(2D−M′)。
 */
export const MOON_SPEED_FACTORS: OrbitalSpeedFactor[] = [
  { periodNanoseconds: MOON_ANOMALISTIC_PERIOD_NANOS, amplitudeRadians: 6.289 * DEGREES_TO_RADIANS, phaseNanoseconds: MOON_MEAN_ANOMALY_NANOS },
  { periodNanoseconds: nanosecondsFromDays(31.807), amplitudeRadians: 1.274 * DEGREES_TO_RADIANS, phaseNanoseconds: nanosecondsFromRadians(nanosecondsFromDays(31.807), (2 * 297.850 - 134.963) * DEGREES_TO_RADIANS) },
  { periodNanoseconds: nanosecondsFromDays(14.765), amplitudeRadians: 0.658 * DEGREES_TO_RADIANS, phaseNanoseconds: nanosecondsFromRadians(nanosecondsFromDays(14.765), (2 * 297.850) * DEGREES_TO_RADIANS) },
  { periodNanoseconds: SUN_ANOMALISTIC_PERIOD_NANOS, amplitudeRadians: -0.186 * DEGREES_TO_RADIANS, phaseNanoseconds: SUN_MEAN_ANOMALY_NANOS },
  { periodNanoseconds: nanosecondsFromDays(31.807), amplitudeRadians: -0.036 * DEGREES_TO_RADIANS, phaseNanoseconds: nanosecondsFromRadians(nanosecondsFromDays(31.807), (2 * 297.850 - 134.963) * DEGREES_TO_RADIANS) },
];

const SUN_ROTATION_PERIOD_NANOS = nanosecondsFromDays(25.38);
const MOON_ORBITAL_PERIOD_NANOS = nanosecondsFromDays(27.321661); // 27 天 7 小时 43 分（恒星月）
const EARTH_ROTATION_PERIOD_NANOS = nanosecondsFromDays(0.99726968); // 23 小时 56 分
const GMST_OFFSET_NANOS = BigInt(
  Math.round((Number(EARTH_ROTATION_PERIOD_NANOS) * GMST_AT_EPOCH_MIDNIGHT_RADIANS) / TWO_PI),
);

interface BodyDefinition {
  id: string;
  label: string;
  orbitalPeriodNanoseconds: bigint;
  semiMajorAxisAU: number;
  /** 轨道倾角（度，相对黄道面） */
  inclinationDegrees: number;
  /** 升交点黄经（度，J2000） */
  ascendingNodeLongitude: number;
  /** 平黄经（度，J2000） */
  meanLongitudeRadians: number;
  /** 轨道偏心率 */
  eccentricity: number;
  /** 公转速度的周期性因子（中心差 2e·sinM + 1.25e²·sin2M + 行星摄动，逐一求和调制黄经） */
  speedFactors: OrbitalSpeedFactor[];
  axialTiltDegrees: number;
  rotationPeriodNanoseconds: bigint;
  rotationRetrograde: boolean;
  sphereRadius: number;
  color: string;
  ring?: boolean;
  transitCapable?: boolean;
}

/** 近日点黄经（度，J2000） */
const PERIHELION_DEGREES: Record<string, number> = {
  mercury: 77.456,
  venus: 131.564,
  earth: 102.947,
  mars: 336.041,
  jupiter: 14.753,
  saturn: 92.432,
  uranus: 170.964,
  neptune: 44.971,
};

/** 中心差速度因子：2e·sinM（周期 P，相位 M₀ = λ₀ − ϖ）+ 1.25e²·sin2M（周期 P/2，相位 2M₀） */
const centerDifferenceFactors = (definition: {
  id: string;
  orbitalPeriodNanoseconds: bigint;
  meanLongitudeRadians: number;
  eccentricity: number;
}): OrbitalSpeedFactor[] => {
  const perihelion = PERIHELION_DEGREES[definition.id] * DEGREES_TO_RADIANS;
  const meanAnomalyRadians = ((definition.meanLongitudeRadians - perihelion) % TWO_PI + TWO_PI) % TWO_PI;
  // 水星近日点进动（5600″/世纪 → 22.57 万年一周）：中心差主项频率 = n − n_aps
  const firstPeriod =
    definition.id === 'mercury'
      ? nanosecondsFromDays(1 / (1 / (Number(definition.orbitalPeriodNanoseconds) / 86400e9) - 1 / (225700 * 365.2425)))
      : definition.orbitalPeriodNanoseconds;
  return [
    {
      periodNanoseconds: firstPeriod,
      amplitudeRadians: 2 * definition.eccentricity,
      phaseNanoseconds: nanosecondsFromRadians(firstPeriod, meanAnomalyRadians),
    },
    {
      periodNanoseconds: definition.orbitalPeriodNanoseconds / 2n,
      amplitudeRadians: 1.25 * definition.eccentricity * definition.eccentricity,
      phaseNanoseconds: nanosecondsFromRadians(
        definition.orbitalPeriodNanoseconds / 2n,
        2 * meanAnomalyRadians,
      ),
    },
  ];
}

const GREAT_INEQUALITY_PERIOD_NANOS = nanosecondsFromDays(1 / (1 / 4332.589 - 1 / 10759.22)); // 木土会合周期 19.86 年
const GREAT_INEQUALITY_PHASE = (2 * (34.4 - 49.94)) * DEGREES_TO_RADIANS; // 2(λ木 − λ土) @ J2000

/** 天体 → 信号图分量（图 = 唯一真相：这些分量链就是天空轨迹的真相来源） */
const CELESTIAL_COMPONENT_IDS: Record<string, string> = {
  earth: 'sun.year',
  mercury: 'mercury.orbit',
  venus: 'venus.orbit',
  mars: 'mars.orbit',
  jupiter: 'jupiter.orbit',
  saturn: 'saturn.orbit',
  uranus: 'uranus.orbit',
  neptune: 'neptune.orbit',
  moon: 'moon.orbit',
};

const BODY_DEFINITIONS: BodyDefinition[] = [
  {
    id: 'mercury', label: '水星', orbitalPeriodNanoseconds: nanosecondsFromDays(87.9691), semiMajorAxisAU: 0.387,
    inclinationDegrees: 7.005, ascendingNodeLongitude: 48.331, axialTiltDegrees: 0.03,
    rotationPeriodNanoseconds: nanosecondsFromDays(58.6462), rotationRetrograde: false,
    sphereRadius: 2.0, color: '#9c8e7c', meanLongitudeRadians: 252.25 * DEGREES_TO_RADIANS, eccentricity: 0.2056,
    transitCapable: true, speedFactors: [],
  },
  {
    id: 'venus', label: '金星', orbitalPeriodNanoseconds: nanosecondsFromDays(224.7008), semiMajorAxisAU: 0.723,
    inclinationDegrees: 3.395, ascendingNodeLongitude: 76.68, axialTiltDegrees: 177.4,
    rotationPeriodNanoseconds: nanosecondsFromDays(243.0187), rotationRetrograde: true,
    sphereRadius: 2.4, color: '#e8c98a', meanLongitudeRadians: 181.98 * DEGREES_TO_RADIANS, eccentricity: 0.0068,
    transitCapable: true, speedFactors: [],
  },
  {
    id: 'earth', label: '地球', orbitalPeriodNanoseconds: YEAR_NANOS, semiMajorAxisAU: 1.0,
    inclinationDegrees: 0, ascendingNodeLongitude: 0, axialTiltDegrees: 23.44,
    rotationPeriodNanoseconds: EARTH_ROTATION_PERIOD_NANOS, rotationRetrograde: false,
    sphereRadius: 2.6, color: '#7fb2e8', meanLongitudeRadians: 100.46 * DEGREES_TO_RADIANS, eccentricity: 0.0167,
    speedFactors: [],
  },
  {
    id: 'mars', label: '火星', orbitalPeriodNanoseconds: nanosecondsFromDays(686.9799), semiMajorAxisAU: 1.524,
    inclinationDegrees: 1.85, ascendingNodeLongitude: 49.558, axialTiltDegrees: 25.19,
    rotationPeriodNanoseconds: nanosecondsFromDays(1.02595676), rotationRetrograde: false,
    sphereRadius: 2.2, color: '#d97f5e', meanLongitudeRadians: 355.45 * DEGREES_TO_RADIANS, eccentricity: 0.0934,
    speedFactors: [],
  },
  {
    id: 'jupiter', label: '木星', orbitalPeriodNanoseconds: nanosecondsFromDays(4332.589), semiMajorAxisAU: 5.203,
    inclinationDegrees: 1.303, ascendingNodeLongitude: 100.464, axialTiltDegrees: 3.13,
    rotationPeriodNanoseconds: nanosecondsFromDays(0.41353831), rotationRetrograde: false,
    sphereRadius: 3.6, color: '#d9b98a', meanLongitudeRadians: 34.4 * DEGREES_TO_RADIANS, eccentricity: 0.0489,
    speedFactors: [
      { periodNanoseconds: GREAT_INEQUALITY_PERIOD_NANOS, amplitudeRadians: 20.5 / 60 * DEGREES_TO_RADIANS, phaseNanoseconds: nanosecondsFromRadians(GREAT_INEQUALITY_PERIOD_NANOS, GREAT_INEQUALITY_PHASE) },
    ],
  },
  {
    id: 'saturn', label: '土星', orbitalPeriodNanoseconds: nanosecondsFromDays(10759.22), semiMajorAxisAU: 9.537,
    inclinationDegrees: 2.489, ascendingNodeLongitude: 113.666, axialTiltDegrees: 26.73,
    rotationPeriodNanoseconds: nanosecondsFromDays(0.444009), rotationRetrograde: false,
    sphereRadius: 3.2, color: '#e3d3a8', meanLongitudeRadians: 49.94 * DEGREES_TO_RADIANS, eccentricity: 0.0565, ring: true,
    speedFactors: [
      { periodNanoseconds: GREAT_INEQUALITY_PERIOD_NANOS, amplitudeRadians: 49.3 / 60 * DEGREES_TO_RADIANS, phaseNanoseconds: nanosecondsFromRadians(GREAT_INEQUALITY_PERIOD_NANOS, GREAT_INEQUALITY_PHASE + Math.PI) },
    ],
  },
  {
    id: 'uranus', label: '天王星', orbitalPeriodNanoseconds: nanosecondsFromDays(30688.5), semiMajorAxisAU: 19.19,
    inclinationDegrees: 0.773, ascendingNodeLongitude: 74.006, axialTiltDegrees: 97.77,
    rotationPeriodNanoseconds: nanosecondsFromDays(0.718333), rotationRetrograde: true,
    sphereRadius: 2.8, color: '#a8d8e8', meanLongitudeRadians: 313.23 * DEGREES_TO_RADIANS, eccentricity: 0.0457,
    speedFactors: [],
  },
  {
    id: 'neptune', label: '海王星', orbitalPeriodNanoseconds: nanosecondsFromDays(60182), semiMajorAxisAU: 30.07,
    inclinationDegrees: 1.77, ascendingNodeLongitude: 131.784, axialTiltDegrees: 28.32,
    rotationPeriodNanoseconds: nanosecondsFromDays(0.67125), rotationRetrograde: false,
    sphereRadius: 2.8, color: '#6f8fd8', meanLongitudeRadians: 304.88 * DEGREES_TO_RADIANS, eccentricity: 0.0113,
    speedFactors: [],
  },
];

// 中心差因子并入各天体速度因子表（每个分量都是公转速度的周期因子）
for (const definition of BODY_DEFINITIONS) {
  definition.speedFactors = [...centerDifferenceFactors(definition), ...definition.speedFactors];
}

interface BodyVisual {
  definition: BodyDefinition;
  orbitalWaveform: Waveform;
  rotationWaveform: Waveform;
  axisSpace: THREE.Vector3;
  meanLongitudeNanoseconds: bigint;
  mesh?: THREE.Mesh;
  material?: THREE.ShaderMaterial;
}

/**
 * 天空天气视觉输入（world 从天气系统与信号图通道汇聚后传入）：
 *   黎明 = 民用暮光 × 升日 × 辛·露；黄昏 = 民用暮光 × 落日 × 丁·灯；
 *   彩虹 = 癸·雨 × 白昼 × 太阳高度门 × sky.rainbow；
 *   阴云 = 己·云 × sky.overcast（灰化天空/云体/压暗）。
 * 通道均为 0..1 标量（signal 图 = 唯一真相，罗盘可编辑）。
 */
export interface AsterAtmosphereInputs {
  /** 己·雾量（0..1；丁达尔光束在第三批消费） */
  fogAmount?: number;
  /** 辛·露量（0..1，黎明色偏置） */
  dewAmount?: number;
  /** 丁·灯量（0..1，黄昏色偏置） */
  lampGlow?: number;
  /** sky.twilight 通道（0..1） */
  twilightChannel?: number;
  /** sky.rainbow 通道（0..1） */
  rainbowChannel?: number;
  /** sky.overcast 通道（0..1） */
  overcastChannel?: number;
  /** 闪电闪光强度（0..1，lightning 输出——天空提亮与云体照亮） */
  flashStrength?: number;
}

export class AsterSystem {
  /** 符号标识（Symbol.for，只读）：构造函数/方法重载的判别依据 */
  public readonly AsterSystem: symbol = Symbol.for('AsterSystem');
  readonly group = new THREE.Group();
  readonly sunDirection = new THREE.Vector3(0, 0.8, 0.3).normalize();
  readonly moonDirection = new THREE.Vector3();
  /** 世界场景（近地雾 FogExp2 挂载目标） */
  private scene: THREE.Scene | null = null;
  private fog: THREE.FogExp2 | null = null;

  /** 注入世界场景：用于把己·云雾天气事件渲染为近地雾 */
  setScene(scene: THREE.Scene): void {
    this.scene = scene;
  }
  /** 玩家纬度（度，北纬为正） */
  latitudeDegrees = 30;
  /** 玩家经度（度，东经为正） */
  longitudeDegrees = 0;
  /** 真实太阳高度驱动的白天因子（0..1） */
  daylightFactor = 1;
  /** 黎曼地球复变函数夜因子（× 真实天文），0..1 */
  nightFactor = 0;
  /** 太阳高度角（弧度） */
  sunAltitude = 0.9;
  /** 全部天体（含地球，地球不渲染天空球） */
  readonly bodies: BodyVisual[] = [];

  /** 黎曼季节强度 Q(z,θ)（接入渲染） */
  seasonStrength = 0;

  private earthTimeFunction: ((timeHours: number) => Complex) | null = null;
  private lastLatitudeDegrees = Number.NaN;
  private lastLongitudeDegrees = Number.NaN;

  /** 月球周期因子与主轮（信号图 = 唯一真相：由 moon.orbit 分量链重建，可编辑） */
  private moonSiderealPeriodNanoseconds = MOON_SIDEREAL_PERIOD_NANOS;
  private moonMeanLongitudeNanoseconds = MOON_MEAN_LONGITUDE_NANOS;
  private moonSpeedFactors: OrbitalSpeedFactor[] = MOON_SPEED_FACTORS.map((factor) => ({ ...factor }));

  private sky: Sky;
  private moonMaterial: THREE.ShaderMaterial;
  private sunDisc: THREE.Mesh;
  private moonDisc: THREE.Mesh;
  private starPoints: THREE.Points;
  private starMaterial: THREE.ShaderMaterial;
  private starTimeSeconds = 0;
  private starGroup = new THREE.Group();
  private cloudGroup = new THREE.Group();
  private cloudMaterial!: THREE.SpriteMaterial;
  private cloudAngle = 0;
  private stratusGroup = new THREE.Group();
  private stratusMaterial!: THREE.SpriteMaterial;
  private previousSunAltitude = Number.NaN;
  private sunAltitudeRate = 0;
  private skyColor: Color | null = null;
  private tintColor = new THREE.Color(1, 1, 1);
  private skyZenithColor = new THREE.Color();
  private skyHorizonColor = new THREE.Color();
  private transitSprites = new Map<string, THREE.Sprite>();

  private northPole = new THREE.Vector3(0, Math.cos(EARTH_AXIAL_TILT), Math.sin(EARTH_AXIAL_TILT));
  private equatorialX = new THREE.Vector3(1, 0, 0);
  private equatorialY = new THREE.Vector3(0, -Math.sin(EARTH_AXIAL_TILT), Math.cos(EARTH_AXIAL_TILT));
  private meridianVector = new THREE.Vector3();
  private zenithVector = new THREE.Vector3();
  private eastVector = new THREE.Vector3();
  private northHorizonVector = new THREE.Vector3();
  private horizonQuaternion = new THREE.Quaternion();
  private horizonBasis = new THREE.Matrix4();

  private earthPosition = new THREE.Vector3();
  private spaceDirection = new THREE.Vector3();
  private localDirection = new THREE.Vector3();
  private antiSunDirection = new THREE.Vector3();

  constructor() {
    this.sky = new Sky();
    this.group.add(this.sky.mesh);

    this.sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(SUN_DISC_RADIUS, 16, 12),
      new THREE.MeshBasicMaterial({ color: '#fff7d6' }),
    );
    const sunspotMaterial = new THREE.MeshBasicMaterial({ color: '#e8c98a' });
    const sunspotA = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), sunspotMaterial);
    sunspotA.position.set(SUN_DISC_RADIUS * 0.82, 1.1, 0);
    const sunspotB = new THREE.Mesh(new THREE.SphereGeometry(0.6, 8, 6), sunspotMaterial);
    sunspotB.position.set(-SUN_DISC_RADIUS * 0.7, -0.8, SUN_DISC_RADIUS * 0.55);
    this.sunDisc.add(sunspotA, sunspotB);
    this.group.add(this.sunDisc);

    this.moonMaterial = createMoonMaterial({ sunDirection: this.sunDirection });
    this.moonDisc = new THREE.Mesh(new THREE.SphereGeometry(MOON_DISC_RADIUS, 16, 12), this.moonMaterial);
    this.group.add(this.moonDisc);

    for (const definition of BODY_DEFINITIONS) {
      const rotationFrequency =
        (definition.rotationRetrograde ? -1 : 1) *
        (Number(NANOS_PER_DAY) / Number(definition.rotationPeriodNanoseconds));
      // 轨道周转圆 = 主层 + 每个速度因子的两个边带（e^{iλ} 的一阶展开）：
      // 主层 {n, a, λ₀}；因子 A·sin(ωt+φ) → 边带 {n+ω, a·A/2, λ₀+φ} 与 {n−ω, −a·A/2, λ₀−φ}
      const orbitalWaveform = this.buildOrbitalWaveform(definition);
      const rotationWaveform = new Waveform([new Epicycle(rotationFrequency, 1, 0)]);
      const axisSpace = new THREE.Vector3(
        0,
        Math.cos(definition.axialTiltDegrees * DEGREES_TO_RADIANS),
        Math.sin(definition.axialTiltDegrees * DEGREES_TO_RADIANS),
      );
      const meanLongitudeNanoseconds = BigInt(
        Math.round((Number(definition.orbitalPeriodNanoseconds) * definition.meanLongitudeRadians) / TWO_PI),
      );
      const visual: BodyVisual = {
        definition,
        orbitalWaveform,
        rotationWaveform,
        axisSpace,
        meanLongitudeNanoseconds,
      };
      if (definition.id !== 'earth') {
        const material = createIlluminatedMaterial({
          lightPosition: this.sunDirection,
          surfaceColor: definition.color,
        });
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(definition.sphereRadius, 24, 18), material);
        const marker = new THREE.Mesh(
          new THREE.SphereGeometry(Math.max(0.4, definition.sphereRadius * 0.4), 8, 6),
          new THREE.MeshBasicMaterial({ color: '#22262e' }),
        );
        marker.position.set(definition.sphereRadius * 0.85, 0, 0);
        mesh.add(marker);
        if (definition.ring) {
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(definition.sphereRadius * 1.4, definition.sphereRadius * 2.1, 48),
            new THREE.MeshBasicMaterial({
              color: '#d8c69a',
              side: THREE.DoubleSide,
              transparent: true,
              opacity: 0.65,
              depthWrite: false,
            }),
          );
          ring.rotation.x = -Math.PI / 2.4;
          mesh.add(ring);
        }
        visual.mesh = mesh;
        visual.material = material;
        this.group.add(mesh);
      }
      this.bodies.push(visual);
    }

    const transitMaterial =
      typeof document === 'undefined'
        ? null
        : new THREE.SpriteMaterial({
            map: this.buildTransitTexture(),
            transparent: true,
            depthWrite: false,
            opacity: 0.95,
          });
    if (transitMaterial) {
      for (const id of ['mercury', 'venus', 'moon']) {
        const sprite = new THREE.Sprite(transitMaterial);
        sprite.visible = false;
        sprite.renderOrder = 5;
        this.transitSprites.set(id, sprite);
        this.group.add(sprite);
      }
    }

    const starPositions: number[] = [];
    const starPhases: number[] = [];
    let seed = 42;
    for (let index = 0; index < STAR_COUNT; index++) {
      seed = (seed * 16807) % 2147483647;
      const rightAscension = (seed / 2147483647) * Math.PI * 2;
      seed = (seed * 16807) % 2147483647;
      const declination = Math.asin((seed / 2147483647) * 2 - 1);
      const cosineDeclination = Math.cos(declination);
      const direction = new THREE.Vector3()
        .copy(this.equatorialX)
        .multiplyScalar(cosineDeclination * Math.cos(rightAscension))
        .addScaledVector(this.equatorialY, cosineDeclination * Math.sin(rightAscension))
        .addScaledVector(this.northPole, Math.sin(declination));
      starPositions.push(direction.x * STAR_DISTANCE, direction.y * STAR_DISTANCE, direction.z * STAR_DISTANCE);
      seed = (seed * 16807) % 2147483647;
      starPhases.push((seed / 2147483647) * Math.PI * 2);
    }
    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
    starGeometry.setAttribute('aPhase', new THREE.Float32BufferAttribute(starPhases, 1));
    this.starMaterial = createSparkleMaterial({ color: '#dfeaff', baseSize: 2.2 });
    this.starPoints = new THREE.Points(starGeometry, this.starMaterial);
    this.starGroup.add(this.starPoints);
    this.group.add(this.starGroup);

    this.buildClouds();
    this.buildStratusClouds();
  }

  update(
    deltaTime: number,
    timestamp: Timestamp,
    graph: SignalGraph,
    cloudAmount = 1,
    rainAmount = 0,
    thunderAmount = 0,
    stormLevel = 0,
    atmosphere: AsterAtmosphereInputs = {},
  ): void {
    // 图 = 唯一真相：每帧从信号图的天体分量链重建周期因子（罗盘编辑即刻改变天空）
    this.readCelestialWaveforms(graph);
    const elapsedNanoseconds = timestamp.totalNanoseconds();
    const timeDays = Number(elapsedNanoseconds) / Number(NANOS_PER_DAY);
    this.updateHorizon(elapsedNanoseconds);

    // 太阳：地球—太阳方向（空间）
    const earthBody = this.bodies.find((body) => body.definition.id === 'earth');
    if (!earthBody) return;
    this.earthPosition.copy(this.orbitPosition(earthBody, elapsedNanoseconds));
    this.spaceDirection.copy(this.earthPosition).multiplyScalar(-1).normalize();
    this.localDirection.copy(this.toLocalDirection(this.spaceDirection));
    this.sunDirection.copy(this.localDirection);
    this.sunAltitude = Math.asin(Math.min(1, Math.max(-1, this.sunDirection.y)));
    const elevationRaw = Math.min(1, Math.max(0, (this.sunAltitude + 0.08) / 0.2));
    this.daylightFactor = elevationRaw * elevationRaw * (3 - 2 * elevationRaw);
    // 太阳高度变化率 → 黎明（升日）/黄昏（落日）分色基准
    if (Number.isFinite(this.previousSunAltitude)) {
      this.sunAltitudeRate = deltaTime > 0 ? (this.sunAltitude - this.previousSunAltitude) / deltaTime : 0;
    }
    this.previousSunAltitude = this.sunAltitude;

    // 月亮：地心方向 = 绕地周转圆（含 5.145° 轨道倾角，空间三维）
    this.spaceDirection.copy(this.moonOffset3D(elapsedNanoseconds)).normalize();
    this.moonDirection.copy(this.toLocalDirection(this.spaceDirection));

    // 日食黑暗度：月面与日面重叠程度（真实几何）→ 日全食时天空转暗、星空透出
    const sunAngularRadius = Math.atan2(SUN_DISC_RADIUS, SUN_SKY_DISTANCE);
    const moonAngularRadius = Math.atan2(MOON_DISC_RADIUS, MOON_SKY_DISTANCE);
    const sunMoonSeparation = this.moonDirection.angleTo(this.sunDirection);
    const eclipseCoverage = (sunAngularRadius + moonAngularRadius - sunMoonSeparation) / (2 * moonAngularRadius);
    const eclipseDarkness = Math.min(1, Math.max(0, eclipseCoverage));
    const effectiveDaylight = this.daylightFactor * (1 - 0.96 * eclipseDarkness);

    // 黎曼地球复变函数：经纬度复数 → 复变函数（纬度压缩 + 经度时差），
    // 夜因子 = 黎曼模型 × 真实天文（季节与极昼极夜由天文衔接，无分支）
    if (
      !this.earthTimeFunction ||
      this.latitudeDegrees !== this.lastLatitudeDegrees ||
      this.longitudeDegrees !== this.lastLongitudeDegrees
    ) {
      this.earthTimeFunction = createEarthTimeFunction(
        new Complex(this.longitudeDegrees, this.latitudeDegrees * DEGREES_TO_RADIANS),
      );
      this.lastLatitudeDegrees = this.latitudeDegrees;
      this.lastLongitudeDegrees = this.longitudeDegrees;
    }
    const utHours = Number(timestamp.nano) / Number(NANOS_PER_HOUR);
    const compressedTime = this.earthTimeFunction(utHours);
    this.nightFactor = riemannNightFactor(compressedTime) * (1 - this.daylightFactor);

    this.sunDisc.position.copy(this.sunDirection).multiplyScalar(SUN_SKY_DISTANCE);
    this.moonDisc.position.copy(this.moonDirection).multiplyScalar(MOON_SKY_DISTANCE);
    // 地平线以下不可见（轨道连续：落下后按真实时间运行，再从他处升起）
    this.sunDisc.visible = this.sunDirection.y > -0.02;
    this.moonDisc.visible = this.moonDirection.y > -0.02;
    (this.moonMaterial.uniforms.uSunDirection.value as THREE.Vector3).copy(this.sunDirection);

    // 太阳自转（黑子可见；纳秒精确相位）
    this.rotateAroundLocalAxis(
      this.sunDisc,
      new THREE.Vector3(0, 1, 0),
      this.phaseAngle(SUN_ROTATION_PERIOD_NANOS, 0n, elapsedNanoseconds),
    );
    // 月球自转（潮汐锁定，周期=轨道周期）
    this.rotateAroundLocalAxis(
      this.moonDisc,
      new THREE.Vector3(0, 1, 0),
      this.phaseAngle(MOON_ORBITAL_PERIOD_NANOS, 0n, elapsedNanoseconds),
    );

    // 行星：天空方向 + 自转 + 光照（真实相位/阴影；含轨道倾角）
    for (const body of this.bodies) {
      if (body.definition.id === 'earth' || !body.mesh || !body.material) continue;
      this.spaceDirection.copy(this.orbitPosition(body, elapsedNanoseconds)).sub(this.earthPosition).normalize();
      this.localDirection.copy(this.toLocalDirection(this.spaceDirection));
      body.mesh.position.copy(this.localDirection).multiplyScalar(PLANET_SKY_DISTANCE);
      body.mesh.visible = this.localDirection.y > -0.02;
      (body.material.uniforms.uLightPosition.value as THREE.Vector3).copy(this.sunDirection).multiplyScalar(SUN_SKY_DISTANCE + 80);
      this.rotateAroundLocalAxis(body.mesh, body.axisSpace, this.rotationPhase(body, elapsedNanoseconds));
    }

    // 凌日/日食：水星/金星/月球经过日面
    this.updateTransit('mercury', sunAngularRadius);
    this.updateTransit('venus', sunAngularRadius);
    this.updateTransit('moon', sunAngularRadius);

    // 月食：月球进入地球本影方向 → 血月
    this.antiSunDirection.copy(this.sunDirection).multiplyScalar(-1);
    const lunarEclipse = this.moonDirection.angleTo(this.antiSunDirection) < LUNAR_ECLIPSE_ANGLE;
    (this.moonMaterial.uniforms.uEclipse.value as number) = lunarEclipse ? 0.9 : 0;

    // 黎曼季节强度：Q(z,θ)（太阳黄经 θ，春分 0°）
    const thetaRadians = (this.asterSunLongitude(timestamp) * Math.PI) / 180;
    this.seasonStrength = riemannSeasonStrength(
      new Complex(this.longitudeDegrees, this.latitudeDegrees * DEGREES_TO_RADIANS),
      thetaRadians,
    );

    // 天空 = 周转圆滤波器：sky.palette 三通道（Color 类）滤波太阳光
    if (!this.skyColor) {
      this.skyColor = graph.buildColor('sky.palette.r', 'sky.palette.g', 'sky.palette.b');
    }
    const palette = this.skyColor.evaluate(timeDays);
    this.tintColor.setRGB(
      0.72 + 0.55 * palette.red,
      0.72 + 0.55 * palette.green,
      0.72 + 0.55 * palette.blue,
    );
    // 大气视觉输入（world 汇聚：天气输出 + 信号图通道，图 = 唯一真相）
    const dewAmount = Math.min(1, Math.max(0, atmosphere.dewAmount ?? 0));
    const lampGlow = Math.min(1, Math.max(0, atmosphere.lampGlow ?? 0));
    const twilightChannel = Math.min(1, Math.max(0, atmosphere.twilightChannel ?? 1));
    const rainbowChannel = Math.min(1, Math.max(0, atmosphere.rainbowChannel ?? 1));
    const overcastChannel = Math.min(1, Math.max(0, atmosphere.overcastChannel ?? 1));
    const flashStrength = Math.min(1, Math.max(0, atmosphere.flashStrength ?? 0));

    // 黎明/黄昏：民用暮光（太阳 0°~−6°）与航海暮光（−6°~−12°）余弦窗（纯几何，与评分无关）
    const sunAltitudeDegrees = this.sunAltitude * (180 / Math.PI);
    const civilTwilight = this.twilightWindow(sunAltitudeDegrees, -6, 0);
    const nauticalTwilight = this.twilightWindow(sunAltitudeDegrees, -12, -6);
    const dawnGate = this.smoothUnitStep(0, 1e-5, this.sunAltitudeRate);
    const duskGate = this.smoothUnitStep(0, 1e-5, -this.sunAltitudeRate);
    const dawnAmount = civilTwilight * dawnGate * twilightChannel * (0.35 + 0.65 * dewAmount);
    const duskAmount = civilTwilight * duskGate * twilightChannel * (0.35 + 0.65 * lampGlow);

    // 阴天（己·云 × sky.overcast 通道）
    const overcastAmount = Math.min(1, cloudAmount) * overcastChannel;

    // 彩虹（癸·雨 × 白昼 × 太阳高度门 0°~42° × sky.rainbow × 云遮蔽）
    const rainbowGate = sunAltitudeDegrees > 0 ? Math.min(1, Math.max(0, 1 - sunAltitudeDegrees / 42)) : 0;
    const rainbowStrength =
      Math.min(1, rainAmount)
      * effectiveDaylight
      * rainbowGate
      * rainbowChannel
      * (1 - 0.6 * Math.min(1, cloudAmount));

    const warmth =
      Math.max(0, 1 - Math.abs(this.sunDirection.y) * 2.6) * effectiveDaylight * (0.6 + 0.4 * this.seasonStrength) * (1 - 0.5 * overcastAmount);
    // 雷暴强度（weather 输出）：雨量（癸）× 雷（甲）× 事件等级（0..3）→ 天空转暗
    const stormStrength = rainAmount * (0.3 + 0.7 * thunderAmount) * (0.45 + 0.55 * (stormLevel / 3));
    const brightness = (0.55 + 0.45 * effectiveDaylight) * (1 - 0.18 * stormStrength) * (1 - 0.3 * overcastAmount * effectiveDaylight) * (1 + 1.3 * flashStrength);
    this.skyZenithColor
      .lerpColors(NIGHT_PALETTE.zenith, DAY_PALETTE.zenith, effectiveDaylight)
      .multiply(this.tintColor)
      .multiplyScalar(brightness)
      .lerp(TWILIGHT_PALETTE.nauticalZenith, 0.55 * nauticalTwilight)
      .lerp(OVERCAST_PALETTE.zenith, 0.65 * overcastAmount);
    this.skyHorizonColor
      .lerpColors(NIGHT_PALETTE.horizon, DAY_PALETTE.horizon, effectiveDaylight)
      .multiply(this.tintColor)
      .multiplyScalar(brightness)
      .lerp(OVERCAST_PALETTE.horizon, 0.55 * overcastAmount);

    // 近地雾（己·云雾天气事件 → FogExp2）：颜色取天顶/地平混合，密度随雾量；
    // 雾量过低时移除场景雾
    const fogAmount = Math.min(1, Math.max(0, atmosphere.fogAmount ?? 0));
    if (this.scene) {
      if (fogAmount > 0.02) {
        if (!this.fog) {
          this.fog = new THREE.FogExp2(0xcfe0f0, 0);
          this.scene.fog = this.fog;
        }
        this.fog.color.copy(this.skyHorizonColor).lerp(this.skyZenithColor, 0.35);
        this.fog.density = 0.012 + 0.06 * fogAmount;
      } else if (this.scene.fog) {
        this.scene.fog = null;
        this.fog = null;
      }
    }

    this.sky.update({
      zenithColor: this.skyZenithColor,
      horizonColor: this.skyHorizonColor,
      horizonWarmth: warmth,
      sunDirection: this.sunDirection,
      dawnColor: TWILIGHT_PALETTE.dawn,
      duskColor: TWILIGHT_PALETTE.dusk,
      nauticalTwilight,
      dawnAmount,
      duskAmount,
      rainbowStrength,
    });

    // 星空随地球自转（天球刚性旋转）；仅在夜晚（太阳在地平线下）或日食时浮现，
    // 暮光期间淡出（民用暮光只见最亮星，航海暮光群星初现）；相位闪烁（星星眨眼）
    this.starGroup.quaternion.copy(this.horizonQuaternion);
    const starGateRaw = (0.25 - effectiveDaylight) / 0.2;
    const starGate = Math.min(1, Math.max(0, starGateRaw));
    this.starTimeSeconds += deltaTime;
    (this.starMaterial.uniforms.uOpacity.value as number) =
      starGate * 0.95 * (1 - 0.9 * civilTwilight) * (1 - 0.2 * nauticalTwilight);
    (this.starMaterial.uniforms.uTime.value as number) = this.starTimeSeconds;

    // 云朵随风漂移，夜间/雨天/物候淡出（云量 = 己·云雾天气输出）；
    // 阴天云体变灰（己·云 × sky.overcast），雷暴进一步压成深板岩色
    const windStrength = graph.evaluateScalar('wind.strength', timeDays);
    this.cloudAngle += deltaTime * (0.004 + 0.022 * windStrength);
    if (this.cloudMaterial) {
      this.cloudGroup.rotation.y = this.cloudAngle;
      this.cloudMaterial.color
        .set(CLOUD_PALETTE.base)
        .lerp(CLOUD_PALETTE.overcast, overcastAmount)
        .lerp(CLOUD_PALETTE.storm, 0.85 * (stormLevel / 3))
        .lerp(CLOUD_PALETTE.flash, 0.75 * flashStrength);
      this.cloudMaterial.opacity =
        (0.22 + 0.78 * effectiveDaylight) *
        (1 - 0.5 * stormStrength) *
        (0.3 + 0.7 * cloudAmount);
    }
    // 低空层云（阴天压顶感）：opacity = 己·云 × sky.overcast，随云层慢转
    if (this.stratusMaterial) {
      this.stratusGroup.rotation.y = this.cloudAngle * 0.55;
      this.stratusMaterial.opacity =
        0.9 * overcastAmount * (0.35 + 0.65 * Math.min(1, cloudAmount)) * (0.3 + 0.7 * effectiveDaylight);
    }
  }

  /** 太阳地心视黄经（弧度，春分 0°；真黄经含中心差）——内部便捷 */
  private asterSunLongitude(timestamp: Timestamp): number {
    const earthBody = this.bodies.find((body) => body.definition.id === 'earth');
    if (!earthBody) return 0;
    const longitude = this.orbitalLongitude(earthBody, timestamp.totalNanoseconds()) + Math.PI;
    return ((longitude % TWO_PI) + TWO_PI) % TWO_PI;
  }

  /* ---------------- 天文计算（公开供测试/观测） ---------------- */

  /** 天体日心位置（模型空间，AU×26，含轨道倾角；月球除外） */
  heliocentricPosition(bodyId: string, timestamp: Timestamp): THREE.Vector3 {
    const body = this.bodies.find((item) => item.definition.id === bodyId);
    if (!body) return new THREE.Vector3(0, 0, 0);
    return this.orbitPosition(body, timestamp.totalNanoseconds());
  }

  /** 当前玩家位置的太阳高度角（弧度） */
  sunAltitudeRadians(timestamp: Timestamp): number {
    const elapsedNanoseconds = timestamp.totalNanoseconds();
    this.updateHorizon(elapsedNanoseconds);
    const earthBody = this.bodies.find((body) => body.definition.id === 'earth');
    if (!earthBody) return 0;
    this.spaceDirection.copy(this.orbitPosition(earthBody, elapsedNanoseconds)).multiplyScalar(-1).normalize();
    const direction = this.toLocalDirection(this.spaceDirection);
    return Math.asin(Math.min(1, Math.max(-1, direction.y)));
  }

  /** 天体在玩家天空中的方向（世界坐标，+Y = 天顶）；先 updateHorizon */
  skyDirection(timestamp: Timestamp, bodyId: string): THREE.Vector3 {
    this.updateHorizon(timestamp.totalNanoseconds());
    return this.toLocalDirection(this.geocentricDirection(bodyId, timestamp));
  }

  /**
   * 天体相对地球的空间方向（黄道空间，未转地平）——天体周转圆轨迹 − 地球轨迹，
   * 即把每个天体的分量轨迹投影到地球轨迹上来（太阳 = −地球轨迹，月球 = 绕地分量轨迹）。
   */
  geocentricDirection(bodyId: string, timestamp: Timestamp): THREE.Vector3 {
    const elapsedNanoseconds = timestamp.totalNanoseconds();
    const earthBody = this.bodies.find((body) => body.definition.id === 'earth');
    if (!earthBody) return new THREE.Vector3(0, 0, 1);
    const earthPosition = this.orbitPosition(earthBody, elapsedNanoseconds);
    if (bodyId === 'sun') {
      return earthPosition.clone().multiplyScalar(-1).normalize();
    }
    if (bodyId === 'moon') {
      return this.moonOffset3D(elapsedNanoseconds).normalize();
    }
    const body = this.bodies.find((item) => item.definition.id === bodyId);
    if (!body) return new THREE.Vector3(0, 0, 1);
    return this.orbitPosition(body, elapsedNanoseconds).sub(earthPosition).normalize();
  }

  /** 岁差相位（弧度，J2000 起）：25772 年周期的地球自转轴指向周期因子 */
  precessionRadians(timestamp: Timestamp): number {
    const elapsedNanoseconds = timestamp.totalNanoseconds();
    return (TWO_PI * Number(elapsedNanoseconds % PRECESSION_PERIOD_NANOS)) / Number(PRECESSION_PERIOD_NANOS);
  }

  /** 黄经章动（弧度）：Δψ = −17.2″·sinΩ（Ω = 月球升交点黄经，18.6 年退行） */
  nutationLongitudeRadians(timestamp: Timestamp): number {
    const nodePhase = this.phaseAngle(
      NUTATION_PERIOD_NANOS,
      MOON_NODE_LONGITUDE_NANOS,
      timestamp.totalNanoseconds(),
    );
    return -17.2 * ARCSECONDS_TO_RADIANS * Math.sin(nodePhase);
  }

  /** 把每颗天体的轨道周转圆分量链注入信号图（主层 + 每个速度因子的两个边带） */
  applyCelestialWaveforms(graph: SignalGraph): void {
    for (const body of this.bodies) {
      const componentId = CELESTIAL_COMPONENT_IDS[body.definition.id];
      if (!componentId) continue;
      graph.resetComponent(componentId);
      for (const layer of body.orbitalWaveform.layers) {
        graph.addEpicycle(componentId, layer);
      }
    }
    graph.resetComponent('moon.orbit');
    for (const layer of this.buildMoonWaveform().layers) {
      graph.addEpicycle('moon.orbit', layer);
    }
  }

  /**
   * 图 = 唯一真相：从信号图天体分量链重建周期因子——
   * 主层 = 平黄经轮（频率/相位），其上边带层（频率 > 主频率）各对应一个速度因子
   * （ω = f_layer − f_primary，A = 2·|amp|/a，φ = phase_layer − phase_primary）。
   */
  private readCelestialWaveforms(graph: SignalGraph): void {
    for (const body of this.bodies) {
      const componentId = CELESTIAL_COMPONENT_IDS[body.definition.id];
      if (!componentId) continue;
      const count = graph.componentLayerCount(componentId);
      if (count < 1) continue;
      const primary = graph.componentLayer(componentId, 0);
      if (!primary || primary.frequency <= 0) continue;
      const periodNanoseconds = BigInt(Math.round(Number(NANOS_PER_DAY) / primary.frequency));
      body.definition.orbitalPeriodNanoseconds = periodNanoseconds;
      body.meanLongitudeNanoseconds = nanosecondsFromRadians(periodNanoseconds, primary.phase);
      const factors: OrbitalSpeedFactor[] = [];
      for (let index = 1; index < count; index++) {
        const layer = graph.componentLayer(componentId, index);
        if (!layer || layer.frequency <= primary.frequency) continue; // 下边带/直流为展示层
        const factorFrequency = layer.frequency - primary.frequency;
        if (factorFrequency <= 0) continue;
        const factorPeriodNanoseconds = BigInt(Math.round(Number(NANOS_PER_DAY) / factorFrequency));
        factors.push({
          periodNanoseconds: factorPeriodNanoseconds,
          amplitudeRadians: (2 * Math.abs(layer.amplitude)) / Math.max(1e-9, primary.amplitude),
          phaseNanoseconds: nanosecondsFromRadians(factorPeriodNanoseconds, layer.phase - primary.phase),
        });
      }
      body.definition.speedFactors = factors;
    }
    const moonCount = graph.componentLayerCount('moon.orbit');
    if (moonCount >= 1) {
      const primary = graph.componentLayer('moon.orbit', 0);
      if (primary && primary.frequency > 0) {
        this.moonSiderealPeriodNanoseconds = BigInt(Math.round(Number(NANOS_PER_DAY) / primary.frequency));
        this.moonMeanLongitudeNanoseconds = nanosecondsFromRadians(
          this.moonSiderealPeriodNanoseconds,
          primary.phase,
        );
        const factors: OrbitalSpeedFactor[] = [];
        for (let index = 1; index < moonCount; index++) {
          const layer = graph.componentLayer('moon.orbit', index);
          if (!layer || layer.frequency <= primary.frequency) continue;
          const factorFrequency = layer.frequency - primary.frequency;
          if (factorFrequency <= 0) continue;
          const factorPeriodNanoseconds = BigInt(Math.round(Number(NANOS_PER_DAY) / factorFrequency));
          factors.push({
            periodNanoseconds: factorPeriodNanoseconds,
            amplitudeRadians: (2 * Math.abs(layer.amplitude)) / Math.max(1e-9, primary.amplitude),
            phaseNanoseconds: nanosecondsFromRadians(factorPeriodNanoseconds, layer.phase - primary.phase),
          });
        }
        this.moonSpeedFactors = factors;
      }
    }
  }

  /** 月球轨道周转圆分量链：主层（恒星月）+ 每个速度因子的两个边带 */
  private buildMoonWaveform(): Waveform {
    const waveform = new Waveform();
    const primaryFrequency = Number(NANOS_PER_DAY) / Number(this.moonSiderealPeriodNanoseconds);
    const primaryPhase =
      (TWO_PI * Number(this.moonMeanLongitudeNanoseconds)) / Number(this.moonSiderealPeriodNanoseconds);
    waveform.addEpicycle(new Epicycle(primaryFrequency, MOON_DISTANCE_SCENE, primaryPhase));
    for (const factor of this.moonSpeedFactors) {
      const factorFrequency = Number(NANOS_PER_DAY) / Number(factor.periodNanoseconds);
      const factorPhase = (TWO_PI * Number(factor.phaseNanoseconds)) / Number(factor.periodNanoseconds);
      waveform.addEpicycle(
        new Epicycle(
          primaryFrequency + factorFrequency,
          (MOON_DISTANCE_SCENE * factor.amplitudeRadians) / 2,
          primaryPhase + factorPhase,
        ),
      );
      waveform.addEpicycle(
        new Epicycle(
          primaryFrequency - factorFrequency,
          (-MOON_DISTANCE_SCENE * factor.amplitudeRadians) / 2,
          primaryPhase - factorPhase,
        ),
      );
    }
    return waveform;
  }

  /** 轨道周转圆分量链：主层 + 每个速度因子的两个边带（e^{iλ} 一阶展开），供罗盘与信号图 */
  private buildOrbitalWaveform(definition: BodyDefinition): Waveform {
    const waveform = new Waveform();
    const primaryFrequency = Number(NANOS_PER_DAY) / Number(definition.orbitalPeriodNanoseconds);
    waveform.addEpicycle(new Epicycle(primaryFrequency, definition.semiMajorAxisAU, definition.meanLongitudeRadians));
    for (const factor of definition.speedFactors) {
      const factorFrequency = Number(NANOS_PER_DAY) / Number(factor.periodNanoseconds);
      const factorPhase = (TWO_PI * Number(factor.phaseNanoseconds)) / Number(factor.periodNanoseconds);
      waveform.addEpicycle(
        new Epicycle(
          primaryFrequency + factorFrequency,
          (definition.semiMajorAxisAU * factor.amplitudeRadians) / 2,
          definition.meanLongitudeRadians + factorPhase,
        ),
      );
      waveform.addEpicycle(
        new Epicycle(
          primaryFrequency - factorFrequency,
          (-definition.semiMajorAxisAU * factor.amplitudeRadians) / 2,
          definition.meanLongitudeRadians - factorPhase,
        ),
      );
    }
    return waveform;
  }

  /** 太阳地心视黄经（度，0..360；真黄经含中心差——定气法；春分 0°、夏至 90°…，节气基准） */
  sunEclipticLongitude(timestamp: Timestamp): number {
    const earthBody = this.bodies.find((body) => body.definition.id === 'earth');
    if (!earthBody) return 0;
    const longitude = (this.orbitalLongitude(earthBody, timestamp.totalNanoseconds()) + Math.PI) * (180 / Math.PI);
    return ((longitude % 360) + 360) % 360;
  }

  /** 月球相对太阳的伸角（弧度，[0,2π)；0 = 朔/新月，π = 望/满月） */
  moonElongationRadians(timestamp: Timestamp): number {
    const elapsedNanoseconds = timestamp.totalNanoseconds();
    const moonAngle = this.phaseAngle(MOON_ORBITAL_PERIOD_NANOS, MOON_MEAN_LONGITUDE_NANOS, elapsedNanoseconds);
    const earthBody = this.bodies.find((body) => body.definition.id === 'earth');
    if (!earthBody) return moonAngle;
    const sunHeliocentricAngle = this.phaseAngle(
      earthBody.definition.orbitalPeriodNanoseconds,
      earthBody.meanLongitudeNanoseconds,
      elapsedNanoseconds,
    );
    // 伸角 = 月黄经 − 太阳地心黄经（= 日心黄经 + π）
    const elongation = moonAngle - (sunHeliocentricAngle + Math.PI);
    return ((elongation % TWO_PI) + TWO_PI) % TWO_PI;
  }

  /* ---------------- 内部：纳秒相位与轨道 ---------------- */

  /** 纳秒精确相位角：(elapsed + offset) mod period → [0, 2π) */
  private phaseAngle(periodNanoseconds: bigint, offsetNanoseconds: bigint, elapsedNanoseconds: bigint): number {
    const remainder = (elapsedNanoseconds + offsetNanoseconds) % periodNanoseconds;
    return (TWO_PI * Number(remainder)) / Number(periodNanoseconds);
  }

  /** 自转相位（逆行取负） */
  private rotationPhase(body: BodyVisual, elapsedNanoseconds: bigint): number {
    const phase = this.phaseAngle(body.definition.rotationPeriodNanoseconds, 0n, elapsedNanoseconds);
    return body.definition.rotationRetrograde ? -phase : phase;
  }

  /**
   * 轨道位置（三维）：真黄经 λ(t) = 平黄经 + Σ Aᵢ·sin(ωᵢ·t + φᵢ)（每个分量都是公转速度的周期因子，
   * 中心差/大不等式等逐项求和），日心距 r = a(1 − e·cosM)（开普勒等面积：速度因子加速处距离收缩），
   * 再按升交点黄经与倾角旋转到空间（XZ = 黄道面，+Y = 北）。
   */
  private orbitPosition(body: BodyVisual, elapsedNanoseconds: bigint): THREE.Vector3 {
    const longitude = this.orbitalLongitude(body, elapsedNanoseconds);
    const radius = this.orbitalRadius(body, elapsedNanoseconds);
    const orbitVector = new THREE.Vector3(Math.cos(longitude) * radius, Math.sin(longitude) * radius, 0);
    return this.rotateOrbitVector(
      orbitVector,
      body.definition.inclinationDegrees * DEGREES_TO_RADIANS,
      body.definition.ascendingNodeLongitude * DEGREES_TO_RADIANS,
    );
  }

  /** 天体真黄经（弧度）：平黄经 + Σ Aᵢ·sin(ωᵢ·t + φᵢ)——每个分量都是公转速度的周期因子 */
  private orbitalLongitude(body: BodyVisual, elapsedNanoseconds: bigint): number {
    const definition = body.definition;
    const meanLongitude = this.phaseAngle(
      definition.orbitalPeriodNanoseconds,
      body.meanLongitudeNanoseconds,
      elapsedNanoseconds,
    );
    let longitude = meanLongitude;
    for (const factor of definition.speedFactors) {
      const factorPhase = this.phaseAngle(factor.periodNanoseconds, factor.phaseNanoseconds, elapsedNanoseconds);
      longitude += factor.amplitudeRadians * Math.sin(factorPhase);
    }
    return ((longitude % TWO_PI) + TWO_PI) % TWO_PI;
  }

  /** 天体日心距（场景单位）：r = a(1 − e·cosM) */
  private orbitalRadius(body: BodyVisual, elapsedNanoseconds: bigint): number {
    const definition = body.definition;
    const meanAnomaly = this.phaseAngle(
      definition.orbitalPeriodNanoseconds,
      body.meanLongitudeNanoseconds,
      elapsedNanoseconds,
    );
    return definition.semiMajorAxisAU * AU_SCALE * (1 - definition.eccentricity * Math.cos(meanAnomaly));
  }

  /** 天体公转角速度（弧度/天）：n + Σ Aᵢ·ωᵢ·cos(ωᵢ·t + φᵢ)——速度因子逐项贡献 */
  orbitalAngularSpeed(bodyId: string, timestamp: Timestamp): number {
    const body = this.bodies.find((item) => item.definition.id === bodyId);
    if (!body) return 0;
    const elapsedNanoseconds = timestamp.totalNanoseconds();
    const definition = body.definition;
    const meanMotion = (TWO_PI / Number(definition.orbitalPeriodNanoseconds)) * Number(NANOS_PER_DAY);
    let speed = meanMotion;
    for (const factor of definition.speedFactors) {
      const factorPhase = this.phaseAngle(factor.periodNanoseconds, factor.phaseNanoseconds, elapsedNanoseconds);
      const factorSpeed = (TWO_PI / Number(factor.periodNanoseconds)) * Number(NANOS_PER_DAY);
      speed += factor.amplitudeRadians * factorSpeed * Math.cos(factorPhase);
    }
    return speed;
  }

  /** 月真黄经（弧度）：平黄经 + 中心差/出差/二均差/周年差/视差（速度因子逐项求和） */
  moonEclipticLongitude(timestamp: Timestamp): number {
    const elapsedNanoseconds = timestamp.totalNanoseconds();
    const meanLongitude = this.phaseAngle(
      this.moonSiderealPeriodNanoseconds,
      this.moonMeanLongitudeNanoseconds,
      elapsedNanoseconds,
    );
    let longitude = meanLongitude;
    for (const factor of this.moonSpeedFactors) {
      const factorPhase = this.phaseAngle(factor.periodNanoseconds, factor.phaseNanoseconds, elapsedNanoseconds);
      longitude += factor.amplitudeRadians * Math.sin(factorPhase);
    }
    return ((longitude % TWO_PI) + TWO_PI) % TWO_PI;
  }

  /** 月黄纬（弧度）：β = 5.145°·sinF（F = 平黄经 − 交点黄经，交点退行内含于交点月） */
  moonEclipticLatitude(timestamp: Timestamp): number {
    const elapsedNanoseconds = timestamp.totalNanoseconds();
    const argumentOfLatitude = this.phaseAngle(
      MOON_DRACONIC_PERIOD_NANOS,
      MOON_ARGUMENT_OF_LATITUDE_NANOS,
      elapsedNanoseconds,
    );
    return MOON_INCLINATION_DEGREES * DEGREES_TO_RADIANS * Math.sin(argumentOfLatitude);
  }

  /** 月球绕地偏移（三维）：真黄经 + 黄纬 + 距离 r = 4·(1 − 0.0549·cosM′)，升交点随时间退行 */
  private moonOffset3D(elapsedNanoseconds: bigint): THREE.Vector3 {
    const meanAnomaly = this.phaseAngle(MOON_ANOMALISTIC_PERIOD_NANOS, MOON_MEAN_ANOMALY_NANOS, elapsedNanoseconds);
    const distance = MOON_DISTANCE_SCENE * (1 - 0.0549 * Math.cos(meanAnomaly));
    const timestamp = createTimestampFromNanoseconds(elapsedNanoseconds);
    const latitude = this.moonEclipticLatitude(timestamp);
    const longitude = this.moonEclipticLongitude(timestamp);
    const cosineLatitude = Math.cos(latitude);
    const node = MOON_ASCENDING_NODE_LONGITUDE * DEGREES_TO_RADIANS
      - (TWO_PI * Number(elapsedNanoseconds % NUTATION_PERIOD_NANOS)) / Number(NUTATION_PERIOD_NANOS);
    const orbitVector = new THREE.Vector3(
      Math.cos(longitude) * cosineLatitude * distance,
      Math.sin(longitude) * cosineLatitude * distance,
      Math.sin(latitude) * distance,
    );
    return this.rotateOrbitVector(orbitVector, MOON_INCLINATION_DEGREES * DEGREES_TO_RADIANS, node);
  }

  /** 轨道坐标 → 空间：面内 (x, y) 按升交点黄经与倾角旋转；法向分量 z 沿轨道面法向 */
  private rotateOrbitVector(
    orbitVector: THREE.Vector3,
    inclination: number,
    node: number,
  ): THREE.Vector3 {
    const cosineInclination = Math.cos(inclination);
    const sineInclination = Math.sin(inclination);
    const cosineNode = Math.cos(node);
    const sineNode = Math.sin(node);
    return new THREE.Vector3(
      orbitVector.x * cosineNode - orbitVector.y * sineNode * cosineInclination + orbitVector.z * sineNode * sineInclination,
      orbitVector.y * sineInclination + orbitVector.z * cosineInclination,
      orbitVector.x * sineNode + orbitVector.y * cosineNode * cosineInclination - orbitVector.z * cosineNode * sineInclination,
    );
  }

  /* ---------------- 内部：地平坐标与视觉 ---------------- */

  private updateHorizon(elapsedNanoseconds: bigint): void {
    const latitude = this.latitudeDegrees * DEGREES_TO_RADIANS;
    const longitude = this.longitudeDegrees * DEGREES_TO_RADIANS;
    const timestamp = createTimestampFromNanoseconds(elapsedNanoseconds);
    // 章动（月球交点退行 18.6 年）：黄经章动 Δψ = −17.2″·sinΩ、交角章动 Δε = 9.2″·cosΩ
    const nodePhase = this.phaseAngle(NUTATION_PERIOD_NANOS, MOON_NODE_LONGITUDE_NANOS, elapsedNanoseconds);
    const nutationLongitude = -17.2 * ARCSECONDS_TO_RADIANS * Math.sin(nodePhase);
    const nutationObliquity = 9.2 * ARCSECONDS_TO_RADIANS * Math.cos(nodePhase);
    // 岁差（25772 年）：春分点沿黄道西退，赤道框架绕黄极旋转
    const precession = this.precessionRadians(timestamp);
    const cosinePrecession = Math.cos(precession);
    const sinePrecession = Math.sin(precession);
    const obliquity = EARTH_AXIAL_TILT + nutationObliquity;
    const cosineObliquity = Math.cos(obliquity);
    const sineObliquity = Math.sin(obliquity);
    this.equatorialX.set(cosinePrecession, -sinePrecession * sineObliquity, sinePrecession * cosineObliquity);
    this.equatorialY.set(-sinePrecession, -cosinePrecession * sineObliquity, cosinePrecession * cosineObliquity);
    this.northPole.set(0, cosineObliquity, sineObliquity);
    const siderealTime =
      this.phaseAngle(EARTH_ROTATION_PERIOD_NANOS, GMST_OFFSET_NANOS, elapsedNanoseconds) + longitude + nutationLongitude;
    this.meridianVector
      .copy(this.equatorialX)
      .multiplyScalar(Math.cos(siderealTime))
      .addScaledVector(this.equatorialY, Math.sin(siderealTime));
    this.zenithVector
      .copy(this.meridianVector)
      .multiplyScalar(Math.cos(latitude))
      .addScaledVector(this.northPole, Math.sin(latitude));
    this.eastVector.crossVectors(this.northPole, this.zenithVector).normalize();
    this.northHorizonVector.crossVectors(this.zenithVector, this.eastVector);
    // 世界坐标 = 地平坐标（东/天顶/北）：星空群变换取转置（空间 → 地平）
    this.horizonBasis.makeBasis(this.eastVector, this.zenithVector, this.northHorizonVector);
    this.horizonBasis.transpose();
    this.horizonQuaternion.setFromRotationMatrix(this.horizonBasis);
  }

  /** 空间方向 → 玩家天空方向（世界坐标：+X=东、+Y=天顶、+Z=北）；须先 updateHorizon */
  private toLocalDirection(spaceDirection: THREE.Vector3): THREE.Vector3 {
    const latitude = this.latitudeDegrees * DEGREES_TO_RADIANS;
    const unit = spaceDirection.clone().normalize();
    const declination = Math.asin(Math.min(1, Math.max(-1, unit.dot(this.northPole))));
    const rightAscension = Math.atan2(unit.dot(this.equatorialY), unit.dot(this.equatorialX));
    // 恒星时已含经度，直接作为本地子午圈方向
    const meridianAngle = Math.atan2(this.meridianVector.dot(this.equatorialY), this.meridianVector.dot(this.equatorialX));
    const hourAngle = meridianAngle - rightAscension;
    const altitude = Math.asin(
      Math.min(1, Math.max(-1,
        Math.sin(latitude) * Math.sin(declination) +
        Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle),
      )),
    );
    const azimuth = Math.atan2(
      Math.sin(hourAngle),
      Math.cos(hourAngle) * Math.sin(latitude) - Math.tan(declination) * Math.cos(latitude),
    ) + Math.PI;
    const cosineAltitude = Math.cos(altitude);
    // 世界坐标即地平坐标：(东, 天顶, 北)
    return new THREE.Vector3(
      cosineAltitude * Math.sin(azimuth),
      Math.sin(altitude),
      cosineAltitude * Math.cos(azimuth),
    );
  }

  /** 天体绕其自转轴（世界空间方向）自转 */
  private rotateAroundLocalAxis(mesh: THREE.Object3D, axisSpace: THREE.Vector3, angle: number): void {
    const axisLocal = new THREE.Vector3(
      axisSpace.dot(this.eastVector),
      axisSpace.dot(this.zenithVector),
      axisSpace.dot(this.northHorizonVector),
    ).normalize();
    mesh.quaternion.setFromAxisAngle(axisLocal, angle);
  }

  private updateTransit(bodyId: string, sunAngularRadius: number): void {
    const sprite = this.transitSprites.get(bodyId);
    if (!sprite) return;
    const bodyDirection =
      bodyId === 'moon' ? this.moonDirection : this.bodies.find((body) => body.definition.id === bodyId)?.mesh?.position;
    if (!bodyDirection) {
      sprite.visible = false;
      return;
    }
    const bodyRadius = bodyId === 'moon' ? MOON_DISC_RADIUS : this.bodies.find((body) => body.definition.id === bodyId)?.definition.sphereRadius ?? 2;
    const bodyDistance = bodyId === 'moon' ? MOON_SKY_DISTANCE : PLANET_SKY_DISTANCE;
    const bodyAngularRadius = Math.atan2(bodyRadius, bodyDistance);
    const angleBetween = bodyDirection.clone().normalize().angleTo(this.sunDirection);
    if (angleBetween < sunAngularRadius + bodyAngularRadius) {
      sprite.visible = true;
      const discSize = SUN_DISC_RADIUS * 2 * (bodyAngularRadius / sunAngularRadius);
      sprite.scale.set(discSize, discSize, 1);
      sprite.position
        .copy(this.sunDirection)
        .multiplyScalar(SUN_SKY_DISTANCE)
        .addScaledVector(bodyDirection.clone().normalize(), SUN_DISC_RADIUS * 0.4);
    } else {
      sprite.visible = false;
    }
  }

  private buildTransitTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext('2d')!;
    const gradient = context.createRadialGradient(32, 32, 2, 32, 32, 30);
    gradient.addColorStop(0, 'rgba(8, 8, 10, 0.98)');
    gradient.addColorStop(0.75, 'rgba(8, 8, 10, 0.92)');
    gradient.addColorStop(1, 'rgba(8, 8, 10, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private buildClouds(): void {
    if (typeof document === 'undefined') return; // 无 DOM 环境（如冒烟测试）跳过
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const context = canvas.getContext('2d')!;
    context.clearRect(0, 0, 128, 128);
    let seed = 7;
    for (let puff = 0; puff < 7; puff++) {
      seed = (seed * 16807) % 2147483647;
      const x = 24 + (seed / 2147483647) * 80;
      seed = (seed * 16807) % 2147483647;
      const y = 24 + (seed / 2147483647) * 80;
      seed = (seed * 16807) % 2147483647;
      const radius = 14 + (seed / 2147483647) * 22;
      const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
      gradient.addColorStop(0.7, 'rgba(255, 255, 255, 0.35)');
      gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
      context.fillStyle = gradient;
      context.fillRect(0, 0, 128, 128);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    this.cloudMaterial = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      opacity: 0.9,
    });
    seed = 99;
    for (let index = 0; index < CLOUD_COUNT; index++) {
      seed = (seed * 16807) % 2147483647;
      const azimuth = (seed / 2147483647) * Math.PI * 2;
      seed = (seed * 16807) % 2147483647;
      const radius = 480 + (seed / 2147483647) * 180;
      seed = (seed * 16807) % 2147483647;
      const height = 160 + (seed / 2147483647) * 220;
      seed = (seed * 16807) % 2147483647;
      const scale = 90 + (seed / 2147483647) * 160;
      const sprite = new THREE.Sprite(this.cloudMaterial);
      sprite.position.set(Math.cos(azimuth) * radius, height, Math.sin(azimuth) * radius);
      sprite.scale.set(scale, scale * 0.55, 1);
      this.cloudGroup.add(sprite);
    }
    this.group.add(this.cloudGroup);
  }

  /** 低空层云：宽扁深色云幕环（阴天压顶感；纹理为横向软渐变云带） */
  private buildStratusClouds(): void {
    if (typeof document === 'undefined') return; // 无 DOM 环境（如冒烟测试）跳过
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const context = canvas.getContext('2d')!;
    context.clearRect(0, 0, 256, 64);
    let seed = 51;
    for (let band = 0; band < 9; band++) {
      seed = (seed * 16807) % 2147483647;
      const x = 30 + (seed / 2147483647) * 196;
      seed = (seed * 16807) % 2147483647;
      const y = 12 + (seed / 2147483647) * 40;
      seed = (seed * 16807) % 2147483647;
      const width = 60 + (seed / 2147483647) * 90;
      seed = (seed * 16807) % 2147483647;
      const height = 8 + (seed / 2147483647) * 14;
      const gradient = context.createRadialGradient(x, y, 0, x, y, width);
      gradient.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
      gradient.addColorStop(0.6, 'rgba(255, 255, 255, 0.22)');
      gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
      context.save();
      context.translate(x, y);
      context.scale(1, height / width);
      context.translate(-x, -y);
      context.fillStyle = gradient;
      context.fillRect(0, 0, 256, 64);
      context.restore();
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    this.stratusMaterial = new THREE.SpriteMaterial({
      map: texture,
      color: CLOUD_PALETTE.overcast,
      transparent: true,
      depthWrite: false,
      opacity: 0,
    });
    seed = 173;
    for (let index = 0; index < STRATUS_COUNT; index++) {
      seed = (seed * 16807) % 2147483647;
      const azimuth = (seed / 2147483647) * Math.PI * 2;
      seed = (seed * 16807) % 2147483647;
      const radius = 400 + (seed / 2147483647) * 160;
      seed = (seed * 16807) % 2147483647;
      const height = 60 + (seed / 2147483647) * 70;
      seed = (seed * 16807) % 2147483647;
      const width = 260 + (seed / 2147483647) * 160;
      const sprite = new THREE.Sprite(this.stratusMaterial);
      sprite.position.set(Math.cos(azimuth) * radius, height, Math.sin(azimuth) * radius);
      sprite.scale.set(width, width * 0.16, 1);
      this.stratusGroup.add(sprite);
    }
    this.group.add(this.stratusGroup);
  }

  /** 太阳高度余弦暮光窗（地平线 = 上界处为 1，向下界线性衰减到 0——日落后最亮） */
  private twilightWindow(altitudeDegrees: number, lowerDegrees: number, upperDegrees: number): number {
    if (altitudeDegrees <= lowerDegrees || altitudeDegrees >= upperDegrees) return 0;
    const fraction = (upperDegrees - altitudeDegrees) / (upperDegrees - lowerDegrees);
    return 0.5 + 0.5 * Math.cos(Math.PI * fraction);
  }

  /** 平滑单位阶跃（0..1；升日/落日门） */
  private smoothUnitStep(minimum: number, maximum: number, value: number): number {
    const fraction = Math.min(1, Math.max(0, (value - minimum) / (maximum - minimum)));
    return fraction * fraction * (3 - 2 * fraction);
  }
}
