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
}

type ToolContent = {
  type?: string
  name?: string
  state?: {
    status?: string
    input?: { todos?: Todo[]; description?: string; prompt?: string; subagent_type?: string }
    metadata?: { todos?: Todo[] }
    output?: string
  }
}

type Message = {
  id: string
  content?: ToolContent[]
}

type TaskNode = {
  session: Session
  children: TaskNode[]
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
  if (t) return t.length > 58 ? `${t.slice(0, 55)}...` : t
  return id.slice(0, 8)
}

function todoIcon(status: string): { mark: string; color: "status-success" | "status-info" | "text-weaker" } {
  if (status === "completed") return { mark: "✓", color: "status-success" }
  if (status === "in_progress") return { mark: "●", color: "status-info" }
  return { mark: "○", color: "text-weaker" }
}

function todoBadge(status: string): "success" | "accent" | "neutral" {
  if (status === "completed") return "success"
  if (status === "in_progress") return "accent"
  return "neutral"
}

// Extract the latest todowrite list and any active subagent tool calls from a session's messages.
function parseMessages(messages: Message[]) {
  let todos: Todo[] = []
  const activeTools: Array<{ label: string; status: string }> = []

  for (const m of messages ?? []) {
    for (const c of m.content ?? []) {
      if (c.type !== "tool") continue
      const name = c.name ?? ""
      const st = c.state
      if (name === "todowrite") {
        const list = st?.metadata?.todos ?? st?.input?.todos
        if (Array.isArray(list) && list.length) todos = list
      }
      if (st?.status === "running" && (name === "task" || name === "agent")) {
        const label = st.input?.description ?? st.input?.subagent_type ?? name
        activeTools.push({ label, status: st.status })
      }
    }
  }
  return { todos, activeTools }
}

function buildFamily(routed: Session, all: Session[]): TaskNode[] {
  const byId = new Map<string, TaskNode>()
  for (const s of all) byId.set(s.id, { session: s, children: [] })
  const root = byId.get(routed.id) ?? { session: routed, children: [] }
  byId.set(routed.id, root)

  for (const node of byId.values()) {
    if (node === root) continue
    const parent = node.session.parentId ? byId.get(node.session.parentId) : undefined
    if (parent) parent.children.push(node)
  }

  // Keep only the branch belonging to the routed session (or its root ancestor).
  let top = root
  const seen = new Set<string>()
  while (top.session.parentId && byId.has(top.session.parentId) && !seen.has(top.session.parentId)) {
    seen.add(top.session.parentId)
    top = byId.get(top.session.parentId)!
  }
  if (top !== root && !top.children.includes(root)) top.children.push(root)
  return [top]
}

function flatten(nodes: TaskNode[], depth = 0): Array<{ node: TaskNode; depth: number }> {
  const out: Array<{ node: TaskNode; depth: number }> = []
  for (const node of nodes) {
    out.push({ node, depth })
    out.push(...flatten(node.children, depth + 1))
  }
  return out
}

export default plugin.defineWindow((ctx) => {
  const { Sessions, Server, Layout, Tabs } = ctx.services
  const changed = ctx.CreateSignal()
  const messageCache = new Map<string, { version: number; messages: Message[] }>()
  const pending = new Set<string>()

  const refresh = () => changed.Fire()
  Sessions.Changed.Connect(refresh)
  Tabs.Changed.Connect(refresh)
  Server.OnEvent("session.", { allServers: true }).Connect(refresh)
  Server.OnEvent("permission.", { allServers: true }).Connect(refresh)
  Server.OnEvent("message.", { allServers: true }).Connect(refresh)
  Server.OnEvent("tool.", { allServers: true }).Connect(refresh)

  const openSession = (s: Session) => {
    Tabs.Open({ server: s.serverId, sessionId: s.id, focus: true })
  }

  // Synchronous cache read for render; kicks off async fetch once per version.
  const messagesOf = (s: Session): Message[] => {
    const version = s.version ?? s.messagesVersion ?? 0
    const hit = messageCache.get(s.id)
    if (hit && hit.version === version) return hit.messages
    if (!pending.has(`${s.id}:${version}`)) {
      pending.add(`${s.id}:${version}`)
      task.spawn(async () => {
        try {
          const res = await Server.RequestAsync("GET", `/api/session/${Server.EncodeUri(s.id)}/message`)
          if (res.ok && Array.isArray(res.json)) {
            messageCache.set(s.id, { version, messages: res.json as Message[] })
            changed.Fire()
          }
        } finally {
          pending.delete(`${s.id}:${version}`)
        }
      })
    }
    return hit?.messages ?? []
  }

  const renderPanel = (view: any, props: any) => {
    const routed = Sessions.Routed()
    const all = Sessions.List() ?? []

    if (!routed) {
      return view.Memo("fd-empty", changed.Version(), () =>
        ui.col({ w: "full", h: "full", align: "center", center: true, fill: "bg-base" }, [
          ui.text("No active session", { size: 12, color: "text-weak" }),
        ]),
      )
    }

    const family = buildFamily(routed, all)
    const rows = flatten(family)
    const subagents = Math.max(0, rows.length - 1)

    // Gather todos from the routed session (and its children), newest wins by updated.
    const parsed = rows.map((r) => ({ ...parseMessages(messagesOf(r.node.session)), session: r.node.session }))
    const todoOwner = [...parsed].reverse().find((p) => p.todos.length > 0)
    const todos = todoOwner?.todos ?? []
    const done = todos.filter((t) => t.status === "completed").length
    const activeTools = parsed.flatMap((p) => p.activeTools)
    const attention = rows.filter((r) => {
      const st = statusOf(r.node.session)
      return st === "permission" || st === "question" || st === "error"
    }).length

    const version = `${props.sessionId ?? ""}:${routed.id}:${routed.version ?? 0}:${changed.Version()}:${rows.length}:${todos.length}:${done}:${activeTools.length}`

    return view.Memo("fd-panel", version, () =>
      ui.col({ w: "full", h: "full", fill: "bg-base", gap: 12, pad: 12 }, [
        // Header
        ui.col({ w: "full", gap: 4 }, [
          ui.row({ w: "full", gap: 8, align: "center", justify: "between" }, [
            ui.text(shortTitle(routed.title, routed.id), {
              size: 13,
              weight: "semibold",
              color: "text-strong",
              truncate: true,
            }),
            ui.badge({
              text: attention ? `${attention} attention` : `${subagents} subagents`,
              variant: attention ? "warning" : "accent",
            }),
          ]),
          ui.text(
            `${rows.length} session${rows.length === 1 ? "" : "s"} · ${subagents} subagent${subagents === 1 ? "" : "s"} · ${done}/${todos.length} tasks`,
            { size: 11, color: "text-weaker" },
          ),
        ]),

        // Subagent tree (only this task's branch)
        ui.col({ w: "full", gap: 6 }, [
          ui.text("Subagents", { size: 11, weight: "semibold", color: "text-muted" }),
          ui.virtualList({
            w: "full",
            h: Math.min(rows.length * 48 + 4, 260),
            count: rows.length,
            estimatedRowHeight: 48,
            version,
            rowKey: (i: number) => rows[i].node.session.id,
            renderRow: (i: number) => {
              const r = rows[i]
              const s = r.node.session
              const kind = statusOf(s)
              return view.Memo(`fd-row-${s.id}`, `${version}:${s.version ?? 0}`, () =>
                ui.col(
                  {
                    w: "full",
                    gap: 2,
                    pl: 8 + Math.min(r.depth, 4) * 14,
                    pr: 8,
                    py: 6,
                    radius: 6,
                    fill: "surface-1",
                    hover: "surface-hover",
                    onPress: view.Handler(() => openSession(s)),
                  },
                  [
                    ui.row({ w: "full", gap: 6, align: "center" }, [
                      r.depth > 0 ? ui.text("└", { size: 11, color: "text-weaker" }) : null,
                      ui.text("●", { size: 10, color: STATUS_COLOR[kind] }),
                      ui.text(shortTitle(s.title, s.id), {
                        size: 12,
                        weight: r.depth === 0 ? "semibold" : "regular",
                        color: kind === "idle" ? "text-weak" : "text-strong",
                        truncate: true,
                      }),
                      ui.badge({ text: STATUS_LABEL[kind], variant: STATUS_BADGE[kind] }),
                    ]),
                    ui.text(s.agent ?? (r.depth > 0 ? "subagent" : "session"), {
                      size: 11,
                      color: "text-weaker",
                      pl: r.depth > 0 ? 17 : 0,
                    }),
                  ],
                ),
              )
            },
          }),
        ]),

        // Active subagent tool calls
        activeTools.length > 0
          ? ui.col({ w: "full", gap: 4 }, [
              ui.text("Running tools", { size: 11, weight: "semibold", color: "text-muted" }),
              ...activeTools.map((t) =>
                ui.row({ w: "full", gap: 6, pad: 6, fill: "surface-1", radius: 6 }, [
                  ui.text("◐", { size: 10, color: "status-info" }),
                  ui.text(t.label, { size: 11, color: "text-strong", truncate: true }),
                ]),
              ),
            ])
          : null,

        // Task list from todowrite
        ui.col({ w: "full", gap: 6 }, [
          ui.row({ w: "full", gap: 8, align: "center", justify: "between" }, [
            ui.text("Tasks", { size: 11, weight: "semibold", color: "text-muted" }),
            todos.length ? ui.badge({ text: `${done}/${todos.length}`, variant: "neutral" }) : null,
          ]),
          todos.length === 0
            ? ui.text("No tasks yet for this session.", { size: 11, color: "text-weaker" })
            : ui.virtualList({
                w: "full",
                h: Math.min(todos.length * 34 + 4, 320),
                count: todos.length,
                estimatedRowHeight: 34,
                version,
                rowKey: (i: number) => `${i}:${todos[i].status}`,
                renderRow: (i: number) => {
                  const t = todos[i]
                  const ic = todoIcon(t.status)
                  return view.Memo(`fd-todo-${i}`, `${version}:${t.status}:${t.content}`, () =>
                    ui.row({ w: "full", gap: 8, pl: 6, pr: 6, py: 5, fill: "surface-1", radius: 6, align: "center" }, [
                      ui.text(ic.mark, { size: 12, color: ic.color, noWrap: true }),
                      ui.text(t.content, {
                        size: 11,
                        color: t.status === "completed" ? "text-weaker" : "text-strong",
                        truncate: true,
                      }),
                    ]),
                  )
                },
              }),
        ]),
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
      const rows = flatten(buildFamily(routed, Sessions.List() ?? []))
      return `Flight Deck (${Math.max(0, rows.length - 1)})`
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
          ui.text("Subagents and task list for the current session.", {
            size: 11,
            color: "text-weaker",
          }),
        ]),
      ),
  })

  ctx.AddCommand({
    id: "open",
    title: "Flight Deck: Toggle panel",
    description: "Show subagents and tasks for this session",
    group: "Flight Deck",
    keywords: "subagents tasks agents todos activity",
    bind: "mod+shift+f",
    slash: { name: "flightdeck" },
    run: () => Layout.TogglePanel("flightdeck"),
  })
})
