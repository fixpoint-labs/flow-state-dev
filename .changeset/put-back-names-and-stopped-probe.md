---
"@flow-state-dev/app": patch
"@flow-state-dev/claude-code": patch
---

Two follow-ups to stopping and putting back a start (FIX-3227, FIX-3236; part of FIX-3156).

- **A failed restart names a plugin applied since the last good start, whatever the failing start left.** `lastFailure.plugins` names each enable turned off. Those names come from the allow file the failing start left, and also from the copy taken just before that start began. A start killed mid-write, leaving the allow file unreadable, no longer hides that the plugin applied before it came back off.
- **A Claude Code check that is already stopped starts no login probe.** Under `prefer-login`, `applyClaudeCodeAuthPreference(env, { signal })` with an aborted signal keeps the key and starts nothing, instead of a probe nobody would wait on or stop.
