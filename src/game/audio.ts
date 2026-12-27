export enum Snd {
  Start = 'start2.ogg',
  Crash = 'Crash2.ogg',
  Clear = 'toggle2.ogg',
  Click = 'click1.ogg',
  Submission = 'submission.ogg',
  Clap = 'clap.ogg',
  Horn = 'horn.ogg',
  Brake = 'brake.ogg',
  Blinker = 'blinker.ogg',
  Drift = 'driftlow.ogg',
  Engine = 'engine6.ogg',
  Music = 'newlife.ogg',
}

interface LoopEntry {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export class AudioPlayer {
  private ctx: AudioContext | null = null;
  private buffers = new Map<Snd, AudioBuffer>();
  private loops = new Map<Snd, LoopEntry>();
  private unlocked = false;
  enabled = true;

  async loadAll(): Promise<void> {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      this.ctx = new AudioCtx();
    } catch {
      return;
    }
    const entries = Object.values(Snd);
    await Promise.all(
      entries.map(async (s) => {
        try {
          const res = await fetch(`/assets/sounds/${s}`);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const buf = await this.ctx!.decodeAudioData(arr);
          this.buffers.set(s, buf);
        } catch {
          // ignore individual audio decode errors (e.g. ogg unsupported on Safari)
        }
      })
    );
  }

  unlock(): void {
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.unlocked = true;
  }

  play(s: Snd, vol = 1): void {
    if (!this.enabled || !this.ctx || !this.unlocked) return;
    const buf = this.buffers.get(s);
    if (!buf) return;
    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const g = this.ctx.createGain();
      g.gain.value = vol;
      src.connect(g);
      g.connect(this.ctx.destination);
      src.start();
    } catch {
      // ignore
    }
  }

  setLoop(s: Snd, want: boolean, vol = 0.5): void {
    const active = this.loops.has(s);
    const shouldPlay = want && this.enabled && this.unlocked && this.ctx && this.buffers.has(s);
    if (shouldPlay && !active) {
      try {
        const src = this.ctx!.createBufferSource();
        src.buffer = this.buffers.get(s)!;
        src.loop = true;
        const g = this.ctx!.createGain();
        g.gain.value = vol;
        src.connect(g);
        g.connect(this.ctx!.destination);
        src.start();
        this.loops.set(s, { source: src, gain: g });
      } catch {
        // ignore
      }
    } else if (!shouldPlay && active) {
      const entry = this.loops.get(s)!;
      try {
        entry.source.stop();
        entry.source.disconnect();
        entry.gain.disconnect();
      } catch {
        // ignore
      }
      this.loops.delete(s);
    }
  }

  loopVolume(s: Snd, vol: number): void {
    const entry = this.loops.get(s);
    if (entry && this.ctx) {
      entry.gain.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.03);
    }
  }

  stopAllLoops(): void {
    for (const s of [Snd.Engine, Snd.Blinker, Snd.Drift]) {
      this.setLoop(s, false, 0);
    }
  }
}
