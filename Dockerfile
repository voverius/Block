FROM node:22-bookworm-slim AS web
WORKDIR /src
COPY . .
RUN mkdir -p /out \
    && if [ -f web/package.json ]; then \
         cd web && npm ci && npm run build && cp -r dist/. /out/; \
       fi

FROM rust:1-bookworm AS build
WORKDIR /src
COPY . .
RUN cargo build --release

FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 1000 --create-home block \
    && mkdir /data /app \
    && chown block:block /data
COPY --from=build /src/target/release/block /usr/local/bin/block
COPY --from=web /out /app/web
USER block
ENV BLOCK_DB=/data/block.db
VOLUME /data
EXPOSE 8080
CMD ["block", "serve", "--static-dir", "/app/web"]
