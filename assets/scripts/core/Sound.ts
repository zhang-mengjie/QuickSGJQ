type Tone = {
  freq: number;
  endFreq: number;
  dur: number;
  type: OscillatorType;
  gain: number;
  delay: number;
};

class SoundManager {
  private ctx: any = null;
  private unlocked = false;

  private getCtx(): any {
    if (this.ctx) return this.ctx;
    try {
      const w: any = typeof window !== 'undefined' ? window : null;
      if (!w) return null;
      const Ctor = w.AudioContext || w.webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
      return this.ctx;
    } catch (e) {
      return null;
    }
  }

  unlock(): void {
    if (this.unlocked) return;
    const ctx = this.getCtx();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended') ctx.resume();
      this.unlocked = true;
    } catch (e) {
      // ignore
    }
  }

  private tone(tones: Tone[]): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      try { ctx.resume(); } catch (e) { /* ignore */ }
    }
    const now = ctx.currentTime;
    for (let i = 0; i < tones.length; i++) {
      const t = tones[i];
      try {
        const osc = ctx.createOscillator();
        const vol = ctx.createGain();
        osc.type = t.type;
        osc.frequency.setValueAtTime(t.freq, now + t.delay);
        if (t.endFreq !== t.freq) {
          osc.frequency.exponentialRampToValueAtTime(t.endFreq, now + t.delay + t.dur);
        }
        vol.gain.setValueAtTime(0.0001, now + t.delay);
        vol.gain.exponentialRampToValueAtTime(t.gain, now + t.delay + 0.012);
        vol.gain.exponentialRampToValueAtTime(0.0001, now + t.delay + t.dur);
        osc.connect(vol);
        vol.connect(ctx.destination);
        osc.start(now + t.delay);
        osc.stop(now + t.delay + t.dur + 0.02);
      } catch (e) {
        // ignore
      }
    }
  }

  playSelect(): void {
    this.tone([{ freq: 660, endFreq: 880, dur: 0.07, type: 'triangle', gain: 0.07, delay: 0 }]);
  }

  playStep(): void {
    this.tone([{ freq: 320, endFreq: 420, dur: 0.09, type: 'triangle', gain: 0.08, delay: 0 }]);
  }

  playRail(): void {
    this.tone([
      { freq: 220, endFreq: 760, dur: 0.22, type: 'sawtooth', gain: 0.045, delay: 0 },
      { freq: 540, endFreq: 920, dur: 0.18, type: 'sine', gain: 0.03, delay: 0.04 }
    ]);
  }

  playCapture(): void {
    this.tone([
      { freq: 180, endFreq: 70, dur: 0.18, type: 'square', gain: 0.06, delay: 0 },
      { freq: 90, endFreq: 50, dur: 0.24, type: 'triangle', gain: 0.07, delay: 0.02 }
    ]);
  }

  playFlag(): void {
    this.tone([
      { freq: 523, endFreq: 523, dur: 0.12, type: 'sine', gain: 0.08, delay: 0 },
      { freq: 659, endFreq: 659, dur: 0.12, type: 'sine', gain: 0.08, delay: 0.11 },
      { freq: 784, endFreq: 784, dur: 0.22, type: 'sine', gain: 0.09, delay: 0.22 }
    ]);
  }
}

export const Sound = new SoundManager();
export default Sound;
