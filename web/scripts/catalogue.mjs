// Writes the catalogue of vehicles and parts for the server, which checks with it what players put on their vehicles.
// Run "npm run catalogue" after a change in src/garage/catalogue, and commit the result.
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const load = async (name) => (await runnerImport(fileURLToPath(new URL(`../src/garage/catalogue/${name}.ts`, import.meta.url)), { configFile: false })).module;
  const { slots, parts, models } = forServer({ ...await load('parts'), ...await load('vehicles') });
  const list = (rows) => `[\n${rows.map((row) => `    ${JSON.stringify(row)}`).join(',\n')}\n  ]`;
  writeFileSync(file, `{\n  "slots": ${list(slots)},\n  "parts": ${list(parts)},\n  "models": ${list(models)}\n}\n`);
}
