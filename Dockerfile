# The game server with the web client. Both build stages run on the builder's
# own platform and cross-compile, so arm64 images need no emulation.
FROM --platform=$BUILDPLATFORM node:22-alpine AS web
WORKDIR /src
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY web/ ./
RUN npm run build

FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS server
WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
ARG TARGETOS TARGETARCH
# Shown in the admin panel. Only releases have one.
ARG VERSION=
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w -X main.version=$VERSION" -o /game ./cmd/game

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=server /game /game
COPY --from=web /src/dist /web
ENV ADDR=:8080 WEB_DIR=/web TILES_DIR=/tiles
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s CMD ["/game", "-healthcheck"]
ENTRYPOINT ["/game"]
