# Truck Dispatch

A persistent multiplayer browser game about building a road haulage company, from one used truck to a
worldwide group. Real map, real roads, and trips that take real hours.

**Status: early development, not playable yet.** The design and milestones are in
[docs/PLAN.md](docs/PLAN.md).

## Layout

| Path | Contents |
|---|---|
| `server/` | Game server in Go |
| `web/` | Browser client in TypeScript, React and MapLibre |
| `docs/` | Game design and technical plan |

## Tests

    cd server
    go test ./...

## Map data

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, available under the
Open Database License.
