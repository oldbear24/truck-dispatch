# Desktop sample

A sample of a new interface for Truck Dispatch: the map is the desktop, and freight, trucks, bank, news and
notebook are apps in windows. It is only for trying out and deciding. It uses example data and no server.

## Start

```
npm install
npm run dev
```

Then open http://localhost:5175. `npm test` runs the tests and `npm run build` makes a production build.

The background map comes from the file in the environment variable `TILES_FILE`, or from
`D:/developement/truck-dispatch/data/tiles/region.pmtiles`. The file is only read. Without it the sample works on
a plain dark background. Where the file has no details, only coarse land and main roads are shown.

## Try this

- Point at a load: its road and destination light up on the map.
- Click a load to plan the trip, or drag it onto a truck, on the map or in the Trucks window. On a phone, drag it
  by the dots on its left.
- A city shows its freight only while one of your trucks is there or on its way. Click another city to send a truck.
- Click a truck and follow it. "Deliver now" at the top finishes the next trip at once.
- Drag a window to the left or right edge to fill half the screen. The button at the right end of the bar tidies up.
- Make the browser window narrow to see the phone version.

Keys: Alt + 1 to 5 opens an app, F6 goes to the next window, Escape closes. The first button of each window's title
bar places it without dragging, or moves it with the arrow keys.

## What is faked

- The whole game runs in the browser and starts again on every reload. Only the windows are remembered.
- One second is five game minutes. All times are game times.
- Roads are made-up curves. Rivals, offers, the first bank lines and older notebook pages are invented.
- Costs, pay and driving times follow the rules of the server in a simple form.
- Workshop, Depot and Messages do not exist yet.
- Map fonts and icons come from protomaps.github.io, as in the real game.

## Where things are

- `src/desk`: windows, bar, menus and dragging. It knows nothing about trucks. The rules are in `windows.ts`.
- `src/apps`: what is inside the windows.
- `src/map`: the map, its signs and the truck card.
- `src/game`: example data and the small simulation. A real server would replace it.
