# The web bundle is the same on every architecture, so it is built on the builder's own.
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM rust:1-bookworm AS build
WORKDIR /src
# Dependencies first, compiled for an empty crate, so a source change only rebuilds Block.
COPY Cargo.toml Cargo.lock ./
RUN mkdir src \
    && echo 'fn main() {}' > src/main.rs \
    && touch src/lib.rs \
    && cargo build --release --locked
COPY migrations ./migrations
COPY src ./src
# Cargo compares timestamps, and copied files can be older than the empty crate.
RUN touch src/main.rs src/lib.rs && cargo build --release --locked

FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 1000 --create-home block \
    && mkdir /data /app \
    && chown block:block /data
COPY --from=build /src/target/release/block /usr/local/bin/block
COPY --from=web /src/web/dist /app/web
USER block
ENV BLOCK_DB=/data/block.db
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s CMD ["block", "health"]
CMD ["block", "serve", "--static-dir", "/app/web"]
