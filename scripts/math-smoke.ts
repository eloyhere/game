/**
 * 数学核心冒烟测试（临时文件，验证后删除）?? * DFT vs FFT(radix/blueStein) vs chirp-z、卷??vs 直接求和、微积分往返、Complex 方法?? */
import {
  Complex,
  Color,
  Epicycle,
  Waveform,
  Sample,
  Sampler,
  Spectrum,
  createImpulseWaveform,
} from '../src/mathematics/epicycle';
import { SignalGraph } from '../src/mathematics/signals';
import * as THREE from 'three';

let failures = 0;
const check = (name: string, condition: boolean, detail = ''): void => {
  if (condition) {
    console.log(`  ok  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name} ${detail}`);
  }
};
const closeEnough = (actual: number, expected: number, tolerance = 1e-9): boolean =>
  Math.abs(actual - expected) <= tolerance;

/* ---------- Complex ---------- */
console.log('Complex:');
{
  const z = new Complex(3, 4);
  check('magnitude', closeEnough(z.magnitude(), 5));
  check('argument', closeEnough(z.argument(), Math.atan2(4, 3)));
  check('multiply(scale)', z.multiply(2).real === 6 && z.multiply(2).imaginary === 8);
  const product = new Complex(1, 1).multiply(new Complex(1, -1));
  check('multiply(complex)', closeEnough(product.real, 2) && closeEnough(product.imaginary, 0));
  const quotient = new Complex(2, 0).divide(new Complex(1, 1));
  check('divide(complex)', closeEnough(quotient.real, 1) && closeEnough(quotient.imaginary, -1));
  const power = new Complex(2, 0).power(3);
  check('power', closeEnough(power.real, 8) && closeEnough(power.imaginary, 0));
  const roundtrip = new Complex(2, 1).logarithm().exponent();
  check('logarithm/exponent roundtrip', closeEnough(roundtrip.real, 2, 1e-6) && closeEnough(roundtrip.imaginary, 1, 1e-6));
  const logarithmBase = new Complex(8, 0).logarithm(2);
  check('logarithm base 2 of 8', closeEnough(logarithmBase.real, 3, 1e-9));
  const unit = new Complex(3, 3).modulize();
  check('modulize', closeEnough(unit.magnitude(), 1, 1e-9));
  const similarity = new Complex(1, 0).similarity(new Complex(0, 1));
  check('similarity(1→i)', closeEnough(similarity.real, 0, 1e-9) && closeEnough(similarity.imaginary, 1, 1e-9));
  // tendency = |z1|·|z2|·e^{i(θ2−�??)}（模长乘积缩放旋转）
  const tendencyUnit = new Complex(1, 0).tendency(new Complex(0, 1));
  check('tendency 单位 = (0, 1)', closeEnough(tendencyUnit.real, 0, 1e-9) && closeEnough(tendencyUnit.imaginary, 1, 1e-9));
  const tendencyScaled = new Complex(2, 0).tendency(new Complex(0, 1));
  check('tendency |z1||z2| 缩放 = (0, 2)', closeEnough(tendencyScaled.real, 0, 1e-9) && closeEnough(tendencyScaled.imaginary, 2, 1e-9));
  // 光学位移：plane = 方向 (1,0)；法向分量、反射、折?
  const ray = new Complex(1, 1);
  const projection = ray.project(new Complex(1, 0));
  check('project', closeEnough(projection.real, 1) && closeEnough(projection.imaginary, 0));
  const perpendicular = ray.normal(new Complex(1, 0));
  check('normal', closeEnough(perpendicular.real, 0) && closeEnough(perpendicular.imaginary, 1));
  const reflected = ray.reflect(new Complex(1, 0));
  check('reflect', closeEnough(reflected.real, 1) && closeEnough(reflected.imaginary, -1));
  const refracted = ray.refract(new Complex(1, 0), 2);
  check('refract(ratio=2)', closeEnough(refracted.real, 1) && closeEnough(refracted.imaginary, 0.5));
}

/* ---------- 类型化单位（Frequency/Omega/Phase/Period??---------- */
console.log('类型单位:');
{
  const { Frequency, Omega, Period, Phase, Complex } = await import('../src/mathematics/mathematics');
  check('Frequency(2).toPeriod() = 0.5 ?', Number(new Frequency(2).toPeriod()) === 0.5);
  check('Frequency(1).toOmega() = 2π', Math.abs(Number(new Frequency(1).toOmega()) - 2 * Math.PI) < 1e-12);
  check('Omega(2π).toFrequency() = 1', Math.abs(Number(new Omega(2 * Math.PI).toFrequency()) - 1) < 1e-12);
  check('Omega(π).toPeriod() = 2 ?', Math.abs(Number(new Omega(Math.PI).toPeriod()) - 2) < 1e-12);
  check('Period(0.5).toFrequency() = 2', Math.abs(Number(new Period(0.5).toFrequency()) - 2) < 1e-12);
  check('Period(1).toOmega() = 2π', Math.abs(Number(new Period(1).toOmega()) - 2 * Math.PI) < 1e-12);
  check(
    '互转往返恒等（f ??T ??f / f ??ω ??T ??f?',
    Math.abs(Number(new Frequency(3.5).toPeriod().toFrequency()) - 3.5) < 1e-12
      && Math.abs(Number(new Frequency(2).toOmega().toPeriod().toFrequency()) - 2) < 1e-12,
  );
  check(
    'toPrimitive：number/string/bigint',
    Number(new Frequency(2.5)) === 2.5 && String(new Period(3)) === '3' && BigInt(new Omega(4)) === 4n,
  );
  check('Phase 数值存?', Number(new Phase(1.5)) === 1.5);
  // epicycle.ts 再导出基础类型（既有导入路径兼容）
  const { Frequency: ReexportedFrequency } = await import('../src/mathematics/epicycle');
  check('epicycle 再导??Frequency', new ReexportedFrequency(1) instanceof ReexportedFrequency);
  // 符号标识：每个实例带类名 Symbol.for 标识（构造函??方法重载的判别依据）
  check(
    '符号标识（Symbol.for）：五个类各带类名标?',
    new Frequency(1).Frequency === Symbol.for('Frequency')
      && new Omega(1).Omega === Symbol.for('Omega')
      && new Period(1).Period === Symbol.for('Period')
      && new Phase(1).Phase === Symbol.for('Phase')
      && new Complex(1, 0).Complex === Symbol.for('Complex'),
  );
  // 构造函数重载：本类实例复制（按标识/typeof 分派?
  check(
    '构造函数重载：本类实例复制',
    Number(new Frequency(new Frequency(2))) === 2 && Number(new Period(new Period(3))) === 3
      && Number(new Omega(new Omega(4))) === 4,
  );
  check(
    '构造函数重载：Phase(角度, 周期) ??Phase(Phase, Period/Frequency) 类型约束（按周期回卷?',
    closeEnough(Number(new Phase(1.2, 2)), 1.2, 1e-12)
      && closeEnough(Number(new Phase(new Phase(1.2), new Period(2))), 1.2, 1e-12)
      && closeEnough(Number(new Phase(new Phase(1.2), new Frequency(1))), 0.2, 1e-12),
  );
  check(
    'Phase 回卷??π 周期 2π ??π',
    closeEnough(Number(new Phase(3 * Math.PI, 2 * Math.PI)), Math.PI, 1e-12),
  );
  check(
    'Phase.toComplex()：e^{i·2π·phase/period}（π/2 ??i?',
    closeEnough(new Phase(Math.PI / 2).toComplex().real, 0, 1e-9)
      && closeEnough(new Phase(Math.PI / 2).toComplex().imaginary, 1, 1e-9),
  );
  check(
    'Phase.toComplex(幅度)：π/2 ??i；Phase(相位, 周期)：T=2、phase=1 ????',
    closeEnough(new Phase(Math.PI / 2).toComplex().imaginary, 1, 1e-9)
      && closeEnough(new Phase(Math.PI / 2).toComplex(2).imaginary, 2, 1e-9)
      && closeEnough(new Phase(1, new Period(2)).toComplex().real, -1, 1e-9),
  );
  check(
    'Complex 复制构造与单参�?',
    new Complex(new Complex(2, 3)).real === 2 && new Complex(new Complex(2, 3)).imaginary === 3
      && new Complex(4).real === 4 && new Complex().real === 0,
  );
  // 符号标识与重载机制铺开到其它类（epicycle / time?
  const { Epicycle, Waveform, Sample, Sampler } = await import('../src/mathematics/epicycle');
  const { Timestamp, Clock, NANOS_PER_DAY } = await import('../src/camera/time');
  check(
    '符号标识铺开（Epicycle/Waveform/Sample/Sampler/Timestamp/Clock?',
    new Epicycle(1, 1, 0).Epicycle === Symbol.for('Epicycle')
      && new Waveform().Waveform === Symbol.for('Waveform')
      && new Sampler(new Sample()).Sampler === Symbol.for('Sampler')
      && new Timestamp().Timestamp === Symbol.for('Timestamp')
      && new Clock().Clock === Symbol.for('Clock'),
  );
  const typedEpicycle = new Epicycle(new Frequency(2), 3, new Phase(Math.PI / 4));
  check(
    'Epicycle(Frequency, amplitude, Phase) 类型化构造重?',
    typedEpicycle.frequency === 2 && typedEpicycle.amplitude === 3
      && closeEnough(typedEpicycle.phase, Math.PI / 4, 1e-12),
  );
  const fromTotalNanoseconds = new Timestamp(2n * NANOS_PER_DAY + 5n);
  check(
    'Timestamp(总纳?? 单参构造重?',
    fromTotalNanoseconds.day === 2n && fromTotalNanoseconds.nano === 5n,
    `day=${fromTotalNanoseconds.day} nano=${fromTotalNanoseconds.nano}`,
  );
}

/* ---------- Epicycle 微积分与卷积 ---------- */
console.log('Epicycle:');
{
  const original = new Epicycle(3, 2, 0.7);
  const roundtrip = original.integrate().derivative();
  check(
    'integrate→derivative roundtrip',
    closeEnough(roundtrip.frequency, 3) && closeEnough(roundtrip.amplitude, 2, 1e-9) && closeEnough(roundtrip.phase, 0.7, 1e-9),
  );
  const different = new Epicycle(2, 3, 1).convolute(new Epicycle(5, 4, 0.5));
  check('异频卷积 = null', different === null);
  const delay = 0.25;
  const same = new Epicycle(2, 3, 1).convolute(new Epicycle(2, 4, 0.5), delay)!;
  check(
    '同频卷积(含时??',
    closeEnough(same.frequency, 2) &&
      closeEnough(same.amplitude, 12) &&
      closeEnough(same.phase, 1 + 0.5 - 2 * Math.PI * 2 * delay),
  );
  // 数值验证：卷积积分
  const first = new Epicycle(2, 3, 1);
  const second = new Epicycle(2, 4, 0.5);
  const steps = 4000;
  let sumRe = 0;
  let sumIm = 0;
  for (let index = 0; index < steps; index++) {
    const tau = index / steps;
    const value = first.evaluate(tau).multiply(second.evaluate(0.25 - delay - tau));
    sumRe += value.real;
    sumIm += value.imaginary;
  }
  const numeric = new Complex(sumRe / steps, sumIm / steps);
  const closed = same.evaluate(0.25);
  check(
    '卷积闭式 vs 数值积?',
    closeEnough(numeric.real, closed.real, 1e-3) && closeEnough(numeric.imaginary, closed.imaginary, 1e-3),
    `numeric=(${numeric.real},${numeric.imaginary}) closed=(${closed.real},${closed.imaginary})`,
  );
}

/* ---------- Waveform 微积分与卷积 ---------- */
console.log('Waveform:');
{
  const waveform = new Waveform([
    new Epicycle(1, 0.8, 0.3),
    new Epicycle(2, 0.4, 1.1),
    new Epicycle(0, 0.2, 0.9), // 直流?
  ]);
  const derivative = waveform.derivative();
  check('derivative 层数(直流→零,保留非直??', derivative.size === 3);
  const integral = waveform.integrate();
  check('integrate 折入 drift', integral.drift.magnitude() > 0.19 && integral.drift.magnitude() < 0.21);
  const impulse = createImpulseWaveform();
  const delayed = waveform.convolute(impulse, 0.125);
  // 时延算子：W(t??.125) ??(W�??(t)
  const time = 0.37;
  const expected = waveform.evaluate(time - 0.125);
  const actual = delayed.evaluate(time);
  check(
    '单位冲激卷积 = 时延算子',
    closeEnough(expected.real, actual.real, 1e-9) && closeEnough(expected.imaginary, actual.imaginary, 1e-9),
    `expected=(${expected.real},${expected.imaginary}) actual=(${actual.real},${actual.imaginary})`,
  );
  // 季节??window(center, period)：单位波??× (1+cos(2πt/period−center))/2（频域位移波实现?
  const windowed = new Waveform([new Epicycle(0, 1, 0)]).window(0, 1);
  const windowAtZero = windowed.evaluateScalar(0);
  const windowAtQuarter = windowed.evaluateScalar(0.25);
  const windowAtHalf = windowed.evaluateScalar(0.5);
  check(
    'Waveform.window??1+cos(2πt))/2??????.25??.5??.5???',
    closeEnough(windowAtZero, 1, 1e-9) && closeEnough(windowAtQuarter, 0.5, 1e-9) && closeEnough(windowAtHalf, 0, 1e-9),
    `w=${windowAtZero.toFixed(3)}/${windowAtQuarter.toFixed(3)}/${windowAtHalf.toFixed(3)}`,
  );
  // 极夜无木：甲（中?0°）的窗在季节时间 0.5（θ_c = π，极夜）为零
  const jiaWindowAtPolarNight = new Waveform([new Epicycle(0, 1, 0)]).window(0, 1).evaluateScalar(0.5);
  check('极夜无木（甲窗在 θ_c=π ??= 0?', closeEnough(jiaWindowAtPolarNight, 0, 1e-9));
}

/* ---------- DFT / FFT / radix / blueStein / chirp-z ---------- */
console.log('Sampler 变换:');
{
  const waveform = new Waveform([
    new Epicycle(1, 1, 0.2),
    new Epicycle(2, 0.5, 1.4),
    new Epicycle(4, 0.25, 2.6),
  ]);
  const compareSpectra = (label: string, actual: Spectrum, expected: Spectrum, tolerance: number): void => {
    const limit = Math.min(actual.bins.length, expected.bins.length, 8);
    for (let index = 0; index < limit; index++) {
      const a = actual.bins[index];
      const e = expected.bins[index];
      const magnitudeOk = closeEnough(a.magnitude, e.magnitude, tolerance);
      if (!magnitudeOk) {
        check(label, false, `bin=${index} actual=${a.magnitude.toFixed(6)} expected=${e.magnitude.toFixed(6)}`);
        return;
      }
    }
    check(label, true);
  };
  const direct = (count: number): Spectrum => new Sampler(new Sample([], count)).discreteFourierTransform(waveform);
  const fast = (count: number): Spectrum => new Sampler(new Sample([], count)).fastFourierTransform(waveform);

  for (const count of [8, 9, 25, 49, 32, 60]) {
    compareSpectra(`FFT = DFT (N=${count})`, fast(count), direct(count), 1e-9);
  }
  // radix2/3/5/7 单测
  const points = (count: number): Complex[] => {
    const sampler = new Sampler(new Sample([], count));
    sampler.capture(waveform);
    return sampler.sample.points;
  };
  const radixCompare = (count: number, method: 'radix2' | 'radix3' | 'radix5' | 'radix7'): void => {
    const sampler = new Sampler(new Sample([], count));
    compareSpectra(`${method} = DFT (N=${count})`, sampler[method](points(count)), direct(count), 1e-9);
  };
  radixCompare(8, 'radix2');
  radixCompare(9, 'radix3');
  radixCompare(25, 'radix5');
  radixCompare(49, 'radix7');
  // blueStein（质??N?
  const blueSteinSampler = new Sampler(new Sample([], 17));
  compareSpectra('blueStein = DFT (N=17)', blueSteinSampler.blueStein(points(17)), direct(17), 1e-9);
  // chirp-z 局部放??vs 直接�?
  const zoomSampler = new Sampler(new Sample([], 64));
  const zoom = zoomSampler.chirpZTransform(waveform, 1.5, 2.5, 8);
  let zoomOk = true;
  for (const bin of zoom.bins) {
    let sum = new Complex(0, 0);
    const raw = zoomSampler.sample.points;
    for (let index = 0; index < raw.length; index++) {
      const angle = -2 * Math.PI * bin.frequency * index / raw.length;
      sum = sum.add(raw[index].multiply(new Complex(Math.cos(angle), Math.sin(angle))));
    }
    if (!closeEnough(bin.magnitude, sum.magnitude() / raw.length, 1e-9)) zoomOk = false;
  }
  check('chirp-z 局部频??vs 直接�?', zoomOk);
}

/* ---------- Sampler.convolute vs 直接循环卷积 ---------- */
console.log('Sampler.convolute:');
{
  for (const count of [16, 20]) {
    const firstWaveform = new Waveform([new Epicycle(1, 0.7, 0.2), new Epicycle(3, 0.3, 1.0)]);
    const secondWaveform = new Waveform([new Epicycle(2, 0.5, 0.8)]);
    const sampler = new Sampler(new Sample([], count));
    sampler.capture(firstWaveform);
    const firstPoints = sampler.sample.points.map((point) => point.clone());
    sampler.capture(secondWaveform);
    const secondPoints = sampler.sample.points.map((point) => point.clone());
    const fastResult = sampler.convolute(new Sample(firstPoints, count), new Sample(secondPoints, count));
    let ok = true;
    for (let index = 0; index < count; index++) {
      let sum = new Complex(0, 0);
      for (let shift = 0; shift < count; shift++) {
        sum = sum.add(firstPoints[(index - shift + count) % count].multiply(secondPoints[shift]));
      }
      if (!closeEnough(fastResult.points[index].real, sum.real, 1e-8) || !closeEnough(fastResult.points[index].imaginary, sum.imaginary, 1e-8)) {
        ok = false;
        break;
      }
    }
    check(`FFT 卷积 vs 直接循环卷积 (N=${count})`, ok);
  }
}

/* ---------- resample ---------- */
console.log('resample:');
{
  const sampler = new Sampler(new Sample([], 8));
  sampler.capture(new Waveform([new Epicycle(1, 1, 0)]));
  const resampled = sampler.resample(4);
  check('resample 点数', resampled.points.length === 4, `length=${resampled.points.length}`);
  check('resample 采样?', resampled.rate === 4);
}

/* ---------- 梅林/拉普拉斯/小波 冒烟 ---------- */
console.log('积分变换:');
{
  const sampler = new Sampler(new Sample([], 32));
  sampler.capture(new Waveform([new Epicycle(1, 1, 0)]));
  const sample = sampler.sample;
  const mellin = sampler.meilinTransform(sample, [1, 2]);
  check('meilin 输出长度', mellin.length === 2);
  const laplace = sampler.laplacianTransform(sample, [0.5, 1]);
  check('laplacian 输出长度', laplace.length === 2);
  const wavelet = sampler.waveletTransform(sample, [1, 2, 4]);
  check('wavelet 矩阵形状', wavelet.length === 3 && wavelet[0].length === 32);
}

/* ---------- Color（色相环 + 滤波器） ---------- */
console.log('Color:');
{
  const color = new Color();
  const red = color.hue(0).evaluate(0);
  check('hue(0) = ?', closeEnough(red.red, 1) && closeEnough(red.green, 0) && closeEnough(red.blue, 0));
  const green = color.hue((2 * Math.PI) / 3).evaluate(0);
  check('hue(2π/3) = ?', closeEnough(green.green, 1) && closeEnough(green.red, 0) && closeEnough(green.blue, 0));
  const blue = color.hue((4 * Math.PI) / 3).evaluate(0);
  check('hue(4π/3) = ?', closeEnough(blue.blue, 1) && closeEnough(blue.red, 0) && closeEnough(blue.green, 0));
  const wrapped = color.hue(2 * Math.PI).evaluate(0);
  check('色相环周??2π', closeEnough(wrapped.red, 1));
  const identity = new Color(
    new Waveform([new Epicycle(0, 1, 0)]),
    new Waveform([new Epicycle(0, 1, 0)]),
    new Waveform([new Epicycle(0, 1, 0)]),
  );
  const filtered = color.filter(identity).evaluate(0);
  check('恒等响应滤波 = 原色', closeEnough(filtered.red, 1));
}

/* ---------- Epicycle.filter / Waveform.filter（频域掩码滤波） ---------- */
console.log('filter 滤波方法:');
{
  const masked = new Epicycle(2, 3, 1).filter(new Epicycle(2, 4, 0.5));
  check(
    'Epicycle.filter 同频系数相乘',
    masked !== null && closeEnough(masked.amplitude, 12) && closeEnough(masked.phase, 1.5),
  );
  check('Epicycle.filter 异频为零', new Epicycle(2, 3, 1).filter(new Epicycle(5, 4, 0)) === null);
  const identity = createImpulseWaveform();
  const filteredWave = new Waveform([new Epicycle(1, 0.8, 0.3)]).filter(identity);
  const time = 0.37;
  check(
    'Waveform.filter 单位冲激 = 恒等',
    closeEnough(filteredWave.evaluateScalar(time), 0.8 * Math.cos(2 * Math.PI * time + 0.3), 1e-9),
  );
  const zeroed = new Waveform([new Epicycle(1, 0.8, 0.3)]).filter(new Waveform([new Epicycle(2, 0.5, 0)]));
  check('Waveform.filter 无同频分????零信?', closeEnough(zeroed.evaluateScalar(time), 0, 1e-9));
}

/* ---------- 信号图（Earth 概念由黎曼复变函数承载，不再维护周转圆组??---------- */
console.log('信号图预??');
{
  const graph = new SignalGraph();
  check(
    'Earth 概念周转圆组已移除（昼夜由黎曼复变函数驱动）',
    graph.componentIds().every((id) => !['light.tone', 'ambience.night', 'ambience.birds'].includes(id)),
  );
  check('componentLayerCount(wind.strength) = 2', graph.componentLayerCount('wind.strength') === 2);
  check('componentLayer 返回克隆', graph.componentLayer('wind.strength', 0)?.frequency === 1);
  const skyColor = graph.buildColor('sky.palette.r', 'sky.palette.g', 'sky.palette.b');
  const skyRgb = skyColor.evaluate(0.25);
  check(
    'buildColor 通道??0..1',
    skyRgb.red >= 0 && skyRgb.red <= 1 && skyRgb.green >= 0 && skyRgb.green <= 1 && skyRgb.blue >= 0 && skyRgb.blue <= 1,
    `(${skyRgb.red.toFixed(3)},${skyRgb.green.toFixed(3)},${skyRgb.blue.toFixed(3)})`,
  );
  check(
    '天空效果信号通道齐全（sky.twilight/sky.rainbow/sky.overcast/sky.godray?',
    ['sky.twilight', 'sky.rainbow', 'sky.overcast', 'sky.godray'].every((id) => graph.componentIds().includes(id)),
  );
  check(
    '天空效果通道标量??0..1（默认直流项 0.5 附近，罗盘可编辑?',
    ['sky.twilight', 'sky.rainbow', 'sky.overcast', 'sky.godray'].every((id) => {
      const value = graph.evaluateScalar(id, 0.25);
      return value >= 0 && value <= 1;
    }),
  );
}

/* ---------- 黎曼球面地球复变函数 ---------- */
console.log('黎曼地球函数:');
{
  const { createEarthTimeFunction, riemannSunHeight, riemannNightFactor } = await import('../src/mathematics/earth');
  const { Complex } = await import('../src/mathematics/epicycle');
  const equator = createEarthTimeFunction(new Complex(0, 0));
  const noon = equator(12);
  const midnight = equator(24);
  check('正午 w = 0', closeEnough(noon.real, 0, 1e-9));
  check('正午黎曼高度 +1', closeEnough(riemannSunHeight(noon), 1, 1e-9));
  check('午夜黎曼高度 ????', riemannSunHeight(midnight) < -0.999, `h=${riemannSunHeight(midnight).toFixed(4)}`);
  check('正午夜因????0', riemannNightFactor(noon) < 0.02);
  check('午夜夜因????1', riemannNightFactor(midnight) > 0.98);
  const tokyo = createEarthTimeFunction(new Complex(139.7, (35.68 * Math.PI) / 180));
  check(
    '经度时差：东??139.7° 当地正午提前??9.3 小时',
    closeEnough(tokyo(12 - 139.7 / 15).real, 0, 1e-6),
  );
  const northPole = createEarthTimeFunction(new Complex(0, Math.PI / 2));
  const poleNoon = northPole(12);
  const poleMidnight = northPole(24);
  check('极点：时间坍缩为常值映射（奇点?', !Number.isFinite(poleNoon.real) && !Number.isFinite(poleMidnight.real));
  check('极点黎曼高度 ????', riemannSunHeight(poleNoon) < -0.999);
}

/* ---------- Timestamp / Clock（纳秒时间基准） ---------- */
console.log('Timestamp:');
{
  const { Timestamp, Clock, NANOS_PER_DAY, NANOS_PER_SECOND, createTimestampFromNanoseconds } = await import('../src/camera/time');
  const stamp = new Timestamp(9302n, NANOS_PER_DAY / 2n);
  check(
    'totalNanoseconds = day×NANOS_PER_DAY + nano',
    stamp.totalNanoseconds() === 9302n * NANOS_PER_DAY + NANOS_PER_DAY / 2n,
  );
  const nextSecond = stamp.nextSecond();
  check('nextSecond 返回 Clock ??+1 ?', nextSecond instanceof Clock && nextSecond.timestamp.nano === stamp.nano + NANOS_PER_SECOND);
  const nextDay = stamp.nextDay();
  check('nextDay 进位到次?', nextDay.timestamp.day === 9303n && nextDay.timestamp.nano === NANOS_PER_DAY / 2n);
  const nextHour = stamp.nextHour();
  check('nextHour +1 小时', nextHour.timestamp.nano === stamp.nano + 3600000000000n);
  check('String() 转换含天?', typeof String(stamp) === 'string' && String(stamp).includes('�?));
  check('BigInt() 转换 = 总纳?', BigInt(stamp) === stamp.totalNanoseconds());
  check('Number() 转换为数?', typeof Number(stamp) === 'number');
  const rebuilt = createTimestampFromNanoseconds(9302n * NANOS_PER_DAY + NANOS_PER_DAY / 2n + 5n);
  check('createTimestampFromNanoseconds 还原', rebuilt.day === 9302n && rebuilt.nano === NANOS_PER_DAY / 2n + 5n);
  const clock = new Clock();
  clock.speed = 120;
  clock.advance(1 / 120); // �??120× ??1 真实??= 1 游戏??
  check('Clock.advance ??speed �?', clock.timestamp.nano === NANOS_PER_DAY / 2n + NANOS_PER_SECOND);
  check('Clock.phase ??0..1', clock.phase > 0 && clock.phase < 1);
  check('Clock.days 为浮点天?', typeof clock.days === 'number' && clock.days > 9303);
  clock.setTimestamp(new Timestamp(9400n, BigInt(Math.round(6 * 3600e9))));
  check('Clock.setTimestamp 整体替换绝对时间', clock.totalNanoseconds() === 9400n * NANOS_PER_DAY + BigInt(Math.round(6 * 3600e9)));
}

/* ---------- 真实天文（aster.ts）断言 ---------- */
console.log('真实天文:');
{
  const { AsterSystem } = await import('../src/astronomy/aster');
  const { Timestamp, NANOS_PER_DAY } = await import('../src/camera/time');
  const aster = new AsterSystem();
  aster.latitudeDegrees = 30;
  aster.longitudeDegrees = 0;
  const noon = new Timestamp(9303n, NANOS_PER_DAY / 2n); // 2025-06-21 12:00 UT（夏至）
  const midnight = new Timestamp(9303n, 0n);
  const nextDayNoon = new Timestamp(9304n, NANOS_PER_DAY / 2n);
  const noonAltitude = aster.sunAltitudeRadians(noon);
  const midnightAltitude = aster.sunAltitudeRadians(midnight);
  check('夏至正午太阳高（lat 30°N?', noonAltitude > 1.2, `alt=${noonAltitude.toFixed(3)}`);
  check('夏至午夜太阳在地平线?', midnightAltitude < -0.3, `alt=${midnightAltitude.toFixed(3)}`);
  const nextDayAltitude = aster.sunAltitudeRadians(nextDayNoon);
  check(
    '地球自转周期 ??1 天（次日同时刻高度相近）',
    Math.abs(nextDayAltitude - noonAltitude) < 0.05,
    `diff=${(nextDayAltitude - noonAltitude).toFixed(4)}`,
  );
  aster.latitudeDegrees = 80;
  let polarDay = true;
  for (let fraction = 0; fraction <= 1; fraction += 0.05) {
    const stamp = new Timestamp(9303n, BigInt(Math.round(fraction * Number(NANOS_PER_DAY))));
    if (aster.sunAltitudeRadians(stamp) < -0.01) {
      polarDay = false;
      break;
    }
  }
  check('极昼（lat 80°N 夏至太阳整日不落?', polarDay);
  aster.latitudeDegrees = 30;
  const earthA = aster.heliocentricPosition('earth', noon);
  const earthB = aster.heliocentricPosition(
    'earth',
    new Timestamp(9303n + 365n, BigInt(Math.round(0.756363004 * 86400 * 1e9))),
  );
  check('地球轨道周期 365.256 ?', earthA.distanceTo(earthB) < 0.1, `dist=${earthA.distanceTo(earthB).toFixed(4)}`);
  const venusA = aster.heliocentricPosition('venus', noon);
  const venusB = aster.heliocentricPosition(
    'venus',
    new Timestamp(9303n + 225n, BigInt(Math.round(0.2008 * 86400 * 1e9))),
  );
  check('金星轨道周期 224.7 ?', venusA.distanceTo(venusB) < 0.1, `dist=${venusA.distanceTo(venusB).toFixed(4)}`);
  let inclined = false;
  for (let offset = 0; offset < 87.97; offset += 1) {
    const stamp = new Timestamp(9303n + BigInt(Math.floor(offset)), NANOS_PER_DAY / 2n);
    if (Math.abs(aster.heliocentricPosition('mercury', stamp).y) > 1) {
      inclined = true;
      break;
    }
  }
  check('行星轨道含倾角（水星离黄道面）', inclined);
  // 每个天体的公??= 多个速度因子（中心差/摄动——每个分量都是调制公转速度的周期因子），而非单个周转?
  const { MOON_SPEED_FACTORS } = await import('../src/astronomy/aster');
  const { createTimestampFromNanoseconds } = await import('../src/camera/time');
  const earthBody = aster.bodies.find((body) => body.definition.id === 'earth')!;
  const earthFactors = earthBody.definition.speedFactors;
  check(
    '地球公转含多个速度因子（中心差 2e·sinM + 1.25e²·sin2M?',
    earthFactors.length >= 2 && earthFactors[1].periodNanoseconds === earthFactors[0].periodNanoseconds / 2n,
    `factors=${earthFactors.length}`,
  );
  const mercuryBody = aster.bodies.find((body) => body.definition.id === 'mercury')!;
  check(
    '水星中心差主项含近日点进动（周期 ??公转周期?',
    mercuryBody.definition.speedFactors.length >= 2
      && mercuryBody.definition.speedFactors[0].periodNanoseconds
        !== mercuryBody.definition.orbitalPeriodNanoseconds,
    `factors=${mercuryBody.definition.speedFactors.length}`,
  );
  const jupiterBody = aster.bodies.find((body) => body.definition.id === 'jupiter')!;
  check(
    '木星含大不等式速度因子（木土会合周??19.86 年）',
    jupiterBody.definition.speedFactors.length >= 3
      && Number(jupiterBody.definition.speedFactors[2].periodNanoseconds) / (86400 * 1e9) > 7000,
    `factors=${jupiterBody.definition.speedFactors.length}`,
  );
  check(
    '月球公转含多个速度因子（中心差/出差/二均??周年差）',
    MOON_SPEED_FACTORS.length >= 4,
    `factors=${MOON_SPEED_FACTORS.length}`,
  );
  // 速度因子调制公转速度：地球近日点（M=0，中心差因子相位归零处）角速度 > 远日?
  const earthPeriodNanoseconds = earthBody.definition.orbitalPeriodNanoseconds;
  const centerFactor = earthFactors[0];
  const perihelionNanoseconds = ((earthPeriodNanoseconds - centerFactor.phaseNanoseconds) % earthPeriodNanoseconds + earthPeriodNanoseconds) % earthPeriodNanoseconds;
  const aphelionNanoseconds = (perihelionNanoseconds + earthPeriodNanoseconds / 2n) % earthPeriodNanoseconds;
  const speedPerihelion = aster.orbitalAngularSpeed('earth', createTimestampFromNanoseconds(perihelionNanoseconds));
  const speedAphelion = aster.orbitalAngularSpeed('earth', createTimestampFromNanoseconds(aphelionNanoseconds));
  check(
    '速度因子调制公转速度（近日点 > 远日点）',
    speedPerihelion > speedAphelion,
    `Δ=${(speedPerihelion - speedAphelion).toFixed(6)} rad/day`,
  );
  // 月真黄经含中心差/出差?0 天内摆动 > 5°
  let moonMaximum = -Infinity;
  let moonMinimum = Infinity;
  for (let offset = 0; offset < 30; offset++) {
    const longitude = aster.moonEclipticLongitude(new Timestamp(9303n + BigInt(offset), NANOS_PER_DAY / 2n));
    moonMaximum = Math.max(moonMaximum, longitude);
    moonMinimum = Math.min(moonMinimum, longitude);
  }
  check(
    '月真黄经含中心差/出差??0 天摆??> 5°?',
    moonMaximum - moonMinimum > (5 * Math.PI) / 180,
    `swing=${(((moonMaximum - moonMinimum) * 180) / Math.PI).toFixed(1)}°`,
  );
  // 岁差??5772 年）与章动（18.6 年）——地球自转轴指向的周期因?
  const precessionLater = aster.precessionRadians(new Timestamp(9303n + 36524n, NANOS_PER_DAY / 2n));
  const expectedPrecession = (2 * Math.PI * 36524) / (25772 * 365.2425);
  check(
    '岁差周期 ??25772 年（100 ????1.394°?',
    Math.abs((precessionLater - aster.precessionRadians(noon)) - expectedPrecession) < 1e-9,
  );
  const nutationLater = aster.nutationLongitudeRadians(
    createTimestampFromNanoseconds(noon.totalNanoseconds() + BigInt(Math.round(6793.477 * 86400 * 1e9))),
  );
  check(
    '章动周期 ??18.6 年（6793.5 天后复原?',
    Math.abs(aster.nutationLongitudeRadians(noon) - nutationLater) < 1e-12,
  );
  // 水星轨迹非单圆：1/4 轨道后的弦长 ??纯圆周（偏心率因子）
  const mercuryQuarter = aster.heliocentricPosition(
    'mercury',
    new Timestamp(9303n + 22n, NANOS_PER_DAY / 2n),
  );
  const mercuryChord = aster.heliocentricPosition('mercury', noon).distanceTo(mercuryQuarter);
  check('水星轨迹非单圆（偏心率因子）', mercuryChord > 10 && mercuryChord < 20, `chord=${mercuryChord.toFixed(2)}`);
  // 天体周转圆轨迹投影到地球轨迹：空间方??= 天体轨迹 ??地球轨迹
  const marsGeocentric = aster.geocentricDirection('mars', noon);
  const marsExpected = aster
    .heliocentricPosition('mars', noon)
    .sub(aster.heliocentricPosition('earth', noon))
    .normalize();
  check('天体方向 = 其轨????地球轨迹（投影到地球轨迹?', marsGeocentric.distanceTo(marsExpected) < 1e-6);
  // 轨道周转圆波??= 主层 + 每个速度因子的两个边带（罗盘分量链）
  check(
    '轨道周转圆波??= 主层 + 速度因子边带?? + 2×因子数）',
    aster.bodies.every((body) => body.orbitalWaveform.size === 1 + 2 * body.definition.speedFactors.length),
  );
  // ??= 唯一真相：天体分量链注入信号????速度因子从分量链重建（罗盘编辑即刻改变天空）
  const injectedGraph = new SignalGraph();
  aster.applyCelestialWaveforms(injectedGraph);
  check(
    '天体分量注入信号图（多层周转圆链?',
    injectedGraph.componentLayerCount('sun.year') >= 3 && injectedGraph.componentLayerCount('moon.orbit') >= 3,
    `sun=${injectedGraph.componentLayerCount('sun.year')} moon=${injectedGraph.componentLayerCount('moon.orbit')}`,
  );
  aster.update(0.016, noon, injectedGraph);
  check(
    '??= 唯一真相（分量链 ??速度因子重建，地??2 因子?',
    earthBody.definition.speedFactors.length >= 2,
    `factors=${earthBody.definition.speedFactors.length}`,
  );
  aster.update(0.016, noon, new SignalGraph());
  check('天文系统更新不抛错（含天??星空/凌日检测）', true);
  check('天体自转为周转圆分量（含逆行负频率）', aster.bodies.some((body) => body.rotationWaveform.size > 0));

  // 0°0° 本初子午线回归：12:00 为白�??4:00 为黑夜（smoothstep 域外�??bug 修复?
  aster.latitudeDegrees = 0;
  aster.longitudeDegrees = 0;
  aster.update(0.016, noon, new SignalGraph());
  const noonDaylight = aster.daylightFactor;
  aster.update(0.016, midnight, new SignalGraph());
  const midnightDaylight = aster.daylightFactor;
  check('0°0° 正午为白昼（daylight=1?', noonDaylight > 0.99, `daylight=${noonDaylight.toFixed(3)}`);
  check('0°0° 午夜为黑夜（daylight=0?', midnightDaylight < 0.01, `daylight=${midnightDaylight.toFixed(3)}`);
  aster.latitudeDegrees = 30;
}

/* ---------- 历法（节??朔望/闰月/物候） ---------- */
console.log('历法:');
{
  const { AsterSystem } = await import('../src/astronomy/aster');
  const { Calendar } = await import('../src/astronomy/calendar');
  const { Timestamp, NANOS_PER_DAY } = await import('../src/camera/time');
  const aster = new AsterSystem();
  const calendar = new Calendar(aster);
  const noonJune = new Timestamp(9303n, NANOS_PER_DAY / 2n);
  check('夏至太阳黄经 ??90°', Math.abs(aster.sunEclipticLongitude(noonJune) - 90) < 2, `lon=${aster.sunEclipticLongitude(noonJune).toFixed(2)}`);
  const winterSolstice = new Timestamp(9486n, BigInt(Math.round(0.71 * Number(NANOS_PER_DAY))));
  check('冬至太阳黄经 ??270°', Math.abs(aster.sunEclipticLongitude(winterSolstice) - 270) < 2, `lon=${aster.sunEclipticLongitude(winterSolstice).toFixed(2)}`);
  check('夏至日节气为「夏�?', calendar.solarTerm(noonJune).name === '夏至', calendar.solarTerm(noonJune).name);
  const lichun = new Timestamp(9167n, NANOS_PER_DAY / 2n); // 2025-02-05
  check('立春后节气为「立�?', calendar.solarTerm(lichun).name === '立春', calendar.solarTerm(lichun).name);
  // 朔望月：伸角 29.53 天周?
  const elongationA = aster.moonElongationRadians(noonJune);
  const elongationB = aster.moonElongationRadians(new Timestamp(9303n, NANOS_PER_DAY / 2n + BigInt(Math.round(29.530588 * 86400 * 1e9))));
  check('朔望周期 ??29.53 ?', Math.abs(elongationA - elongationB) < 0.05, `diff=${Math.abs(elongationA - elongationB).toFixed(4)}`);
  // 2025 年冬至恰在腊月（冬月初一 11/20、腊月初一 12/20，冬??12/21 落入腊月?
  const monthOfSolstice = calendar.lunarMonth(winterSolstice);
  check('冬至所在月为腊月（2025 实况?', monthOfSolstice.number === 12, monthOfSolstice.name);
  // 立春所在月为正月（寅月?
  const monthOfLichun = calendar.lunarMonth(new Timestamp(9167n + 12n, NANOS_PER_DAY / 2n));
  check('立春所在月为正月（寅月?', monthOfLichun.number === 1, monthOfLichun.name);
  // 概念能量 = similarity 十二基准总和之实部（原始和，禁止 max/平均；负??= ????绝）
  const grassSpring = calendar.conceptEnergy('�?, noonJune);
  const noonScores = calendar.stemScores(noonJune);
  check(
    '草能??= 自洽度原始和（乙?',
    Math.abs(grassSpring - noonScores.similarity[1].real) < 1e-12,
    `p=${grassSpring.toFixed(3)}`,
  );
  check(
    '树能??= 自洽度原始和（甲?',
    Math.abs(calendar.conceptEnergy('�?, noonJune) - noonScores.similarity[0].real) < 1e-12,
    `p=${calendar.conceptEnergy('�?, noonJune).toFixed(3)}`,
  );
  check(
    '能量为加权原始和（∈ [�?173.25, 21]，负�?= �?绝；禁止 max/平均�?,
    grassSpring >= -3 * (3 + 2 + 1 + 1)
      && grassSpring <= 3 * (3 + 2 + 1 + 1)
      && calendar.conceptEnergy('�?, noonJune) <= 3 * (3 + 2 + 1 + 1),
    `p=${grassSpring.toFixed(3)}`,
  );
  check(
    '十天干能量互不相同（禁止平均数——评分随相位而变?',
    new Set(noonScores.similarity.map((score) => score.real.toFixed(6))).size >= 2,
  );
  check(
    '雷与树同源（甲：在天为雷、在地为树）',
    Math.abs(calendar.conceptEnergy('�?, noonJune) - calendar.conceptEnergy('�?, noonJune)) < 1e-9,
  );
  check('当地节气：立春日为「立�?', calendar.solarTerm(lichun).name === '立春', calendar.solarTerm(lichun).name);
  // 经度算子拆分：经度只作时差偏移（日算子），不影响节气（年算子为全球太阳黄??+ 纬度缩放?
  const termAngleBefore = calendar.termAngleRadians(lichun);
  const termNameBefore = calendar.solarTerm(lichun).name;
  aster.longitudeDegrees = 120;
  const termAngleAfter = calendar.termAngleRadians(lichun);
  const termNameAfter = calendar.solarTerm(lichun).name;
  aster.longitudeDegrees = 0;
  check(
    '经度不影响节气（东经 120° 节气相位与名称不变）',
    Math.abs(termAngleBefore - termAngleAfter) < 1e-9 && termNameBefore === termNameAfter,
    `Δ=${(termAngleBefore - termAngleAfter).toFixed(6)} name=${termNameBefore}`,
  );
  // 雷暴/暴雨等级??..3，无除法阈值分级）：S.real ??0 ??0；强??= real + |imaginary|：≥10 ??3、≥6 ??2、≥2 ?1
  const thunderLevel = calendar.stormLevel(0, noonJune); // ??= ??
  const rainLevel = calendar.stormLevel(9, noonJune); // ??= ?
  const thunderSimilarity = noonScores.similarity[0];
  const thunderStrength = thunderSimilarity.real + Math.abs(thunderSimilarity.imaginary);
  const expectedLevel = thunderSimilarity.real <= 0
    ? 0
    : thunderStrength >= 10 ? 3 : thunderStrength >= 6 ? 2 : thunderStrength >= 2 ? 1 : 0;
  check(
    '雷暴等级 = similarity 总评分阈值分级（0..3?',
    thunderLevel === expectedLevel && rainLevel >= 0 && rainLevel <= 3,
    `thunder=${thunderLevel} rain=${rainLevel}`,
  );
  check(
    'similarity 总和 = 加权原始和（�?�?3×(360+30+1+1/12)，禁止平均数�?,
    noonScores.similarity.every((score) => score.magnitude() <= 3 * (3 + 2 + 1 + 1) + 1e-9),
  );
  // 十天干概率（similarity 评分??强度（tendency 评分）——天??地理系统的输?
  const probabilities = calendar.stemProbabilities(noonJune);
  const intensities = calendar.stemIntensities(noonJune);
  check(
    '十天干概�?强度齐备且为加权原始和（�?[�?173.25, 21]�?,
    probabilities.length === 10 && intensities.length === 10
      && probabilities.every((value) => value >= -3 * (3 + 2 + 1 + 1) && value <= 3 * (3 + 2 + 1 + 1))
      && intensities.every((value) => value >= -3 * (3 + 2 + 1 + 1) && value <= 3 * (3 + 2 + 1 + 1)),
  );
  check(
    '概率 = 自洽度加权和 / 强度 = 倾向实部加权和（禁止 max/平均�?,
    probabilities[0] === noonScores.similarity[0].real && intensities[0] === noonScores.tendency[0].real,
  );
  // 地球周转圆组已恢?
  const { SignalGraph } = await import('../src/mathematics/signals');
  const graph = new SignalGraph();
  check(
    '地球周转圆组恢复（earth.daylight / earth.season?',
    graph.componentIds().includes('earth.daylight') && graph.componentIds().includes('earth.season'),
  );
  // 十大天体周转圆分量居罗盘首位（月球绕地公转紧随地球之后）
  const celestialIds = [
    'sun.year', 'mercury.orbit', 'venus.orbit', 'earth.orbit', 'moon.orbit',
    'mars.orbit', 'jupiter.orbit', 'saturn.orbit', 'uranus.orbit', 'neptune.orbit',
  ];
  const componentIds = graph.componentIds();
  check('十大天体周转圆分量齐?', celestialIds.every((id) => componentIds.includes(id)));
  check('天体分量居罗盘首位且月球绕地公转紧跟地球（前 10 项）', componentIds.slice(0, 10).every((id, index) => id === celestialIds[index]));
  check('月球绕地公转标签更新', graph.getLabel('moon.orbit') === '月球·绕地公转');
  // 干支四柱??000-01-01 = 戊午日；2025 = 乙巳年；23:00 = 壬子时（子时?
  const epochGanzhi = calendar.ganzhi(new Timestamp(0n, 0n));
  const noonGanzhi = calendar.ganzhi(noonJune);
  const midnightGanzhi = calendar.ganzhi(new Timestamp(0n, BigInt(Math.round(23 * 3600 * 1e9))));
  check('干支日柱??000-01-01 = 戊午', epochGanzhi.day === '戊午', epochGanzhi.day);
  check('干支年柱??025 = 乙巳', noonGanzhi.year === '乙巳', noonGanzhi.year);
  check('干支时柱??3:00 = 壬子', midnightGanzhi.hour === '壬子', midnightGanzhi.hour);
  // 四柱在甲寅锚定轮的序号（评分机制的相位来源）：年 26（庚辰）、日 4（戊午）?3:00 时柱 58（壬子）
  const epochPillars = calendar.pillarIndices(new Timestamp(0n, 0n));
  const midnightPillars = calendar.pillarIndices(new Timestamp(0n, BigInt(Math.round(23 * 3600 * 1e9))));
  check(
    '四柱轮序号：2000 年柱 26 / 日柱 4 / 23:00 时柱 58',
    epochPillars[0] === 26 && epochPillars[2] === 4 && midnightPillars[3] === 58,
    `pillars=${epochPillars.join(',')} midnight=${midnightPillars.join(',')}`,
  );
  // 干支四柱 = 经纬度当地时间：东经 120°??8 时）??时柱向后??4 个时?
  aster.longitudeDegrees = 120;
  const localMidnightPillars = calendar.pillarIndices(new Timestamp(0n, BigInt(Math.round(23 * 3600 * 1e9))));
  aster.longitudeDegrees = 0;
  const localHourShift = ((localMidnightPillars[3] - midnightPillars[3]) % 12 + 12) % 12;
  check('干支时柱随经度偏移（东经 120° = +8 ??= 4 时辰?', localHourShift === 4, `shift=${localHourShift}`);
  // 时间反解（设置面板三种历法调时）
  const chronoBack = calendar.chronoDate(calendar.chronoTimestamp(2025, 6, 21, 12, 0));
  check(
    'chrono 反解往返：2025-06-21 12:00',
    chronoBack.year === 2025 && chronoBack.month === 6 && chronoBack.day === 21 && chronoBack.hour === 12,
    `${chronoBack.year}-${chronoBack.month}-${chronoBack.day} ${chronoBack.hour}`,
  );
  const lunarNoon = calendar.lunarDate(noonJune);
  const lunarMonthInfo = calendar.lunarMonth(noonJune);
  const lunarRound = calendar.lunarTimestamp(
    lunarNoon.yearNumber, lunarMonthInfo.number, lunarMonthInfo.isLeap, lunarNoon.dayNumber, 4,
  );
  const lunarRoundBack = lunarRound === null ? null : calendar.lunarDate(lunarRound);
  check(
    '农历反解往返：年月日一?',
    lunarRoundBack !== null
      && lunarRoundBack.dayNumber === lunarNoon.dayNumber
      && lunarRoundBack.monthName === lunarNoon.monthName,
    lunarRoundBack === null ? 'null' : lunarRoundBack.monthName,
  );
  const noonPillars = calendar.pillarIndices(noonJune);
  const ganzhiRound = calendar.ganzhiTimestamp(
    noonPillars[0], noonPillars[1], noonPillars[2], 4, noonJune.totalNanoseconds(),
  );
  const ganzhiRoundBack = ganzhiRound === null ? null : calendar.pillarIndices(ganzhiRound);
  check(
    '干支反解往返：四柱一?',
    ganzhiRoundBack !== null
      && ganzhiRoundBack[0] === noonPillars[0]
      && ganzhiRoundBack[1] === noonPillars[1]
      && ganzhiRoundBack[2] === noonPillars[2]
      && ganzhiRoundBack[3] === noonPillars[3],
    ganzhiRoundBack === null ? 'null' : ganzhiRoundBack.join(','),
  );
  const { Trees } = await import('../src/mathematics/itsing');
  check(
    '四柱序号 ??干支名还原（年月日时??ganzhi 一致）',
    Trees.at(epochPillars[0]).toLabel() === epochGanzhi.year
      && Trees.at(epochPillars[1]).toLabel() === epochGanzhi.month
      && Trees.at(epochPillars[2]).toLabel() === epochGanzhi.day
      && Trees.at(epochPillars[3]).toLabel() === epochGanzhi.hour,
    `${Trees.at(epochPillars[1]).toLabel()} vs ${epochGanzhi.month}`,
  );
  // chrono 历法：day 0 = 2000-01-01；夏??= 2025-06-21 12:00:00
  const epochChrono = calendar.chronoDate(new Timestamp(0n, 0n));
  const noonChrono = calendar.chronoDate(noonJune);
  check(
    'chrono 历法：day 0 = 2000-01-01',
    epochChrono.year === 2000 && epochChrono.month === 1 && epochChrono.day === 1,
  );
  check(
    'chrono 历法：夏??= 2025-06-21 12:00:00',
    noonChrono.year === 2025 && noonChrono.month === 6 && noonChrono.day === 21
      && noonChrono.hour === 12 && noonChrono.minute === 0 && noonChrono.second === 0,
    `${noonChrono.year}-${noonChrono.month}-${noonChrono.day} ${noonChrono.hour}:${noonChrono.minute}:${noonChrono.second}`,
  );
  // 农历：黄帝纪年偏??-2697??026 = 4723 ??2025 = 4722）；日序 1..30；时??= 十二时辰
  const noonLunar = calendar.lunarDate(noonJune);
  check('农历年：2025 = 4722（黄帝纪??-2697 偏移?', noonLunar.yearNumber === 4722, `year=${noonLunar.yearNumber}`);
  check(
    '农历日序与日名（1..30 内）',
    noonLunar.dayNumber >= 1 && noonLunar.dayNumber <= 30 && noonLunar.dayName.length >= 2,
    `${noonLunar.monthName}${noonLunar.dayName}`,
  );
  check('农历日序??025-06-21 = 五月廿七（模型朔日）', noonLunar.dayNumber === 27, `${noonLunar.monthName}${noonLunar.dayName}`);
  check('农历时辰：正??= 午时', noonLunar.hourName === '午时', noonLunar.hourName);
  const lunar2026 = calendar.lunarDate(new Timestamp(9668n, NANOS_PER_DAY / 2n)); // 2026-06-21
  check('农历年：2026 = 4723（黄帝纪年）', lunar2026.yearNumber === 4723, `year=${lunar2026.yearNumber}`);
  // ??= 戊（土）：能??= 戊天干相位对十二基准 similarity 总和的实部（原始和，禁止 max/平均??
  const mountainSummer = calendar.conceptEnergy('�?, noonJune);
  check(
    '山能??= 自洽度原始和（戊?',
    Math.abs(mountainSummer - noonScores.similarity[4].real) < 1e-12,
    `p=${mountainSummer.toFixed(3)}`,
  );
}

/* ---------- 易经周期族（Cycle/Boundary 定序周期轮） ---------- */
console.log('易经:');
{
  const {
    Unary, UnaryNames, Binary, BinaryNames, Ternary, TernaryNames,
    Quaternary, QuaternaryNames, QuaternaryBeasts, Quinary, QuinaryNames,
    Octonary, OctonaryNames, Trunks, BranchNames, Branches,
    Climates, ClimateNames, Nayins, NayinNames, Trees, TreeNames,
    Hexagrams, HexagramNames,
  } = await import('../src/mathematics/itsing');
  check('太极为无极（Unary 周期 1?', Unary.at(0).toLabel() === '无极' && UnaryNames[0] === '无极');
  check('阴阳排序（阳·阴）', Binary.at(0).toLabel() === '�? && BinaryNames[1] === '�?);
  check('三才排序（天·人·地?', TernaryNames.join('') === '天人�?);
  check('四象排序（少阳·老阳·少阴·老阴?', QuaternaryNames.join('') === '少阳老阳少阴老阴');
  check('四象配灵兽（青龙…玄武）', QuaternaryBeasts[0] === '青龙' && QuaternaryBeasts[3] === '玄武');
  check('五行排序（木火土金水?', QuinaryNames.join('') === '木火土金�?);
  check('八卦排序（震巽艮离乾坤兑坎）', OctonaryNames.join('') === '震巽艮离乾坤兑坎');
  check(
    '??= 天干??0° / ??= 180°',
    Trunks.at(0).argument() === 0 && Math.abs(Trunks.at(5).argument() - Math.PI) < 1e-9,
  );
  check('地支排序（寅起丑止）', Branches.at(0).toLabel() === '�? && BranchNames[11] === '�?);
  check('节气轮排序（立春起大寒止?', Climates.at(0).toLabel() === '立春' && ClimateNames[23] === '大寒');
  check(
    '纳音排序（甲寅大溪水起、癸丑桑柘木止）',
    Nayins.at(0).toLabel() === '大溪�? && Nayins.at(29).toLabel() === '桑柘�?,
  );
  check(
    '干支排序（甲寅起癸丑止；4=戊午 / 51=乙巳?',
    Trees.at(0).toLabel() === '甲寅' && Trees.at(59).toLabel() === '癸丑'
      && Trees.at(4).toLabel() === '戊午' && Trees.at(51).toLabel() === '乙巳',
  );
  check(
    '六十四卦按八卦顺序（0=震震 / 63=坎坎?',
    Hexagrams.at(0).toLabel() === '震震' && HexagramNames[63] === '坎坎',
  );
  check(
    '十二周期轮齐备（冻结单例?',
    Object.isFrozen(Unary) && Object.isFrozen(Ternary) && Object.isFrozen(Quaternary)
      && Object.isFrozen(Quinary) && Object.isFrozen(Octonary) && Object.isFrozen(Trunks)
      && Object.isFrozen(Branches) && Object.isFrozen(Climates) && Object.isFrozen(Nayins)
      && Object.isFrozen(Trees) && Object.isFrozen(Hexagrams) && Object.isFrozen(Binary),
  );
  check(
    '节气轮角度：立春 0° / 春分 π/4',
    Climates.at(0).argument() === 0 && Math.abs(Climates.at(3).argument() - Math.PI / 4) < 1e-12,
  );
  // 相位投影语义??Boundary.similarity 承载（单位复数）：同??real=1、反??real=??、正?imag=±1
  const jiaBoundary = Trunks.at(0).toBoundary();
  check(
    'Boundary 相位投影：同??real=1 / 反相 real=??',
    closeEnough(jiaBoundary.similarity(Trunks.at(0).toBoundary()).real, 1, 1e-12)
      && closeEnough(jiaBoundary.similarity(Trunks.at(5).toBoundary()).real, -1, 1e-12),
  );
  const { Scoring } = await import('../src/mathematics/scoring');
  const scoring = new Scoring();
  const alignedTendency = scoring.tendencyScore(0, [0, 0, 0, 0]);
  const opposedTendency = scoring.tendencyScore(Math.PI, [0, 0, 0, 0]);
  const weightedTotal = 3 * (3 + 2 + 1 + 1);
  check(
    'tendency 总评分（十二基准·柱加权）：同�?= (21, 0)、反�?= (�?173.25, 0)',
    Math.abs(alignedTendency.real - weightedTotal) < 1e-9 && Math.abs(alignedTendency.imaginary) < 1e-9
      && Math.abs(opposedTendency.real + weightedTotal) < 1e-9 && Math.abs(opposedTendency.imaginary) < 1e-9,
    `T=${alignedTendency.real.toFixed(2)}+${alignedTendency.imaginary.toFixed(2)}i`,
  );
  check(
    '日干自比跳过（甲 11 项、其�?12 项）',
    Math.abs(scoring.stemScores([0, 0, 0, 0]).similarity[0].real - (weightedTotal - 1)) < 1e-9
      && Math.abs(scoring.similarityScore(0, [0, 0, 0, 0]).real - weightedTotal) < 1e-9,
  );
  const alignedSimilarity = scoring.similarityScore(0, [0, 0, 0, 0]);
  const orthogonalSimilarity = scoring.similarityScore(Math.PI / 2, [0, 0, 0, 0]);
  check(
    'similarity 总评分（柱加权·禁止平均数）：同相 real=21、正�?imaginary=�?173.25（强度方向）',
    Math.abs(alignedSimilarity.real - weightedTotal) < 1e-9 && Math.abs(alignedSimilarity.imaginary) < 1e-9
      && Math.abs(orthogonalSimilarity.real) < 1e-9 && Math.abs(orthogonalSimilarity.imaginary + weightedTotal) < 1e-9,
    `S=${orthogonalSimilarity.real.toFixed(3)}+${orthogonalSimilarity.imaginary.toFixed(3)}i`,
  );
  const stemCycleScores = scoring.cycleScores(10, [0, 1, 2, 3]);
  check(
    '十天干评分齐备（柱加权和，模 �?21�?,
    stemCycleScores.similarity.length === 10 && stemCycleScores.tendency.length === 10
      && stemCycleScores.similarity.every((score) => score.magnitude() <= weightedTotal + 1e-9)
      && stemCycleScores.tendency.every((score) => score.magnitude() <= weightedTotal + 1e-9),
  );
  check(
    '�?绝语义：四柱反相（己亥）�?能量/强度为负、等�?= 0；同�?= 21',
    scoring.energyOf(0, [45, 45, 45, 45]) < 0 && scoring.intensityOf(0, [45, 45, 45, 45]) < 0
      && scoring.stormLevelOf(0, [45, 45, 45, 45]) === 0
      && closeEnough(scoring.energyOf(0, [0, 0, 0, 0]), weightedTotal, 1e-6),
  );
  check(
    '能量 = 柱加权和（禁�?max/平均）：同相 = 21、正�?�?0、反�?= �?173.25',
    closeEnough(scoring.energyOf(0, [0, 0, 0, 0]), weightedTotal, 1e-6)
      && Math.abs(scoring.energyOf(Math.PI / 2, [0, 0, 0, 0])) < 1e-9
      && closeEnough(scoring.energyOf(Math.PI, [0, 0, 0, 0]), -weightedTotal, 1e-6),
  );
}

/* ---------- 周期轮与边界（Cycle/Boundary 高级类） ---------- */
console.log('周期??');
{
  const { Cycle, Boundary } = await import('../src/mathematics/itsing');
  const stems = new Cycle(0, ['�?, '�?, '�?, '�?, '�?, '�?, '�?, '�?, '�?, '�?], '天干');
  check('Cycle 符号标识（Symbol.for?', stems.Cycle === Symbol.for('Cycle'));
  check('Cycle 回卷??2 ??2 / -1 ??末位?', stems.at(12).toIndex() === 2 && stems.at(-1).toLabel() === '�?);
  check('Cycle at/toLabel/argument（只读不改自身）', stems.at(3).toLabel() === '�?
    && closeEnough(stems.at(3).argument(), (2 * Math.PI * 3) / 10, 1e-12) && stems.toIndex() === 0);
  const halfCycle = new Cycle(1, ['?', '?'], '');
  check('Cycle.toComplex = 单位圆方向（1/2 周期 ?????',
    closeEnough(halfCycle.toComplex().real, -1, 1e-9) && closeEnough(halfCycle.toComplex().imaginary, 0, 1e-9));
  check('next/previous 默认步长 1', stems.next().toIndex() === 1 && stems.previous().toIndex() === 9);
  check('next/previous 带偏?', stems.next(3n).toIndex() === 3 && stems.previous(2n).toIndex() === 8);
  check('resample(index) 归一化（2 ??2?', new Cycle(5, stems.toPool(), '').resample(2n).toIndex() === 2);
  check('resample(start, end) 对齐偏移?? 对齐 0 ??0?', new Cycle(5, stems.toPool(), '').resample(5n, 0n).toIndex() === 0);
  check('resample(index, start, end) 显式映射?? ??5 对齐 ??7?', new Cycle(5, stems.toPool(), '').resample(2n, 5n, 0n).toIndex() === 7);
  const boundary = stems.at(2).toBoundary();
  check('Boundary 符号标识 + 冻结不可?', boundary.Boundary === Symbol.for('Boundary') && Object.isFrozen(boundary));
  check('Boundary.similarity 单点（同??= 1?', closeEnough(boundary.similarity(stems.at(2).toBoundary()).real, 1, 1e-12));
  check(
    'Boundary.similarity 数组求和（空 = 0、双??= 2?',
    boundary.similarity([]).real === 0
      && closeEnough(boundary.similarity([stems.at(2).toBoundary(), stems.at(2).toBoundary()]).real, 2, 1e-12),
  );
  check('Boundary.tendency 数组求和（双??= 2?',
    closeEnough(boundary.tendency([stems.at(2).toBoundary(), stems.at(2).toBoundary()]).real, 2, 1e-12));
  check('Boundary.project（自身投??= 自身?',
    closeEnough(boundary.project(stems.at(2).toBoundary()).real, Math.cos((2 * Math.PI * 2) / 10), 1e-12));
  check('Boundary.resample 跨周期（2 ??0?', BigInt(boundary.resample(new Cycle(0, ['?', '?'], ''))) === 0n);
  check('toPrimitive（Cycle bigint/string?', BigInt(stems.at(4)) === 4n && String(stems.at(1)) === '�?);
}

/* ---------- 黎曼季节函数（年结构??---------- */
console.log('季节:');
{
  const { createSeasonalFunction, solarDeclination, riemannSeasonStrength } = await import('../src/mathematics/earth');
  const { Complex } = await import('../src/mathematics/epicycle');
  const seasonal = createSeasonalFunction(new Complex(0, 0)); // 赤道，经?
0
  const winter = seasonal(0);
  check('季节函数 w_z(0)=0', winter.real === 0 && winter.imaginary === 0, `w=${winter.real}`);
  const latitudeDegrees = 30;
  const seasonal30 = createSeasonalFunction(new Complex(0, (latitudeDegrees * Math.PI) / 180));
  const summer = seasonal30(Math.PI / 2);
  check('w_z(π/2)=1/cosφ（纬??30°?', Math.abs(summer.real - 1 / Math.cos((latitudeDegrees * Math.PI) / 180)) < 1e-9, `w=${summer.real.toFixed(4)}`);
  const polar = createSeasonalFunction(new Complex(0, Math.PI / 2));
  check('极点季节奇点 w=?', !Number.isFinite(polar(0).real));
  const declination = solarDeclination(Math.PI / 2);
  check('太阳赤纬 δ(π/2)=23.44°', Math.abs(declination - (23.44 * Math.PI) / 180) < 1e-9, `δ=${((declination * 180) / Math.PI).toFixed(3)}°`);
  const poleStrength = riemannSeasonStrength(new Complex(0, Math.PI / 2), Math.PI / 2);
  check('极点季节强度 Q=0', Math.abs(poleStrength) < 1e-9, `Q=${poleStrength.toFixed(6)}`);
  // 算子拆分：经度只入时差算子（日，λ/15 小时）；纬度算子（年）不含经度——节气与经度无关
  const seasonalAtZeroLongitude = createSeasonalFunction(new Complex(0, 0))(1.2);
  const seasonalAtEastLongitude = createSeasonalFunction(new Complex(120, 0))(1.2);
  check(
    '纬度算子不含经度（节气与经度无关?',
    Math.abs(seasonalAtZeroLongitude.real - seasonalAtEastLongitude.real) < 1e-12,
    `w=${seasonalAtZeroLongitude.real.toFixed(4)}`,
  );
}

/* ---------- 地理（地形与植被）构??---------- */
console.log('地理:');
{
  const { Vector3 } = await import('three');
  const { Mountain } = await import('../src/geography/mountain');
  const mountain = new Mountain();
  const height = mountain.heightAt(0, 0);
  check('地形高度有限且非?', Number.isFinite(height) && height >= 0, `h=${height.toFixed(2)}`);
  const ridgeHeight = mountain.heightAt(-170, -170);
  check('观景高坡高于平地', ridgeHeight > height, `ridge=${ridgeHeight.toFixed(2)}`);
  const lightDirection = new Vector3(-0.5, 0.7, -0.5).normalize();
  const moonDirection = new Vector3(0, -1, 0);
  const cameraPosition = new Vector3(0, 2, 0);
  // 海拔 = 基高（频谱合成）+ 投影能量 × 变换栈动态层（能量线性）
  mountain.update(1, lightDirection, moonDirection, cameraPosition, 1, 0);
  const heightZero = mountain.heightAt(200, 40);
  mountain.update(1, lightDirection, moonDirection, cameraPosition, 1, 0.5);
  const heightHalf = mountain.heightAt(200, 40);
  mountain.update(1, lightDirection, moonDirection, cameraPosition, 1, 1);
  const heightFull = mountain.heightAt(200, 40);
  check(
    '海拔随投影能量线性（h(1)−h(0.5) = h(0.5)−h(0)?',
    Math.abs((heightFull - heightHalf) - (heightHalf - heightZero)) < 1e-6,
    `Δ=${(heightFull - heightHalf).toFixed(3)} vs ${(heightHalf - heightZero).toFixed(3)}`,
  );
  const terrainMesh = mountain.group.children[0] as unknown as {
    material: { uniforms: Record<string, { value: number }> };
  };
  check(
    'GPU 海拔 uniform：能量同步、拉普拉斯衰减常数已标定',
    terrainMesh.material.uniforms.uElevationEnergy.value === 1
      && terrainMesh.material.uniforms.uLaplaceDecay.value > 0,
    `energy=${terrainMesh.material.uniforms.uElevationEnergy.value} decay=${terrainMesh.material.uniforms.uLaplaceDecay.value}`,
  );
  const { PlantSystem } = await import('../src/geography/plant');
  const plants = new PlantSystem(mountain, { grassCount: 300 });
  check('草地构建（实例化?', plants.group.children.length >= 1);
  const { Tree } = await import('../src/geography/tree');
  const trees = new Tree(mountain, { count: 4 });
  check('树木构建（圆柱树??球簇树冠变体?', trees.group.children.length >= 2, `children=${trees.group.children.length}`);
  const trunkGeometry = trees.group.children[0].geometry;
  trunkGeometry.computeBoundingBox();
  check(
    '树干??4.0（常年结构，不再被物候画没）',
    trunkGeometry.boundingBox !== null && Math.abs(trunkGeometry.boundingBox.max.y - 4.0) < 1e-9,
    `trunkTop=${trunkGeometry.boundingBox?.max.y.toFixed(2)}`,
  );
  const canopyGeometry = trees.group.children[1].geometry;
  canopyGeometry.computeBoundingBox();
  check(
    '树冠悬于干顶之上（几何最??y > 1，不落地?',
    canopyGeometry.boundingBox !== null && canopyGeometry.boundingBox.min.y > 1,
    `minY=${canopyGeometry.boundingBox?.min.y.toFixed(2)}`,
  );
  const { Flower } = await import('../src/geography/flower');
  const flowers = new Flower(mountain, { flowerCount: 10, dandelionCount: 6 });
  check('花卉构建（小??蒲公英）', flowers.group.children.length >= 2);
}

/* ---------- 天气/地理（黄帝内经十天干象） ---------- */
console.log('天气/地理:');
{
  const { WeatherSystem } = await import('../src/astronomy/weather');
  const { GeographySystem } = await import('../src/geography/geometry');
  const { Timestamp } = await import('../src/camera/time');
  // 合成输入：全 0.5 概率/强度、窗?1、白昼、无雨信号、风信号 1
  const neutralInputs = {
    daylight: 1,
    probabilities: Array(10).fill(0.5),
    intensities: Array(10).fill(0.5),
    windows: Array(10).fill(1),
    rainSignal: 0,
    windSignal: 1,
  };
  const weatherSystem = new WeatherSystem();
  const neutralWeather = weatherSystem.update(1, new Timestamp(9303n, 0n), neutralInputs);
  // 事件模型：输�?= 事件能量（等�?3），等级 �?1..3 �?能量 �?{0, 1/3, 2/3, 1}
  const isEventEnergy = (value: number): boolean =>
    [0, 1 / 3, 2 / 3, 1].some((level) => Math.abs(value - level) < 1e-12);
  check(
    '天气（事件模型）：云 = 己事件能量（等级/3�?,
    isEventEnergy(neutralWeather.cloud),
    `cloud=${neutralWeather.cloud.toFixed(3)}`,
  );
  check(
    '天气：风 = 乙事件能�?× 信号 × 昼夜',
    isEventEnergy(neutralWeather.wind),
    `wind=${neutralWeather.wind.toFixed(3)}`,
  );
  check('天气：无雨信�?�?雨雪�?0', neutralWeather.rain === 0 && neutralWeather.snow === 0);
  check(
    '天气：雷 = 甲事件能量，与雷暴等级一�?,
    isEventEnergy(neutralWeather.thunder)
      && (neutralWeather.thunderstormLevel > 0) === (neutralWeather.thunder > 0),
    `thunder=${neutralWeather.thunder.toFixed(3)} level=${neutralWeather.thunderstormLevel}`,
  );
  check(
    '天气：丙·火能�?= 丙事件能量（等级/3�?,
    isEventEnergy(neutralWeather.summerEnergy),
    `summer=${neutralWeather.summerEnergy.toFixed(3)}`,
  );
  // 多天气共存：十天干概率全 1 �?同一次更新内全部事件同时命中（能�?= 2/3，强�?0.5 �?等级 2�?  const allOnInputs = {
    daylight: 1,
    probabilities: Array(10).fill(1),
    intensities: Array(10).fill(0.5),
    windows: Array(10).fill(1),
    rainSignal: 1,
    windSignal: 1,
  };
  const allOnWeather = new WeatherSystem().update(1, new Timestamp(9303n, 0n), allOnInputs);
  check(
    '多天气共存：�?�?�?�?�?冬同时激�?,
    Math.abs(allOnWeather.thunder - 2 / 3) < 1e-12
      && Math.abs(allOnWeather.wind - 2 / 3) < 1e-12
      && Math.abs(allOnWeather.cloud - 2 / 3) < 1e-12
      && Math.abs(allOnWeather.rain - 2 / 3) < 1e-12
      && Math.abs(allOnWeather.summerEnergy - 2 / 3) < 1e-12
      && Math.abs(allOnWeather.waterLevel - 2 / 3) < 1e-12
      && allOnWeather.thunderstormLevel === 2,
    `thunder=${allOnWeather.thunder.toFixed(2)} rain=${allOnWeather.rain.toFixed(2)}`,
  );
  // 概率 0 �?永不触发任何天气事件（连�?24 小时掷骰；用新实例避免前序事件残留）
  const calmInputs = { ...neutralInputs, probabilities: Array(10).fill(0) };
  const calmSystem = new WeatherSystem();
  let calmStorm = 0;
  let calmCloud = 0;
  let calmWind = 0;
  let calmThunder = 0;
  for (let hour = 0; hour < 24; hour++) {
    const calm = calmSystem.update(1, new Timestamp(9303n, BigInt(Math.round(hour * 3600e9))), calmInputs);
    calmStorm = calm.thunderstormLevel;
    calmCloud = calm.cloud;
    calmWind = calm.wind;
    calmThunder = calm.thunder;
  }
  check('概率 0 �?�?�?风永不触�?, calmStorm === 0 && calmCloud === 0 && calmWind === 0 && calmThunder === 0);
  // 严寒（丙·夏窗 0、壬·冬旺、癸·雨旺）→ 气温 < 0 �?雨转�?  const winterInputs = { ...neutralInputs, rainSignal: 1 };
  winterInputs.windows[2] = 0;
  winterInputs.probabilities[8] = 1;
  winterInputs.intensities[8] = 1;
  winterInputs.probabilities[9] = 1;
  winterInputs.intensities[9] = 1;
  const snowyWeather = new WeatherSystem().update(1, new Timestamp(9303n, 0n), winterInputs);
  check(
    '严寒（冬旺）�?气温 < 0、雨转雪',
    snowyWeather.temperatureCelsius < -10 && snowyWeather.snow > 0,
    `T=${snowyWeather.temperatureCelsius.toFixed(1)}°C snow=${snowyWeather.snow.toFixed(3)}`,
  );
  // 地理：树能量 = 甲概率×强度×窗
  const neutralGeography = new GeographySystem().update({
    daylight: 1,
    probabilities: Array(10).fill(0.5),
    intensities: Array(10).fill(0.5),
    windows: Array(10).fill(1),
    temperatureCelsius: 0,
    rain: 0,
  });
  check(
    '地理：树能量 = 甲概率×强度×窗',
    Math.abs(neutralGeography.treeEnergy - 0.25) < 1e-12,
    `tree=${neutralGeography.treeEnergy.toFixed(3)}`,
  );
  const polarNightGeography = new GeographySystem().update({
    daylight: 0,
    probabilities: Array(10).fill(0.5),
    intensities: Array(10).fill(0.5),
    windows: [0, 0, 0, 0, 1, 1, 1, 1, 1, 1], // 木火窗归零（极夜：θ_c = π 与甲/??丁反相）
    temperatureCelsius: -30,
    rain: 0.4,
  });
  check(
    '极夜没有木（????花能??= 0，自然涌现）',
    polarNightGeography.treeEnergy === 0 && polarNightGeography.grassEnergy === 0 && polarNightGeography.flowerEnergy === 0,
  );
  check('极夜??湿色活跃（辛/癸）', polarNightGeography.frostTint > 0 && polarNightGeography.wetTint > 0);
}

/* ---------- 天空天气视觉（第一批：暮光/彩虹/阴云??---------- */
console.log('天空天气视觉:');
{
  const { AsterSystem } = await import('../src/astronomy/aster');
  const { SignalGraph } = await import('../src/mathematics/signals');
  const { Timestamp } = await import('../src/camera/time');
  const aster = new AsterSystem();
  const graph = new SignalGraph();
  const skyUniforms = (): Record<string, { value: number }> => {
    const skyMesh = aster.group.children.find((child) => child.renderOrder === -1000);
    const material = (skyMesh as { material: { uniforms: Record<string, { value: number }> } }).material;
    return material.uniforms;
  };
  const atmosphereFull = {
    dewAmount: 0.5,
    lampGlow: 0.5,
    twilightChannel: 1,
    rainbowChannel: 1,
    overcastChannel: 1,
  };

  // 北极圈（lat 66°N）夏至：太阳最低点 ??.56°（略低于地平线）??午夜民用暮光??  // 00:30 ??00:36 太阳正在升起 ??黎明色（露偏置）> 0、黄昏色 = 0
  aster.latitudeDegrees = 66;
  aster.longitudeDegrees = 0;
  const preDawn = new Timestamp(9303n, BigInt(Math.round(0.5 * 3600e9)));
  const rising = new Timestamp(9303n, BigInt(Math.round(0.6 * 3600e9)));
  aster.update(1, preDawn, graph, 0.1, 0, 0, 0, atmosphereFull);
  aster.update(60, rising, graph, 0.1, 0, 0, 0, atmosphereFull);
  const dawnAmount = skyUniforms().uDawnAmount.value;
  const duskAmount = skyUniforms().uDuskAmount.value;
  check(
    '北极圈夏至午夜：升日 ??黎明??> 0.4',
    dawnAmount > 0.4 && dawnAmount <= 1,
    `dawn=${dawnAmount.toFixed(3)}`,
  );
  check('升日期间黄昏??= 0', duskAmount === 0, `dusk=${duskAmount.toFixed(3)}`);

  // 正午（lat 30°N 夏至 83.4°）→ 无暮光（太阳远高于地平线?
  aster.latitudeDegrees = 30;
  const noon = new Timestamp(9303n, BigInt(Math.round(12 * 3600e9)));
  aster.update(1, noon, graph, 0.1, 0, 0, 0, atmosphereFull);
  check(
    '正午高太????无暮?',
    skyUniforms().uDawnAmount.value === 0 && skyUniforms().uDuskAmount.value === 0,
  );

  // 清晨 08:00 UT（太??~36°，雨??0.8、云?0.3）→ 彩虹强度 > 0
  const morning = new Timestamp(9303n, BigInt(Math.round(8 * 3600e9)));
  aster.update(1, morning, graph, 0.3, 0.8, 0, 0, atmosphereFull);
  const morningRainbow = skyUniforms().uRainbowStrength.value;
  check('晨雨低角太阳 ??彩虹强度 > 0', morningRainbow > 0.01 && morningRainbow < 0.9, `r=${morningRainbow.toFixed(3)}`);
  aster.update(1, morning, graph, 0.3, 0.8, 0, 0, { ...atmosphereFull, rainbowChannel: 0 });
  check('sky.rainbow 通道归零 ??彩虹消失', skyUniforms().uRainbowStrength.value === 0);

  // 深夜（太????6°）→ 无昼光，彩虹?0（即使雨量满格）
  const midnight = new Timestamp(9303n, 0n);
  aster.update(1, midnight, graph, 0.3, 0.8, 0, 0, atmosphereFull);
  check('深夜雨量满格 ??彩虹仍为 0', skyUniforms().uRainbowStrength.value === 0);
}

/* ---------- 事件层视觉（第二批：雨滴/雪片 + 雷暴闪电??---------- */
console.log('事件层视??');
{
  const { Precipitation } = await import('../src/astronomy/precipitation');
  const { Lightning } = await import('../src/astronomy/lightning');
  const { Timestamp } = await import('../src/camera/time');
  const groundSampler = (x: number, z: number): number => 10 + 0.01 * x - 0.005 * z;
  const cameraPosition = { x: 0, y: 20, z: 0 };

  const precipitation = new Precipitation(groundSampler);
  precipitation.update(0.016, cameraPosition, 0, 0, 0.4);
  check('无雨????雨幕隐藏', !precipitation.group.visible);
  precipitation.update(0.016, cameraPosition, 0.8, 0, 0.4);
  const rainMaterial = (precipitation.group.children[0] as { material: { opacity: number } }).material;
  check('下雨 ??雨幕可见且不透明', precipitation.group.visible && rainMaterial.opacity > 0.2);
  for (let index = 0; index < 2000; index++) {
    precipitation.update(0.016, cameraPosition, 0.9, 0, 0.6);
  }
  const rainPositions = (
    precipitation.group.children[0] as { geometry: { getAttribute: (name: string) => { array: Float32Array } } }
  ).geometry.getAttribute('position').array;
  let rainBounded = true;
  for (let index = 0; index < rainPositions.length; index++) {
    if (!Number.isFinite(rainPositions[index])) {
      rainBounded = false;
      break;
    }
  }
  for (let index = 1; index < rainPositions.length; index += 3) {
    if (rainPositions[index] < -12 || rainPositions[index] > 34) {
      rainBounded = false;
      break;
    }
  }
  check('雨丝 2000 帧后顶点有限且在 [地面−相?? 云顶] 带内（落地回收）', rainBounded);
  // 雨量分等级：小雨 < 中雨 < 大雨（不透明度递增?
  const rainOpacityAt = (amount: number): number => {
    precipitation.update(0.016, cameraPosition, amount, 0, 0.4);
    return rainMaterial.opacity;
  };
  const lightRainOpacity = rainOpacityAt(0.1);
  const mediumRainOpacity = rainOpacityAt(0.5);
  const heavyRainOpacity = rainOpacityAt(0.9);
  check(
    '雨量分等级：大雨 > 中雨 > 小雨（雨丝不透明度）',
    heavyRainOpacity > mediumRainOpacity && mediumRainOpacity > lightRainOpacity,
    `light=${lightRainOpacity.toFixed(3)} medium=${mediumRainOpacity.toFixed(3)} heavy=${heavyRainOpacity.toFixed(3)}`,
  );
  // 雪量分等级（雪花比同等级雨更不透明?
  const snowOpacityAt = (amount: number): number => {
    precipitation.update(0.016, cameraPosition, 0, amount, 0.4);
    return rainMaterial.opacity;
  };
  check('雪量分等级：大雪 > 小雪', snowOpacityAt(0.8) > snowOpacityAt(0.15));

  const lightning = new Lightning(groundSampler);
  let calmPeak = 0;
  for (let step = 0; step < 400; step++) {
    const stamp = new Timestamp(9303n, BigInt(Math.round(step * 0.05 * 1e9)));
    calmPeak = Math.max(calmPeak, lightning.update(0.05, stamp, 0, 0.5, cameraPosition));
  }
  check('无雷????永不闪光', calmPeak === 0);
  let stormPeak = 0;
  for (let step = 0; step < 400; step++) {
    const stamp = new Timestamp(9303n, BigInt(Math.round(step * 0.05 * 1e9)));
    stormPeak = Math.max(stormPeak, lightning.update(0.05, stamp, 2, 0.6, cameraPosition));
  }
  check('雷暴 2 ??20 秒内闪光强度 > 0.5', stormPeak > 0.5, `peak=${stormPeak.toFixed(3)}`);
  const boltPositions = (
    lightning.group.children[0] as { geometry: { getAttribute: (name: string) => { array: Float32Array } } }
  ).geometry.getAttribute('position').array;
  check(
    '闪电折线顶点有限且非零（中点位移生成?',
    boltPositions.every((value: number) => Number.isFinite(value)) && boltPositions.some((value: number) => value !== 0),
  );
  // 分等级：3 级雷暴比 1 级更密集（固定时间步与时间戳种子，确定性）
  const countFlashes = (level: number, seconds: number): number => {
    const bolt = new Lightning(groundSampler);
    let count = 0;
    let previousStrength = 0;
    for (let step = 0; step < seconds * 20; step++) {
      const stamp = new Timestamp(9303n, BigInt(Math.round(step * 0.05 * 1e9)));
      const strength = bolt.update(0.05, stamp, level, 0.6, cameraPosition);
      if (strength > 0.5 && previousStrength <= 0.5) count += 1;
      previousStrength = strength;
    }
    return count;
  };
  const levelOneFlashes = countFlashes(1, 40);
  const levelThreeFlashes = countFlashes(3, 40);
  check(
    '雷暴分等级：3 级比 1 级闪光更密集',
    levelThreeFlashes > levelOneFlashes,
    `level1=${levelOneFlashes} level3=${levelThreeFlashes}`,
  );
}

/* ---------- 丁达尔光束（第三批） ---------- */
console.log('丁达尔光??');
{
  const { GodRaySystem } = await import('../src/astronomy/godray');
  const groundSampler = (x: number, z: number): number => 10 + 0.01 * x - 0.005 * z;
  const sunDirection = { x: 0.6, y: 0.3, z: 0.7 };
  const cameraPosition = { x: 0, y: 20, z: 0 };
  const godRaySystem = new GodRaySystem(groundSampler);
  godRaySystem.update(0.016, cameraPosition, sunDirection, 0, 0.4);
  check('无雨雾低角光 ??光束隐藏', !godRaySystem.group.visible);
  godRaySystem.update(0.016, cameraPosition, sunDirection, 0.7, 0.5);
  const godRayUniforms = (
    godRaySystem.group.children[0] as { material: { uniforms: { uOpacity: { value: number } } } }
  ).material.uniforms;
  check('雨雾低角????光束可见且强度同?', godRaySystem.group.visible && godRayUniforms.uOpacity.value > 0.5);
  let godRayPositionsFinite = true;
  for (let frame = 0; frame < 500; frame++) {
    cameraPosition.x += 0.1;
    godRaySystem.update(0.016, cameraPosition, sunDirection, 0.7, 0.6);
    for (const child of godRaySystem.group.children) {
      const position = (child as { position: { x: number; y: number; z: number } }).position;
      if (!Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z)) {
        godRayPositionsFinite = false;
        break;
      }
    }
  }
  check('光束 500 帧后顶点有限且跟随相?', godRayPositionsFinite && godRaySystem.group.position.x > 49);
}

/* ---------- 露水粒子 + 任务调度 ---------- */
console.log('露水粒子:');
{
  const { Dew } = await import('../src/astronomy/dew');
  const groundSampler = (x: number, z: number): number => 10 + 0.01 * x - 0.005 * z;
  const cameraPosition = { x: 0, y: 20, z: 0 };
  const dew = new Dew(groundSampler);
  dew.update(0.016, cameraPosition, 0, 0.5);
  check('无露 ??露珠隐藏', !dew.group.visible);
  dew.update(0.016, cameraPosition, 0.8, 0.5);
  check('黎明露水 ??露珠可见', dew.group.visible);
  dew.update(0.016, cameraPosition, 0.8, 0);
  check('夜间无露珠（修复夜间白色闪烁方块?', !dew.group.visible);
  let dewPositionsFinite = true;
  for (let frame = 0; frame < 300; frame++) {
    dew.update(0.016, cameraPosition, 0.8, 0.5);
    const positions = (
      dew.group.children[0] as { geometry: { getAttribute: (name: string) => { array: Float32Array } } }
    ).geometry.getAttribute('position').array;
    for (let index = 0; index < positions.length; index++) {
      if (!Number.isFinite(positions[index])) {
        dewPositionsFinite = false;
        break;
      }
    }
  }
  check('露珠 300 帧后吸附地形且顶点有?', dewPositionsFinite);
}

console.log('任务调度:');
{
  const { Task } = await import('../src/render/task');
  const highOrder: number[] = [];
  const lowOrder: number[] = [];
  const task = new Task({ frameBudgetMilliseconds: 2 });
  for (let index = 0; index < 5; index++) task.add(() => highOrder.push(index), 'high');
  for (let index = 0; index < 3; index++) task.add(() => lowOrder.push(index), 'low');
  await new Promise((resolve) => setTimeout(resolve, 150));
  check('高优先级（rAF 帧预算）任务全部执行且保?', highOrder.join(',') === '0,1,2,3,4', highOrder.join(','));
  check('低优先级（requestIdleCallback）任务全部执行且保序', lowOrder.join(',') === '0,1,2', lowOrder.join(','));
  check('队列清空', task.pendingCount() === 0);
  const cleared: number[] = [];
  task.add(() => cleared.push(1), 'high');
  task.add(() => cleared.push(2), 'low');
  task.clear();
  await new Promise((resolve) => setTimeout(resolve, 50));
  check('clear 清空未执行任?', cleared.length === 0);
}

/* ---------- 篝火 + 风粒??---------- */
console.log('篝火与风:');
{
  const { Fire } = await import('../src/astronomy/fire');
  const { Wind } = await import('../src/astronomy/wind');
  const groundSampler = (x: number, z: number): number => 10 + 0.01 * x - 0.005 * z;
  const cameraPosition = { x: 0, y: 20, z: 0 };

  const fire = new Fire(groundSampler);
  fire.update(0.016, 0, 0.8);
  const fireUniforms = (
    fire.group.children[fire.group.children.length - 1] as { material: { uniforms: { uOpacity: { value: number } } } }
  ).material.uniforms;
  check('丙火衰（能量 0????火星熄灭', fireUniforms.uOpacity.value === 0);
  fire.update(0.016, 0.9, 0.8);
  check('丙火????火星上升可见', fireUniforms.uOpacity.value > 0.3, `opacity=${fireUniforms.uOpacity.value.toFixed(3)}`);
  let firePositionsFinite = true;
  for (let frame = 0; frame < 300; frame++) {
    fire.update(0.016, 0.9, 0.8);
    const positions = (
      fire.group.children[fire.group.children.length - 1] as {
        geometry: { getAttribute: (name: string) => { array: Float32Array } };
      }
    ).geometry.getAttribute('position').array;
    for (let index = 0; index < positions.length; index++) {
      if (!Number.isFinite(positions[index])) {
        firePositionsFinite = false;
        break;
      }
    }
  }
  check('火星 300 帧后顶点有限（升腾回收）', firePositionsFinite);

  const wind = new Wind();
  wind.update(0.016, cameraPosition, 0, 0.8);
  check('无风 ??气流线隐?', !wind.group.visible);
  wind.update(0.016, cameraPosition, 0.8, 0.8);
  const windMaterial = (wind.group.children[0] as { material: { opacity: number } }).material;
  check('大风 ??气流线可?', wind.group.visible && windMaterial.opacity > 0.1);
  const windOpacityAt = (amount: number): number => {
    wind.update(0.016, cameraPosition, amount, 0.8);
    return windMaterial.opacity;
  };
  const lightWind = windOpacityAt(0.12);
  const mediumWind = windOpacityAt(0.5);
  const strongWind = windOpacityAt(0.9);
  check(
    '风量分等级：大风 > 中风 > 微风（气流线不透明度）',
    strongWind > mediumWind && mediumWind > lightWind,
    `light=${lightWind.toFixed(3)} medium=${mediumWind.toFixed(3)} strong=${strongWind.toFixed(3)}`,
  );
  let windPositionsFinite = true;
  for (let frame = 0; frame < 300; frame++) {
    wind.update(0.016, cameraPosition, 0.9, 0.8);
    const positions = (wind.group.children[0] as { geometry: { getAttribute: (name: string) => { array: Float32Array } } })
      .geometry.getAttribute('position').array;
    for (let index = 0; index < positions.length; index++) {
      if (!Number.isFinite(positions[index])) {
        windPositionsFinite = false;
        break;
      }
    }
  }
  check('气流??300 帧后顶点有限（出盒回卷）', windPositionsFinite);
}

/* ---------- 纬度生物群落（四柱干支评??+ Task 缓慢重绘??---------- */
console.log('纬度生物群落:');
{
  const { biomeAt } = await import('../src/geography/biome');
  check('北极苔原（|纬度| > 66°?', biomeAt(70, 10, 1) === 'Arctic');
  check('高山带压过纬度（海拔 > 26?', biomeAt(20, 30, 1) === 'Arctic');
  check('寒温带针叶林??0°~66°?', biomeAt(55, 10, 1) === 'Boreal');
  check('温带阔叶林（23°~50° 湿润?', biomeAt(40, 10, 1) === 'Temperate');
  check('中纬度少????干旱灌丛', biomeAt(40, 10, 0.1) === 'Arid');
  check('亚热带（10°~23°?', biomeAt(15, 10, 1) === 'Subtropical');
  check('热带雨林??°~10°?', biomeAt(5, 10, 1) === 'Tropical');

  const { Mountain } = await import('../src/geography/mountain');
  const { Tree } = await import('../src/geography/tree');
  const { PlantSystem } = await import('../src/geography/plant');
  const { Task } = await import('../src/render/task');
  const mountain = new Mountain();
  const task = new Task();
  const lightDirection = new THREE.Vector3(0, 1, 0);
  const cameraPosition = new THREE.Vector3(0, 10, 0);
  const matrixMagnitude = (array: Float32Array): number => {
    // ?3×3 旋转/缩放部分（排除平移分量）
    let maximum = 0;
    for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      maximum = Math.max(maximum, Math.abs(array[index]));
    }
    return maximum;
  };

  // 纬度 70° ??北极群落：全部树??= 单锥变体（球冠网格缩为不可见），?Task 高优先级重建
  const trees = new Tree(mountain, { count: 40, task });
  trees.update(0.016, 0, 1, lightDirection, cameraPosition, 1, (void 0), { latitudeDegrees: 70, wetness: 1 });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const coneMatrix = (trees.group.children[1] as { instanceMatrix: { array: Float32Array } }).instanceMatrix.array;
  const sphereMatrix = (trees.group.children[3] as { instanceMatrix: { array: Float32Array } }).instanceMatrix.array;
  check(
    '北极群落重建：树??= 单锥变体（球冠网格缩为不可见?',
    matrixMagnitude(coneMatrix) > 0.1 && matrixMagnitude(sphereMatrix) < 1e-3,
  );
  // 甲木死绝（能?0）→ 树仍常驻（荣枯由 shader 物候缩放，不整株移除——修复「树消失」）
  trees.update(0.016, 0, 1, lightDirection, cameraPosition, 0, (void 0), { latitudeDegrees: 70, wetness: 1 });
  await new Promise((resolve) => setTimeout(resolve, 100));
  check('甲木死绝 ??树仍常驻（物候缩放荣枯，不整株移除）', matrixMagnitude(coneMatrix) > 0.1);

  // 极地草：y 尺度 ??[0.35, 0.65]（短密）
  const plants = new PlantSystem(mountain, { grassCount: 2000, task });
  plants.update(0.016, 0, 1, lightDirection, cameraPosition, 1, (void 0), { latitudeDegrees: 70, wetness: 1 });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const grassMatrix = (plants.group.children[0] as { instanceMatrix: { array: Float32Array } }).instanceMatrix.array;
  check('极地草叶短（y 尺度 0.35..0.65?', grassMatrix[5] >= 0.35 && grassMatrix[5] <= 0.65, `scaleY=${grassMatrix[5].toFixed(3)}`);
}

console.log(failures === 0 ? '\n全部通过 �? : `\n${failures} 项失??✗`);
process.exit(failures === 0 ? 0 : 1);
