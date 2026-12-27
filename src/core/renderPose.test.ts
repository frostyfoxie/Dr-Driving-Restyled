import assert from 'node:assert/strict';
import test from 'node:test';
import { interpolatePlayerPose, lerpAngleDeg, PlayerPose } from './renderPose';

test('lerpAngleDeg wraps cleanly across 0/360 boundary', () => {
  assert.equal(lerpAngleDeg(355, 5, 0.5), 0);
  assert.ok(Math.abs(lerpAngleDeg(5, 355, 0.5) - 0) < 1e-9);
  assert.ok(Math.abs(lerpAngleDeg(350, 10, 0.25) - 355) < 1e-9);
});

test('interpolatePlayerPose preserves rigid pitch vector between (x,y) and (cx,cy)', () => {
  const prev: PlayerPose = { x: 10, y: 20, cx: 10, cy: 18.95, angle: 358, angDistance: 10, pitch: 1.05 };
  const curr: PlayerPose = { x: 12, y: 18, cx: 12, cy: 16.95, angle: 2, angDistance: 22, pitch: 1.05 };
  const out: PlayerPose = { x: 0, y: 0, cx: 0, cy: 0, angle: 0, angDistance: 0, pitch: 0 };

  interpolatePlayerPose(prev, curr, 0.5, out);
  assert.equal(out.x, 11);
  assert.equal(out.y, 19);
  assert.ok(Math.abs(out.angle - 0) < 1e-9);
  assert.ok(Math.abs(out.cx - 11) < 1e-9);
  assert.ok(Math.abs(out.cy - 17.95) < 1e-9);
  assert.equal(out.angDistance, 16);
  const dist = Math.hypot(out.cx - out.x, out.cy - out.y);
  assert.ok(Math.abs(dist - 1.05) < 1e-9);
});
