---
"@flow-state-dev/app": patch
"@flow-state-dev/fsdev": patch
---

A trusted folder's `.flow-state/.env` and fsdev's `.env.local` walk-up can no longer set a variable that changes what a child process (node, git, npm, a shell) loads or runs. `FOLDER_ENV_REFUSED` (`@flow-state-dev/app/host`) now also refuses, in any case: `NODE_OPTIONS`, `NODE_PATH`; the certificate settings `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `CODEX_CA_CERTIFICATE`; `XDG_CONFIG_HOME`; `EDITOR`, `VISUAL`, `PAGER`, `SSH_ASKPASS`; the shell's `BASH_ENV`, `ENV`, `ZDOTDIR`, `SHELLOPTS`, `BASHOPTS`, `PS4`; `PYTHONPATH`, `PYTHONSTARTUP`, `PYTHONHOME`, `PERL5OPT`, `PERL5LIB`, `PERLLIB`, `RUBYOPT`, `RUBYLIB`; and every name starting `LD_`, `DYLD_`, `GIT_`, `npm_config_` or `COREPACK_`. A refused name is skipped and reported with its file, as proxies and provider base URLs already were. If your folder's `.env` or `.env.local` set one of these (a `GIT_AUTHOR_NAME`, a `NODE_OPTIONS=--max-old-space-size=...`, a corporate `NODE_EXTRA_CA_CERTS`), set it in the shell, `~/.flow-state/.env`, or a `--dotenv` file instead: those stay unrestricted (FIX-3200).
