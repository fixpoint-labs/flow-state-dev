# The goal's own network shim, used only when the run sits behind an HTTPS proxy that re-signs TLS
# (HTTPS_PROXY set): the base image the image under test starts FROM, with that proxy's CA trusted
# and Debian's sources on HTTPS (the proxy refuses plain HTTP). The image under test is built
# unchanged over it with `--build-context <base>=docker-image://<this>`.
ARG BASE
FROM ${BASE}
COPY proxy-ca.crt /usr/local/share/ca-certificates/proxy-ca.crt
RUN if command -v update-ca-certificates >/dev/null; then update-ca-certificates >/dev/null; \
    else mkdir -p /etc/ssl/certs && cp /usr/local/share/ca-certificates/proxy-ca.crt /etc/ssl/certs/ca-certificates.crt; fi \
 && sed -i 's#http://deb.debian.org#https://deb.debian.org#g' /etc/apt/sources.list.d/debian.sources
ENV NODE_EXTRA_CA_CERTS=/usr/local/share/ca-certificates/proxy-ca.crt
