import { carrierModels } from '../garage/carriers/look';
import { hornOf, mixOf, RideSound } from '../lines/rideSound';

// Only for testing the sounds without ears: how loud each one is, where most of it lies, and whether it ever reaches the limit.

interface Heard { name: string; peak: number; loud: number; middle: number }
async function hear(name: string, play: (s: RideSound) => void): Promise<Heard> {
  const [rate, long] = [22_050, 4];
  const context = new OfflineAudioContext(1, rate * long, rate);
  const sound = new RideSound(context);
  play(sound);
  const data = (await context.startRendering()).getChannelData(0).subarray(rate);
  let [peak, sum, crossings] = [0, 0, 0];
  for (let i = 1; i < data.length; i++) { const v = data[i]!; peak = Math.max(peak, Math.abs(v)); sum += v * v; if (v > 0 !== data[i - 1]! > 0) crossings++; }
  return { name, peak: +peak.toFixed(3), loud: +Math.sqrt(sum / data.length).toFixed(4), middle: Math.round(crossings / 2 / (data.length / rate)) };
}
const all: Heard[] = [];
for (const kind of ['train', 'plane', 'boat'] as const) for (const model of carrierModels[kind]) for (const [word, share] of [['stands', 0], ['fast', 1]] as const) {
  all.push(await hear(`${model} ${word}`, (s) => { s.set(mixOf(kind, model, share, false, kind === 'plane' && share > 0)); s.plan(4); }));
}
all.push(await hear('rail_1 fast, inside', (s) => { s.set(mixOf('train', 'rail_1', 1, true)); s.plan(4); }));
all.push(await hear('everything at once', (s) => { s.set(mixOf('train', 'rail_0', 1, false), 1); s.plan(4); s.horn(hornOf('train', 'rail_0', false), 3); }));
all.push(await hear('boat horn, deep', (s) => { s.set(mixOf('boat', 'river_1', 0, false)); s.horn(hornOf('boat', 'river_1', true), 3); }));
Object.assign(window, { heard: all });
