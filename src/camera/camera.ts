/**
 * 周期数学 · 相机（camera/camera.ts）—— 第一人称相机控制器：走 / 跑 / 跳 + 鼠标视角。
 * 地面高度由 GroundSampler（地形高度场）提供，站在地表。
 */
import * as THREE from 'three';

export interface InputState {
  forward: number;
  right: number;
  run: boolean;
  jump: boolean;
}

export interface GroundSampler {
  heightAt(x: number, z: number): number;
}

const EYE_HEIGHT = 1.7;
const PITCH_LIMIT = 1.53;

export class CameraController {
  camera: THREE.PerspectiveCamera;
  position = new THREE.Vector3(0, EYE_HEIGHT, 10);
  yaw = 0;
  pitch = -0.06;
  onGround = true;
  eyeHeight = EYE_HEIGHT;
  walkSpeed = 4;
  runSpeed = 7.5;
  jumpSpeed = 7.5;
  gravity = 22;
  groundSampler: GroundSampler | null = null;

  private velocity = new THREE.Vector3();

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    this.position.set(0, EYE_HEIGHT, 10);
  }

  /** 指针锁定下的鼠标视角增量 */
  addLook(deltaX: number, deltaY: number): void {
    this.yaw -= deltaX * 0.0021;
    this.pitch = Math.min(PITCH_LIMIT, Math.max(-PITCH_LIMIT, this.pitch - deltaY * 0.0021));
  }

  update(deltaTime: number, input: InputState): void {
    const speed = input.run ? this.runSpeed : this.walkSpeed;
    const cosineYaw = Math.cos(this.yaw);
    const sineYaw = Math.sin(this.yaw);
    const forwardX = -sineYaw;
    const forwardZ = -cosineYaw;
    const rightX = cosineYaw;
    const rightZ = -sineYaw;
    const wishX = forwardX * input.forward + rightX * input.right;
    const wishZ = forwardZ * input.forward + rightZ * input.right;
    const wishLength = Math.hypot(wishX, wishZ) || 1;
    this.velocity.x = (wishX / wishLength) * speed;
    this.velocity.z = (wishZ / wishLength) * speed;

    if (input.jump && this.onGround) {
      this.velocity.y = this.jumpSpeed;
      this.onGround = false;
    }
    this.velocity.y -= this.gravity * deltaTime;
    this.position.x += this.velocity.x * deltaTime;
    this.position.y += this.velocity.y * deltaTime;
    this.position.z += this.velocity.z * deltaTime;

    const groundHeight = this.groundSampler ? this.groundSampler.heightAt(this.position.x, this.position.z) : 0;
    const floor = groundHeight + this.eyeHeight;
    if (this.position.y <= floor) {
      this.position.y = floor;
      this.velocity.y = 0;
      this.onGround = true;
    }

    this.camera.position.copy(this.position);
    this.camera.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
  }
}
