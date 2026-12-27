import '@fontsource-variable/sofia-sans';
import '@fontsource-variable/sofia-sans-semi-condensed';
import { clockText, demoSpeed, gameSpeed, hourAfter } from './clock';
import { type Example, examplePlots } from './examples';
import { lightAt, partOfDay } from './light';
import type { BuildingKind, Level } from './models/buildings';
import { plans, truckPlaces, type YardSize } from './models/plans';
import type { TruckOptions } from './models/truck';
import { fitPlot, type Plot } from './models/yard';
import { Stage } from './stage';
import './styles.css';
import { World } from './world';

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const canvas = find<HTMLCanvasElement>('.stage');
const form = find<HTMLFormElement>('.panel');
const message = find('.message');

const paints = { Amber: '#ffab1a', Red: '#d8382e', Blue: '#2b6fd0', Green: '#2f9a5f', White: '#eef1f3', Violet: '#7a55c7', Graphite: '#4b5661' };
const names: Record<BuildingKind, string> = { workshop: 'Workshop', warehouse: 'Warehouse', office: 'Office', fuel: 'Fuel station', wash: 'Truck wash' };

const yards: Record<YardSize, Plot[]> = { small: examplePlots('small', 'new'), medium: examplePlots('medium', 'new'), large: examplePlots('large', 'new') };
let size: YardSize = 'medium';
let selected = 1;
let hour = 13;

addPaints();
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

  const showYard = () => {
    showPlot();
    world.setYard({ size, plots: yards[size], selected });
  };

  world.setTruck(readTruck());
  showYardSize();
  showYard();
  world.show('truck');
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
    } else if (name === 'size') {
      size = choice('size') as YardSize;
      selected = Math.min(selected, plans[size].plots.length - 1);
      showYardSize();
      showYard();
    } else if (name === 'plot') {
      selected = Number(choice('plot'));
      showYard();
    } else if (['building', 'level', 'inWork'].includes(name)) {
      const plot = { building: control('building').value as Plot['building'], level: Number(choice('level')) as Level, inWork: control('inWork').checked };
      yards[size] = yards[size].map((old, i) => (i === selected ? fitPlot(plans[size], plot) : old));
      showYard();
    } else if (name !== 'clock') {
      world.setTruck(readTruck());
    }
  });

  form.addEventListener('click', (event) => {
    const example = (event.target as HTMLElement).dataset.example;
    if (!example) return;
    yards[size] = examplePlots(size, example as Example);
    showYard();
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
    showYard();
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
  const { building, level, inWork } = yards[size][selected]!;
  const most = building === 'free' ? 0 : plans[size].allowed[building]!;
  control('building').value = building;
  setChoice('level', String(level));
  control('inWork').checked = inWork;
  control('inWork').disabled = building === 'free';
  for (const input of form.querySelectorAll<HTMLInputElement>('[data-level] input')) input.disabled = Number(input.value) > most;
  const limit = find('[data-limit]');
  limit.hidden = building === 'free' || most === 3;
  limit.textContent = building === 'free' ? '' : `This yard has no room for a ${names[building].toLowerCase()} above level ${most}.`;
}

/** Fills the panel with the plots and buildings of the chosen yard. */
function showYardSize(): void {
  const plan = plans[size];
  find('[data-yard-note]').textContent = `${plan.title}: ${plan.plots.length} building plots, ${truckPlaces(plan).length} truck places.`;
  for (const old of form.querySelectorAll('.plots label')) old.remove();
  plan.plots.forEach((_, i) => {
    const label = document.createElement('label');
    label.append(Object.assign(document.createElement('input'), { type: 'radio', name: 'plot', value: String(i), checked: i === selected }), String(i + 1));
    find('.plots').append(label);
  });
  const kinds = Object.keys(plan.allowed) as BuildingKind[];
  find('[name=building]').replaceChildren(new Option('Free plot', 'free'), ...kinds.map((kind) => new Option(names[kind], kind)));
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

/** Colours the time slider with the sky of each hour. */
function paintDayTrack(): void {
  const stops = Array.from({ length: 25 }, (_, h) => {
    const { sky, horizon } = lightAt(h);
    return `rgb(${sky.map((v, i) => Math.round(((v + horizon[i]!) / 2) * 255)).join(' ')}) ${(h / 24) * 100}%`;
  });
  control('hour').style.setProperty('--track', `linear-gradient(90deg, ${stops.join(', ')})`);
}
