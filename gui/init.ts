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
  updated?: number
  cost?: number
  modelId?: string
  providerId?: string
}

type TaskNode = {
  session: Session
  children: TaskNode[]
}

type StatusKind = "busy" | "permission" | "question" | "error" | "idle"

function statusOf(s: Session): StatusKind {
  if (s.status === "waiting-permission") return "permission"
  if (s.status === "waiting-question") return "question"
  if (s.status === "error") return "error"
  if (s.busy || s.status === "busy") return "busy"
  return "idle"
}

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

const STATUS_ORDER: Record<StatusKind, number> = {
  permission: 0,
  question: 1,
  error: 2,
  busy: 3,
  idle: 4,
}

function shortTitle(title: string | undefined, id: string): string {
  const t = (title ?? "").trim()
  if (t) return t.length > 64 ? `${t.slice(0, 61)}...` : t
  return id.slice(0, 8)
}

function buildTree(sessions: Session[]): { nodes: TaskNode[]; byId: Map<string, TaskNode> } {
  const byId = new Map<string, TaskNode>()
  for (const s of sessions) byId.set(s.id, { session: s, children: [] })

  const roots: TaskNode[] = []
  for (const node of byId.values()) {
    const parent = node.session.parentId ? byId.get(node.session.parentId) : undefined
    if (parent && parent !== node) parent.children.push(node)
    else roots.push(node)
  }

  const sortNodes = (list: TaskNode[]) => {
    list.sort((a, b) => {
      const sa = STATUS_ORDER[statusOf(a.session)]
      const sb = STATUS_ORDER[statusOf(b.session)]
      if (sa !== sb) return sa - sb
      return (b.session.updated ?? 0) - (a.session.updated ?? 0)
    })
    for (const n of list) sortNodes(n.children)
  }
  sortNodes(roots)
  return { nodes: roots, byId }
}

function flatten(nodes: TaskNode[], depth = 0): Array<{ node: TaskNode; depth: number }> {
  const out: Array<{ node: TaskNode; depth: number }> = []
  for (const node of nodes) {
    out.push({ node, depth })
    out.push(...flatten(node.children, depth + 1))
  }
  return out
}

function summarize(sessions: Session[]) {
  let busy = 0
  let attention = 0
  let subagents = 0
  for (const s of sessions) {
    const st = statusOf(s)
    if (st === "busy") busy++
    if (st === "permission" || st === "question" || st === "error") attention++
    if (s.parentId) subagents++
  }
  return { busy, attention, subagents, total: sessions.length }
}

export default plugin.defineWindow((ctx) => {
  const { Sessions, Server, Layout, Tabs } = ctx.services
  const changed = ctx.CreateSignal()

  const refresh = () => changed.Fire()
  Sessions.Changed.Connect(refresh)
  Tabs.Changed.Connect(refresh)
  Server.OnEvent("session.", { allServers: true }).Connect(refresh)
  Server.OnEvent("permission.", { allServers: true }).Connect(refresh)

  const openSession = (s: Session) => {
    Layout.TogglePanel("flightdeck")
    Tabs.Open({ server: s.serverId, sessionId: s.id, focus: true })
  }

  const currentSessions = (): Session[] => {
    // Show all known sessions across connected servers; group by parentId tree.
    return (Sessions.List() ?? []).filter((s) => s && s.id)
  }

  const currentSummary = () => summarize(currentSessions())

  const statusDot = (kind: StatusKind) =>
    ui.text("●", { size: 11, color: STATUS_COLOR[kind], noWrap: true })

  const renderRow = (view: any, entry: { node: TaskNode; depth: number }, version: string) => {
    const s = entry.node.session
    const kind = statusOf(s)
    const isSub = entry.depth > 0 || !!s.parentId
    const title = shortTitle(s.title, s.id)
    const label = s.agent ? `${s.agent}` : isSub ? "subagent" : "session"

    return view.Memo(`fd-row-${s.id}`, `${version}:${s.version ?? 0}:${kind}:${entry.depth}`, () =>
      ui.col(
        {
          w: "full",
          gap: 3,
          pl: 10 + Math.min(entry.depth, 4) * 14,
          pr: 10,
          py: 7,
          radius: 6,
          fill: "surface-1",
          hover: "surface-hover",
          onPress: view.Handler(() => openSession(s)),
        },
        [
          ui.row({ w: "full", gap: 6, align: "center" }, [
            entry.depth > 0 ? ui.text("└", { size: 11, color: "text-weaker", noWrap: true }) : null,
            statusDot(kind),
            ui.text(title, {
              size: 12,
              weight: isSub ? "regular" : "semibold",
              color: kind === "idle" ? "text-weak" : "text-strong",
              truncate: true,
            }),
            ui.badge({ text: STATUS_LABEL[kind], variant: STATUS_BADGE[kind] }),
          ]),
          ui.row({ w: "full", gap: 8, pl: entry.depth > 0 ? 17 : 0 }, [
            ui.text(label, { size: 11, color: "text-weaker", noWrap: true }),
            s.modelId ? ui.text(s.modelId, { size: 11, color: "text-faint", truncate: true }) : null,
          ]),
        ],
      ),
    )
  }

  const renderPanel = (view: any, props: any) => {
    const sessions = currentSessions()
    const summary = summarize(sessions)
    const { nodes } = buildTree(sessions)
    const rows = flatten(nodes)
    const version = `${props.sessionId ?? ""}:${changed.Version()}:${sessions.length}:${summary.busy}:${summary.attention}`

    return view.Memo("fd-panel", version, () =>
      ui.col({ w: "full", h: "full", fill: "bg-base", gap: 10, pad: 12 }, [
        ui.row({ w: "full", gap: 8, align: "center", justify: "between" }, [
          ui.text("Flight Deck", { size: 13, weight: "semibold", color: "text-strong" }),
          ui.badge({
            text: `${summary.busy} active${summary.attention ? ` · ${summary.attention} attention` : ""}`,
            variant: summary.attention ? "warning" : summary.busy ? "accent" : "neutral",
          }),
        ]),
        ui.text(
          `${summary.total} sessions · ${summary.subagents} subagents`,
          { size: 11, color: "text-weaker" },
        ),
        rows.length === 0
          ? ui.col({ w: "full", gap: 4, pad: 16, fill: "surface-1", radius: 8 }, [
              ui.text("No active sessions", { size: 12, color: "text-weak" }),
              ui.text("Sessions and subagents will appear here as they run.", {
                size: 11,
                color: "text-weaker",
              }),
            ])
          : ui.virtualList({
              w: "full",
              count: rows.length,
              estimatedRowHeight: 54,
              version,
              rowKey: (i: number) => rows[i].node.session.id,
              renderRow: (i: number) => renderRow(view, rows[i], version),
            }),
      ]),
    )
  }

  ctx.AddPanel({
    id: "flightdeck",
    title: "Flight Deck",
    description: "Live sessions & subagents",
    launcher: true,
    order: 10,
    tabTitle: () => {
      const { busy, attention } = currentSummary()
      const extra = attention ? ` · ${attention}!` : busy ? ` · ${busy}` : ""
      return `Flight Deck${extra}`
    },
    render: renderPanel,
    mobile: {
      title: "Flight Deck",
      order: 10,
      kind: "menu",
    },
  })

  ctx.AddMenuItem({
    menu: "session.panel",
    id: "flightdeck-open",
    title: "Flight Deck",
    description: "Live sessions & subagents",
    order: 10,
    keybind: "flightdeck.open",
    run: () => Layout.TogglePanel("flightdeck"),
  })

  ctx.AddSlot({
    id: "flightdeck-new-list",
    at: "session.panel.new.list",
    order: 10,
    render: (view) =>
      view.Memo("fd-launcher", changed.Version(), () => {
        const s = currentSummary()
        return ui.col({ w: "full", gap: 4, pad: 10, fill: "surface-1", radius: 8 }, [
          ui.row({ w: "full", gap: 8, align: "center" }, [
            ui.text("Flight Deck", { size: 12, weight: "semibold", color: "text-strong" }),
            ui.badge({
              text: `${s.busy} active · ${s.subagents} subagents`,
              variant: s.attention ? "warning" : "accent",
            }),
          ]),
          ui.text("Watch live sessions, subagents and permission requests.", {
            size: 11,
            color: "text-weaker",
          }),
        ])
      }),
  })

  ctx.AddCommand({
    id: "open",
    title: "Flight Deck: Toggle panel",
    description: "Show live sessions and subagents",
    group: "Flight Deck",
    keywords: "subagents tasks agents sessions activity",
    bind: "mod+shift+f",
    slash: { name: "flightdeck" },
    run: () => Layout.TogglePanel("flightdeck"),
  })
})
