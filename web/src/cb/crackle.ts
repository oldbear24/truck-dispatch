/** So loud at most, from 0 to 1. It should be there and not disturb. */
const loud = 0.035;
let audio: AudioContext | null = null;

/** The short noise of a button on a radio. Without a click on the page, the browser lets it be silent, and then it is silent. */
export function crackle(): void {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume().catch(() => {});
    const long = 0.16;
    const noise = audio.createBuffer(1, Math.ceil(audio.sampleRate * long), audio.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      const t = i / samples.length;
      // Two small knocks with some hiss between them
      const shape = Math.exp(-t * 26) + 0.35 * Math.sin(Math.PI * t) + 0.8 * Math.exp(-((t - 0.88) ** 2) * 900);
      samples[i] = (Math.random() * 2 - 1) * shape;
    }
    const source = new AudioBufferSourceNode(audio, { buffer: noise });
    source.connect(new BiquadFilterNode(audio, { type: 'bandpass', frequency: 1900, Q: 0.8 })).connect(new GainNode(audio, { gain: loud })).connect(audio.destination);
    source.start();
  } catch { /* a browser without sound shows the words */ }
}
