# Flight Deck

**Live mission control for your OpenCode Desktop sessions and subagents.**

Flight Deck adds a **Flight Deck** tab to the right side panel of OpenCode Desktop (next to Review, Browser and Terminal). It shows every open session and its child subagent sessions as a live tree, with status badges, so you can see what is working, what is waiting for permission, and jump straight to any session.

Built for the **new OpenCode Desktop plugin API** (`gui-experimental`, `plugin.toml`, contract `1.22`). Not compatible with the legacy Electron `.cjs` GUI plugins.

## Features

- Parent → child tree of sessions and subagents (`parentId` hierarchy)
- Live status per row: `working`, `permission`, `input`, `error`, `idle`
- Summary bar: active count, attention count, total sessions and subagents
- Click any row to focus that session in a tab (works across connected servers)
- Accessible from three places:
  - **"+"** button → New tab view / session panel menu
  - Side panel tab strip
  - Command palette, `⌘⇧F` (`mod+shift+f`) or `/flightdeck`
- Dark/light theme aware via semantic color tokens
- **No privileged capabilities** — read-only UI, no `server-write`, no `network`, no `process`

## Screenshot

```
Flight Deck                                    [2 active]
4 sessions · 2 subagents
────────────────────────────────────────────────
● opencode / OpenCode Desktop sub agent plugin  [working]
  └ ● explore: read-only search                 [working]
  └ ◐ general: build plugin                     [permission]
○ corp.optimist.agency — wp-cli fix             [idle]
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

- `Sessions.List()` provides sessions, `parentId`, `busy`, `status`, `agent` and `modelId` from the Desktop host.
- `Sessions.Changed`, `Tabs.Changed`, `Server.OnEvent("session.", { allServers: true })` and `Server.OnEvent("permission.", ...)` invalidate the memoized render.
- `view.Memo` + `ui.virtualList` keep idle frames free of JS calls and scale to many sessions.
- Clicking a row calls `Tabs.Open({ server, sessionId, focus: true })`.

## License

MIT — see [LICENSE](LICENSE).

---

Built by [@fatihtoprakk](https://github.com/fatihtoprakk) · also mirrored on [GitLab](https://gitlab.com/fatihtoprak/opencode-flightdeck).
