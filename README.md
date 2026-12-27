# Truck Dispatch

A persistent multiplayer browser game about building a road haulage company, from one used truck to a
worldwide group. Real map, real roads, and trips that take real hours.

**Status: early technical preview.** Every player runs a company with one truck and delivers freight between
twelve Czech and German cities on real roads, with legal driver breaks and rests. Deliveries earn money, trips
cost fuel, tolls, wages and maintenance, and a bank statement explains every euro. The next load can be booked while
the truck is still driving. The map is the desktop, and everything else opens as an app in its own window.
The design and milestones are in [docs/PLAN.md](docs/PLAN.md).

## Run it with Docker

You need Docker with Compose.

    git clone https://github.com/oldbear24/truck-dispatch.git
    cd truck-dispatch
    cp .env.example .env        # then set POSTGRES_PASSWORD in .env
    docker compose up -d

Then open http://localhost:8080.

The first start downloads the ready-made map and the truck routes, later starts are quick.

| Service | Job |
|---|---|
| `game` | Game server and web client |
| `db` | PostgreSQL, holds the world |
| `valhalla` | Finds truck routes on real roads, with the road network inside the image |
| `mapdata` | Copies the background map into place, then exits |

Settings such as the port and game speed are described in [.env.example](.env.example). By
default only your own computer can connect.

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

To update the game, deploy again. To go back, set `VERSION` to an older number. The database is only changed forwards,
so make a backup of the volume `db` before you update if you may want to go back.

| Variable | Default | Meaning |
|---|---|---|
| `VERSION` | `stable` | `stable` is the newest tested version. A number like `0.4.0` stays on that release. |
| `GAME_SPEED` | `4` | Game hours per real hour. Fixed when the world is first created. |
| `MAP_REGION` | `central-europe-2` | Map images to use, see below. Add it by hand if you need it. |

## Players

Anyone who can open the page can start a company. Players sign in with a username and password, and there is
no reset by email. To give a player a new password, run this on the server:

    docker compose exec game /game -reset-password USERNAME

On Coolify, use `docker exec` with the name of the game container instead of `docker compose exec game`.

## Releases

Publishing a GitHub release with a tag like `v0.1.0` builds `ghcr.io/oldbear24/truck-dispatch` for amd64 and
arm64. The image is then checked with the Coolify setup, and only if that works, the tag `stable` moves to it.
Pre-releases do not get the `latest` tag. To make an older version `stable` again, run the workflow "Stable version"
by hand. With Docker Compose, update with `docker compose pull && docker compose up -d`. To run your own changes, use
`docker compose up -d --build`.

## Map images

Preparing map data needs far more memory than running the game, so it happens once on GitHub. The workflow
"Map data" builds, checks and publishes `ghcr.io/oldbear24/truck-dispatch-mapdata` with the tags
`central-europe-2-map` and `central-europe-2-routes`. Run it by hand to update the roads. For another region, run
`tools/mapdata/build-images.sh` with your own `REGION`, `EXTRACTS` and `BBOX`.

## Development

| Path | Contents |
|---|---|
| `server/` | Game server in Go |
| `web/` | Browser client in TypeScript, React and MapLibre |
| `tools/mapdata/` | Builds the map images |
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
