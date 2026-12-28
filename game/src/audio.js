// Generated WebAudio sounds for Granite & Glass: no audio files, everything
// is synthesised from oscillators and filtered noise buffers.
export class SoundBank {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.slideGain = null;
    this.sweepGain = null;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.55;
    this.master.connect(this.ctx.destination);
    this.noise = this.makeNoise();
    // Looping stone-on-ice rumble, gain driven by stone speed.
    this.slideGain = this.loopNoise(420, 'lowpass', 0);
    // Looping brush swish, gain driven by sweeping.
    this.sweepGain = this.loopNoise(2600, 'bandpass', 0);
    return true;
  }

  makeNoise() {
    const len = this.ctx.sampleRate * 2;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.72 + white * 0.28; // soften toward pink noise
      data[i] = last * 1.8;
    }
    return buf;
  }

  loopNoise(freq, type, gain) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(filter).connect(g).connect(this.master);
    src.start();
    return g;
  }

  setSlide(speed01) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    this.slideGain.gain.setTargetAtTime(Math.min(0.5, speed01 * 0.55), t, 0.08);
  }

  setSweep(on) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    this.sweepGain.gain.setTargetAtTime(on ? 0.16 : 0, t, 0.05);
  }

  silenceLoops() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.slideGain.gain.setTargetAtTime(0, t, 0.05);
    this.sweepGain.gain.setTargetAtTime(0, t, 0.05);
  }

  clack(strength = 0.5) {
    if (!this.ensure() || this.muted) return;
    const t = this.ctx.currentTime;
    // Granite knock: short filtered noise burst plus a low body thock.
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1900 + strength * 900;
    filter.Q.value = 2.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.5 * strength + 0.08, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 0.14);
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(210, t);
    osc.frequency.exponentialRampToValueAtTime(120, t + 0.09);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.22 * strength, t);
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    osc.connect(og).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  release() {
    if (!this.ensure() || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(330, t);
    osc.frequency.exponentialRampToValueAtTime(520, t + 0.16);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.24);
  }

  chime(good = true) {
    if (!this.ensure() || this.muted) return;
    const notes = good ? [523.25, 659.25, 783.99, 1046.5] : [392, 329.63, 261.63];
    notes.forEach((freq, i) => {
      const t = this.ctx.currentTime + i * 0.13;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.18, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
      osc.connect(g).connect(this.master);
      osc.start(t);
      osc.stop(t + 0.75);
    });
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.muted) this.silenceLoops();
    return this.muted;
  }
}
