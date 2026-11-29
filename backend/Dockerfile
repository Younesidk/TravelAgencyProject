# Backend image: compile the Go server, then run it in a small Alpine image.
# The SQLite driver is pure Go, so the build needs no C toolchain (CGO off).

# ---- build stage -----------------------------------------------------------
FROM golang:1.27-alpine AS build
WORKDIR /src

# Dependencies first: this layer is reused as long as go.mod/go.sum are unchanged.
COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/server .

# ---- runtime stage ---------------------------------------------------------
FROM alpine:3

# ca-certificates: the server calls the external APIs over HTTPS.
# tzdata: lets the TZ variable set the server's time zone, which decides what
# "today" is for the "check-in cannot be in the past" rule.
RUN apk add --no-cache ca-certificates tzdata \
    && adduser -D -u 10001 app \
    && mkdir -p /app/data \
    && chown -R app:app /app

USER app
WORKDIR /app
COPY --from=build /out/server /app/server

# The database lives in /app/data, which docker-compose mounts as a volume so
# bookings and cached API data survive a container rebuild.
ENV PORT=8080 \
    DB_PATH=/app/data/travel.db \
    GIN_MODE=release
VOLUME /app/data
EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=5 \
    CMD wget -q -O /dev/null http://127.0.0.1:8080/api/health || exit 1

ENTRYPOINT ["/app/server"]
