---
"@flow-state-dev/app": patch
---

Adding a plugin installs only the libraries its card showed, each from its own address on the npm registry (FIX-3400). A plugin whose files would make npm install anything else, such as an `npm-shrinkwrap.json` or a dependency named by web address, is refused before any install script runs, and the error names the file or the library. A library a plugin installs under another name is listed by its own name.
