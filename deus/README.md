# The Deus openings on top of a DSH release

Branch `deus/<version>` = the DSH release tag `dsh-v<version>` plus five changes. The first: a plugin can hide the left sidebar, open Settings and draw its inside, and fill the session title.
The second: the tabs of a session follow the rows the view area draws, one per view id, in the place its `order` says. The release lists every entry, so a view a plugin puts in front of another showed as two tabs. A view that crashed keeps its tab, as in the release; its area is empty. Specs: `apply-inject.client.spec.tsx`, "lists a shadowed View once" and the two after it.
The third: `inputTriggers.open(...)` gives a plugin a separate menu engine for a second chat box on a held session, with its own word, highlight and closed state. It asks only the sources it names, never warms a source, shows a `rowsOnly` source's rows without running them, can drop rows with `filter`, and hands every pick to its `onOutcome` instead of the session's own input events. `sessionOf()` and DSH's own box behave as before. Specs: `service.client.spec.ts` of `ui-input-trigger`, the block "open: a separate menu engine for a second input box", and "inside a second input box" in the specs of `ui-commands` and `ui-skill`.
The fourth: `conversation.input.part` is a Component Factory of `ui-conversation` that draws a session's permission control or its dock strip (goal bar, waiting list, todo), so another panel can show DSH's own parts for a session. DSH's own composer draws the same parts through it, with the same markup and the same nodes. `only` draws one dock entry, and a given `notify` replaces the failure channel of that drawing only. `conversation.input.permission` and `conversation.input.dock` now belong to this Factory instead of the composer bar and `conversation.content`; registrants of other plugins register under the same names and need no change. Specs: `input-part.client.spec.tsx` and `input-part-cost.client.spec.tsx` of `ui-conversation`, and the four specs that give `InputBar` its Factory seat: `input-bar`, `input-matrix`, `input-scenarios` and `skeleton` (the last one mounts the real `InputBar` and stubs `renderFactorySlot`, so a stub that answers every name loops until the heap is full). `extensions/cordis-client-runner/src/client/slot-catalog.ts` names the new declarer for the two places; that package is not in `overlay.sh`, so the installed copy of the catalog stays as DSH shipped it.
The fifth, for a first draw that is already the plugin's own: the boot page takes its presentation from the Host row `__DSH_BOOT_PAGE__` (plain background, the words of a failure, plugins that must start), every failure report has a Reload button, and `hideSidebar({ drawer: true })` hides the narrow drawer too. Specs: `boot-page.client.spec.ts` and `boot.client.spec.ts` of `client/web`, and "AppFrame sidebar holds" of `ui-layout`.
With no plugin asking, DSH is what the release is, apart from that Reload button. This branch never goes upstream.

## Build and put together
1. In a clean clone of this branch: `pnpm install --frozen-lockfile --ignore-scripts`, then `pnpm exec tsx scripts/build.ts --scope artifacts --profile official`.
2. Copy the installed version folder, then `deus/overlay.sh CLONE COPY`. It refuses the live folder, and leaves `DEUS-OVERLAY.json` (base version, commit, checksums of the built entry files) in the copy. `deus/overlay.test.sh` checks the refusals that protect the live folder. `overlay.sh` copies six packages (`ui-layout`, `ui-sidebar`, `ui-settings`, `ui-settings-general`, `ui-conversation`, `ui-input-trigger`) and the page shell (`apps/web`, which holds the boot page of `client/web`); one left out of its list is left out of the copy without any error, so check that `DEUS-OVERLAY.json` lists `dsh-client-ui-input-trigger/lib/client.js`.
3. Try the copy on another port with its own HOME and DSH_HOME before it becomes the live one.

A new DSH release: put the commit on the new tag, run the tests of the six packages `overlay.sh` copies and of `ui-commands` and `ui-skill`, whose specs hold the list-request counts, and those of the registrants of the dock and permission places (`ui-permission-presets`, `ui-goal`, `liveshare`, `client-ui-forge`, `client-ui-claude-code-mods`), build, overlay the staged version. A conflict or a failing test stops the upgrade.

## Proof of the build (0.2.2-rc.5)
The unchanged tag, built this way, gives the installed files: apart from the generated style names and one commit stamp, no client file differs.

## Checked in a browser (25 Dec 2026)
A throwaway DSH with invented data and the Deus Home plugin, dark and light.

| Feature | Expected | Seen | |
|---|---|---|---|
| Hide the sidebar, 1512 px | the page starts at 0 px; released, the sidebar is back at 280 px | as expected | PASS |
| Connection lost while it is hidden | "Reconnecting" at the bottom left | as expected | PASS |
| Settings with a plugin's frame, sidebar hidden, 1512 and 390 px | opens; a drop-down's Escape leaves it open; Escape closes it; focus back on the opener; twice | as expected | PASS |
| Session title from a plugin | stands in the title's place | as expected | PASS |
| The 8 pages registered in the sidebar, sidebar hidden | each opens | as expected | PASS |
| 28 Dec 2026, the fifth change: a refresh with a plugin's row, 1440 and 390 px, also with every request 1.5 s slower | the plain background, then the plugin's page; no wordmark, no words | as expected | PASS |
| 28 Dec 2026: a plugin named in `required` that throws at its start, 1440 and 390 px | the given words, a Reload button of 44 px that reloads, the technical report folded | as expected (`fail-1440.png`, `fail-390.png`) | PASS |
| 28 Dec 2026: `hideSidebar({ drawer: true })`, 390 px | no drawer, no mask, no button at the top left | as expected (`phone-390.png`) | PASS |
| No plugin asking, against the release, 1512, 900 and 390 px: a session, the drawer, Settings | the same pixels | only the ages of rows and the text cursor differ | PASS |

Not seen: the desktop app, Windows, the update pill, the DeepSeek sign-in prompt.
Pictures: folder `deus-column-20261225/shots` of the owner's reports; those of 28 Dec in `night-20261228/old-layout/dsh-half`.
