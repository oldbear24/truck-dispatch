# Packs finished map data. Built by build-images.sh.

FROM busybox:1.37-musl AS map
LABEL org.opencontainers.image.source="https://github.com/oldbear24/truck-dispatch"
LABEL org.opencontainers.image.description="Background map for Truck Dispatch. Map data (c) OpenStreetMap contributors, ODbL."
COPY --from=scripts install-map.sh /
COPY version region.pmtiles /map/
CMD ["sh", "/install-map.sh"]

FROM ghcr.io/valhalla/valhalla:3.9.3 AS routes
LABEL org.opencontainers.image.source="https://github.com/oldbear24/truck-dispatch"
LABEL org.opencontainers.image.description="Truck routes for Truck Dispatch. Map data (c) OpenStreetMap contributors, ODbL."
COPY valhalla.json /routes/
COPY valhalla_tiles.tar /routes/
USER nobody
EXPOSE 8002
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s CMD ["curl", "-fsS", "-o", "/dev/null", "http://localhost:8002/status"]
CMD ["valhalla_service", "/routes/valhalla.json", "2"]
