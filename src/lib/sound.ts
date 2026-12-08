class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  setMuted(mute: boolean) {
    this.muted = mute;
  }

  isMuted() {
    return this.muted;
  }

  private getContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private chime(
    freq: number,
    durationSec: number,
    type: OscillatorType = 'sine',
    peakGain = 0.045,
    delaySec = 0
  ) {
    const ctx = this.getContext();
    if (!ctx) return;
    try {
      const startAt = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, startAt);

      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.linearRampToValueAtTime(peakGain, startAt + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + durationSec);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + durationSec + 0.03);
    } catch {
      // Ignore autoplay blocks prior to user gesture
    }
  }

  playRoleReveal(role: 'DEVELOPER' | 'BUG' | 'DEBUGGER') {
    if (role === 'BUG') {
      // Warm deep minor fifths swell
      this.chime(196.0, 0.45, 'triangle', 0.04, 0);
      this.chime(233.08, 0.5, 'sine', 0.04, 0.1);
      this.chime(146.83, 0.65, 'sine', 0.045, 0.22);
    } else if (role === 'DEBUGGER') {
      // Crisp crystalline arpeggio
      this.chime(523.25, 0.28, 'sine', 0.035, 0);
      this.chime(659.25, 0.34, 'sine', 0.038, 0.09);
      this.chime(783.99, 0.5, 'triangle', 0.035, 0.18);
    } else {
      // Warm major chord swell
      this.chime(392.0, 0.32, 'sine', 0.035, 0);
      this.chime(493.88, 0.38, 'sine', 0.038, 0.09);
      this.chime(587.33, 0.55, 'sine', 0.04, 0.18);
    }
  }

  playHeartbeat() {
    this.chime(64, 0.14, 'sine', 0.04, 0);
    this.chime(52, 0.18, 'sine', 0.032, 0.15);
  }

  playPhaseTransition() {
    this.chime(440, 0.2, 'sine', 0.03, 0);
    this.chime(554.37, 0.28, 'sine', 0.03, 0.09);
  }

  playMeetingAlert() {
    // Clean Google Meet style warm dual-tone chime
    this.chime(739.99, 0.22, 'sine', 0.04, 0);
    this.chime(880.0, 0.38, 'sine', 0.042, 0.14);
  }

  playTurnReveal(isBug: boolean) {
    if (isBug) {
      this.chime(293.66, 0.28, 'triangle', 0.038, 0);
      this.chime(220.0, 0.52, 'sine', 0.045, 0.14);
    } else {
      this.chime(523.25, 0.24, 'sine', 0.038, 0);
      this.chime(659.25, 0.3, 'sine', 0.04, 0.1);
      this.chime(783.99, 0.44, 'sine', 0.04, 0.2);
    }
  }

  playReactionPop() {
    this.chime(620, 0.11, 'sine', 0.025, 0);
  }
}

export const soundEngine = new SoundEngine();
