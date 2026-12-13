---
"@flow-state-dev/app": patch
---

`pack` never puts an earlier archive into a new one (FIX-3238). `--out` defaults to the current folder, so running `pack .` twice in a plugin folder used to archive the first `.fsd-plugin.tgz` inside the second. A packed archive (`*.fsd-plugin.tgz`) is now never part of a plugin's tree: `pack` leaves it out, and `add` neither shows, hashes nor installs one an archive or a clone carries. Packing the same folder twice gives the same archive.
