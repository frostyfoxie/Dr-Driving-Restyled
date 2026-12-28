import assert from 'node:assert/strict';
import test from 'node:test';
import { GridDir } from './math';
import { Mission } from './mission';
import { defaultSave } from './save';
import { TrafficCar } from './traffic';
import { MODE_PLAYING, World } from './world';

test('car ahead signals and yields lane when player flashes high beams or honks', () => {
  const save = defaultSave();
  save.rightDriver = false;
  const w = new World(0, 42);
  w.mission = Mission.OpenWorld;
  w.initMap(save);
  w.prepareRace(save);
  for (const c of w.cars) c.visible = false;

  // Player heading north (angle 0 -> dir (0, -1)) at lane 0 (x = 1961.6)
  w.player.setCar(0, 14 * 140 + 1.6, 20 * 140 + 80, 0);
  const ahead = w.cars[0];
  ahead.set(0, 2, 14, 20, new GridDir(0, -1), -55, 0, 10, 28, 36, false);

  const triggered = ahead.reactToPlayerSignal(
    w.player.cx,
    w.player.cy,
    0,
    -1,
    'flash',
    w.cars,
    {
      circleCur: w.player.circleCur,
      cx: w.player.cx,
      cy: w.player.cy,
      angle: 0,
      vx: 0,
      vy: -14,
      speed: 14,
      blinker: 0,
      braking: false,
    }
  );
  assert.equal(triggered, true, 'car ahead should yield to player high-beam flash');
  assert.equal(ahead.laneTarget, 1, 'car should shift out of fast lane to lane 1');
  assert.notEqual(ahead.blinker, 0, 'yielding car should activate its turn indicator');
});

test('faster car behind player flashes white lights to request overtake', () => {
  const car = new TrafficCar();
  const dir = new GridDir(0, -1); // heading -Y
  // offset -60 with dir (0, -1) places car at y = 20*140 + 60 = 2860
  car.set(0, 3, 14, 20, dir, -60, 0, 10, 42, 46, false);

  const pView = {
    circleCur: [],
    cx: 14 * 140 + 1.6,
    cy: 20 * 140 + 44, // 16m ahead of traffic car in same lane (y = 2844)
    angle: 0,
    vx: 0,
    vy: -6,
    speed: 6,
    blinker: 0,
    braking: false,
  };

  car.flashCooldown = 0;
  car.update(0.05, pView, [], [car], { openWorld: true, isNight: true, rightDriver: false, elapsed: 1 });
  assert.ok(car.flashTimer > 0 && car.flashLevel > 0.5, 'car behind slow player should flash white headlamps');
});

test('open world collision separates player and traffic cleanly and car recovers', () => {
  const save = defaultSave();
  save.rightDriver = false;
  const w = new World(0, 99);
  w.mission = Mission.OpenWorld;
  w.initMap(save);
  w.prepareRace(save);
  for (const c of w.cars) c.visible = false;

  // Place player overlapping a moving traffic car (dir (0,-1), offset -49 -> y = 2849, x = 1964.8)
  w.player.setCar(0, 14 * 140 + 4.8, 20 * 140 + 50, 0);
  w.player.v.x = 0;
  w.player.v.y = -8;
  const hitCar = w.cars[0];
  hitCar.set(0, 2, 14, 20, new GridDir(0, -1), -49, 1, 10, 18, 32, false);

  const startDist = Math.hypot(w.player.cx - hitCar.rec.c.x, w.player.cy - hitCar.rec.c.y);
  w.update(0.05, MODE_PLAYING, { accel: false, brake: false, steer: 0 });
  const afterDist = Math.hypot(w.player.cx - hitCar.rec.c.x, w.player.cy - hitCar.rec.c.y);

  assert.equal(hitCar.state, 'recovering', 'struck car should enter recovering state instead of wedging');
  assert.equal(hitCar.emergency, true, 'struck car should activate hazard lights');
  assert.ok(afterDist > startDist, 'collision must separate both vehicles cleanly');

  // Step past recovery time and confirm normal driving resumes
  for (let i = 0; i < 35; i++) {
    w.update(0.05, MODE_PLAYING, { accel: false, brake: false, steer: 0 });
  }
  assert.equal(hitCar.state, 'cruise', 'traffic car should resume normal cruising after recovery');
});

test('open world scales traffic density for smooth, balanced, and ultra modes', () => {
  const save = defaultSave();
  const countFor = (mode: 'smooth' | 'balanced' | 'ultra'): number => {
    const w = new World(0, 123);
    w.setGraphicsTrafficTarget(mode);
    w.mission = Mission.OpenWorld;
    w.initMap(save);
    w.prepareRace(save);
    return w.cars.filter((c) => c.visible).length;
  };
  const smoothCount = countFor('smooth');
  const balancedCount = countFor('balanced');
  const ultraCount = countFor('ultra');
  assert.ok(smoothCount > balancedCount, `expected smooth (${smoothCount}) > balanced (${balancedCount})`);
  assert.ok(balancedCount > ultraCount, `expected balanced (${balancedCount}) > ultra (${ultraCount})`);
});
