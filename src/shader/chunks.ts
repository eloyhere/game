/**
 * 周期数学 · GLSL 块库（shader/chunks.ts）—— 供 material 工厂与天空使用。
 * uniform 命名全部使用全称单词。
 */

/* ---------------- 地形（顶点色 + 变换栈海拔 + toon + 雾） ----------------
 * 海拔 = 基高（频谱合成，烘焙于几何）+ 投影能量 × 变换栈动态层：
 *   拉普拉斯层（指数衰减核群，绵延起伏）+ 梅林层（尺度自相似八度）+
 *   小波层（Morlet 局部起伏）+ chirp-z 层（频率扫描山脊）+ 傅里叶层（周转圆谐波）。
 * 常数由 CPU 端 Sampler 的相应变换逐项标定（laplacianTransform/meilinTransform/
 * waveletTransform/chirpZTransform/radix2/3/5/7/blueStein/DFT/FFT），保证 GPU 逐顶点调用。 */

export const TERRAIN_VERTEX_CHUNK = /* glsl */ `
  attribute vec3 aColor;
  uniform float uElevationEnergy;
  uniform float uLaplaceAmplitude;
  uniform float uLaplaceDecay;
  uniform float uMellinAmplitude;
  uniform float uWaveletAmplitude;
  uniform float uWaveletFrequency;
  uniform float uWaveletWidth;
  uniform float uChirpAmplitude;
  uniform float uChirpStartFrequency;
  uniform float uChirpSweepRate;
  uniform float uChirpWidth;
  uniform vec4 uFourierAmplitude;
  uniform vec4 uFourierFrequency;
  uniform vec4 uFourierPhase;

  varying vec3 vColor;
  varying vec3 vWorldPosition;
  varying vec3 vWorldNormal;

  const float PI = 3.141592653589793;
  const float HALF_SQRT_TWO = 0.7071067811865476;

  // 拉普拉斯变换层：Σ ±e^{−s·r_k}（指数衰减核群 → 绵延起伏）
  float laplaceLayer(vec2 point) {
    float sum = 0.0;
    for (int index = 0; index < 6; index++) {
      float angle = 2.0 * PI * float(index) / 6.0 + 0.35;
      float radius = 150.0 + 90.0 * mod(float(index), 2.0);
      vec2 center = vec2(cos(angle), sin(angle)) * radius;
      float distanceToCenter = distance(point, center);
      float sign = mod(float(index), 2.0) < 1.0 ? 1.0 : -1.0;
      sum += sign * exp(-uLaplaceDecay * distanceToCenter);
    }
    return sum * uLaplaceAmplitude;
  }

  // 梅林变换层：尺度自相似八度（pow(0.55, j) 等比衰减）
  float mellinLayer(vec2 point) {
    float sum = 0.0;
    for (int index = 0; index < 3; index++) {
      float octave = pow(2.0, float(index));
      sum += pow(0.55, float(index))
        * sin(octave * (point.x * 0.018 + 1.7 * float(index)))
        * cos(octave * (point.y * 0.015 - 0.9 * float(index)));
    }
    return sum * uMellinAmplitude;
  }

  // 小波变换层：Morlet 型局部振荡斑（cos(f·d)·e^{−(d/w)²}）
  float waveletLayer(vec2 point) {
    float sum = 0.0;
    for (int index = 0; index < 4; index++) {
      float angle = 2.0 * PI * float(index) / 4.0 + 1.1;
      float radius = 95.0 + 60.0 * mod(float(index), 2.0);
      vec2 center = vec2(cos(angle), sin(angle)) * radius;
      float distanceToCenter = distance(point, center);
      sum += cos(uWaveletFrequency * distanceToCenter)
        * exp(-(distanceToCenter * distanceToCenter) / (uWaveletWidth * uWaveletWidth));
    }
    return sum * uWaveletAmplitude;
  }

  // chirp-z 变换层：对角方向频率线性扫描（sin(f0·d + ½μ·d²)）→ 蜿蜒山脊
  float chirpLayer(vec2 point) {
    float along = (point.x + point.y) * HALF_SQRT_TWO;
    float sweep = sin(uChirpStartFrequency * along + 0.5 * uChirpSweepRate * along * along);
    return sweep * exp(-(along * along) / (uChirpWidth * uChirpWidth)) * uChirpAmplitude;
  }

  // 傅里叶变换层：周转圆谐波（radix3/5/7 与 DFT/FFT 标定的四项）
  float fourierLayer(vec2 point) {
    float sum = 0.0;
    for (int index = 0; index < 4; index++) {
      sum += uFourierAmplitude[index]
        * sin(uFourierFrequency[index] * point.x + uFourierPhase[index])
        * cos(uFourierFrequency[index] * 0.8 * point.y);
    }
    return sum;
  }

  void main() {
    vColor = aColor;
    vec3 displacedPosition = position;
    displacedPosition.y += uElevationEnergy * (
      laplaceLayer(position.xz) + mellinLayer(position.xz) + waveletLayer(position.xz)
      + chirpLayer(position.xz) + fourierLayer(position.xz)
    );
    vec4 worldPosition = modelMatrix * vec4(displacedPosition, 1.0);
    vWorldPosition = worldPosition.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

export const TERRAIN_FRAGMENT_CHUNK = /* glsl */ `
  uniform vec3 uLightDirection;
  uniform vec3 uLightColor;
  uniform vec3 uShadowColor;
  uniform vec3 uSkyColor;
  uniform vec3 uGroundColor;
  uniform vec3 uFogColor;
  uniform float uFogNearDistance;
  uniform float uFogFarDistance;
  uniform vec3 uCameraPosition;
  uniform float uAutumnTint;
  uniform float uFrostTint;
  uniform float uWetTint;

  varying vec3 vColor;
  varying vec3 vWorldPosition;
  varying vec3 vWorldNormal;

  float hash21(vec2 point) {
    return fract(sin(dot(point, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float valueNoise(vec2 point) {
    vec2 cell = floor(point);
    vec2 fraction = fract(point);
    vec2 smoothFraction = fraction * fraction * (3.0 - 2.0 * fraction);
    float bottomLeft = hash21(cell);
    float bottomRight = hash21(cell + vec2(1.0, 0.0));
    float topLeft = hash21(cell + vec2(0.0, 1.0));
    float topRight = hash21(cell + vec2(1.0, 1.0));
    return mix(mix(bottomLeft, bottomRight, smoothFraction.x), mix(topLeft, topRight, smoothFraction.x), smoothFraction.y);
  }

  void main() {
    vec3 normal = normalize(vWorldNormal);
    float diffuse = dot(normal, normalize(uLightDirection));
    float band = smoothstep(-0.08, 0.18, diffuse);
    float hemisphere = normal.y * 0.5 + 0.5;
    vec3 ambient = mix(uGroundColor, uSkyColor, hemisphere);
    vec3 base = vColor;
    float grassPatch = valueNoise(vWorldPosition.xz * 0.022);
    base = base * (0.9 + 0.2 * grassPatch);
    // 十天干季节色：庚·秋（叶黄）、辛·霜（白霜）、癸·雨雪（湿暗）
    base = mix(base, base * vec3(1.18, 0.9, 0.42), uAutumnTint);
    base = mix(base, vec3(0.86, 0.88, 0.92), uFrostTint * 0.7);
    base *= (1.0 - 0.22 * uWetTint);
    vec3 color = base * ambient * 0.34;
    color += base * mix(uShadowColor, uLightColor, band) * (0.45 + 0.55 * max(diffuse, 0.0));
    float distanceToCamera = distance(vWorldPosition, uCameraPosition);
    color = mix(color, uFogColor, smoothstep(uFogNearDistance, uFogFarDistance, distanceToCamera));
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

/* ---------------- 植被（实例化 + 风摆 + 顶点色渐变） ---------------- */

export const VEGETATION_VERTEX_CHUNK = /* glsl */ `
  attribute vec3 aColor;
  attribute vec4 aParams;
  attribute vec3 aGeometryColor;
  uniform float uTime;
  uniform float uWindStrength;
  uniform float uPhenology;
  uniform float uPhenologyMinimum;
  uniform float uPhenologyAnchor;

  varying vec3 vColor;
  varying float vHeightRatio;
  varying vec3 vWorldPosition;
  varying vec3 vWorldNormal;

  void main() {
    vColor = aColor * aGeometryColor;
    vHeightRatio = clamp(position.y, 0.0, 1.0);
    vec4 localPosition = vec4(position, 1.0);
    // 随机位置弯折：在 aParams.w 高度处按随机方位折弯（幅度随 aParams.z）
    float aboveKink = smoothstep(aParams.w, aParams.w + 0.06, position.y);
    localPosition.x += aboveKink * (1.0 - position.y) * aParams.z * 0.45 * sin(aParams.y * 3.0);
    localPosition.z += aboveKink * (1.0 - position.y) * aParams.z * 0.45 * cos(aParams.y * 3.0);
    // 风摆（高度平方衰减）
    float bend = position.y * position.y * aParams.z * uWindStrength;
    localPosition.x += sin(uTime * 2.0 + aParams.y + position.z * 0.7) * bend * 0.35;
    localPosition.z += cos(uTime * 1.7 + aParams.y + position.x * 0.5) * bend * 0.25;
    // 物候：概念能量缩放高度（uPhenologyMinimum 为下限——树干等常年结构取 1 不缩放；
    // 全部顶点统一绕 uPhenologyAnchor 缩放——树冠锚定干顶 4.0，荣枯不落地（锚点 0 即贴地荣枯）。
    // 修复：旧实现对锚点以下的顶点按 y·scale 贴地缩放，能量低时树冠下半球被压向地面）
    float phenologyScale = aParams.x * mix(uPhenologyMinimum, 1.0, uPhenology);
    localPosition.y = uPhenologyAnchor + (localPosition.y - uPhenologyAnchor) * phenologyScale;
    #ifdef USE_INSTANCING
      vec4 worldPosition = instanceMatrix * localPosition;
      vWorldNormal = normalize(mat3(instanceMatrix) * vec3(0.0, 1.0, 0.0));
    #else
      vec4 worldPosition = modelMatrix * localPosition;
      vWorldNormal = vec3(0.0, 1.0, 0.0);
    #endif
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

export const VEGETATION_FRAGMENT_CHUNK = /* glsl */ `
  uniform vec3 uLightDirection;
  uniform vec3 uLightColor;
  uniform vec3 uShadowColor;
  uniform vec3 uSkyColor;
  uniform vec3 uGroundColor;
  uniform vec3 uFogColor;
  uniform float uFogNearDistance;
  uniform float uFogFarDistance;
  uniform vec3 uCameraPosition;
  uniform float uAutumnTint;
  uniform float uFrostTint;
  uniform float uWetTint;

  varying vec3 vColor;
  varying float vHeightRatio;
  varying vec3 vWorldPosition;
  varying vec3 vWorldNormal;

  void main() {
    vec3 normal = normalize(vWorldNormal);
    float diffuse = dot(normal, normalize(uLightDirection));
    float band = smoothstep(-0.1, 0.2, diffuse);
    float hemisphere = normal.y * 0.5 + 0.5;
    vec3 ambient = mix(uGroundColor, uSkyColor, hemisphere);
    vec3 base = vColor * (0.84 + 0.32 * vHeightRatio);
    // 十天干季节色：庚·秋（叶黄）、辛·霜（白霜）、癸·雨雪（湿暗）
    base = mix(base, base * vec3(1.18, 0.88, 0.4), uAutumnTint);
    base = mix(base, vec3(0.88, 0.9, 0.94), uFrostTint * 0.7);
    base *= (1.0 - 0.2 * uWetTint);
    vec3 color = base * ambient * 0.4;
    color += base * mix(uShadowColor, uLightColor, band) * (0.4 + 0.6 * max(diffuse, 0.0));
    float distanceToCamera = distance(vWorldPosition, uCameraPosition);
    color = mix(color, uFogColor, smoothstep(uFogNearDistance, uFogFarDistance, distanceToCamera));
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

/* ---------------- 树冠（贴图 cutout + 风摆） ---------------- */

export const CANOPY_FRAGMENT_CHUNK = /* glsl */ `
  uniform vec3 uLightDirection;
  uniform vec3 uLightColor;
  uniform vec3 uShadowColor;
  uniform vec3 uSkyColor;
  uniform vec3 uGroundColor;
  uniform vec3 uFogColor;
  uniform float uFogNearDistance;
  uniform float uFogFarDistance;
  uniform vec3 uCameraPosition;
  uniform sampler2D uMap;

  varying vec3 vColor;
  varying float vHeightRatio;
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying vec3 vWorldNormal;

  void main() {
    vec4 texel = texture2D(uMap, vUv);
    if (texel.a < 0.45) discard;
    vec3 normal = normalize(vWorldNormal);
    float diffuse = dot(normal, normalize(uLightDirection));
    float band = smoothstep(-0.12, 0.22, diffuse);
    float hemisphere = normal.y * 0.5 + 0.5;
    vec3 ambient = mix(uGroundColor, uSkyColor, hemisphere);
    vec3 base = vColor * texel.rgb;
    vec3 color = base * ambient * 0.42;
    color += base * mix(uShadowColor, uLightColor, band) * (0.38 + 0.62 * max(diffuse, 0.0));
    float distanceToCamera = distance(vWorldPosition, uCameraPosition);
    color = mix(color, uFogColor, smoothstep(uFogNearDistance, uFogFarDistance, distanceToCamera));
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

export const VEGETATION_TEXTURED_VERTEX_CHUNK = /* glsl */ `
  attribute vec3 aColor;
  attribute vec4 aParams;
  attribute vec3 aGeometryColor;
  uniform float uTime;
  uniform float uWindStrength;

  varying vec3 vColor;
  varying float vHeightRatio;
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying vec3 vWorldNormal;

  void main() {
    vColor = aColor * aGeometryColor;
    vHeightRatio = clamp(position.y, 0.0, 1.0);
    vUv = uv;
    vec4 localPosition = vec4(position, 1.0);
    float bend = localPosition.y * localPosition.y * aParams.z * uWindStrength;
    localPosition.x += sin(uTime * 2.0 + aParams.y + position.z * 0.7) * bend * 0.35;
    localPosition.z += cos(uTime * 1.7 + aParams.y + position.x * 0.5) * bend * 0.25;
    localPosition.y *= aParams.x;
    #ifdef USE_INSTANCING
      vec4 worldPosition = instanceMatrix * localPosition;
      vWorldNormal = normalize(mat3(instanceMatrix) * vec3(0.0, 1.0, 0.0));
    #else
      vec4 worldPosition = modelMatrix * localPosition;
      vWorldNormal = vec3(0.0, 1.0, 0.0);
    #endif
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

/* ---------------- 月亮圆缺 ---------------- */

export const MOON_VERTEX_CHUNK = /* glsl */ `
  varying vec3 vNormal;
  void main() {
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const MOON_FRAGMENT_CHUNK = /* glsl */ `
  uniform vec3 uSunDirection;
  uniform float uEclipse;
  varying vec3 vNormal;

  void main() {
    vec3 normal = normalize(vNormal);
    float lit = dot(normal, normalize(uSunDirection));
    vec3 litColor = vec3(0.92, 0.95, 1.0);
    vec3 darkColor = vec3(0.14, 0.18, 0.28);
    float terminator = smoothstep(-0.1, 0.25, lit);
    vec3 color = mix(darkColor, litColor, terminator);
    color += litColor * pow(max(lit, 0.0), 48.0) * 0.15;
    color = mix(color, vec3(0.38, 0.13, 0.07), uEclipse);
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

/* ---------------- 行星阴影（点光源照射相位） ---------------- */

export const ILLUMINATED_VERTEX_CHUNK = /* glsl */ `
  varying vec3 vWorldPosition;
  varying vec3 vNormal;
  void main() {
    vNormal = normalize(mat3(modelMatrix) * normal);
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPosition.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

export const ILLUMINATED_FRAGMENT_CHUNK = /* glsl */ `
  uniform vec3 uLightPosition;
  uniform vec3 uSurfaceColor;
  uniform float uEclipse;
  varying vec3 vWorldPosition;
  varying vec3 vNormal;

  void main() {
    vec3 normal = normalize(vNormal);
    vec3 toLight = normalize(uLightPosition - vWorldPosition);
    float lit = dot(normal, toLight);
    float terminator = smoothstep(-0.12, 0.3, lit);
    vec3 color = uSurfaceColor * (0.12 + 0.88 * terminator) * (0.35 + 0.65 * max(lit, 0.0));
    color += pow(max(lit, 0.0), 64.0) * 0.25;
    color = mix(color, vec3(0.38, 0.13, 0.07), uEclipse);
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

/* ---------------- 丁达尔光束（雨雾体积光：软边竖面 + 顶点权重 + 加色） ---------------- */

export const GOD_RAY_VERTEX_CHUNK = /* glsl */ `
  attribute float aWeight;
  varying vec2 vUv;
  varying float vWeight;
  void main() {
    vUv = uv;
    vWeight = aWeight;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

export const GOD_RAY_FRAGMENT_CHUNK = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uColor;
  varying vec2 vUv;
  varying float vWeight;

  void main() {
    float edge = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
    float verticalFade = 1.0 - 0.55 * vUv.y;
    float alpha = edge * verticalFade * vWeight * uOpacity;
    gl_FragColor = vec4(uColor, alpha);
    #include <colorspace_fragment>
  }
`;

/* ---------------- 闪烁粒子（星星/露珠/萤火通用：点精灵 + 相位闪烁 + 加色） ---------------- */

export const SPARKLE_VERTEX_CHUNK = /* glsl */ `
  attribute float aPhase;
  uniform float uTime;
  uniform float uBaseSize;
  varying float vTwinkle;

  void main() {
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    vTwinkle = 0.72 + 0.28 * sin(uTime * 2.2 + aPhase);
    gl_PointSize = uBaseSize * vTwinkle * (300.0 / max(1.0, -viewPosition.z));
    gl_Position = projectionMatrix * viewPosition;
  }
`;

export const SPARKLE_FRAGMENT_CHUNK = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vTwinkle;

  void main() {
    float distanceToCenter = length(gl_PointCoord - 0.5);
    float mask = smoothstep(0.5, 0.08, distanceToCenter);
    gl_FragColor = vec4(uColor, mask * uOpacity * (0.6 + 0.4 * vTwinkle));
  }
`;

/* ---------------- 天空（NDC 全屏三角，钉在远平面） ---------------- */

export const SKY_VERTEX_CHUNK = /* glsl */ `
  varying vec3 vWorldDirection;
  void main() {
    gl_Position = vec4(position, 1.0);
    vec4 unprojected = inverse(projectionMatrix * viewMatrix) * vec4(position.xy, 1.0, 1.0);
    vWorldDirection = normalize(unprojected.xyz / unprojected.w - cameraPosition);
  }
`;

export const SKY_FRAGMENT_CHUNK = /* glsl */ `
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uHorizonWarmColor;
  uniform float uHorizonWarmth;
  uniform vec3 uSunDirection;
  uniform vec3 uDawnColor;
  uniform vec3 uDuskColor;
  uniform float uNauticalTwilight;
  uniform float uDawnAmount;
  uniform float uDuskAmount;
  uniform float uRainbowStrength;

  varying vec3 vWorldDirection;

  // 色相环 0..1 → 红→绿→蓝→红（彩虹色散取色）
  vec3 hueColor(float hue) {
    return clamp(abs(mod(hue * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  }

  void main() {
    vec3 direction = normalize(vWorldDirection);
    float height = clamp(direction.y, -0.15, 1.0);
    // 天顶 → 地平线 连续渐变；地平线暖色带随太阳高度变化（无光晕）
    vec3 horizon = mix(uHorizonColor, uHorizonWarmColor, uHorizonWarmth);
    vec3 sky = mix(horizon, uZenithColor, smoothstep(0.03, 0.55, height));
    vec3 color = mix(horizon * 0.45, sky, smoothstep(-0.08, 0.03, height));

    // 黎明/黄昏：民用暮光贴地平线暖橙（黎明 = 露·升日，黄昏 = 灯·落日），
    // 航海暮光把天顶推向深蓝紫（太阳 −6° ~ −12°）
    float horizonGlow = exp(-height * 5.0);
    color += uDawnColor * (uDawnAmount * horizonGlow);
    color += uDuskColor * (uDuskAmount * horizonGlow);
    color = mix(color, color * vec3(0.45, 0.5, 0.75), uNauticalTwilight * 0.5 * smoothstep(0.15, 0.75, height));

    // 彩虹：反日点（−太阳方向）为中心，主虹 40.4°~42.4°（红外紫内），
    // 副虹 50.4°~53.5°（颜色反转，弱一级）；强度 = 雨 × 白昼 × 太阳高度门 × 信号通道
    vec3 antiSunDirection = normalize(-uSunDirection);
    float deviation = degrees(acos(clamp(dot(direction, antiSunDirection), -1.0, 1.0)));
    float primaryBand = smoothstep(40.4, 41.4, deviation) * (1.0 - smoothstep(41.4, 42.4, deviation));
    float secondaryBand = smoothstep(50.4, 51.9, deviation) * (1.0 - smoothstep(51.9, 53.5, deviation));
    vec3 primaryHue = hueColor(mix(0.78, 0.0, (deviation - 40.4) / 2.0));
    vec3 secondaryHue = hueColor(mix(0.0, 0.78, (deviation - 50.4) / 3.1));
    vec3 rainbowColor = mix(primaryHue, secondaryHue, secondaryBand);
    float rainbowAlpha = (primaryBand * 0.5 + secondaryBand * 0.22)
      * uRainbowStrength * smoothstep(-0.06, 0.02, direction.y);
    color = mix(color, color + rainbowColor * 0.55, rainbowAlpha);

    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;
