FROM ghcr.io/cloudflare/computer-computerd-linux-x64:0.8.0 AS computerd

FROM node:24-trixie-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates curl git python3 python3-venv tmux fuse3 libfuse2t64 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=docker.io/cloudflare/sandbox:1.0.3 /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim
COPY --from=computerd /usr/local/bin/computerd /usr/local/bin/computerd
COPY --from=docker.io/cloudflare/cloudflared:2026.10.2 /usr/local/bin/cloudflared /usr/local/bin/cloudflared

RUN printf 'set -g mouse on\nset -g history-limit 50000\n' > /etc/tmux.conf

WORKDIR /workspace
ENV PORT=8080
ENV MOUNT_POINT=/workspace
ENV FUSE_MOUNT=auto
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/computerd"]
