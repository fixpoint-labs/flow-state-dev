# Workstation as a server: `flow-state serve` behind its sign-in, its folder at /data/app in the /data
# volume (a git repository: its settings in .flow-state/settings.json, its data in .flow-state/data/),
# the sign-in password's hash beside it at /data/sign-in.hash, and HOME at /data/home, so the trust
# record (~/.flow-state/) survives a new container. Model keys come from the container's environment,
# or the Settings screen, which saves them in the folder's /data/app/.flow-state/.env.
#
#   docker compose up -d          # with compose.yaml beside this file
#
# It serves on every interface, so it starts only with WORKSTATION_SECURE_COOKIE=1 (HTTPS in front)
# or WORKSTATION_ALLOW_HTTP=1 (plain HTTP, on a network you trust) set; without either it exits
# saying so.
#
# By default the image installs @flow-state-dev/workstation from npm (WORKSTATION_VERSION, default
# latest). Tarballs in ./tarballs (from `node scripts/pack-install.mjs`) are installed instead,
# which is how a checkout builds the image of its own code.

FROM node:24-bookworm-slim AS install
# better-sqlite3 builds from source where no prebuilt binary matches.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ARG WORKSTATION_VERSION=latest
COPY tarballs/ /tmp/tarballs/
WORKDIR /opt/workstation
RUN set -eu; \
    echo '{"name":"workstation-image","private":true}' > package.json; \
    if ls /tmp/tarballs/*.tgz >/dev/null 2>&1; then \
      npm install --omit=dev --no-audit --no-fund /tmp/tarballs/*.tgz; \
    else \
      npm install --omit=dev --no-audit --no-fund "@flow-state-dev/workstation@${WORKSTATION_VERSION}"; \
    fi; \
    npm cache clean --force

FROM node:24-bookworm-slim
# git: the team works in git worktrees. tini: signals reach the server, which drains before it stops.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
COPY --from=install /opt/workstation /opt/workstation
COPY docker-entrypoint.sh /usr/local/bin/workstation-entrypoint
RUN ln -s /opt/workstation/node_modules/.bin/flow-state /usr/local/bin/flow-state \
 && chmod +x /usr/local/bin/workstation-entrypoint \
 && mkdir -p /data && chown node:node /data
ENV NODE_ENV=production \
    HOME=/data/home \
    PORT=8080
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
ENTRYPOINT ["tini", "--", "workstation-entrypoint"]
