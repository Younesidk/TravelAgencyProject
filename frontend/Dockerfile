# Frontend image: build the React app with Bun, then serve the static files
# with nginx, which also forwards /api to the backend container.

# ---- build stage -----------------------------------------------------------
FROM oven/bun:1 AS build
WORKDIR /app

# Dependencies first: this layer is reused as long as the lockfile is unchanged.
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .
RUN bun run build

# ---- runtime stage ---------------------------------------------------------
FROM nginx:alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80
