# A plain Linux server with systemd and Node 24, for install.sh: systemd runs as PID 1.
FROM node:24-bookworm
RUN apt-get update -q && apt-get install -y -q --no-install-recommends systemd systemd-sysv && rm -rf /var/lib/apt/lists/*
STOPSIGNAL SIGRTMIN+3
CMD ["/lib/systemd/systemd"]
