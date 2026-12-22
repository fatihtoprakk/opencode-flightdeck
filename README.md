# Flight Deck

**Live mission control for your OpenCode Desktop sessions, subagents and tasks.**

[![GitHub release](https://img.shields.io/github/v/release/fatihtoprakk/opencode-flightdeck?color=blue)](https://github.com/fatihtoprakk/opencode-flightdeck/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![OpenCode Desktop](https://img.shields.io/badge/platform-OpenCode%20Desktop%20(Rune)-111.svg)](https://opencode.ai)
[![Plugin contract](https://img.shields.io/badge/contract-1.22-blue.svg)](gui/plugin.toml)
[![GitHub stars](https://img.shields.io/github/stars/fatihtoprakk/opencode-flightdeck?style=social)](https://github.com/fatihtoprakk/opencode-flightdeck)
[![GitLab mirror](https://img.shields.io/badge/mirror-GitLab-orange.svg)](https://gitlab.com/fatihtoprak/opencode-flightdeck)

Flight Deck adds a **Flight Deck** tab to the right side panel of OpenCode Desktop (next to Review, Browser and Terminal). It focuses on **the current task only**: the active session, its child subagent tree, each agent's own task list (`todowrite`), live status and token usage — no global session dump.

Built for the **new OpenCode Desktop plugin API** (`gui-experimental`, `plugin.toml`, contract `1.22`). Not compatible with the legacy Electron `.cjs` GUI plugins.

## Why Flight Deck?

When OpenCode runs subagents, work is spread across child sessions and their own todo lists. It is hard to answer simple questions like *"Which agent is still working? Which one is waiting for permission? How much did each agent burn?"*

Flight Deck answers them at a glance — in the side panel, without leaving the session.

## Features

- **Scoped to the active session**: only the routed task's parent → child subagent tree (`parentId` branch)
- **Hero summary** with `SUBAGENTS / TASKS / TOKENS` stat tiles and an overall task progress bar
- **Per-agent task lists**: every subagent's own `todowrite` todos (`✓ / ● / ○`), progress bar and `done/total` badge
- **Sequential task tracking**: `todowrite` snapshots are replayed oldest → newest, so tasks keep their original order, live `○ → ● → ✓` transitions and numbered positions (`#1`, `#2`, …)
- **Token & cost tracking**: each session/subagent card shows cumulative tokens (`in`, `out`, `cache`) and cost when non-zero; the header sums the whole task family
- **Live status** per card: `working`, `permission`, `input`, `error`, `idle`, with a color-coded left accent bar
- **Collapsible cards & sections**: each subagent card, the Tasks block and the Subagents section have a chevron toggle (state is remembered across restarts)
- **Running tools**: active subagent tool calls
- Click any card to focus that subagent session in a tab
- Accessible from three places:
  - **`+`** button → New tab view / session panel menu
  - Side panel tab strip
  - Command palette, **`⌘⇧F`** (`mod+shift+f`) or `/flightdeck`
- Dark/light theme aware via semantic color tokens
- **No privileged capabilities** — read-only UI: no `server-write`, no `network`, no `process`

## Screenshots

![Flight Deck side panel](docs/panel.png)

*Open it from the `+` menu in the side panel:*

![Flight Deck in the New tab view](docs/new-tab.png)

## Preview

```
┌ Opencode Desktop sub agent plugin ──────────── [2 subagents] ┐
│ ┌───────────┐ ┌───────────┐ ┌──────────────────────────┐      │
│ │ 2         │ │ 5/5       │ │ 21.1M                    │      │
│ │ SUBAGENTS │ │ TASKS     │ │ TOKENS                   │      │
│ └───────────┘ └───────────┘ └──────────────────────────┘      │
│ Task progress                                            100% │
│ ████████████████████████████████████████████████████████████  │
└───────────────────────────────────────────────────────────────┘

┌ Tasks ───────────────────────────────────────────────── [5/5] ┐
│ ✓ Fix API envelope parsing                           #1  ⌄    │
│ ✓ Replay todowrite snapshots oldest → newest         #2       │
│ ● Verify with real session data                      #3       │
│ ○ Update README                                      #4       │
│ ○ Push to GitHub & GitLab                            #5       │
└───────────────────────────────────────────────────────────────┘

┌ Subagents ───────────────────────────────────────────── [2] ⌄ ┐
│ ▍ Opencode Desktop sub agent plugin      [working]  ⌄         │
│   build   [5/5 tasks]   [21.1M tokens]                        │
│   in 338k · out 54k · cache 20.6M                             │
│   list Tasks                                          5/5    │
│   █████████████████████████████████████████████████████████   │
│   ✓ … #1  ✓ … #2  ✓ … #3  ✓ … #4  ✓ … #5                       │
│   └ ▍ Inspect flightdeck panel data       [idle]    ⌄         │
│       explore   [25k tokens]                                  │
│       in 15k · out 403 · cache 10k                            │
│   └ ▍ Demo subagent todo tracking        [idle]     ⌄         │
│       general   [3/3 tasks]  [99k tokens]                     │
│       in 20k · out 353 · cache 79k                            │
└───────────────────────────────────────────────────────────────┘
```

## Install

Flight Deck is installed **from the repository** — no cloning required.

### 1. Add the plugin

Edit your global `~/.config/opencode/opencode.jsonc` and add the plugin to `plugins`:

```jsonc
{
  "plugins": ["fatihtoprakk/opencode-flightdeck"]
}
```

GitLab mirror users can point at the GitLab repository instead:

```jsonc
{
  "plugins": ["https://gitlab.com/fatihtoprak/opencode-flightdeck.git"]
}
```

### 2. Load it

Config changes apply live — OpenCode watches config files, so no restart is needed in most cases.
If the plugin is not picked up immediately, open **Settings › Extensions › Plugins** and press **Reload** (or reopen OpenCode Desktop; sessions and tabs are preserved).

### 3. Open Flight Deck

- Click **`+`** in the right panel → **Flight Deck**
- or open the command palette → **Flight Deck: Toggle panel**
- or press **`⌘⇧F`** / type **`/flightdeck`**

OpenCode Desktop asks you to enable a plugin the first time it runs. Flight Deck requests **no privileged capabilities** (read-only UI).

### Update

Remove the cached copy and reload to pull the latest commit:

```sh
rm -rf ~/.cache/opencode/npm/git-opencode-flightdeck-*
```

then press **Reload** in **Settings › Extensions › Plugins**.

## How it works

- `Sessions.Routed()` + `Sessions.List()` build only the active task's `parentId` family (ancestors + descendants).
- `Server.RequestAsync("GET", "/api/session/:id/message")` reads the session's `todowrite` tool state (`metadata.todos` / `input.todos`) and running `task`/`agent` tool calls. The API returns `{ data, cursor }` newest-first, so snapshots are replayed oldest → newest and numbered in list order.
- `Server.RequestAsync("GET", "/api/session")` supplies cumulative per-session `tokens` (`input`, `output`, `reasoning`, `cache.read/write`) and `cost` for the token pills and header tiles.
- `Sessions.Changed` and `Server.OnEvent("session." | "permission." | "message." | "tool.", { allServers: true })` invalidate the memoized render.
- `Store.Value("collapsed", …)` persists collapsed cards/sections across restarts.
- `view.Memo` + `ui.virtualList` keep idle frames free of JS calls.
- Clicking a card calls `Tabs.Open({ server, sessionId, focus: true })`.

## Development

```sh
git clone https://github.com/fatihtoprakk/opencode-flightdeck.git
cd opencode-flightdeck
opencode-desktop --plugin-dir .
```

Saving a file reloads it in place when the app runs with `--plugin-hot`.

Type-check against the installed Desktop contract types:

```sh
npx -p typescript@5 tsc -p tsconfig.json
```

Inspect what the app loaded:

```sh
opencode-desktop --plugin-index
```

```
opencode-flightdeck/
├── package.json           # ./gui-experimental → ./gui/plugin.toml
├── tsconfig.json
└── gui/
    ├── plugin.toml        # id = "flightdeck", contract = "1.22"
    └── init.ts            # panel, command, menu item, slot
```

## License

MIT — see [LICENSE](LICENSE).

---

Built by [@fatihtoprakk](https://github.com/fatihtoprakk) · mirror on [GitLab](https://gitlab.com/fatihtoprak/opencode-flightdeck)
