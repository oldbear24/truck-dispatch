# Truck Dispatch

A persistent multiplayer browser game about building a road haulage company, from one used truck to a
worldwide group. Real map, real roads, and trips that take real hours.

**Status: early technical preview.** You can send two trucks between twelve Czech and German cities on real
roads, with legal driver breaks and rests. There are no accounts, money or loads yet. The design and
milestones are in [docs/PLAN.md](docs/PLAN.md).

## Run it with Docker

You need Docker with Compose, about 15 GB of free disk space, and 8 GB of memory.

    git clone https://github.com/oldbear24/truck-dispatch.git
    cd truck-dispatch
    cp .env.example .env        # then set POSTGRES_PASSWORD in .env
    docker compose up -d

Then open http://localhost:8080.

The first start downloads about 3 GB of map data and builds the truck routing network, which takes a while.
Follow it with `docker compose logs -f mapdata valhalla`. The page opens when the map is ready, and trips can
be planned when Valhalla has finished. Later starts are quick.

| Service | Job |
|---|---|
| `game` | Game server and web client |
| `db` | PostgreSQL, holds the world |
| `valhalla` | Finds truck routes on real roads |
| `mapdata` | Prepares map data once, then exits |

Settings such as the port, game speed and map region are described in [.env.example](.env.example). There are
no accounts yet, so by default only your own computer can connect.

To start over with an empty world: `docker compose down`, then
`docker volume rm truck-dispatch_db`.

## Run it on Coolify

No `.env` file is needed. Coolify generates the database password and shows all settings in its UI.

1. Add a new resource from a public repository: `https://github.com/oldbear24/truck-dispatch`, branch `main`.
2. Choose **Compose** as the build strategy, `/` as the base directory, and `/compose.coolify.yaml` as the
   Docker Compose location.
3. Under Domains, keep the generated domain for `game`, or set your own with the port, for example
   `https://trucks.example.com:8080`.
4. Deploy.

| Variable | Default | Meaning |
|---|---|---|
| `VERSION` | `0.1.0` | Image version. Change it to update the game. |
| `GAME_SPEED` | `4` | Game hours per real hour. Fixed when the world is first created. |
| `MAP_EXTRACTS`, `MAP_BBOX`, `MAP_MAXZOOM` | Czechia and north-eastern Germany | Map region, see [.env.example](.env.example) |

The page is up within a minute. The first map download and route building continue in the background; follow
them in the logs of `mapdata` and `valhalla`. The server needs the same disk space and memory as above.

**There are no accounts yet, so anyone who knows the domain can send your trucks.**

## Releases

Publishing a GitHub release with a tag like `v0.1.0` builds these images for amd64 and arm64:

- `ghcr.io/oldbear24/truck-dispatch`
- `ghcr.io/oldbear24/truck-dispatch-mapdata`

Pre-releases do not get the `latest` tag. After a release, raise the default `VERSION` in `compose.yaml` and
`compose.coolify.yaml`. To run your own changes, use `docker compose up -d --build`.

## Development

| Path | Contents |
|---|---|
| `server/` | Game server in Go |
| `web/` | Browser client in TypeScript, React and MapLibre |
| `tools/mapdata/` | Map data preparation |
| `docs/` | Game design and technical plan |

You need Go 1.27 and Node.js 22. Run each command in its own terminal:

    cd server && go run ./cmd/devdb     # PostgreSQL without Docker, data in data/pg
    cd server && go run ./cmd/game      # API on http://localhost:8080
    cd web && npm install && npm run dev

The server also needs Valhalla on port 8002 (`VALHALLA_URL`) and `data/tiles/region.pmtiles`.

Tests: `go test ./...` in `server/` and `npm test` in `web/`. The server tests start their own PostgreSQL.

## Map data

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, available under the
[Open Database License](https://opendatacommons.org/licenses/odbl/). Background map by
[Protomaps](https://protomaps.com), routing by [Valhalla](https://github.com/valhalla/valhalla).
