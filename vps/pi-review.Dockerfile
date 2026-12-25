FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends grep findutils ripgrep fd-find \
    && ln -s /usr/bin/fdfind /usr/local/bin/fd \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g @earendil-works/pi-coding-agent@1.11.0

USER node
ENTRYPOINT ["timeout", "--kill-after=5s", "300s", "pi"]
