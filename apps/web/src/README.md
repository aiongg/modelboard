# Web app structure

Dependency rule: `lib/state → lib/sync → lib/ports ← lib/api, lib/storage`; `lib/core` depends on nothing. Components may import `lib/core`, `lib/actions` and types from `lib`; only pages (and `App.svelte`) touch `lib/state`. Nothing imports upwards.

| Folder                   | Holds                                                                                                 | May not                                      |
| ------------------------ | ----------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `lib/core`               | Pure TS: viewport maths, dot grid, gesture reducer, placement. Unit-tested in Node.                   | Touch Svelte, the DOM or I/O.                |
| `lib/ports`              | Interfaces the app needs from the outside (`BoardGateway`, `ViewportStorage`) and `GatewayError`.     | Contain implementations.                     |
| `lib/api`, `lib/storage` | Adapters that implement ports (HTTP + zod parsing, localStorage).                                     | Be imported by anything except `App.svelte`. |
| `lib/sync`               | `SaveQueue`: ordered, coalescing, retrying writes to a `BoardGateway`.                                | Know about Svelte.                           |
| `lib/state`              | Runes stores (`*.svelte.ts`) with optimistic mutations; `context.ts` getters/setters.                 | Touch the DOM.                               |
| `lib/actions`            | Attachments that turn DOM events into calls on pure logic and callbacks.                              | Import stores.                               |
| `components/atoms`       | Presentational primitives (Icon, IconButton, Panel…). Typed props only.                               | Read stores or context.                      |
| `components/molecules`   | Small groups of atoms with one purpose (ToolButton, ZoomControl, SyncStatus).                         | Read stores or context.                      |
| `components/organisms`   | Self-contained UI sections (ToolRail, StickyNote, BoardCanvas). Emit intent via `on…` callback props. | Read stores or context.                      |
| `components/templates`   | Layout with snippet slots, no logic.                                                                  | Read stores or context.                      |
| `pages`                  | Read stores from context and wire organisms to store actions.                                         | Construct adapters.                          |

`App.svelte` is the composition root: it builds the gateway, queue and stores and provides them through context. Tools are data (`pages/boardTools.ts`); a new tool is one entry there plus its entry in `BoardPage`'s `toolActions`. Shared component prop types live in `components/types.ts`, because typed linting cannot read types exported from `.svelte` files.
