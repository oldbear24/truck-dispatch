# Truck and yard sample

A small page that shows the planned 3D style of Truck Dispatch: one truck, and yards in three sizes. It is not part of
the game yet. All models are built in code from simple shapes, without downloaded models or textures.

## Start it

You need Node.js 22 or newer.

    npm install
    npm run dev

Then open http://localhost:5174.

`npm test` runs the tests, and `npm run build` checks the types and writes the page to `dist/`.

## Use it

- **Truck:** choose the paint, cab, spoiler, side skirts or extra tank, lights and wheels, and move the wear slider.
- **Yard:** choose a size, pick a plot in the panel or with a click, then choose its building, level and building work.
  The examples fill a yard quickly.
- **Light:** move the time slider, or follow the game clock with 4 game hours per real hour. The fast demo shows a
  whole day in a minute.
- **Camera:** drag to turn, use the wheel or two fingers to zoom, and the right mouse button or two fingers to move
  around the yard. With the keyboard: arrow keys, plus, minus and Home.

## Yard sizes

| Size | Building plots | Truck places | Around it | Buildings |
|---|---|---|---|---|
| Small city yard | 3 | 4 | Brick wall, street and town houses | Warehouse and office, workshop only up to level 2 |
| Industrial yard | 6 | 5 | Fence, trees and a country road | Workshop, warehouse and office |
| Motorway hub | 10 | 30 | Motorway behind it, gatehouse | Also fuel station and truck wash |

## Where things are

| Path | What it does |
|---|---|
| `src/models/truck.ts`, `trailer.ts`, `wheel.ts` | The truck. `createTruck(options)` returns a three.js `Group` |
| `src/models/plans.ts` | The yard sizes as plain data. A new size is one more entry |
| `src/models/yard.ts`, `surroundings.ts`, `parked.ts` | Builds a yard from its plan, what is around it, and simple parked trucks |
| `src/models/buildings.ts`, `service.ts`, `site.ts` | Buildings with levels, fuel station and truck wash, construction site |
| `src/models/kit.ts`, `materials.ts` | Joins all parts of a model into one mesh with one shared material |
| `src/light.ts`, `clock.ts`, `view.ts` | Plain functions for the light, the game clock and the camera limits |
| `src/stage.ts`, `world.ts` | Draws the picture, and only when something changed |
| `src/main.ts` | Connects the panel with the models |
