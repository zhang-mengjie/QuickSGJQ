/**
 * 音效模块：使用 WebAudio 合成简单提示音，无需外部音频资源。
 *
 * 小游戏环境不一定存在 `window`，因此通过 `Function('return this')()` 获取全局对象；
 * 首次触摸时调用 `unlock()` 解锁音频上下文。
 */

/** 单个振荡器音符描述。 */
type Tone = {
  freq: number;       // 起始频率
  endFreq: number;    // 结束频率（与起始相同则不做滑音）
  dur: number;        // 持续时间（秒）
  type: string;       // 波形：triangle / square / sawtooth / sine
  gain: number;       // 峰值音量
  delay: number;      // 相对当前时间的延迟（秒）
};

/** 音效管理器：延迟创建 AudioContext，并提供各类游戏音效。 */
class SoundManager {
  private ctx: any = null;
  private unlocked = false;

  /** 懒加载 AudioContext。 */
  private getCtx(): any {
    if (this.ctx) return this.ctx;
    try {
      const w: any = Function('return this')();
      const Ctor = w && (w.AudioContext || w.webkitAudioContext);
      if (!Ctor) return null;
      this.ctx = new Ctor();
      return this.ctx;
    } catch (e) {
      return null;
    }
  }

  /** 首次用户交互后解锁音频（移动端浏览器策略要求）。 */
  unlock(): void {
    if (this.unlocked) return;
    const ctx = this.getCtx();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended') ctx.resume();
      this.unlocked = true;
    } catch (e) {
      // 忽略解锁失败。
    }
  }

  /** 播放一组音符。 */
  private tone(tones: Tone[]): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      try { ctx.resume(); } catch (e) { /* 忽略 */ }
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
        // 忽略单个音符失败。
      }
    }
  }

  /** 选中棋子。 */
  playSelect(): void {
    this.tone([{ freq: 660, endFreq: 880, dur: 0.07, type: 'triangle', gain: 0.07, delay: 0 }]);
  }

  /** 普通移动。 */
  playStep(): void {
    this.tone([{ freq: 320, endFreq: 420, dur: 0.09, type: 'triangle', gain: 0.08, delay: 0 }]);
  }

  /** 铁路行驶。 */
  playRail(): void {
    this.tone([
      { freq: 220, endFreq: 760, dur: 0.22, type: 'sawtooth', gain: 0.045, delay: 0 },
      { freq: 540, endFreq: 920, dur: 0.18, type: 'sine', gain: 0.03, delay: 0.04 }
    ]);
  }

  /** 吃子成功。 */
  playCapture(): void {
    this.tone([
      { freq: 440, endFreq: 660, dur: 0.11, type: 'square', gain: 0.045, delay: 0 },
      { freq: 660, endFreq: 990, dur: 0.16, type: 'triangle', gain: 0.065, delay: 0.1 }
    ]);
  }

  /** 吃棋失败（己方阵亡且未吃掉目标）：两声下行方波，明显区别于同归于尽。 */
  playAttackFail(): void {
    this.tone([
      { freq: 520, endFreq: 360, dur: 0.09, type: 'square', gain: 0.09, delay: 0 },
      { freq: 260, endFreq: 120, dur: 0.18, type: 'square', gain: 0.08, delay: 0.1 }
    ]);
  }

  /** 同归于尽。 */
  playMutualDeath(): void {
    this.tone([
      { freq: 180, endFreq: 55, dur: 0.3, type: 'square', gain: 0.055, delay: 0 },
      { freq: 130, endFreq: 40, dur: 0.32, type: 'sawtooth', gain: 0.05, delay: 0.02 },
      { freq: 820, endFreq: 180, dur: 0.12, type: 'triangle', gain: 0.03, delay: 0 }
    ]);
  }

  /** 夺旗成功：三音上行提示。 */
  playFlag(): void {
    this.tone([
      { freq: 523, endFreq: 523, dur: 0.12, type: 'sine', gain: 0.08, delay: 0 },
      { freq: 659, endFreq: 659, dur: 0.12, type: 'sine', gain: 0.08, delay: 0.11 },
      { freq: 784, endFreq: 784, dur: 0.22, type: 'sine', gain: 0.09, delay: 0.22 }
    ]);
  }
}

/** 全局单例音效对象。 */
export const Sound = new SoundManager();
export default Sound;
