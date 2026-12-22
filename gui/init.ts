import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

type Session = {
  id: string
  serverId?: string
  title?: string
  parentId?: string | null
  agent?: string
  busy?: boolean
  status?: string
  version?: number
  messagesVersion?: number
  updated?: number
  modelId?: string
}

type Todo = {
  content: string
  status: string
  order?: number
}

type Tokens = {
  input?: number
  output?: number
  reasoning?: number
  cache?: { read?: number; write?: number }
}

type SessionStats = {
  tokens: Tokens
  cost: number
}

type ToolContent = {
  type?: string
  name?: string
  state?: {
    status?: string
    input?: { todos?: Todo[]; description?: string; prompt?: string; subagent_type?: string }
    metadata?: { todos?: Todo[] }
  }
}

type Message = {
  id: string
  time?: { created?: number }
  content?: ToolContent[]
}

type TaskNode = {
  session: Session
  children: TaskNode[]
  todos: Todo[]
  activeTools: string[]
}

type StatusKind = "busy" | "permission" | "question" | "error" | "idle"

const STATUS_LABEL: Record<StatusKind, string> = {
  busy: "working",
  permission: "permission",
  question: "input",
  error: "error",
  idle: "idle",
}

const STATUS_BADGE: Record<StatusKind, "accent" | "warning" | "danger" | "neutral"> = {
  busy: "accent",
  permission: "warning",
  question: "warning",
  error: "danger",
  idle: "neutral",
}

const STATUS_COLOR = {
  busy: "status-info",
  permission: "status-warning",
  question: "status-warning",
  error: "status-danger",
  idle: "text-weaker",
} as const

function statusOf(s: Session): StatusKind {
  if (s.status === "waiting-permission") return "permission"
  if (s.status === "waiting-question") return "question"
  if (s.status === "error") return "error"
  if (s.busy || s.status === "busy") return "busy"
  return "idle"
}

function shortTitle(title: string | undefined, id: string): string {
  const t = (title ?? "").trim()
  if (t) return t.length > 54 ? `${t.slice(0, 51)}...` : t
  return id.slice(0, 8)
}

function todoIcon(status: string): { mark: string; color: "status-success" | "status-info" | "text-weaker" } {
  if (status === "completed") return { mark: "✓", color: "status-success" }
  if (status === "in_progress") return { mark: "●", color: "status-info" }
  return { mark: "○", color: "text-weaker" }
}

function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0"
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`
  return String(Math.round(n))
}

function tokenParts(t: Tokens | undefined) {
  const input = t?.input ?? 0
  const output = t?.output ?? 0
  const reason = t?.reasoning ?? 0
  const cacheRead = t?.cache?.read ?? 0
  const cacheWrite = t?.cache?.write ?? 0
  const total = input + output + reason + cacheRead + cacheWrite
  return { input, output, reason, cacheRead, cacheWrite, total }
}

type TodoEntry = Todo & { order?: number }

function parseMessages(messages: Message[]) {
  // todowrite rewrites the whole list on every call. Replay snapshots oldest -> newest
  // so each task keeps its first-seen position, latest status, and completion order.
  // The API returns messages newest first, so sort ascending by created time.
  const ordered = [...(messages ?? [])].sort(
    (a, b) => (a.time?.created ?? 0) - (b.time?.created ?? 0),
  )
  const order: string[] = []
  const latest = new Map<string, Todo>()
  const activeTools: string[] = []

  for (const m of ordered) {
    for (const c of m.content ?? []) {
      if (c.type !== "tool") continue
      const name = c.name ?? ""
      const st = c.state
      if (name === "todowrite") {
        const list = st?.metadata?.todos ?? st?.input?.todos
        if (Array.isArray(list)) {
          for (const t of list) {
            if (!latest.has(t.content)) order.push(t.content)
            latest.set(t.content, { content: t.content, status: t.status })
          }
        }
      }
      if (st?.status === "running" && (name === "task" || name === "agent")) {
        activeTools.push(st.input?.description ?? st.input?.subagent_type ?? name)
      }
    }
  }
  const todos: Todo[] = order.map((k, i) => ({ ...latest.get(k)!, order: i + 1 }))
  return { todos, activeTools }
}

function buildFamily(routed: Session, all: Session[], messagesOf: (s: Session) => Message[]): TaskNode {
  // Only collect sessions in the routed session's family (ancestors + descendants).
  // Never fetch messages for the whole session list.
  const bySession = new Map<string, Session>()
  for (const s of all) bySession.set(s.id, s)
  bySession.set(routed.id, routed)

  const family = new Map<string, Session>()
  family.set(routed.id, routed)

  // Walk up ancestors
  let cur = routed
  const upSeen = new Set<string>([routed.id])
  while (cur.parentId && bySession.has(cur.parentId) && !upSeen.has(cur.parentId)) {
    upSeen.add(cur.parentId)
    const p = bySession.get(cur.parentId)!
    family.set(p.id, p)
    cur = p
  }

  // Walk down descendants
  let added = true
  while (added) {
    added = false
    for (const s of all) {
      if (s.parentId && family.has(s.parentId) && !family.has(s.id)) {
        family.set(s.id, s)
        added = true
      }
    }
  }

  const byId = new Map<string, TaskNode>()
  for (const s of family.values()) {
    const { todos, activeTools } = parseMessages(messagesOf(s))
    byId.set(s.id, { session: s, children: [], todos, activeTools })
  }
  const root = byId.get(routed.id)!

  for (const node of byId.values()) {
    if (node === root) continue
    const parent = node.session.parentId ? byId.get(node.session.parentId) : undefined
    if (parent) parent.children.push(node)
  }

  let top = root
  const seen = new Set<string>()
  while (top.session.parentId && byId.has(top.session.parentId) && !seen.has(top.session.parentId)) {
    seen.add(top.session.parentId)
    top = byId.get(top.session.parentId)!
  }
  if (top !== root && !top.children.includes(root)) top.children.push(root)
  return top
}

function flatten(nodes: TaskNode[], depth = 0): Array<{ node: TaskNode; depth: number }> {
  const out: Array<{ node: TaskNode; depth: number }> = []
  for (const node of nodes) {
    out.push({ node, depth })
    out.push(...flatten(node.children, depth + 1))
  }
  return out
}

function countTodos(nodes: Array<{ node: TaskNode; depth: number }>) {
  let total = 0
  let done = 0
  for (const { node } of nodes) {
    total += node.todos.length
    done += node.todos.filter((t) => t.status === "completed").length
  }
  return { total, done }
}

export default plugin.defineWindow((ctx) => {
  const { Sessions, Server, Layout, Store } = ctx.services
  const changed = ctx.CreateSignal()
  const messageCache = new Map<string, { version: number; messages: Message[] }>()
  const pending = new Set<string>()

  // Collapsed cards/sections, persisted across restarts (key: session id or "sec:tasks" / "sec:subagents").
  const collapsed = Store.Value<{ ids: string[] }>("collapsed", { ids: [] })
  const isCollapsed = (id: string) => collapsed.Get().ids.includes(id)
  const toggleCollapsed = (id: string) => {
    const cur = collapsed.Get().ids
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
    collapsed.Set({ ids: next })
    changed.Fire()
  }

  // Cumulative token/cost per session id, from GET /api/session (one request covers all servers' list).
  let stats = new Map<string, SessionStats>()
  let statsAt = 0
  let statsPending = false

  const refreshStats = () => {
    if (statsPending) return
    const now = Date.now()
    if (now - statsAt < 1500) return
    statsAt = now
    statsPending = true
    task.spawn(async () => {
      try {
        const r = await Server.RequestAsync("GET", "/api/session")
        const list = r.ok
          ? Array.isArray(r.json)
            ? r.json
            : Array.isArray(r.json?.data)
              ? r.json.data
              : null
          : null
        if (list) {
          const next = new Map<string, SessionStats>()
          for (const x of list) {
            if (x?.id && x.tokens) next.set(x.id, { tokens: x.tokens as Tokens, cost: x.cost ?? 0 })
          }
          stats = next
          changed.Fire()
        }
      } finally {
        statsPending = false
      }
    })
  }

  const refresh = () => {
    refreshStats()
    changed.Fire()
  }
  Sessions.Changed.Connect(refresh)
  Server.OnEvent("session.", { allServers: true }).Connect(refresh)
  Server.OnEvent("permission.", { allServers: true }).Connect(refresh)
  Server.OnEvent("message.", { allServers: true }).Connect(refresh)
  Server.OnEvent("tool.", { allServers: true }).Connect(refresh)
  refreshStats()

  const openSession = (s: Session) => {
    const { Tabs } = ctx.services
    Tabs.Open({ server: s.serverId, sessionId: s.id, focus: true })
  }

  const messagesOf = (s: Session): Message[] => {
    const version = s.version ?? s.messagesVersion ?? 0
    const hit = messageCache.get(s.id)
    if (hit && hit.version === version) return hit.messages
    const key = `${s.id}:${version}`
    if (!pending.has(key)) {
      pending.add(key)
      task.spawn(async () => {
        try {
          const r = await Server.RequestAsync("GET", `/api/session/${Server.EncodeUri(s.id)}/message`)
          const list = r.ok
            ? Array.isArray(r.json)
              ? r.json
              : Array.isArray(r.json?.data)
                ? r.json.data
                : null
            : null
          if (list) {
            if (messageCache.size > 24) {
              const oldest = messageCache.keys().next().value
              if (oldest) messageCache.delete(oldest)
            }
            messageCache.set(s.id, { version, messages: list as Message[] })
            changed.Fire()
          }
        } finally {
          pending.delete(key)
        }
      })
    }
    return hit?.messages ?? []
  }

  const statTile = (
    value: string,
    label: string,
    color: "text-strong" | "status-info" | "status-success" | "text-weak" | "text-weaker",
  ) =>
    ui.col({ grow: 1, gap: 1, pad: 8, radius: 8, fill: "surface-2" }, [
      ui.text(value, { size: 16, weight: "semibold", color, tabular: true, truncate: true }),
      ui.text(label, { size: 9, color: "text-weaker", noWrap: true }),
    ])

  const card = (view: any, entry: { node: TaskNode; depth: number }, version: string) => {
    const s = entry.node.session
    const todos = entry.node.todos
    const done = todos.filter((t) => t.status === "completed").length
    const kind = statusOf(s)
    const accent = STATUS_COLOR[kind]
    const isSub = entry.depth > 0
    const pct = todos.length ? (done / todos.length) * 100 : 0
    const st = stats.get(s.id)
    const tp = tokenParts(st?.tokens)
    const col = isCollapsed(s.id)

    return view.Memo(
      `fd-card-${s.id}`,
      `${version}:${s.version ?? 0}:${todos.length}:${done}:${tp.total}:${Math.round((st?.cost ?? 0) * 1000)}:${col}`,
      () =>
        ui.col(
          {
            w: "full",
            gap: 8,
            ml: Math.min(entry.depth, 3) * 12,
            pad: 10,
            radius: 10,
            fill: "surface-1",
            border: "border-weak",
            hover: "surface-hover",
            onPress: view.Handler(() => openSession(s)),
          },
          [
            // Title row: accent bar, depth marker, title, status badge, collapse toggle
            ui.row({ w: "full", gap: 8, align: "center" }, [
              ui.row({ gap: 8, align: "center", grow: 1 }, [
                ui.col({ w: 3, h: 20, radius: 2, fill: accent }),
                isSub ? ui.text("└", { size: 11, color: "text-weaker" }) : null,
                ui.text(shortTitle(s.title, s.id), {
                  size: 12,
                  weight: isSub ? "medium" : "semibold",
                  color: kind === "idle" ? "text-weak" : "text-strong",
                  truncate: true,
                }),
              ]),
              ui.badge({ text: STATUS_LABEL[kind], variant: STATUS_BADGE[kind] }),
              ui.iconButton({
                icon: col ? "chevron-right" : "chevron-down",
                label: col ? "Expand" : "Collapse",
                variant: "ghost",
                size: "small",
                onPress: view.Handler(() => toggleCollapsed(s.id)),
              }),
            ]),

            // Meta chips: agent, tasks, prominent tokens pill, cost
            ui.row({ w: "full", gap: 6, pl: 11, align: "center", wrap: true }, [
              ui.text(s.agent ?? (isSub ? "subagent" : "session"), {
                size: 10,
                color: "text-weaker",
                noWrap: true,
              }),
              todos.length
                ? ui.badge({
                    text: `${done}/${todos.length} tasks`,
                    variant: done === todos.length ? "success" : "neutral",
                  })
                : null,
              tp.total > 0
                ? ui.row({ gap: 4, align: "center", pad: 3, px: 7, radius: 6, fill: "surface-2" }, [
                    ui.text(fmtTokens(tp.total), {
                      size: 11,
                      weight: "semibold",
                      mono: true,
                      color: "text-strong",
                    }),
                    ui.text("tokens", { size: 9, color: "text-weaker" }),
                  ])
                : null,
              st && st.cost > 0
                ? ui.text(`$${st.cost.toFixed(4)}`, { size: 10, color: "text-faint", tabular: true })
                : null,
            ]),

            !col && tp.total > 0
              ? ui.text(
                  `in ${fmtTokens(tp.input)} · out ${fmtTokens(tp.output)} · cache ${fmtTokens(tp.cacheRead)}${tp.cacheWrite ? ` · write ${fmtTokens(tp.cacheWrite)}` : ""}`,
                  { size: 10, color: "text-faint", pl: 11, truncate: true },
                )
              : null,

            // Per-agent task list
            !col && todos.length > 0
              ? ui.col({ w: "full", gap: 5, pl: 11, pr: 2, pt: 2 }, [
                  ui.row({ w: "full", gap: 6, align: "center", justify: "between" }, [
                    ui.row({ gap: 5, align: "center" }, [
                      ui.icon("list", { size: 10, color: "text-muted" }),
                      ui.text("Tasks", { size: 10, weight: "semibold", color: "text-muted" }),
                    ]),
                    ui.text(`${done}/${todos.length}`, {
                      size: 10,
                      weight: "semibold",
                      color: done === todos.length ? "status-success" : "text-weak",
                      tabular: true,
                    }),
                  ]),
                  ui.progressBar({ value: pct, max: 100, height: 4, tone: done === todos.length ? "success" : "accent" }),
                  ...todos.map((t) => {
                    const ic = todoIcon(t.status)
                    const active = t.status === "in_progress"
                    return ui.row(
                      {
                        w: "full",
                        gap: 7,
                        align: "center",
                        px: active ? 6 : 2,
                        py: active ? 4 : 2,
                        radius: 5,
                        fill: active ? "accent-subtle" : undefined,
                      },
                      [
                        ui.text(ic.mark, { size: 11, color: ic.color, noWrap: true }),
                        ui.text(t.content, {
                          size: 11,
                          weight: active ? "medium" : "regular",
                          color: t.status === "completed" ? "text-weaker" : "text-base",
                          truncate: true,
                        }),
                        ui.text(`#${t.order}`, { size: 10, color: "text-faint", noWrap: true }),
                      ],
                    )
                  }),
                ])
              : null,

            // Active tool calls of this agent
            !col && entry.node.activeTools.length > 0
              ? ui.row({ w: "full", gap: 6, pl: 11 }, [
                  ui.text("◐", { size: 10, color: "status-info" }),
                  ui.text(entry.node.activeTools.join(", "), {
                    size: 10,
                    color: "status-info",
                    truncate: true,
                  }),
                ])
              : null,
          ],
        ),
    )
  }

  const renderPanel = (view: any, props: any) => {
    const routed = Sessions.Routed()
    if (!routed) {
      return view.Memo("fd-empty", changed.Version(), () =>
        ui.col({ w: "full", h: "full", align: "center", center: true, fill: "bg-base" }, [
          ui.text("No active session", { size: 12, color: "text-weak" }),
        ]),
      )
    }

    const root = buildFamily(routed, Sessions.List() ?? [], messagesOf)
    const rows = flatten([root])
    const subagents = Math.max(0, rows.length - 1)
    const { total, done } = countTodos(rows)
    const attention = rows.filter((r) => {
      const st = statusOf(r.node.session)
      return st === "permission" || st === "question" || st === "error"
    }).length
    const pct = total ? (done / total) * 100 : 0
    let totalTokens = 0
    let totalCost = 0
    for (const r of rows) {
      const st = stats.get(r.node.session.id)
      if (st) {
        totalTokens += tokenParts(st.tokens).total
        totalCost += st.cost
      }
    }
    const version = `${props.sessionId ?? ""}:${routed.id}:${routed.version ?? 0}:${changed.Version()}:${rows.length}:${total}:${done}:${attention}:${totalTokens}:${Math.round(totalCost * 1000)}`

    return view.Memo("fd-panel", version, () =>
      ui.col({ w: "full", h: "full", fill: "bg-base", gap: 10, pad: 12 }, [
        // Hero summary card
        ui.col({ w: "full", gap: 10, pad: 12, radius: 10, fill: "surface-1", border: "border-weak" }, [
          ui.row({ w: "full", gap: 8, align: "center", justify: "between" }, [
            ui.row({ gap: 6, align: "center", grow: 1 }, [
              ui.icon("terminal", { size: 14, color: "text-muted" }),
              ui.text(shortTitle(routed.title, routed.id), {
                size: 13,
                weight: "semibold",
                color: "text-strong",
                truncate: true,
              }),
            ]),
            ui.badge({
              text: attention
                ? `${attention} attention`
                : `${subagents} subagent${subagents === 1 ? "" : "s"}`,
              variant: attention ? "warning" : "accent",
            }),
          ]),

          // Stat tiles
          ui.row({ w: "full", gap: 8 }, [
            statTile(String(subagents), "SUBAGENTS", subagents ? "status-info" : "text-weak"),
            statTile(
              total ? `${done}/${total}` : "0",
              "TASKS",
              total && done === total ? "status-success" : total ? "text-strong" : "text-weak",
            ),
            statTile(
              totalTokens ? fmtTokens(totalTokens) : "0",
              totalCost > 0 ? `TOKENS · $${totalCost.toFixed(3)}` : "TOKENS",
              totalTokens ? "text-strong" : "text-weak",
            ),
          ]),

          total > 0
            ? ui.col({ w: "full", gap: 4 }, [
                ui.row({ w: "full", gap: 8, justify: "between" }, [
                  ui.text("Task progress", { size: 10, color: "text-weaker" }),
                  ui.text(`${Math.round(pct)}%`, { size: 10, weight: "semibold", color: "text-weak", tabular: true }),
                ]),
                ui.progressBar({ value: pct, max: 100, height: 5, tone: done === total ? "success" : "accent" }),
              ])
            : null,
        ]),

        // Active session's Todo list
        root.todos.length > 0
          ? ui.col({ w: "full", gap: 6, pad: 10, radius: 10, fill: "surface-1", border: "border-weak" }, [
              ui.row({ w: "full", gap: 6, align: "center" }, [
                ui.row({ gap: 6, align: "center", grow: 1 }, [
                  ui.icon("list", { size: 12, color: "text-muted" }),
                  ui.text("Tasks", { size: 12, weight: "semibold", color: "text-strong" }),
                ]),
                ui.badge({
                  text: `${root.todos.filter((t) => t.status === "completed").length}/${root.todos.length}`,
                  variant: root.todos.every((t) => t.status === "completed") ? "success" : "accent",
                }),
                ui.iconButton({
                  icon: isCollapsed("sec:tasks") ? "chevron-right" : "chevron-down",
                  label: isCollapsed("sec:tasks") ? "Expand tasks" : "Collapse tasks",
                  variant: "ghost",
                  size: "small",
                  onPress: view.Handler(() => toggleCollapsed("sec:tasks")),
                }),
              ]),
              ...(isCollapsed("sec:tasks")
                ? []
                : root.todos.map((t) => {
                    const ic = todoIcon(t.status)
                    const active = t.status === "in_progress"
                    return ui.row(
                      {
                        w: "full",
                        gap: 8,
                        align: "center",
                        px: active ? 7 : 2,
                        py: active ? 4 : 3,
                        radius: 6,
                        fill: active ? "accent-subtle" : undefined,
                      },
                      [
                        ui.text(ic.mark, { size: 11, color: ic.color, noWrap: true }),
                        ui.text(t.content, {
                          size: 11,
                          weight: active ? "medium" : "regular",
                          color: t.status === "completed" ? "text-weaker" : "text-base",
                          truncate: true,
                        }),
                        ui.text(`#${t.order}`, { size: 10, color: "text-faint", noWrap: true }),
                      ],
                    )
                  })),
            ])
          : null,

        // Subagents section header
        ui.row({ w: "full", gap: 6, align: "center" }, [
          ui.icon("bot", { size: 12, color: "text-muted" }),
          ui.text("Subagents", { size: 12, weight: "semibold", color: "text-muted" }),
          ui.badge({ text: String(subagents), variant: "neutral" }),
          ui.col({ grow: 1 }),
          ui.iconButton({
            icon: isCollapsed("sec:subagents") ? "chevron-right" : "chevron-down",
            label: isCollapsed("sec:subagents") ? "Expand subagents" : "Collapse subagents",
            variant: "ghost",
            size: "small",
            onPress: view.Handler(() => toggleCollapsed("sec:subagents")),
          }),
        ]),

        isCollapsed("sec:subagents")
          ? null
          : rows.length === 1 && rows[0].node.todos.length === 0
            ? ui.col({ w: "full", gap: 4, pad: 16, fill: "surface-1", radius: 10 }, [
                ui.text("No subagents or tasks yet", { size: 12, color: "text-weak" }),
                ui.text("They appear here as this session runs.", { size: 11, color: "text-weaker" }),
              ])
            : ui.virtualList({
                w: "full",
                count: rows.length,
                estimatedRowHeight: 140,
                version,
                rowKey: (i: number) => rows[i].node.session.id,
                renderRow: (i: number) => card(view, rows[i], version),
              }),
      ]),
    )
  }

  ctx.AddPanel({
    id: "flightdeck",
    title: "Flight Deck",
    description: "This task's subagents & todos",
    launcher: true,
    order: 10,
    tabTitle: () => {
      const routed = Sessions.Routed()
      if (!routed) return "Flight Deck"
      const rows = flatten([buildFamily(routed, Sessions.List() ?? [], messagesOf)])
      const { total, done } = countTodos(rows)
      return total ? `Flight Deck ${done}/${total}` : `Flight Deck (${Math.max(0, rows.length - 1)})`
    },
    render: renderPanel,
    mobile: { title: "Flight Deck", order: 10, kind: "menu" },
  })

  ctx.AddMenuItem({
    menu: "session.panel",
    id: "flightdeck-open",
    title: "Flight Deck",
    description: "This task's subagents & todos",
    order: 10,
    keybind: "flightdeck.open",
    run: () => Layout.TogglePanel("flightdeck"),
  })

  ctx.AddSlot({
    id: "flightdeck-new-list",
    at: "session.panel.new.list",
    order: 10,
    render: (view) =>
      view.Memo("fd-launcher", changed.Version(), () =>
        ui.col({ w: "full", gap: 4, pad: 10, fill: "surface-1", radius: 8 }, [
          ui.text("Flight Deck", { size: 12, weight: "semibold", color: "text-strong" }),
          ui.text("Subagents and their task lists for the current session.", {
            size: 11,
            color: "text-weaker",
          }),
        ]),
      ),
  })

  ctx.AddCommand({
    id: "open",
    title: "Flight Deck: Toggle panel",
    description: "Show subagents and their task lists",
    group: "Flight Deck",
    keywords: "subagents tasks agents todos activity",
    bind: "mod+shift+f",
    slash: { name: "flightdeck" },
    run: () => Layout.TogglePanel("flightdeck"),
  })
})
