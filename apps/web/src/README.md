# Web app structure

Dependency rule: `lib/state → lib/sync → lib/ports ← lib/api, lib/storage, lib/realtime`; `lib/realtime` also dispatches into `lib/state`; `lib/core` depends on nothing but `@modelboard/shared`. Components may import `lib/core`, `lib/actions` and types from `lib`; only pages (and `App.svelte`) touch `lib/state` and `lib/routing`. Nothing imports upwards.

| Folder                   | Holds                                                                                                                          | May not                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| `lib/core`               | Pure TS: viewport maths, dot grid, gestures, window move/resize/snap, tab ordering, folder-path input, backoff. Unit-tested.   | Touch Svelte, the DOM or I/O.                |
| `lib/ports`              | Interfaces the app needs from the outside (board, workspace, settings gateways, workspace event streams) and `GatewayError`.   | Contain implementations.                     |
| `lib/api`, `lib/storage` | Adapters that implement ports (HTTP + zod parsing, localStorage).                                                              | Be imported by anything except `App.svelte`. |
| `lib/realtime`           | SSE adapter with backoff reconnect, and `RealtimeSync`: streams the shown workspace, resyncs on every (re)connect, dispatches. | Be imported by anything except `App.svelte`. |
| `lib/routing`            | Route parsing (`/`, `/w/:workspaceId`, `/w/:workspaceId/a/:agentId`) and the History-API `Router` store.                       | Know about workspaces.                       |
| `lib/sync`               | `SaveQueue`: ordered, coalescing, retrying writes per board item.                                                              | Know about Svelte.                           |
| `lib/state`              | Runes stores (`*.svelte.ts`) with optimistic mutations; `context.ts` getters/setters.                                          | Touch the DOM.                               |
| `lib/actions`            | Attachments that turn DOM events into calls on pure logic and callbacks (pan/zoom, drag, dismiss).                             | Import stores.                               |
| `components/atoms`       | Presentational primitives (Icon, IconButton, Dialog, Popover, Chip, ResizeHandle…). Typed props only.                          | Read stores or context.                      |
| `components/molecules`   | Small groups of atoms with one purpose (WorkspaceTab, ModelEffortChip, AgentStatusDot, SyncStatus).                            | Read stores or context.                      |
| `components/organisms`   | Self-contained UI sections (WorkspaceTabs, FolderPicker, BoardWindow, AgentWindow…). Emit intent via `on…` callback props.     | Read stores or context.                      |
| `components/templates`   | Layout with snippet slots, no logic (AppShell, BoardLayout).                                                                   | Read stores or context.                      |
| `boardItems`             | Kind registry: kind → view, default and min size (from shared `ITEM_KIND_SPECS`), tool. Views get data through `ctx` props.    | Read stores or context.                      |
| `pages`                  | Read stores from context and wire organisms to store actions. `ShellPage` maps the route to the active tab.                    | Construct adapters.                          |

`App.svelte` is the composition root: it builds the gateways, queue, stores, router and realtime sync and provides them through context. Every board item renders inside a `BoardWindow` (move, resize, snap, raise); a new kind is one entry in `boardItems/registry.ts` plus its view, and its tool action in `WorkspacePage`. Shared component prop types live in `components/types.ts`, because typed linting cannot read types exported from `.svelte` files.
