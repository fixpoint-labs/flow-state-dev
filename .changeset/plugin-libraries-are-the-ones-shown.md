---
"@flow-state-dev/app": patch
---

Adding a plugin installs only the libraries its card showed (FIX-3400).

The card lists a plugin's libraries from its `package-lock.json`, but npm also reads other files. A plugin with an `npm-shrinkwrap.json`, a dependency named by web address, or a library its lockfile marks as dev-only could install code from any host, or a library the card never listed. What npm lays down is now checked against the card before anything is enabled and before any install script runs. A plugin that doesn't match is refused, and the error names the library.
