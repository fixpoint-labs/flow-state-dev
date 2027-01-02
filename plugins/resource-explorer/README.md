# Resource Explorer

See what Workstation keeps under the hood: every record your teammates and plugins store for you and for your organization, by name and size, with the data and text of each one. It only looks. It changes nothing, and it never shows a field its owner marked secret.

![Resource Explorer](screenshot.png)

## Before you start

- **A Workstation that can list what it stores.** An older one shows "Workstation needs an update" on the page.
- **The DevTool, turned on.** Resource Explorer reads through it. Turn on **Settings → Developer → Show the DevTool**, then restart. It opens only on this computer, without a sign-in. While it is off, the page says so.

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../plugins/resource-explorer --out /tmp`
2. In Workstation, open **Settings → Plugins**, add `/tmp/resource-explorer-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Resource Explorer** on the left rail. The overview lists everything stored, the biggest first.
4. Pick a resource on the left, then a record. **Copy as JSON** copies its data.

## What you see

- **Yours** and **Your organization** list each resource by name. Empty ones stay hidden until you press **Show empty** or search.
- **internal** marks a resource its author hasn't marked as visible to users, so no app offers it to them. Most are. The menu under the search shows only those, or only the visible ones.
- **Left behind** names records nothing running uses, such as a removed plugin's. You see their names and sizes only, because nothing says any more which parts are secret.
- A list holds names and sizes only. A record is read when you open it, so a large store opens as fast as a small one.
- Numbers update every 15 seconds while the window is in view, less often when Workstation is slow to answer.

## What you don't see

- Conversations. They aren't resources; the DevTool shows them.
- Fields marked secret. The page names them, without their values. A private value that its plugin didn't mark secret does show.
- Other people's private records.

## Remove it

**Settings → Plugins → Remove**. It stores nothing, so nothing stays.
