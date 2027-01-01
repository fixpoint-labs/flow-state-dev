---
"@flow-state-dev/workstation": patch
---

Settings under Accounts has a *Web search* section with a key for each search provider Researcher can use (Parallel, Tavily, Exa, Perplexity, Serper, Brave Search), so a provider can be set without editing `.flow-state/.env`. `flow-state doctor` has a *Web search* row that says when no search key is set and where it goes. A `.env.local` is read by `fsdev`, not by Workstation (FIX-3503).
