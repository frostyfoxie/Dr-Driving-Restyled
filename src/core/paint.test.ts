import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { CameraRigDynamics, CarChassisDynamics } from '../game/carRigPhysics';
import { MOOD_PRESETS } from '../game/sky';
import { DEFAULT_CAR_COLORS, normalizeHexColor, PAINT_PRESETS, resolveCarPaintHex } from './paint';
import { defaultSave, loadSaveFromJson, saveToJson } from './save';
import { Phase, Session, SessionInput } from './session';
import { World } from './world';

test('normalizeHexColor accepts 6-digit hex and rejects invalid values', () => {
  assert.equal(normalizeHexColor('#C8121B'), '#c8121b');
  assert.equal(normalizeHexColor('  #1250CC '), '#1250cc');
  assert.equal(normalizeHexColor('#fff'), null);
  assert.equal(normalizeHexColor('red'), null);
  assert.equal(normalizeHexColor(''), null);
  assert.equal(normalizeHexColor(null), null);
});

test('resolveCarPaintHex returns saved override or factory default', () => {
  const colors = ['', '', '', '', '', '', '', '', ''];
  assert.equal(resolveCarPaintHex(1, colors), DEFAULT_CAR_COLORS[1]);
  assert.equal(resolveCarPaintHex(1, colors), '#d4a23e');
  assert.equal(resolveCarPaintHex(7, colors), '#c8ced8');
  assert.equal(resolveCarPaintHex(8, colors), '#14161a');
  colors[6] = '#C8121B';
  assert.equal(resolveCarPaintHex(6, colors), '#c8121b');
  colors[8] = '#D4A23E';
  assert.equal(resolveCarPaintHex(8, colors), '#d4a23e');
  colors[6] = 'not-a-color';
  assert.equal(resolveCarPaintHex(6, colors), DEFAULT_CAR_COLORS[6]);
});

test('PAINT_PRESETS includes requested swatches', () => {
  const labels = PAINT_PRESETS.map((p) => p.label);
  for (const required of ['Red', 'Green', 'Royal Blue', 'Gold', 'Black', 'White']) {
    assert.ok(labels.includes(required), `Missing preset: ${required}`);
  }
});

test('saveToJson and loadSaveFromJson round-trip custom carColors safely', () => {
  const save = defaultSave();
  save.carColors[1] = '#1250CC';
  save.carColors[6] = '#166438';
  save.carColors[2] = 'invalid';

  const raw = saveToJson(save);
  const loaded = loadSaveFromJson(raw);

  assert.equal(loaded.carColors[1], '#1250cc');
  assert.equal(loaded.carColors[6], '#166438');
  assert.equal(loaded.carColors[2], '');
  assert.equal(loaded.carColors[0], '');
});

test('sceneMood defaults to morning and round-trips safely', () => {
  const save = defaultSave();
  assert.equal(save.sceneMood, 'morning');

  const round = loadSaveFromJson(saveToJson(save));
  assert.equal(round.sceneMood, 'morning');

  save.sceneMood = 'night';
  assert.equal(loadSaveFromJson(saveToJson(save)).sceneMood, 'night');

  const badJson = JSON.stringify({ version: '1.0', sSceneMood: 'invalid' });
  assert.equal(loadSaveFromJson(badJson).sceneMood, 'morning');
});

test('graphicsMode defaults to balanced and round-trips safely', () => {
  const save = defaultSave();
  assert.equal(save.graphicsMode, 'balanced');

  for (const mode of ['smooth', 'balanced', 'ultra'] as const) {
    save.graphicsMode = mode;
    assert.equal(loadSaveFromJson(saveToJson(save)).graphicsMode, mode);
  }

  const badJson = JSON.stringify({ version: '1.0', sGraphicsMode: 'extreme' });
  assert.equal(loadSaveFromJson(badJson).graphicsMode, 'balanced');
});

test('cameraRig, liveReflections, and smoke settings default to false and round-trip safely', () => {
  const save = defaultSave();
  assert.equal(save.cameraRig, false);
  assert.equal(save.liveReflections, false);
  assert.equal(save.smoke, false);

  save.cameraRig = true;
  save.liveReflections = true;
  save.smoke = true;
  const loaded = loadSaveFromJson(saveToJson(save));
  assert.equal(loaded.cameraRig, true);
  assert.equal(loaded.liveReflections, true);
  assert.equal(loaded.smoke, true);
});

test('steering wheel centers quickly, braking stops promptly, and gear shifts up to 11 m/s', () => {
  const save = defaultSave();
  const world = new World(4);
  world.initMap(save);
  world.prepareRace(save);
  const session = new Session(world);
  session.phase = Phase.Playing;
  session.wheelAngle = 360;

  const neutralInput: SessionInput = {
    accel: false,
    brake: false,
    steer: 0,
    wheelHeld: false,
    horn: false,
    blinkerLeft: false,
    blinkerRight: false,
    hazard: false,
    camera: false,
    gear: null,
    mirrorBack: false,
    mirrorLeft: false,
    mirrorRight: false,
    pause: false,
  };

  for (let i = 0; i < 30; i++) {
    session.frame(1 / 60, neutralInput, save);
  }
  assert.equal(session.wheelAngle, 0, 'Wheel should auto-center within 0.5s even at low speed');

  world.speed = 9.0;
  world.player.v.x = 0;
  world.player.v.y = -9.0;
  session.frame(1 / 60, { ...neutralInput, gear: 1 }, save);
  assert.equal(world.gear, 1, 'Should allow gear shift at 9 m/s');

  world.speed = 25.0;
  world.player.v.x = 0;
  world.player.v.y = -25.0;
  for (let i = 0; i < 60; i++) {
    session.frame(1 / 60, { ...neutralInput, brake: true }, save);
  }
  assert.ok(world.speed < 2.0, `Brakes should slow car sharply within 1s (got ${world.speed})`);
});

test('Camera Rig keeps interior hood locked in camera space during braking, cornering, and bumps', () => {
  const save = defaultSave();
  const world = new World(4);
  world.initMap(save);
  world.prepareRace(save);

  const chassisDyn = new CarChassisDynamics();
  const cameraDyn = new CameraRigDynamics();
  chassisDyn.reset(world.player.angle);
  cameraDyn.reset(world, world.player, 4);

  const root = new THREE.Group();
  root.rotation.order = 'YXZ';
  const chassisGroup = new THREE.Group();
  chassisGroup.rotation.order = 'ZXY';
  root.add(chassisGroup);
  const hoodMarker = new THREE.Object3D();
  hoodMarker.position.set(0.15, 0.96, 1.65);
  chassisGroup.add(hoodMarker);

  const cam = new THREE.PerspectiveCamera(45, 1.47, 0.12, 340);
  const hoodWorld = new THREE.Vector3();
  const hoodCam = new THREE.Vector3();

  const measureHoodCamSpace = (yawDeg: number, cx: number, cz: number, rig: ReturnType<CarChassisDynamics['update']>, out: ReturnType<CameraRigDynamics['solveCockpit']>) => {
    root.position.set(cx, 0, cz);
    root.rotation.y = yawDeg * (Math.PI / 180);
    chassisGroup.position.set(0, rig.heaveY, 0);
    chassisGroup.rotation.set(rig.pitchRad, 0, rig.rollRad);
    root.updateMatrixWorld(true);

    cam.fov = out.fov;
    cam.position.set(...out.pos);
    cam.up.set(...out.up);
    cam.lookAt(...out.tgt);
    cam.updateMatrixWorld(true);

    hoodMarker.getWorldPosition(hoodWorld);
    return hoodCam.copy(hoodWorld).applyMatrix4(cam.matrixWorldInverse).clone();
  };

  // Baseline frame with rig disabled
  const neutralRig = chassisDyn.update(world, world.player, 1 / 60, false, 2);
  const neutralCam = cameraDyn.solveCockpit(world, world.player, false, 0.35, 1.24, neutralRig, 1 / 60, false, 2);
  const baselineHoodCam = measureHoodCamSpace(180 - world.player.angle, world.player.cx, world.player.cy, neutralRig, neutralCam);

  chassisDyn.reset(world.player.angle);
  let prevPitch = 0;
  let maxPitchStepDelta = 0;

  // Simulate uneven high-refresh frames during aggressive braking, turning, and a road bump
  const dts = [1 / 120, 1 / 120, 1 / 75, 1 / 144, 1 / 90];
  for (let i = 0; i < 45; i++) {
    const dt = dts[i % dts.length];
    world.speed = Math.max(0, 22 - i * 0.45);
    world.player.braking = true;
    world.player.wheelAngle = i < 20 ? 0.32 : -0.24;
    const ang = world.player.angle + i * 0.5;
    const rad = (ang * Math.PI) / 180;
    const cx = world.player.cx + Math.sin(rad) * i * 0.25;
    const cy = world.player.cy - Math.cos(rad) * i * 0.25;
    // Update player velocity in discrete ~60 Hz style steps
    if (i % 2 === 0) {
      world.player.v.x = Math.sin(rad) * world.speed;
      world.player.v.y = -Math.cos(rad) * world.speed;
    }
    if (i === 25) {
      world.bumpEventId += 1;
      world.bumpPitchImpulse = 0.25;
      world.bumpRollImpulse = -0.2;
      world.bumpHeaveImpulse = 0.25;
    }
    const rp = {
      ...world.player,
      angle: ang,
      cx,
      cy,
      x: cx - Math.sin(rad) * world.player.pitch,
      y: cy + Math.cos(rad) * world.player.pitch,
    };
    world.player.a.x = -Math.sin(rad) * 14.0;
    world.player.a.y = Math.cos(rad) * 14.0;

    const rig = chassisDyn.update(world, rp, dt, true, 2);
    const camOut = cameraDyn.solveCockpit(world, rp, false, 0.35, 1.24, rig, dt, true, 2);
    assert.equal(camOut.fov, 45, 'Cockpit FOV must stay locked at 45 deg to prevent hood zoom clipping');

    const deltaPitch = Math.abs(rig.pitchRad - prevPitch);
    if (i > 0 && i < 25) maxPitchStepDelta = Math.max(maxPitchStepDelta, deltaPitch);
    prevPitch = rig.pitchRad;

    const currentHoodCam = measureHoodCamSpace(180 - rp.angle, rp.cx, rp.cy, rig, camOut);
    const drift = currentHoodCam.distanceTo(baselineHoodCam);
    assert.ok(drift < 1e-4, `Hood drifted in cockpit camera space by ${drift} at step ${i}`);
  }

  assert.ok(prevPitch > 0.01, `Expected smooth braking dive pitch (got ${prevPitch})`);
  assert.ok(maxPitchStepDelta < 0.005, `Braking pitch step delta too spiky: ${maxPitchStepDelta}`);
});

test('noon mood uses clear soft spring sunlight without whitish fog while preserving morning and night', () => {
  const noon = MOOD_PRESETS.noon;
  assert.ok(noon.fogDensity < 0.001, `Noon fogDensity should be crisp and clear (got ${noon.fogDensity})`);
  assert.notEqual(noon.skyTop, noon.skyHorizon, 'Noon sky must not be monochrome grey/white');
  assert.equal(noon.skyTop, '#3e84db');
  assert.equal(noon.sunColor, '#fff7ea');
  assert.equal(MOOD_PRESETS.morning.fogDensity, 0.0);
  assert.equal(MOOD_PRESETS.night.fogColor, '#000000');
});



