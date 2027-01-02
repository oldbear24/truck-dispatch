import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hasFile, pointsInSquare, Relief, sea, squareName } from './relief';

const folder = new URL('../../public/heights/', import.meta.url);
const inFolder = readdirSync(folder).filter((name) => name.endsWith('.bin')).map((name) => name.slice(0, -4)).sort();
const read = (name) => { const b = readFileSync(new URL(`${name}.bin`, folder)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

/** Lines with numbers of a list of the server, without its comments. */
const rowsOf = (list) => readFileSync(new URL(`../../../server/internal/${list}`, import.meta.url), 'utf8').split('\n').filter((line) => line && !line.startsWith('#')).map((line) => line.split(','));
const squareAt = (lon, lat) => squareName(Math.floor(lat), Math.floor(lon));

describe('the files with heights', () => {
  it('are those that the page knows', () => {
    const wanted = [];
    for (let north = 0; north < 90; north++) for (let east = 0; east < 60; east++) if (hasFile(north, east)) wanted.push(squareName(north, east));
    expect(inFolder).toEqual(wanted.sort());
    expect(inFolder.filter((name) => sea.has(name))).toEqual([]);
    expect(read('N50E014').byteLength).toBe(pointsInSquare * 2);
  });

  it('are there for every place of the game, and for every stop that a road between two cities can pass', () => {
    const places = rowsOf('places/places.csv').slice(1).map((row) => [Number(row[4]), Number(row[5])]);
    expect(places.length).toBeGreaterThan(250);
    // No road between two cities leads to the far west, behind Bremen. The map has it only because it belongs to Lower Saxony.
    // And none leads to the corner behind Przemyśl, where a road only goes on to Ukraine.
    // The place is at the end of the line, because a name can have a comma.
    const forTrucks = rowsOf('stops/stops.csv').filter((row) => row[2] === 'yes').map((row) => [Number(row.at(-2)), Number(row.at(-1))]).filter(([lon, lat]) => lon >= 8 && !(lon >= 23 && lat < 50));
    expect(forTrucks.length).toBeGreaterThan(3_000);
    const without = new Set([...places, ...forTrucks].map((at) => squareAt(...at)).filter((name) => !inFolder.includes(name)));
    expect([...without]).toEqual([]);
  });
});

describe('land without a file', () => {
  /** The steepest step between two neighbours in a box, in metres. The points are about 500 metres apart. */
  const steepest = (relief, [west, south, east, north]) => {
    let most = { step: 0, lon: 0, lat: 0 };
    for (let lat = south; lat <= north; lat += 1 / 40) {
      for (let lon = west; lon <= east; lon += 1 / 26) {
        const here = relief.heightAt(lon, lat);
        for (const next of [relief.heightAt(lon + 1 / 130, lat), relief.heightAt(lon, lat + 1 / 200)]) if (Math.abs(next - here) > most.step) most = { step: Math.abs(next - here), lon, lat };
      }
    }
    return most;
  };
  const everywhere = ([west, south, east, north]) => {
    const places = [];
    for (let lon = west; lon <= east; lon += 0.5) for (let lat = south; lat <= north; lat += 0.5) places.push([lon, lat]);
    return places;
  };
  /** Without some of the files, as if the next country came without them. */
  const without = (gone) => new Relief(async (name) => (gone.includes(name) || !inFolder.includes(name) ? null : read(name)));
  const slovakia = [15.6, 46.6, 22.9, 50.6];

  it.each([
    ['nothing else', []],
    ['the squares that were missing when Slovakia came', ['N47E016', 'N47E017', 'N47E018', 'N47E019', 'N47E020', 'N47E021', 'N47E022', 'N48E020', 'N48E021', 'N48E022', 'N49E020', 'N49E021', 'N49E022']],
    ['a hole in the Tatras', ['N49E019', 'N49E020', 'N48E020']],
  ])('goes on without a cliff if %s is missing', async (_, gone) => {
    // The Tatras themselves are the steepest land that a ride can see.
    const real = without([]);
    await real.ready(everywhere([19, 48.5, 20.9, 49.9]));
    const most = steepest(real, [19.1, 48.6, 20.8, 49.8]).step;
    expect(most).toBeGreaterThan(150);

    const relief = without(gone);
    await relief.ready(everywhere([15.5, 46.5, 23, 51]));
    const { step, lon, lat } = steepest(relief, slovakia);
    expect(step, `at ${lon.toFixed(2)}, ${lat.toFixed(2)}`).toBeLessThan(1.5 * most);
    // Near Poprad, the land is high. It was at the level of the sea.
    expect(relief.heightAt(20.3, 49.06)).toBeGreaterThan(400);
    expect(relief.heightAt(20.3, 49.06)).toBeLessThan(1_800);
  }, 20_000);

  it('is zero only where there really is sea', async () => {
    const asked = [];
    const relief = new Relief(async (name) => { asked.push(name); return new Int16Array(pointsInSquare).fill(300).buffer; });
    await relief.ready([[17.5, 55.5], [23.5, 49.5], [21.9, 46.2]]);
    expect(relief.heightAt(17.5, 55.5)).toBe(0);
    expect(relief.heightAt(23.5, 49.5)).toBeCloseTo(300, 5);
    expect(relief.heightAt(21.9, 46.2)).toBeCloseTo(300, 5);
    expect(asked.filter((name) => !inFolder.includes(name))).toEqual([]); // it never asks for a file that is not there
    expect(new Set(asked).size).toBe(asked.length);
    expect(asked.length).toBeLessThan(16);
  });
});
