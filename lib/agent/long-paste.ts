export const LONG_AGENT_PASTE_THRESHOLD = 1000;

export function isLongAgentPaste(text: string): boolean {
  return text.length >= LONG_AGENT_PASTE_THRESHOLD;
}

export function isLongAgentMessage(text: string): boolean {
  return isLongAgentPaste(text) || text.split(/\r\n?|\n/, 19).length > 18;
}

export function normalizeAgentPastedText(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function appendAgentLongPaste(current: string, next: string): string {
  if (!current) return next;
  if (!next) return current;
  return `${current}\n\n${next}`;
}

export function composeAgentDraft(input: string, stagedText: string): string {
  if (!stagedText) return input;
  if (!input) return stagedText;
  return `${input}\n\n${stagedText}`;
}

export function previewAgentLongPaste(text: string, limit = 72): string {
  const preview = text.replace(/\s+/g, " ").trim();
  return preview.length > limit ? `${preview.slice(0, limit)}…` : preview;
}
