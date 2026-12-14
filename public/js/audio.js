/**
 * Procedural Web Audio Synthesizer for BATTLE ARENA.
 * Generates crisp sci-fi SFX without external audio files.
 */

(function (global) {
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.muted = localStorage.getItem('ba_muted') === '1';
      this.volume = Number(localStorage.getItem('ba_volume') ?? 0.7);
    }

    _ensureCtx() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    setMuted(muted) {
      this.muted = Boolean(muted);
      localStorage.setItem('ba_muted', this.muted ? '1' : '0');
    }

    setVolume(vol01) {
      this.volume = Math.max(0, Math.min(1, Number(vol01)));
      localStorage.setItem('ba_volume', String(this.volume));
    }

    _tone({ freqStart, freqEnd, duration, type = 'sine', gain = 0.2 }) {
      const ctx = this._ensureCtx();
      if (!ctx || this.volume <= 0) return;

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      if (freqEnd && freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
      }

      const peak = Math.max(0.001, gain * this.volume);
      g.gain.setValueAtTime(peak, now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + duration);

      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration);
    }

    playShoot() {
      this._tone({ freqStart: 780, freqEnd: 210, duration: 0.09, type: 'sawtooth', gain: 0.14 });
    }

    playHit() {
      this._tone({ freqStart: 320, freqEnd: 95, duration: 0.11, type: 'square', gain: 0.16 });
    }

    playKill() {
      this._tone({ freqStart: 440, freqEnd: 880, duration: 0.14, type: 'triangle', gain: 0.22 });
      setTimeout(() => {
        this._tone({ freqStart: 660, freqEnd: 1120, duration: 0.18, type: 'triangle', gain: 0.2 });
      }, 90);
    }

    playPowerup() {
      this._tone({ freqStart: 520, freqEnd: 1040, duration: 0.16, type: 'sine', gain: 0.2 });
    }

    playSpecial() {
      this._tone({ freqStart: 220, freqEnd: 940, duration: 0.22, type: 'sawtooth', gain: 0.22 });
    }

    playVictory() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, idx) => {
        setTimeout(() => {
          this._tone({ freqStart: n, freqEnd: n * 1.02, duration: 0.22, type: 'triangle', gain: 0.2 });
        }, idx * 110);
      });
    }
  }

  global.SoundEngine = SoundEngine;
})(window);
