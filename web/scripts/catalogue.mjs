// Writes the catalogues of vehicles, their parts and the decoration of yards for the server, which checks with them what players choose.
// Run "npm run catalogue" after a change in src/garage/catalogue or src/yard/decor/catalogue.ts, and commit the result.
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const load = async (name, folder = 'garage/catalogue') => (await runnerImport(fileURLToPath(new URL(`../src/${folder}/${name}.ts`, import.meta.url)), { configFile: false })).module;
  const { slots, parts, models } = forServer({ ...await load('parts'), ...await load('vehicles') });
  const list = (rows) => `[\n${rows.map((row) => `    ${JSON.stringify(row)}`).join(',\n')}\n  ]`;
  writeFileSync(file, `{\n  "slots": ${list(slots)},\n  "parts": ${list(parts)},\n  "models": ${list(models)}\n}\n`);
  const { places, items } = yardForServer(await load('catalogue', 'yard/decor'));
  writeFileSync(yardFile, `{\n  "places": ${list(places)},\n  "items": ${list(items)}\n}\n`);
}
