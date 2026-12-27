# Downloads and prepares map data once, then exits. See build.sh.
FROM ghcr.io/protomaps/go-pmtiles:v1.31.2 AS pmtiles

FROM debian:trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl osmium-tool \
 && rm -rf /var/lib/apt/lists/*
COPY --from=pmtiles /go-pmtiles /usr/local/bin/go-pmtiles
COPY tools/mapdata/build.sh /build.sh
ENV ROADS_DIR=/roads TILES_DIR=/tiles DOWNLOAD_DIR=/downloads
ENTRYPOINT ["bash", "/build.sh"]
