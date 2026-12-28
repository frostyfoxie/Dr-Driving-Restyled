import { completeMissionSuccess, finishMission, Outcome, SuccessResult } from './economy';
import { clamp } from './math';
import { Mission } from './mission';
import { SaveGame } from './save';
import { MODE_PLAYING, MODE_STARTING, MODE_SUCCESS, World } from './world';

export const WHEEL_MAX = 540.0;
export const WHEEL_KEY_RATE = 700.0;
export const START_DELAY = 2.4;
export const SUCCESS_INPUT_DELAY = 2.5;
export const ENDING_INPUT_DELAY = 1.5;

export enum Phase {
  Starting = 0,
  Playing = 1,
  Paused = 2,
  Success = 3,
  Ending = 4,
}

export interface SessionInput {
  accel: boolean;
  brake: boolean;
  steer: number;
  wheelHeld: boolean;
  horn: boolean;
  flash?: boolean;
  flashHeld?: boolean;
  blinkerLeft: boolean;
  blinkerRight: boolean;
  hazard: boolean;
  camera: boolean;
  gear: number | null;
  mirrorBack: boolean;
  mirrorLeft: boolean;
  mirrorRight: boolean;
  pause: boolean;
}

export type SessionEvent =
  | { type: 'horn' }
  | { type: 'flash' }
  | { type: 'brakeSound' }
  | { type: 'crash' }
  | { type: 'coin' }
  | { type: 'turnRating'; rate: number }
  | { type: 'won' }
  | { type: 'go' };

export interface RaceResult {
  outcome: Outcome;
  success: SuccessResult | null;
  unlocked: number[];
}

export function steerFromWheel(angle: number, sensitivity: number): number {
  const k = sensitivity * 10;
  if (angle > 0.2) {
    const f = (angle + k + 80.0) / (k + 620.0);
    return f * f;
  } else if (angle < -0.2) {
    const f = (-angle + k + 80.0) / (k + 620.0);
    return -(f * f);
  }
  return 0;
}

export class Session {
  world: World;
  phase: Phase = Phase.Starting;
  phaseTime = 0;
  wheelAngle = 0;
  private prevSteer = 0;
  private wasBrake = false;
  cameraMode = 4;
  mirrorBack = false;
  mirrorLeft = false;
  mirrorRight = false;
  result: RaceResult | null = null;
  endOutcome: Outcome | null = null;

  constructor(world: World) {
    this.world = world;
  }

  modeNumber(): number {
    switch (this.phase) {
      case Phase.Starting: return MODE_STARTING;
      case Phase.Playing: return MODE_PLAYING;
      case Phase.Paused: return 4;
      case Phase.Success: return MODE_SUCCESS;
      case Phase.Ending: return 6;
    }
  }

  isOver(): boolean {
    return this.phase === Phase.Success || this.phase === Phase.Ending;
  }

  private setPhase(p: Phase): void {
    this.phase = p;
    this.phaseTime = 0;
  }

  private moveObjects(dt: number, input: SessionInput, save: SaveGame, ev: SessionEvent[]): void {
    const w = this.world;
    w.rightDriverContext = save.rightDriver;
    w.flashHeld = Boolean(input.flashHeld);
    if (input.horn) {
      w.triggerHorn();
      ev.push({ type: 'horn' });
    }
    if (input.flash) {
      w.triggerHighBeamFlash();
      ev.push({ type: 'flash' });
    }
    if (input.camera) {
      this.cameraMode += 1;
      if (this.cameraMode > 4) this.cameraMode = 2;
    }
    if (input.hazard) {
      w.emergency = !w.emergency;
    }
    if (input.blinkerLeft) {
      w.blinker = w.blinker === 0 ? -1 : 0;
    }
    if (input.blinkerRight) {
      w.blinker = w.blinker === 0 ? 1 : 0;
    }
    if (input.gear !== null) {
      if (w.speed < 12.0 || input.gear === 2 || input.gear === 3) {
        w.gear = input.gear;
      }
    }

    const playing = this.phase === Phase.Playing;
    if (playing && input.steer !== 0) {
      this.wheelAngle = clamp(this.wheelAngle + input.steer * WHEEL_KEY_RATE * dt, -WHEEL_MAX, WHEEL_MAX);
    }
    const steer = playing ? steerFromWheel(this.wheelAngle, save.wheelSensitivity) : 0;

    const modeNo = this.modeNumber();
    const wasBrake = this.wasBrake;
    this.wasBrake = input.brake;
    const laneBefore = w.currentLane();
    w.update(dt, modeNo, { accel: input.accel, brake: input.brake, steer });

    if (w.mission === Mission.BrokenBrake && input.brake && !wasBrake && playing) {
      ev.push({ type: 'brakeSound' });
    }

    const laneAfter = w.currentLane();
    const rd = save.rightDriver;
    const b = w.blinker;
    if (b !== 0 && !w.nowTurning && laneBefore !== laneAfter) {
      const ok =
        laneBefore < laneAfter
          ? (!rd && b > 0) || (rd && b < 0)
          : (!rd && b < 0) || (rd && b > 0);
      if (ok) {
        w.coinsAcquired += 1;
        ev.push({ type: 'coin' });
      }
    }

    if (input.steer === 0 && !input.wheelHeld) {
      const rate = (640.0 + Math.min(w.speed, 16.0) * 75.0 + Math.abs(this.wheelAngle) * 5.5) * dt;
      if (this.wheelAngle > rate) this.wheelAngle -= rate;
      else if (this.wheelAngle < -rate) this.wheelAngle += rate;
      else this.wheelAngle = 0;
    }

    if (this.prevSteer > 0.1 && steer < 0.1 && w.blinker > 0) w.blinker = 0;
    if (this.prevSteer < -0.1 && steer > -0.1 && w.blinker < 0) w.blinker = 0;
    this.prevSteer = steer;
  }

  private finish(outcome: Outcome, save: SaveGame): void {
    const run = this.world.runStats();
    const unlocked = finishMission(save, run, outcome);
    this.result = { outcome, success: null, unlocked };
    this.endOutcome = outcome;
    this.setPhase(Phase.Ending);
  }

  frame(dt: number, input: SessionInput, save: SaveGame): SessionEvent[] {
    const ev: SessionEvent[] = [];
    this.phaseTime += dt;
    if (this.phase === Phase.Paused) {
      if (input.pause) this.setPhase(Phase.Playing);
      return ev;
    }
    if (this.phase === Phase.Ending) return ev;
    if (this.phase === Phase.Success) {
      this.moveObjects(dt, input, save, ev);
      return ev;
    }

    this.moveObjects(dt, input, save, ev);
    if (input.pause) {
      this.setPhase(Phase.Paused);
      return ev;
    }
    if (input.mirrorBack && this.cameraMode > 2) this.mirrorBack = !this.mirrorBack;
    if (input.mirrorLeft && this.cameraMode === 4) this.mirrorLeft = !this.mirrorLeft;
    if (input.mirrorRight && this.cameraMode === 4) this.mirrorRight = !this.mirrorRight;

    const w = this.world;
    const isOpen = w.mission === Mission.OpenWorld;
    if (this.phase === Phase.Playing && !isOpen) {
      if (w.checkAccident()) {
        save.accidentNo += 1;
        w.driver.active = true;
        ev.push({ type: 'crash' });
        this.finish(Outcome.Accident, save);
        return ev;
      }
      if (w.speed < 0.1 && (w.gasLeft < 0.0 || w.travelTime > 180.0)) {
        w.driver.active = false;
        this.finish(Outcome.NoFuel, save);
        return ev;
      }
    }

    if (!isOpen) {
      if (w.completeSubMission()) ev.push({ type: 'coin' });
      if (w.subMissionLane < 0) w.makeSubMission();
    }

    const wasTurning = w.nowTurning;
    if (w.advanceBlock(save)) w.findNextMission(save);

    if (!isOpen && wasTurning && !w.nowTurning) {
      const t = w.travelTime - w.turnStartTime;
      if (t < 6.0) {
        let score = Math.trunc(w.speed * 0.25 + 13.0 - t * 5.0 - w.enginePower);
        let rel = w.relDirCur;
        if (save.rightDriver) {
          if (rel === 3) rel = 1;
          else if (rel === 1) rel = 3;
        }
        if (rel === 3) score += 1;
        else if (rel === 2) score += 7;
        if (score > 1) {
          let rate = 0;
          if (score > 7) {
            w.perfectTurns += 1;
            rate = 2;
          } else if (score > 4) {
            rate = 1;
          }
          ev.push({ type: 'turnRating', rate });
          if (rate > 0) {
            w.coinsAcquired += 1;
            ev.push({ type: 'coin' });
          }
        }
      }
    }

    if (!isOpen && !wasTurning && w.nowTurning && w.blinker !== 0) {
      const b = w.blinker;
      const rd = save.rightDriver;
      const good =
        (b < 0 && w.relDirNext === 3) ||
        (b > 0 && w.relDirNext === 1) ||
        (w.relDirNext === 2 && ((rd && b > 0) || (!rd && b < 0)));
      if (good) {
        w.coinsAcquired += 1;
        ev.push({ type: 'coin' });
      }
    }

    if (!isOpen && w.passCheckPoint()) {
      const run = w.runStats();
      const success = completeMissionSuccess(save, run);
      this.result = { outcome: Outcome.Success, success, unlocked: success.unlocked };
      this.setPhase(Phase.Success);
      w.onChangeSuccess();
      ev.push({ type: 'won' });
      return ev;
    }

    if (this.phase === Phase.Starting && this.phaseTime > START_DELAY) {
      this.setPhase(Phase.Playing);
      ev.push({ type: 'go' });
    }
    return ev;
  }
}
