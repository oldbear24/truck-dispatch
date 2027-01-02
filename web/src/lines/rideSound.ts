import type { CarrierKind } from '../garage/carriers/look';

// The sounds of a train, a plane or a boat while one rides along. All of them are made here from waves and noise, so nothing is loaded.

/** What one hears, in steady layers. Loudness goes from 0 to 1, and pitches are in Hertz. */
export interface Mix {
  /** The engine: its pitch, how rough it is, how loud, and how often a second it beats. */
  engine: { pitch: number; loud: number; beats: number; depth: number; wave: OscillatorType };
  /** Noise of wheels, wind or water: the middle of its band. */
  rush: { pitch: number; loud: number };
  /** Knocks a second: rail joints, or the puffs of a steam locomotive. */
  knocks: { each: number; loud: number; pitch: number };
  /** Everything above it is taken away, because walls are between. */
  dull: number;
}

const between = (from: number, to: number, share: number) => from + (to - from) * Math.max(0, Math.min(1, share));

/** `share` is the speed between standing and as fast as it ever gets. */
export function mixOf(kind: CarrierKind, model: string | undefined, share: number, isInside: boolean, isInAir = false): Mix {
  const dull = isInside ? 1300 : 9000;
  const quiet = isInside ? 0.7 : 1;
  const moves = share > 0.004 ? 1 : 0;
  if (kind === 'train') {
    // Every 25 m there is a joint, and at full speed the train does 30 m in a second.
    const joints = { each: moves * between(0.4, 1.3, share), loud: moves * between(0.25, 0.5, share) * quiet, pitch: 130 };
    const rush = { pitch: between(300, 900, share), loud: moves * between(0.03, 0.2, share) * quiet };
    if (model === 'rail_old') return { engine: { pitch: 62, loud: 0.05, beats: 0, depth: 0, wave: 'sine' }, rush: { ...rush, loud: rush.loud * 0.7 + 0.03 }, knocks: { each: moves * between(1.2, 9, share), loud: moves * between(0.55, 0.3, share) * quiet, pitch: 420 }, dull };
    if (model === 'rail_0') return { engine: { pitch: between(46, 78, share), loud: between(0.16, 0.3, share) * quiet, beats: between(8, 15, share), depth: 0.5, wave: 'sawtooth' }, rush, knocks: joints, dull };
    return { engine: { pitch: between(100, 290, share), loud: between(0.05, 0.13, share) * quiet, beats: 0, depth: 0, wave: 'triangle' }, rush, knocks: joints, dull };
  }
  if (kind === 'plane') {
    const wind = isInAir ? 1 : share;
    if (model === 'air_2') return { engine: { pitch: between(260, 560, wind), loud: between(0.03, 0.07, wind) * quiet, beats: 0, depth: 0, wave: 'triangle' }, rush: { pitch: between(260, 700, wind), loud: between(0.14, 0.42, wind) * quiet }, knocks: { each: 0, loud: 0, pitch: 100 }, dull };
    const large = model === 'air_0' ? 0 : 1;
    return { engine: { pitch: between(58, 96, wind) + (large ? 0 : 14), loud: between(0.16, 0.34, wind) * quiet, beats: between(5, 2.2, wind), depth: model === 'air_old' ? 0.45 : 0.22, wave: 'sawtooth' }, rush: { pitch: between(300, 800, wind), loud: between(0.03, 0.2, wind) * quiet }, knocks: { each: 0, loud: 0, pitch: 100 }, dull };
  }
  // A slow, large engine, and the water along the hull
  const steam = model === 'river_old';
  return {
    engine: { pitch: between(34, 46, share), loud: (moves ? between(0.24, 0.34, share) : 0.1) * quiet, beats: steam ? between(1.2, 2.6, share) : between(4.5, 7.5, share), depth: 0.7, wave: steam ? 'triangle' : 'sawtooth' },
    rush: { pitch: between(420, 760, share), loud: 0.03 + moves * between(0.04, 0.17, share) * quiet }, knocks: { each: 0, loud: 0, pitch: 100 }, dull,
  };
}

/** The notes of a horn, in Hertz. The deep one can be bought. A plane has none. */
export function hornOf(kind: CarrierKind, model: string | undefined, isDeep: boolean): readonly number[] {
  if (kind === 'plane') return [];
  const down = isDeep ? 0.62 : 1;
  if (kind === 'ship') return [87, 110].map((n) => n * down);
  if (kind === 'boat') return [146, 184].map((n) => n * down);
  return (model === 'rail_old' ? [554, 659, 831] : [311, 370, 466]).map((n) => n * down);
}

const noiseLong = 2;

/** Plays a mix, and goes softly from one to the next. */
export class RideSound {
  private out: GainNode;
  private lid: BiquadFilterNode;
  private engine: OscillatorNode;
  private second: OscillatorNode;
  private engineLoud: GainNode;
  private beat: OscillatorNode;
  private beatDeep: GainNode;
  private rush: BiquadFilterNode;
  private rushLoud: GainNode;
  private rain: GainNode;
  private noise: AudioBuffer;
  private nextKnock = 0;
  private mix: Mix | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly context: BaseAudioContext) {
    const c = context;
    this.out = new GainNode(c, { gain: 0 });
    // Several loud things at once stay below the limit, so that nothing cracks.
    const limit = new DynamicsCompressorNode(c, { threshold: -14, knee: 10, ratio: 8, attack: 0.004, release: 0.2 });
    this.lid = new BiquadFilterNode(c, { type: 'lowpass', frequency: 9000, Q: 0.4 });
    this.lid.connect(this.out).connect(limit).connect(c.destination);
    this.noise = new AudioBuffer({ length: Math.round(c.sampleRate * noiseLong), sampleRate: c.sampleRate, numberOfChannels: 1 });
    const data = this.noise.getChannelData(0);
    // Always the same numbers, so that a test hears the same as a player.
    let seed = 7;
    for (let i = 0; i < data.length; i++) { seed = (seed * 16807) % 2147483647; data[i] = (seed / 2147483647) * 2 - 1; }
    this.engineLoud = new GainNode(c, { gain: 0 });
    const body = new BiquadFilterNode(c, { type: 'lowpass', frequency: 620, Q: 0.7 });
    this.engine = new OscillatorNode(c, { frequency: 60 });
    this.second = new OscillatorNode(c, { frequency: 60.7 });
    this.engine.connect(body);
    this.second.connect(body);
    const swing = new GainNode(c, { gain: 1 });
    this.beat = new OscillatorNode(c, { frequency: 5 });
    this.beatDeep = new GainNode(c, { gain: 0 });
    this.beat.connect(this.beatDeep).connect(swing.gain);
    body.connect(swing).connect(this.engineLoud).connect(this.lid);
    this.rush = new BiquadFilterNode(c, { type: 'bandpass', frequency: 500, Q: 0.5 });
    this.rushLoud = new GainNode(c, { gain: 0 });
    this.hiss().connect(this.rush).connect(this.rushLoud).connect(this.lid);
    this.rain = new GainNode(c, { gain: 0 });
    this.hiss(0.7).connect(new BiquadFilterNode(c, { type: 'highpass', frequency: 1800 })).connect(this.rain).connect(this.lid);
    for (const node of [this.engine, this.second, this.beat]) node.start();
  }

  private hiss(offset = 0): AudioBufferSourceNode {
    const source = new AudioBufferSourceNode(this.context, { buffer: this.noise, loop: true });
    source.start(0, offset);
    return source;
  }

  /** `rain` goes from 0 to 1. */
  set(mix: Mix, rain = 0): void {
    const at = this.context.currentTime;
    const to = (param: AudioParam, value: number) => param.setTargetAtTime(value, at, 0.35);
    this.engine.type = this.second.type = mix.engine.wave;
    to(this.engine.frequency, mix.engine.pitch);
    to(this.second.frequency, mix.engine.pitch * 1.012);
    to(this.engineLoud.gain, mix.engine.loud * 0.5);
    to(this.beat.frequency, Math.max(0.1, mix.engine.beats));
    to(this.beatDeep.gain, mix.engine.beats ? mix.engine.depth : 0);
    to(this.rush.frequency, mix.rush.pitch);
    to(this.rushLoud.gain, mix.rush.loud);
    to(this.rain.gain, rain * 0.05);
    to(this.lid.frequency, mix.dull);
    to(this.out.gain, 0.8);
    this.mix = mix;
  }

  /** Plans the knocks for the next moment. The page calls it a few times a second. */
  plan(ahead = 0.5): void {
    const { mix, context: c } = this;
    if (!mix?.knocks.each || !mix.knocks.loud) { this.nextKnock = 0; return; }
    if (this.nextKnock < c.currentTime) this.nextKnock = c.currentTime + 0.05;
    while (this.nextKnock < c.currentTime + ahead) {
      const isJoint = mix.knocks.pitch < 200;
      // The two axles of a bogie make two knocks, close to each other.
      for (const late of isJoint ? [0, 0.16 / Math.max(0.5, mix.knocks.each)] : [0]) this.knock(this.nextKnock + late, mix.knocks.loud * (late ? 0.75 : 1), mix.knocks.pitch, isJoint ? 0.09 : 0.16);
      this.nextKnock += 1 / mix.knocks.each;
    }
  }

  private knock(at: number, loud: number, pitch: number, long: number): void {
    const c = this.context;
    const gain = new GainNode(c, { gain: 0 });
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(loud, at + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, at + long);
    const source = new AudioBufferSourceNode(c, { buffer: this.noise });
    source.connect(new BiquadFilterNode(c, { type: 'bandpass', frequency: pitch, Q: 0.9 })).connect(gain).connect(this.lid);
    source.start(at, (at * 0.37) % (noiseLong - 0.5), long + 0.05);
  }

  horn(notes: readonly number[], long = 1.3): void {
    const c = this.context;
    const at = c.currentTime + 0.02;
    for (const note of notes) {
      const gain = new GainNode(c, { gain: 0 });
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.14, at + 0.07);
      gain.gain.setValueAtTime(0.14, at + long);
      gain.gain.linearRampToValueAtTime(0, at + long + 0.28);
      const voice = new OscillatorNode(c, { type: 'sawtooth', frequency: note });
      voice.connect(new BiquadFilterNode(c, { type: 'lowpass', frequency: note * 4.5, Q: 0.6 })).connect(gain).connect(this.lid);
      voice.start(at);
      voice.stop(at + long + 0.35);
    }
  }

  /** Lets it play until `close`. */
  begin(): void {
    this.timer = setInterval(() => this.plan(), 200);
  }
  close(): void {
    clearInterval(this.timer);
    this.out.gain.setTargetAtTime(0, this.context.currentTime, 0.08);
    if (this.context instanceof AudioContext) setTimeout(() => void (this.context as AudioContext).close(), 400);
  }
}
