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
- **Token & cost tracking**: each session/subagent card shows cumulative tokens (`in`, `out`, `cache`) and cost when non-zero; header sums the whole task family
- **Running tools**: active subagent tool calls
- Click any card to focus that subagent session in a tab
- Accessible from three places:
  - **"+"** button → New tab view / session panel menu
  - Side panel tab strip
  - Command palette, `⌘⇧F` (`mod+shift+f`) or `/flightdeck`
- Dark/light theme aware via semantic color tokens
- **No privileged capabilities** — read-only UI, no `server-write`, no `network`, no `process`

## Screenshot

```
┌─ opencode / OpenCode Desktop sub agent plugin ── [2 subagents] ─┐
│ Task progress                                            3/4   │
│ ███████████████████████████░░░░░░░░░                           │
└─────────────────────────────────────────────────────────────────┘
Subagents & tasks
│ ● Opencode Desktop sub agent plugin          [working]  3/4 tasks
│   █████████████████████░░░░░
│   ✓ SSH erişimini doğrula
│   ✓ Plugin kodunu yaz
│   ● Tip kontrolü ve yayın
│   ○ GitHub ve GitLab'a push et
│   └ ● explore: read-only search              [working]  2/3 tasks
│       ██████████████░░░░░░░░
│       ✓ Repo tara
│       ● Dosyaları oku
│       ○ Özet çıkar
```

## Install

Add the plugin to your global `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "plugins": ["fatihtoprakk/opencode-flightdeck"]
}
```

Config changes apply live — OpenCode watches config files, so no restart is needed (use `/reload` to force a reload).

OpenCode Desktop will ask you to enable the plugin the first time it runs; Flight Deck requests **no privileged capabilities**.

### Local development

```sh
git clone https://github.com/fatihtoprakk/opencode-flightdeck.git
cd opencode-flightdeck
opencode-desktop --plugin-dir .
```

Or symlink it into `~/.config/opencode/plugins/flightdeck`. Saving a file reloads it in place when the app runs with `--plugin-hot`.

Check what the app loaded:

```sh
opencode-desktop --plugin-index
```

## How it works

- `Sessions.Routed()` + `Sessions.List()` build only the active task's `parentId` branch.
- `Server.RequestAsync("GET", "/api/session/:id/message")` reads the session's latest `todowrite` tool state (`metadata.todos` / `input.todos`) and running `task`/`agent` tool calls.
- `Sessions.Changed`, `Tabs.Changed`, and `Server.OnEvent("session." | "permission." | "message." | "tool.", { allServers: true })` invalidate the memoized render.
- `view.Memo` + `ui.virtualList` keep idle frames free of JS calls.
- Clicking a row calls `Tabs.Open({ server, sessionId, focus: true })`.

## License

MIT — see [LICENSE](LICENSE).

---

Built by [@fatihtoprakk](https://github.com/fatihtoprakk) · also mirrored on [GitLab](https://gitlab.com/fatihtoprak/opencode-flightdeck).
