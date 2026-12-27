import '@fontsource-variable/sofia-sans';
import '@fontsource-variable/sofia-sans-semi-condensed';
import { clockText, demoSpeed, gameSpeed, hourAfter } from './clock';
import { lightAt, partOfDay } from './light';
import type { Level } from './models/buildings';
import type { TruckOptions } from './models/truck';
import { type Plot, plotCount } from './models/yard';
import { Stage } from './stage';
import './styles.css';
import { World } from './world';

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const canvas = find<HTMLCanvasElement>('.stage');
const form = find<HTMLFormElement>('.panel');
const message = find('.message');

const paints = { Amber: '#ffab1a', Red: '#d8382e', Blue: '#2b6fd0', Green: '#2f9a5f', White: '#eef1f3', Violet: '#7a55c7', Graphite: '#4b5661' };
const plot = (building: Plot['building'], level: Level = 1, inWork = false): Plot => ({ building, level, inWork });
const examples: Record<string, () => Plot[]> = {
  new: () => [plot('free'), plot('workshop'), plot('warehouse', 1, true), plot('free'), plot('office'), plot('free')],
  growing: () => [plot('warehouse', 1), plot('workshop', 2), plot('warehouse', 2), plot('workshop', 1, true), plot('office', 2), plot('free')],
  full: () => [plot('warehouse', 2), plot('workshop', 3), plot('warehouse', 3), plot('office', 3), plot('office', 1), plot('workshop', 2)],
};

let plots = examples.new!();
let selected = 1;
let hour = 13;

addPaints();
addPlotNumbers();
paintDayTrack();

try {
  start(new Stage(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches));
} catch (error) {
  console.error(error);
  canvas.hidden = true;
  form.hidden = true;
  find('.camera').hidden = true;
  message.hidden = false;
  message.textContent = 'The 3D view needs WebGL, and this browser does not offer it. Switch on graphics acceleration or try another browser.';
}

function start(stage: Stage): void {
  const world = new World(stage);
  const numbers = find('[data-numbers]');
  stage.onDraw = (calls, triangles) => {
    numbers.textContent = `Last picture: ${calls} draw calls, ${triangles.toLocaleString('en-GB')} triangles`;
  };

  const beside = matchMedia('(min-width: 45.0625rem)');
  const cover = () => stage.cover(beside.matches ? form.offsetWidth + form.offsetLeft : 0, 0);
  beside.addEventListener('change', cover);
  cover();

  const showTime = () => {
    control('hour').value = String(hour);
    find<HTMLOutputElement>('.clock output').value = clockText(hour);
    find('[data-part-of-day]').textContent = partOfDay(hour);
    control('hour').setAttribute('aria-valuetext', clockText(hour));
    stage.shine(lightAt(hour));
  };

  world.setTruck(readTruck());
  world.setPlots(plots, selected);
  world.show('truck');
  showPlot();
  showTime();
  followClock((next) => {
    hour = next;
    showTime();
  });

  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('input', (event) => {
    const { name } = event.target as HTMLInputElement;
    if (name === 'view') {
      const view = choice('view') as 'truck' | 'yard';
      for (const section of form.querySelectorAll<HTMLElement>('[data-for]')) section.hidden = section.dataset.for !== view;
      world.show(view);
    } else if (name === 'hour') {
      hour = Number(control('hour').value);
      showTime();
    } else if (name === 'plot') {
      selected = Number(choice('plot'));
      showPlot();
      world.setPlots(plots, selected);
    } else if (['building', 'level', 'inWork'].includes(name)) {
      plots[selected] = { building: control('building').value as Plot['building'], level: Number(choice('level')) as Level, inWork: control('inWork').checked };
      showPlot();
      world.setPlots(plots, selected);
    } else if (name !== 'clock') {
      world.setTruck(readTruck());
    }
  });

  form.addEventListener('click', (event) => {
    const example = (event.target as HTMLElement).dataset.example;
    if (!example) return;
    plots = examples[example]!();
    showPlot();
    world.setPlots(plots, selected);
  });

  find('.camera').addEventListener('click', (event) => {
    const action = (event.target as HTMLElement).dataset.camera;
    if (action === 'in') stage.zoom(0.8);
    if (action === 'out') stage.zoom(1.25);
    if (action === 'reset') stage.reset();
  });

  // A tap on a plot opens it, a drag only turns the camera.
  let down = { x: 0, y: 0 };
  canvas.addEventListener('pointerdown', ({ clientX: x, clientY: y }) => (down = { x, y }));
  canvas.addEventListener('pointerup', ({ clientX: x, clientY: y }) => {
    if (Math.hypot(x - down.x, y - down.y) > 6) return;
    const hit = world.plotAt(x, y);
    if (hit === undefined) return;
    selected = hit;
    setChoice('plot', String(hit));
    showPlot();
    world.setPlots(plots, selected);
  });
}

/** Moves the time while the clock is followed. The slow clock needs a new picture only now and then. */
function followClock(onHour: (hour: number) => void): void {
  const note = find('[data-clock-note]');
  const notes: Record<string, string> = {
    off: 'Move the slider to change the light.',
    game: `One hour for you is ${gameSpeed} hours in the game.`,
    demo: 'One game day takes a minute.',
  };
  let stop = () => {};
  const start = () => {
    stop();
    const mode = choice('clock');
    note.textContent = notes[mode]!;
    if (mode === 'off') return;
    let last = performance.now();
    const step = (speed: number) => {
      const now = performance.now();
      onHour(hourAfter(hour, now - last, speed));
      last = now;
    };
    if (mode === 'game') {
      const timer = setInterval(() => step(gameSpeed), 5000);
      stop = () => clearInterval(timer);
      return;
    }
    let frame = requestAnimationFrame(function next() {
      step(demoSpeed);
      frame = requestAnimationFrame(next);
    });
    stop = () => cancelAnimationFrame(frame);
  };
  form.addEventListener('input', (event) => {
    if ((event.target as HTMLInputElement).name === 'clock') start();
  });
  start();
}

function control(name: string): HTMLInputElement {
  return form.elements.namedItem(name) as HTMLInputElement;
}

function choice(name: string): string {
  return (form.elements.namedItem(name) as RadioNodeList).value;
}

function setChoice(name: string, value: string): void {
  (form.elements.namedItem(name) as RadioNodeList).value = value;
}

function readTruck(): TruckOptions {
  const wear = Number(control('wear').value) / 100;
  find<HTMLOutputElement>('.slider output').value = wear < 0.05 ? 'Clean' : wear < 0.4 ? 'Dusty' : wear < 0.75 ? 'Dirty' : 'Rusty';
  return {
    paint: choice('paint'),
    cab: choice('cab') as TruckOptions['cab'],
    sides: choice('sides') as TruckOptions['sides'],
    wheels: choice('wheels') as TruckOptions['wheels'],
    spoiler: control('spoiler').checked,
    extraLights: control('extraLights').checked,
    wear,
  };
}

function showPlot(): void {
  const { building, level, inWork } = plots[selected]!;
  control('building').value = building;
  setChoice('level', String(level));
  control('inWork').checked = inWork;
  for (const input of form.querySelectorAll<HTMLInputElement>('[data-level] input, [name=inWork]')) input.disabled = building === 'free';
}

function addPaints(): void {
  for (const [name, colour] of Object.entries(paints)) {
    const label = document.createElement('label');
    label.style.background = colour;
    label.title = name;
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'paint', value: colour, checked: name === 'Red' });
    input.setAttribute('aria-label', name);
    label.append(input);
    find('.paints').append(label);
  }
}

function addPlotNumbers(): void {
  for (let i = 0; i < plotCount; i++) {
    const label = document.createElement('label');
    label.append(Object.assign(document.createElement('input'), { type: 'radio', name: 'plot', value: String(i), checked: i === selected }), String(i + 1));
    find('.plots').append(label);
  }
}

/** Colours the time slider with the sky of each hour. */
function paintDayTrack(): void {
  const stops = Array.from({ length: 25 }, (_, h) => {
    const { sky, horizon } = lightAt(h);
    return `rgb(${sky.map((v, i) => Math.round(((v + horizon[i]!) / 2) * 255)).join(' ')}) ${(h / 24) * 100}%`;
  });
  control('hour').style.setProperty('--track', `linear-gradient(90deg, ${stops.join(', ')})`);
}
