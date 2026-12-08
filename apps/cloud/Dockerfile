FROM ghcr.io/cloudflare/computer-computerd-linux-x64:0.11.5 AS computerd

FROM node:24-trixie-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates curl git python3 python3-venv tmux fuse3 libfuse2t64 \
        procps psmisc less net-tools iproute2 lsof iputils-ping dnsutils \
        htop vim-tiny nano wget zip unzip jq ripgrep tree file openssh-client \
    && rm -rf /var/lib/apt/lists/*

COPY --from=docker.io/cloudflare/sandbox:1.0.3 /usr/local/bin/sandbox-shim /usr/local/bin/sandbox-shim
COPY --from=computerd /usr/local/bin/computerd /usr/local/bin/computerd
COPY --from=docker.io/cloudflare/cloudflared:2026.12.0 /usr/local/bin/cloudflared /usr/local/bin/cloudflared

RUN printf 'set -g mouse off\nset -g history-limit 50000\n' > /etc/tmux.conf \
    && git config --system core.quotepath false

WORKDIR /workspace
ENV LANG=C.UTF-8
ENV LC_ALL=C.UTF-8
ENV PORT=8080
ENV MOUNT_POINT=/workspace
ENV FUSE_MOUNT=auto
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/computerd"]
