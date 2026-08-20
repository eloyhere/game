/**
 * 周期数学 · 渲染管线（render/pipeline.ts）—— 渲染器 + 后处理 + 分辨率 + 抗锯齿算法。
 * GPU 加速（powerPreference: high-performance）；抗锯齿算法：none / msaa / fxaa / smaa，
 * 切换时重建渲染器（MSAA）与 EffectComposer 管线（FXAA/SMAA）。
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { SettingsStore } from '../settings';

export class RenderPipeline {
  canvas: HTMLCanvasElement;
  /** 渲染器重建后回调（重新绑定画布事件） */
  onCanvasChanged: ((canvas: HTMLCanvasElement) => void) | null = null;

  private settings: SettingsStore;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private fxaaPass: ShaderPass | null = null;

  constructor(settings: SettingsStore, scene: THREE.Scene, camera: THREE.PerspectiveCamera, mount: HTMLElement) {
    this.settings = settings;
    this.scene = scene;
    this.camera = camera;
    this.canvas = mount.querySelector<HTMLCanvasElement>('#view')!;
    this.renderer = this.createRenderer();
    this.rebuildComposer();
  }

  applyResolution(): void {
    const height = Math.round(720 + (1440 - 720) * this.settings.data.resolution);
    const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
    const width = Math.round(height * aspect);
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    if (this.composer) {
      this.composer.setSize(width, height);
      if (this.fxaaPass) {
        this.fxaaPass.material.uniforms['resolution'].value.set(1 / width, 1 / height);
      }
    }
  }

  rebuildForAntialiasMode(): void {
    if (this.composer) {
      this.composer.dispose();
      this.composer = null;
      this.fxaaPass = null;
    }
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    const newCanvas = document.createElement('canvas');
    newCanvas.id = 'view';
    this.canvas.replaceWith(newCanvas);
    this.canvas = newCanvas;
    this.renderer = this.createRenderer();
    this.rebuildComposer();
    this.applyResolution();
    if (this.onCanvasChanged) this.onCanvasChanged(this.canvas);
  }

  render(): void {
    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private createRenderer(): THREE.WebGLRenderer {
    const renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: this.settings.data.antialiasMode === 'msaa',
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    return renderer;
  }

  private rebuildComposer(): void {
    if (this.settings.data.antialiasMode === 'fxaa') {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.fxaaPass = new ShaderPass(FXAAShader);
      this.composer.addPass(this.fxaaPass);
      this.composer.addPass(new OutputPass());
    } else if (this.settings.data.antialiasMode === 'smaa') {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new SMAAPass());
      this.composer.addPass(new OutputPass());
    }
  }
}
