import { DEG2RAD } from './math';
import { World } from './world';

export interface PlayerPose {
  x: number;
  y: number;
  cx: number;
  cy: number;
  angle: number;
  angDistance: number;
  pitch: number;
}

export interface TrafficPose {
  visible: boolean;
  x: number;
  y: number;
  angle: number;
  angDistance: number;
}

export interface WorldPoseSnapshot {
  player: PlayerPose;
  cars: TrafficPose[];
}

export function lerpAngleDeg(a: number, b: number, t: number): number {
  let diff = ((b - a + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  let r = a + diff * t;
  r = ((r % 360) + 360) % 360;
  return r;
}

export function captureWorldPose(w: World): WorldPoseSnapshot {
  const p = w.player;
  return {
    player: {
      x: p.x,
      y: p.y,
      cx: p.cx,
      cy: p.cy,
      angle: p.angle,
      angDistance: p.angDistance,
      pitch: p.pitch,
    },
    cars: w.cars.map((c) => ({
      visible: c.visible,
      x: c.rec.c.x,
      y: c.rec.c.y,
      angle: c.angle,
      angDistance: c.angDistance,
    })),
  };
}

export function copyWorldPoseInto(w: World, out: WorldPoseSnapshot): void {
  const p = w.player;
  out.player.x = p.x;
  out.player.y = p.y;
  out.player.cx = p.cx;
  out.player.cy = p.cy;
  out.player.angle = p.angle;
  out.player.angDistance = p.angDistance;
  out.player.pitch = p.pitch;
  for (let i = 0; i < w.cars.length; i++) {
    const src = w.cars[i];
    const dst = out.cars[i];
    dst.visible = src.visible;
    dst.x = src.rec.c.x;
    dst.y = src.rec.c.y;
    dst.angle = src.angle;
    dst.angDistance = src.angDistance;
  }
}

export function interpolatePlayerPose(
  prev: PlayerPose,
  curr: PlayerPose,
  alpha: number,
  out: PlayerPose
): PlayerPose {
  const t = Math.max(0, Math.min(1, alpha));
  const x = prev.x + (curr.x - prev.x) * t;
  const y = prev.y + (curr.y - prev.y) * t;
  const angle = lerpAngleDeg(prev.angle, curr.angle, t);
  const rad = DEG2RAD * angle;
  const pitch = curr.pitch;
  out.x = x;
  out.y = y;
  out.angle = angle;
  out.pitch = pitch;
  out.cx = x + Math.sin(rad) * pitch;
  out.cy = y - Math.cos(rad) * pitch;
  out.angDistance = prev.angDistance + (curr.angDistance - prev.angDistance) * t;
  return out;
}
