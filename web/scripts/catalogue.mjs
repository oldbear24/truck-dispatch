// Writes the catalogues of vehicles, their parts, the decoration of yards and the things for the home for the server, which checks with them what players choose.
// Run "npm run catalogue" after a change in src/garage/catalogue, src/yard/decor/catalogue.ts or src/home/decor/catalogue.ts, and commit the result.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

export const file = new URL('../../server/internal/catalogue/catalogue.json', import.meta.url);

/** Only what the rules need, and the names for messages. */
export const forServer = ({ slots, parts, vehicleModels }) => ({
  slots: Object.entries(slots).map(([id, { name, isNeeded }]) => ({ id, name, isNeeded })),
  parts: parts.map(({ id, name, slots: places, fits, excludes }) => ({ id, name, slots: places, fits, excludes: excludes ?? [] })),
  models: vehicleModels.map(({ id, name, kind, paint, standard }) => ({ id, name, kind, paint, standard })),
});

export const yardFile = new URL('../../server/internal/catalogue/yard.json', import.meta.url);

/** The decoration for yards: its places, what fits there, and the prices in whole euros. */
export const yardForServer = ({ decorSlots, decorItems }) => ({
  places: Object.entries(decorSlots).map(([id, { name, kind, from, isNeeded = false, isAtHome = false }]) => ({ id, name, kind, from, isNeeded, isAtHome })),
  items: decorItems.map(({ id, name, kind, price }) => ({ id, name, kind, price })),
});

export const homeFile = new URL('../../server/internal/catalogue/home.json', import.meta.url);

/** The things for the own home: their places, what fits there, the prices in whole euros, and the level of those that help a little. */
export const homeForServer = ({ homeSlots, homeThings }) => ({
  places: Object.entries(homeSlots).map(([id, { name, kind, isNeeded = false }]) => ({ id, name, kind, isNeeded })),
  items: homeThings.map(({ id, name, kind, price, level }) => ({ id, name, kind, price, level })),
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const load = async (name, folder = 'garage/catalogue') => (await runnerImport(fileURLToPath(new URL(`../src/${folder}/${name}.ts`, import.meta.url)), { configFile: false })).module;
  const { slots, parts, models } = forServer({ ...await load('parts'), ...await load('vehicles') });
  const list = (rows) => `[\n${rows.map((row) => `    ${JSON.stringify(row)}`).join(',\n')}\n  ]`;
  writeFileSync(file, `{\n  "slots": ${list(slots)},\n  "parts": ${list(parts)},\n  "models": ${list(models)}\n}\n`);
  const { places, items } = yardForServer(await load('catalogue', 'yard/decor'));
  writeFileSync(yardFile, `{\n  "places": ${list(places)},\n  "items": ${list(items)}\n}\n`);
  const home = homeForServer(await load('catalogue', 'home/decor'));
  writeFileSync(homeFile, `{\n  "places": ${list(home.places)},\n  "items": ${list(home.items)}\n}\n`);
}
