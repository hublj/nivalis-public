import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ContextLifecycleEvent, ContextSegmentPage, ContextViewSnapshot } from "@xueer/shared";
import { api } from "../../../lib/api";
import { portalOverlay } from "../../../components/ui";

const formatTokens = (value: number): string =>
  value >= 1000 ? `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}k` : String(value);

const segmentColor = (bucket: string): string => {
  switch (bucket) {
    case "prompt":
      return "var(--accent, #7c9cff)";
    case "tools":
      return "var(--warning, #e0a72d)";
    case "injected":
      return "var(--success, #6fb87a)";
    default:
      return "var(--text-faint, #8a8a8a)";
  }
};

/** Internal section keys read as words the operator recognizes. */
const SECTION_LABEL_KEYS: Record<string, string> = {
  runtime: "chat.contextPayloadSectionRuntime",
  operations: "chat.contextPayloadSectionOperations",
  skills: "chat.contextPayloadSectionSkills",
  context: "chat.contextPayloadSectionContext",
  anchor: "chat.contextPayloadSectionAnchor",
  tool_activation: "chat.contextPayloadSectionToolActivation",
  instructions: "chat.contextPayloadSectionInstructions",
  memory: "chat.contextPayloadSectionMemory",
};

const EVENT_LABEL_KEYS: Record<string, string> = {
  plugin: "chat.contextPayloadEventPlugin",
  mcp: "chat.contextPayloadEventMcp",
  skill: "chat.contextPayloadEventSkill",
  tool: "chat.contextPayloadEventTool",
};

const PAYLOAD_CHANGE_LABEL_KEYS: Record<string, string> = {
  tools: "chat.contextPayloadInjectedTools",
  skills: "chat.contextPayloadInjectedSkills",
  memory: "chat.contextPayloadInjectedMemory",
  model: "chat.contextPayloadInjectedModel",
};

const GROUP_LABEL_KEYS: Record<string, string> = {
  system: "chat.contextPayloadGroupSystem",
  conversation: "chat.contextPayloadGroupConversation",
  injected: "chat.contextPayloadGroupInjected",
  mcp: "chat.contextPayloadGroupMcp",
  builtin: "chat.contextPayloadGroupBuiltin",
  custom: "chat.contextPayloadGroupCustom",
};

type Translate = (key: string, options?: Record<string, unknown>) => string;

function segmentLabel(
  segment: { label: string; kind: string; group?: string },
  t: Translate,
): string {
  const mapped = SECTION_LABEL_KEYS[segment.label];
  if (mapped) return t(mapped);
  if (segment.label.startsWith("skill:")) {
    return `${t("chat.contextPayloadSectionSkill")} · ${segment.label.slice("skill:".length)}`;
  }
  if (segment.kind === "tool" && segment.group) {
    const group = GROUP_LABEL_KEYS[segment.group];
    return `${segment.label} · ${group ? t(group) : segment.group}`;
  }
  return segment.label;
}

function groupLabel(segment: { kind: string; group?: string }, t: Translate): string | undefined {
  if (!segment.group) return undefined;
  if (segment.kind === "tool") return undefined;
  const key = GROUP_LABEL_KEYS[segment.group];
  return key ? t(key) : segment.group;
}

/**
 * Which capabilities are switched on right now — plugins, MCP servers, skills.
 * The payload list shows what reached the request; this answers "what is
 * currently armed", built-in entries included.
 */
async function loadCapabilities(): Promise<{
  plugins: string[];
  mcps: string[];
  skills: string[];
}> {
  const [plugins, mcp, builtins, userSkills] = await Promise.all([
    api.listPlugins().catch(() => ({ plugins: [] })),
    api.listMcpServers().catch(() => ({ servers: [], statuses: [] })),
    api.listBuiltinSkills().catch(() => ({ builtins: [] })),
    api.listUserSkills().catch(() => ({ skills: [] })),
  ]);
  const enabledPlugins = plugins.plugins.filter((plugin) => plugin.enabled);
  const connected = new Set(
    mcp.statuses.filter((status) => status.toolCount > 0).map((status) => status.serverId),
  );
  const enabledMcps = mcp.servers.filter((server) => connected.has(server.id));
  return {
    plugins: enabledPlugins.map((plugin) => plugin.name || plugin.id),
    mcps: enabledMcps.map((server) => server.id),
    // Ids, not display names: the segment list and the request use ids, so the
    // two panels must agree on what a skill is called.
    skills: [
      ...builtins.builtins.filter((skill) => skill.enabled !== false).map((skill) => skill.id),
      ...userSkills.skills.filter((skill) => skill.enabled).map((skill) => skill.id),
    ],
  };
}

/**
 * The payload inspector: the ordered list of what a request would carry,
 * head to tail, with per-segment weight and an on-demand body reader.
 *
 * Nothing here is request state. The snapshot lives in the agent runtime and
 * is replaced on refresh; the panel only renders and pages through it.
 */
export function ContextPayloadPanel({
  sessionId,
  onClose,
}: {
  sessionId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [snapshot, setSnapshot] = useState<ContextViewSnapshot | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [body, setBody] = useState<ContextSegmentPage | null>(null);
  const [bodyLoading, setBodyLoading] = useState(false);
  const [events, setEvents] = useState<ContextLifecycleEvent[]>([]);
  const [capabilities, setCapabilities] = useState<{
    plugins: string[];
    mcps: string[];
    skills: string[];
  } | null>(null);

  const load = useCallback(async () => {
    setStatus("loading");
    setError("");
    setSelectedId(null);
    setBody(null);
    try {
      const [next, log, inventory] = await Promise.all([
        api.getContextView(sessionId),
        api.getContextEvents().catch(() => ({ events: [] as ContextLifecycleEvent[] })),
        loadCapabilities(),
      ]);
      setSnapshot(next);
      setEvents(log.events);
      setCapabilities(inventory);
      setStatus("ready");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus("error");
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const readPage = useCallback(
    async (segmentId: string, offset?: number) => {
      setBodyLoading(true);
      try {
        const page = await api.readContextSegment({
          sessionId,
          segmentId,
          ...(offset === undefined ? {} : { offset }),
        });
        setBody((current) =>
          offset !== undefined && current?.segmentId === segmentId
            ? {
                ...page,
                text: current.text + page.text,
                ...(page.nextOffset === undefined
                  ? { nextOffset: undefined }
                  : { nextOffset: page.nextOffset }),
              }
            : page,
        );
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setBodyLoading(false);
      }
    },
    [sessionId],
  );

  const select = useCallback(
    (segmentId: string) => {
      setSelectedId(segmentId);
      setBody(null);
      void readPage(segmentId);
    },
    [readPage],
  );

  const selected = snapshot?.segments.find((segment) => segment.id === selectedId);
  const usedPercent =
    snapshot?.contextWindow && snapshot.contextWindow > 0
      ? (snapshot.usedTokens / snapshot.contextWindow) * 100
      : undefined;

  const dialog = (
    <div className="context-payload-backdrop" role="presentation" onClick={onClose}>
      <section
        className="context-payload"
        role="dialog"
        aria-modal="true"
        aria-label={t("chat.contextPayloadTitle")}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="context-payload-head">
          <div>
            <strong>{t("chat.contextPayloadTitle")}</strong>
            <p className="context-payload-sub">
              {t("chat.contextPayloadSubtitle")}
            </p>
          </div>
          <div className="context-payload-head-actions">
            <button type="button" className="context-payload-btn" onClick={() => void load()}>
              {t("chat.contextPayloadRefresh")}
            </button>
            <button type="button" className="context-payload-btn" onClick={onClose}>
              {t("chat.contextPayloadClose")}
            </button>
          </div>
        </header>

        {snapshot ? (
          <div className="context-payload-facts">
            <span>
              {t("chat.contextPayloadModel")}
              <b>{snapshot.model ?? "—"}</b>
            </span>
            <span>
              {t("chat.contextPayloadUsed")}
              <b>
                {formatTokens(snapshot.usedTokens)}
                {snapshot.contextWindow ? ` / ${formatTokens(snapshot.contextWindow)}` : ""}
              </b>
            </span>
            {usedPercent === undefined ? null : (
              <span>
                <b>{usedPercent.toFixed(1)}%</b>
              </span>
            )}
            <span>
              {t("chat.contextPayloadChars")}
              <b>{snapshot.chars.toLocaleString()}</b>
            </span>
            <span>
              {t("chat.contextPayloadCacheRate")}
              <b>
                {snapshot.cache === undefined
                  ? t("chat.contextPayloadCacheNone")
                  : snapshot.cache.firstTurn
                    ? t("chat.contextPayloadCacheFirstTurn")
                    : snapshot.cache.rate === undefined
                      ? t("chat.contextPayloadCacheNone")
                      : `${snapshot.cache.rate}%`}
              </b>
            </span>
            {snapshot.sessionCache ? (
              <span className="context-payload-delta">
                {t("chat.contextPayloadSessionCache", {
                  rate: snapshot.sessionCache.rate ?? "—",
                  count: snapshot.sessionCache.requests,
                })}
              </span>
            ) : null}
            {snapshot.delta ? (
              <span className="context-payload-delta">
                {t("chat.contextPayloadDelta", {
                  chars:
                    snapshot.delta.chars >= 0
                      ? `+${snapshot.delta.chars.toLocaleString()}`
                      : snapshot.delta.chars.toLocaleString(),
                  tokens:
                    snapshot.delta.tokens === undefined
                      ? "—"
                      : snapshot.delta.tokens >= 0
                        ? `+${formatTokens(snapshot.delta.tokens)}`
                        : `-${formatTokens(Math.abs(snapshot.delta.tokens))}`,
                })}
              </span>
            ) : null}
            <span className="context-payload-estimate">
              {t("chat.contextPayloadEstimate")}
            </span>
          </div>
        ) : null}

        {capabilities ? (
          <div className="context-payload-injected" role="status">
            <span className="context-payload-injected-head">
              {t("chat.contextPayloadCapabilities")}
            </span>
            <ul>
              <li data-kind="plugin">
                <b>{t("chat.contextPayloadEventPlugin")}</b>
                <span>
                  {capabilities.plugins.length > 0
                    ? capabilities.plugins.join("、")
                    : t("chat.contextPayloadCapabilitiesNone")}
                </span>
              </li>
              <li data-kind="mcp">
                <b>{t("chat.contextPayloadEventMcp")}</b>
                <span>
                  {capabilities.mcps.length > 0
                    ? capabilities.mcps.join("、")
                    : t("chat.contextPayloadCapabilitiesNone")}
                </span>
              </li>
              <li data-kind="skill">
                <b>{t("chat.contextPayloadEventSkill")}</b>
                <span>
                  {capabilities.skills.length > 0
                    ? capabilities.skills.join("、")
                    : t("chat.contextPayloadCapabilitiesNone")}
                </span>
              </li>
            </ul>
          </div>
        ) : null}

        {snapshot?.subagents && snapshot.subagents.length > 0 ? (
          <div className="context-payload-injected" role="status">
            <span className="context-payload-injected-head">
              {t("chat.contextPayloadSubagents", { count: snapshot.subagents.length })}
              {snapshot.turnSubagents
                ? ` · ${t("chat.contextPayloadSubagentsTurn", {
                    count: snapshot.turnSubagents.count,
                  })}`
                : ""}
            </span>
            <ul>
              {snapshot.subagents.map((agent) => (
                <li
                  key={agent.delegationId}
                  data-kind="subagent"
                  data-current-turn={agent.currentTurn ? "true" : undefined}
                >
                  <b>{agent.agentName}</b>
                  <span>
                    {agent.status}
                    {" · "}
                    {t("chat.contextPayloadSubagentTurns", { count: agent.turns })}
                    {" · "}
                    {t("chat.contextPayloadSubagentCalls", { count: agent.toolCalls })}
                    {agent.tokens === undefined
                      ? ""
                      : ` · ${formatTokens(agent.tokens)} tokens`}
                    {agent.compactions
                      ? ` · ${t("chat.contextPayloadSubagentCompactions", { count: agent.compactions })}`
                      : ""}
                    {agent.degraded ? ` · ${t("chat.contextPayloadSubagentDegraded")}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {events.length > 0 ? (
          <div className="context-payload-injected" role="status">
            <span className="context-payload-injected-head">
              {t("chat.contextPayloadEvents")}
            </span>
            <ul>
              {events.slice(-12).map((event, index) => (
                <li key={`${event.at}-${index}`} data-kind={event.kind}>
                  <b>
                    {EVENT_LABEL_KEYS[event.kind]
                      ? t(EVENT_LABEL_KEYS[event.kind]!)
                      : event.kind}
                  </b>
                  <span>
                    {event.action === "on" ? "＋" : "−"} {event.name}
                    {event.detail ? ` (${event.detail})` : ""}
                    {" · "}
                    {new Date(event.at).toLocaleTimeString()}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {snapshot?.payloadHistory && snapshot.payloadHistory.length > 1 ? (
          <div className="context-payload-injected" role="status">
            <span className="context-payload-injected-head">
              {t("chat.contextPayloadInjectedHistory")}
            </span>
            <ul>
              {snapshot.payloadHistory[0]!.request > 1 ? (
                <li data-kind="round">
                  <b>
                    {t("chat.contextPayloadInjectedRound", {
                      count: snapshot.payloadHistory[0]!.request - 1,
                    })}
                  </b>
                  <span>{t("chat.contextPayloadInjectedBaseline")}</span>
                </li>
              ) : null}
              {snapshot.payloadHistory.map((round) => (
                <li key={round.request} data-kind="round">
                  <b>{t("chat.contextPayloadInjectedRound", { count: round.request })}</b>
                  <span>
                    {round.changes
                      .map((change) => {
                        const label = PAYLOAD_CHANGE_LABEL_KEYS[change.kind]
                          ? t(PAYLOAD_CHANGE_LABEL_KEYS[change.kind]!)
                          : change.kind;
                        const add = change.added?.length ? ` + ${change.added.join("、")}` : "";
                        const remove = change.removed?.length ? ` − ${change.removed.join("、")}` : "";
                        return `${label}${add}${remove}`;
                      })
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : snapshot?.payloadChanges && snapshot.payloadChanges.length > 0 ? (
          <div className="context-payload-injected" role="status">
            <span className="context-payload-injected-head">
              {t("chat.contextPayloadInjected")}
            </span>
            <ul>
              {snapshot.payloadChanges.map((change, index) => (
                <li key={`${change.kind}-${index}`} data-kind={change.kind}>
                  <b>
                    {PAYLOAD_CHANGE_LABEL_KEYS[change.kind]
                      ? t(PAYLOAD_CHANGE_LABEL_KEYS[change.kind]!)
                      : change.kind}
                  </b>
                  <span>
                    {change.added?.length ? `+ ${change.added.join("、")}` : null}
                    {change.removed?.length ? ` − ${change.removed.join("、")}` : null}
                    {change.kind === "memory" && change.detail
                      ? ` ${t("chat.contextPayloadInjectedLines", { count: change.detail })}`
                      : null}
                    {change.kind === "model" && change.detail ? ` ${change.detail}` : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {snapshot?.changes && snapshot.changes.length > 0 ? (
          <div className="context-payload-changes" role="status">
            <span className="context-payload-changes-head">
              {t("chat.contextPayloadChangedAt", {
                share: ((snapshot.cacheBreakShare ?? 0) * 100).toFixed(1),
              })}
            </span>
            <ul>
              {snapshot.changes.map((change, index) => (
                <li key={`${change.kind}-${change.label}-${index}`} data-kind={change.kind}>
                  <b>{change.label}</b>
                  <span>
                    {change.kind === "added"
                      ? t("chat.contextPayloadChangeAdded", {
                          tokens: formatTokens(change.tokensAfter ?? 0),
                        })
                      : change.kind === "removed"
                        ? t("chat.contextPayloadChangeRemoved", {
                            tokens: formatTokens(change.tokensBefore ?? 0),
                          })
                        : t("chat.contextPayloadChangeResized", {
                            before: formatTokens(change.tokensBefore ?? 0),
                            after: formatTokens(change.tokensAfter ?? 0),
                          })}
                    {" · "}
                    {(change.startShare * 100).toFixed(1)}%
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="context-payload-body" data-detail={selected ? "true" : undefined}>
          <div className="context-payload-list" role="list">
            {status === "loading" ? (
              <p className="context-payload-note">{t("chat.contextPayloadLoading")}</p>
            ) : null}
            {status === "error" ? (
              <p className="context-payload-note context-payload-error">
                {error.includes("runtime not found")
                  ? t("chat.contextPayloadNoRuntime")
                  : t("chat.contextPayloadError", { message: error })}
              </p>
            ) : null}
            {status === "ready" && snapshot && snapshot.segments.length === 0 ? (
              <p className="context-payload-note">{t("chat.contextPayloadEmpty")}</p>
            ) : null}
            {snapshot?.segments.map((segment, index) => (
              <button
                key={segment.id}
                type="button"
                role="listitem"
                className="context-payload-row"
                data-active={segment.id === selectedId ? "true" : undefined}
                data-volatile={segment.volatile ? "true" : undefined}
                onClick={() => select(segment.id)}
              >
                <span className="context-payload-index">{index + 1}</span>
                <i
                  className="context-payload-dot"
                  style={{ background: segmentColor(segment.bucket) }}
                  aria-hidden="true"
                />
                <span className="context-payload-row-main">
                  <strong>{segmentLabel(segment, t)}</strong>
                  <span className="context-payload-row-meta">
                    {groupLabel(segment, t) ? `${groupLabel(segment, t)} · ` : ""}
                    {t("chat.contextPayloadShare", {
                      share: snapshot.chars > 0
                        ? ((segment.chars / snapshot.chars) * 100).toFixed(1)
                        : "0.0",
                    })}
                    {" · "}
                    {t("chat.contextPayloadPosition", {
                      share: (segment.startShare * 100).toFixed(1),
                    })}
                    {segment.volatile ? ` · ${t("chat.contextPayloadVolatile")}` : ""}
                  </span>
                  {segment.preview ? (
                    <span className="context-payload-row-preview">{segment.preview}</span>
                  ) : null}
                </span>
                <b className="context-payload-row-tokens">{formatTokens(segment.tokens)}</b>
              </button>
            ))}
          </div>

          <div className="context-payload-detail">
            {selected ? (
              <>
                <header className="context-payload-detail-head">
                  <strong>{selected.label}</strong>
                  <span>
                    {formatTokens(selected.tokens)} · {selected.chars.toLocaleString()}
                  </span>
                </header>
                {selected.volatile ? (
                  <p className="context-payload-note">{t("chat.contextPayloadVolatileHint")}</p>
                ) : null}
                <pre className="context-payload-text">
                  {body?.text ?? (bodyLoading ? t("chat.contextPayloadLoading") : "")}
                </pre>
                {body ? (
                  <footer className="context-payload-detail-foot">
                    <span>
                      {t("chat.contextPayloadProgress", {
                        shown: body.text.length.toLocaleString(),
                        total: body.totalChars.toLocaleString(),
                      })}
                    </span>
                    {body.nextOffset === undefined ? null : (
                      <button
                        type="button"
                        className="context-payload-btn"
                        disabled={bodyLoading}
                        onClick={() => void readPage(selected.id, body.nextOffset)}
                      >
                        {t("chat.contextPayloadLoadMore")}
                      </button>
                    )}
                  </footer>
                ) : null}
              </>
            ) : (
              <p className="context-payload-note">{t("chat.contextPayloadBodyEmpty")}</p>
            )}
          </div>
        </div>
      </section>
    </div>
  );

  return portalOverlay(dialog);
}
