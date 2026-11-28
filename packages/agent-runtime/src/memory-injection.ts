/**
 * Decide which memory lines still need to be injected into the current turn.
 *
 * Both memory blocks ride in front of the user message, so anything injected
 * once stays in the transcript and is visible to every later request until a
 * compaction replaces it. Re-sending an unchanged line only buys a second copy
 * of the same tokens, so a line already present in the visible history is
 * skipped. A compaction that summarises the block away makes the line absent
 * again, which is exactly when it must be re-injected.
 */
export type MemoryLine = { id?: string; line: string };

export function selectUnseenMemoryLines(
  lines: readonly MemoryLine[],
  historyText: string,
): MemoryLine[] {
  if (!historyText) return [...lines];
  return lines.filter((entry) => !historyText.includes(entry.line));
}
