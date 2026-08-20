/**
 * troika-three-text 本地类型声明（该包 UMD 入口未附带声明文件）。
 */
declare module 'troika-three-text' {
  import * as THREE from 'three';

  export class Text extends THREE.Mesh {
    text: string;
    fontSize: number;
    color: string | number;
    anchorX: string | number;
    anchorY: string | number;
    renderOrder: number;
    sync(callback?: () => void): void;
    dispose(): void;
  }
}
