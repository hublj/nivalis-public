/**
 * In-memory log of the capability switches the user flips: plugin enable and
 * disable, MCP server enable and scope. The context view reports request-level
 * differences; this log answers the other question — "what did I click, and in
 * what order".
 *
 * Process-local and bounded: it is a debugging aid, never persisted, never
 * sent anywhere but the renderer asking for it.
 */
import type { ContextLifecycleEvent } from "@xueer/shared";

const LIMIT = 50;
const events: ContextLifecycleEvent[] = [];

export function recordContextEvent(
  event: Omit<ContextLifecycleEvent, "at"> & { at?: string },
): void {
  events.push({ at: event.at ?? new Date().toISOString(), ...event });
  if (events.length > LIMIT) events.splice(0, events.length - LIMIT);
}

/** Newest last, so the panel can render top-down in the order it happened. */
export function listContextEvents(): ContextLifecycleEvent[] {
  return events.map((event) => ({ ...event }));
}
