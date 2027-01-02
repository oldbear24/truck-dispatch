# Truck Dispatch

A persistent multiplayer browser game about building a road haulage company, from one used truck to a
group that drives in all of Europe. Real map, real roads, and trips that take real hours.

**Status: early technical preview.** Every player inherits a green truck and an old van from their grandfather, and runs
a company with them. The truck delivers freight between 71 cities in Czechia, Germany, Austria, Slovakia, Finland and
Poland on real roads, with legal driver breaks and rests at real rest areas. Now and then there is trouble on the road, or a truck
breaks down, and the driver asks what to do. The van takes small loads in and around a city. Deliveries earn money,
trips cost fuel, tolls, wages and maintenance, and a bank statement explains every euro. A board shows what each vehicle
does and when, and loads are dragged onto it, up to two ahead for each vehicle. A hired dispatcher can book by simple
rules. Every city has a secret character that is different in every world. Players find it out by driving, and their
notebook remembers what they have seen. The start page shows the own yard in 3D, with a dog.

Every truck pulls a normal trailer, and companies can add a cooling trailer, a tipper or a container trailer for freight
that pays more. Some loads are too heavy: they pay more, too, but now and then the police stands at a rest area with a
scale. Drivers who have met it warn the others on the radio. Anybody can ride along with a truck in 3D, through real hills,
forests and towns.

Every vehicle has a tank, and fuel does not cost the same everywhere: the price depends on the country, the station and the
day. The driver fills up at a good place without a word, and whoever plans it saves some money. Now and then a rest area or
a fuel station is closed for a while, and the map shows why and until when.

Companies grow: they buy or lease more vehicles, find drivers in job interviews, and decorate their trucks in 3D. A game
year takes four real weeks. Each region has its own weather, each season wants other freight, and in some summers the
rivers run dry and everybody helps the river ports. At the end of a season, the page shows it as a short film.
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
| `backup` | Saves the world at every start and once a day |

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

To update the game, deploy again. To go back, set `VERSION` to an older number and restore the backup from before the
update, because the database is only changed forwards.

| Variable | Default | Meaning |
|---|---|---|
| `VERSION` | `stable` | `stable` is the newest tested version. A number like `0.4.0` stays on that release. |
| `GAME_SPEED` | `4` | Game hours per real hour. Fixed when the world is first created. |
| `ADMIN` | empty | Your own username in the game, for the admin panel. Sign up first. Several names are separated by commas. |
| `MAP_REGION` | `central-europe-5` | Map images to use, see below. Add it by hand if you need it. |

## Admin panel

Whoever is named in `ADMIN` finds the panel in the game: players, money, trucks, freight, prices, events such as a
drought, news, the state of the server, and a log of everything that admins did.

- A name counts only if its account exists when the server starts. If it does not, nobody can sign up with it. Take it
  out of `ADMIN`, sign up, put it back and deploy again.
- Whatever touches a player's money or account asks for your own password again.
- The panel never shows the secret character of a city, and warns before pages that could give something away.
- Trips on the road and booked loads keep their prices when you change them.
- The names and signs that players write on their vehicles can be taken away.
- If the server plans a drought by itself, the panel does not say so, because the admin plays, too.

## Backups

The service `backup` saves the world into the volume `backups` at every start, before an update may change the
database, and then once a day. It keeps the backups of one week. This helps against mistakes and bad updates. It does
not help if the disk of the server breaks, so copy the files to another place from time to time. Coolify can also make
its own scheduled backups of the database in a service and send them to S3 storage, see
[its documentation](https://coolify.io/docs/databases/backups).

    docker compose exec backup ls -l /backups                       # what there is
    docker compose cp backup:/backups ./backups                     # copy all files out

To go back to a backup, stop the game, so that nobody plays meanwhile. This replaces the present world:

    docker compose stop game
    docker compose exec backup pg_restore --clean --if-exists -h db -U game -d game /backups/FILE
    docker compose start game

On Coolify, use `docker exec` and `docker cp` with the names of the containers.

## Players

Anyone who can open the page can start a company. Players sign in with a username and password. There is no reset
by email, but every player gets a recovery code at sign-up and can set a new password with it. Players from older
versions can create a code while they are signed in.

An admin can also give a new password in the admin panel. If nobody can sign in, run this on the server:

    docker compose exec game /game -reset-password USERNAME

On Coolify, use `docker exec` with the name of the game container instead of `docker compose exec game`.

## On the phone

Players can put the game on the home screen of a phone or computer, and turn on notifications on Home. Both need HTTPS,
which Coolify provides, or `localhost`. There is nothing to set up: the server makes its own key at the first start and
keeps it in the database. It must be able to reach the push services of Google, Mozilla, Apple and Microsoft. They cannot
read the messages.

## Releases

Publishing a GitHub release with a tag like `v0.1.0` builds `ghcr.io/oldbear24/truck-dispatch` for amd64 and
arm64. The image is then checked with the Coolify setup, and only if that works, the tag `stable` moves to it.
Pre-releases do not get the `latest` tag. To make an older version `stable` again, run the workflow "Stable version"
by hand. With Docker Compose, update with `docker compose pull && docker compose up -d`. To run your own changes, use
`docker compose up -d --build`.

## Map images

Preparing map data needs far more memory than running the game, so it happens once on GitHub. The workflow
"Map data" builds, checks and publishes `ghcr.io/oldbear24/truck-dispatch-mapdata` with the tags
`central-europe-5-map` and `central-europe-5-routes`. Run it by hand to update the roads. For another region, run
`tools/mapdata/build-images.sh` with your own `REGION`, `EXTRACTS` and `BBOX`.

## Heights

The ride along with a truck shows real hills. Their heights are in `web/public/heights/`, one small file for each square
degree with a point about every 500 metres. The page loads only those along the road. To make them again, download these
squares of the Copernicus DEM GLO-90 from `https://copernicus-dem-90m.s3.amazonaws.com` (such as
`Copernicus_DSM_COG_30_N50_00_E014_00_DEM/Copernicus_DSM_COG_30_N50_00_E014_00_DEM.tif`) into one folder: N48 to N55 for
E008 to E019, N46 for E009 to E016, N47 for E009 to E022, and N48 and N49 for E020 to E022. Four squares in the Baltic Sea do
not exist. Then run this with Python and NumPy:

    python -I tools/mapdata/heights.py FOLDER web/public/heights

For a new country, also add its squares to `files` in `web/src/ride/relief.ts`. A test finds places without heights.

## Development

| Path | Contents |
|---|---|
| `server/` | Game server in Go |
| `web/` | Browser client in TypeScript, React and MapLibre |
| `tools/mapdata/` | Builds the map images and the files with heights |
| `docs/` | Game design and technical plan |

You need Go 1.27 and Node.js 22. Run each command in its own terminal:

    cd server && go run ./cmd/devdb     # PostgreSQL without Docker, data in data/pg
    cd server && go run ./cmd/game      # API on http://localhost:8080
    cd web && npm install && npm run dev

The first time, `devdb` needs `POSTGRES_DOWNLOAD=yes`, because it loads PostgreSQL (about 23 MB) from the internet then.

The server also needs Valhalla on port 8002 (`VALHALLA_URL`) and `data/tiles/region.pmtiles`.

After a change in `web/src/garage/catalogue/`, run `npm run catalogue` in `web/`, because the server checks the parts of
vehicles with the same list.

Tests: `go test ./...` in `server/` and `npm test` in `web/`. The server tests start their own PostgreSQL, which can
take a minute for each package on Windows. If its archive is not in `.tools/postgres`, they stop and say so. With
`POSTGRES_DOWNLOAD=yes`, they load it from the internet. It is quicker to keep one running with `go run ./cmd/testpg` and to set
`TEST_POSTGRES=postgres://postgres:postgres@localhost:5434/` for the tests.

A world has other luck if its database sorts texts in another way: in Czech, Chemnitz comes after Cottbus. In the game,
that is no mistake, because a server keeps its database. A test that compares with something stored must use
`testdb.Plain`, which sorts in the same way on every computer. `TestAClosedBorderChangesNothing` does that.

## Map data

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, available under the
[Open Database License](https://opendatacommons.org/licenses/odbl/). Background map by
[Protomaps](https://protomaps.com), routing by [Valhalla](https://github.com/valhalla/valhalla).

Heights: Copernicus DEM GLO-90, changed to a point every 500 metres. © DLR e.V. 2010-2014 and © Airbus Defence and Space
GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.
