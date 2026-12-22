# Flight Deck

**Live mission control for your OpenCode Desktop sessions and subagents.**

Flight Deck adds a **Flight Deck** tab to the right side panel of OpenCode Desktop (next to Review, Browser and Terminal). It focuses on **the current task only**: the routed session, its child subagent tree, running subagent tool calls, and the session's latest task list (`todowrite` todos) — no global 500-session dump.

Built for the **new OpenCode Desktop plugin API** (`gui-experimental`, `plugin.toml`, contract `1.22`). Not compatible with the legacy Electron `.cjs` GUI plugins.

## Features

- **Scoped to the active session**: only the routed task's parent → child subagent tree (`parentId` branch)
- **Per-agent task lists**: every subagent's own `todowrite` todos (`✓ / ● / ○`), progress bar and `done/total` badge — not just one global list
- **Sequential task tracking**: `todowrite` snapshots are replayed in order, so tasks keep their original order, live `○ → ● → ✓` transitions and completion sequence (`#1`, `#2`, ...)
- Live status per card: `working`, `permission`, `input`, `error`, `idle`, with a color-coded left accent bar
- **Summary header**: task title, attention count and overall task progress bar
- **Token & cost tracking**: each session/subagent card shows cumulative tokens (`in`, `out`, `cache`) and cost when non-zero; the hero header sums the whole task family in `SUBAGENTS / TASKS / TOKENS` stat tiles
- **Running tools**: active subagent tool calls
- **Collapsible cards & sections**: each subagent card, the Tasks block and the Subagents section have a chevron toggle (collapsed state is remembered across restarts)
- Click any card to focus that subagent session in a tab
- Accessible from three places:
  - **"+"** button → New tab view / session panel menu
  - Side panel tab strip
  - Command palette, `⌘⇧F` (`mod+shift+f`) or `/flightdeck`
- Dark/light theme aware via semantic color tokens
- **No privileged capabilities** — read-only UI, no `server-write`, no `network`, no `process`

## Screenshot

![Flight Deck panel](docs/screenshot.png)

The panel shows the active task's hero summary (subagents, tasks and total tokens), its `todowrite` task list (`#1..#n`, `✓ / ● / ○`), and one card per subagent with its own tasks, status and token usage.

## Install

Flight Deck is installed **from the repository** — no cloning required.

### 1. Add the plugin

Edit your global `~/.config/opencode/opencode.jsonc` and add the plugin to `plugins`:

```jsonc
{
  "plugins": ["fatihtoprakk/opencode-flightdeck"]
}
```

GitLab users can use the mirror instead:

```jsonc
{
  "plugins": ["https://gitlab.com/fatihtoprak/opencode-flightdeck.git"]
}
```

### 2. Reload

Config changes apply live — OpenCode watches config files, so no restart is needed. Run `/reload` in any session (or press **Reload** in **Settings › Extensions › Plugins**) to load it immediately.

### 3. Open Flight Deck

- Click **`+`** in the right panel → **Flight Deck**
- or use the command palette → **Flight Deck: Toggle panel**
- or press **`⌘⇧F`** / type **`/flightdeck`**

OpenCode Desktop asks you to enable a plugin the first time it runs; Flight Deck requests **no privileged capabilities** (read-only UI).

### Update

OpenCode re-fetches the plugin from the repository when you update it; to force a fresh copy, remove the cached folder:

```sh
rm -rf ~/.cache/opencode/npm/git-opencode-flightdeck-*
```

then `/reload`.

### Local development

```sh
git clone https://github.com/fatihtoprakk/opencode-flightdeck.git
cd opencode-flightdeck
opencode-desktop --plugin-dir .
```

Saving a file reloads it in place when the app runs with `--plugin-hot`.

Check what the app loaded:

```sh
opencode-desktop --plugin-index
```

## How it works

- `Sessions.Routed()` + `Sessions.List()` build only the active task's `parentId` branch.
- `Server.RequestAsync("GET", "/api/session/:id/message")` reads the session's latest `todowrite` tool state (`metadata.todos` / `input.todos`) and running `task`/`agent` tool calls. The API returns `{ data, cursor }` newest-first, so snapshots are replayed oldest → newest.
- `Server.RequestAsync("GET", "/api/session")` supplies cumulative per-session `tokens` (`input`, `output`, `reasoning`, `cache.read/write`) and `cost` for the token pills and header tiles.
- `Sessions.Changed`, `Tabs.Changed`, and `Server.OnEvent("session." | "permission." | "message." | "tool.", { allServers: true })` invalidate the memoized render.
- `view.Memo` + `ui.virtualList` keep idle frames free of JS calls.
- Clicking a row calls `Tabs.Open({ server, sessionId, focus: true })`.

## License

MIT — see [LICENSE](LICENSE).

---

Built by [@fatihtoprakk](https://github.com/fatihtoprakk) · also mirrored on [GitLab](https://gitlab.com/fatihtoprak/opencode-flightdeck).
