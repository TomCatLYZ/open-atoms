// Shared conventions for the `expose_port` sandbox tool bridge (implement.md
// M4). The worker's tool bridge (apps/worker/src/tools.ts) reports a newly
// exposed sandbox dev-server port through the existing generic `tool_result`
// run_event (rather than a bespoke structured event type) by formatting a
// fixed-prefix summary string; the SSE client (apps/web) parses that same
// prefix back out to update the live preview panel without waiting for a
// database round-trip. Kept here so both sides agree on the exact format.

export const EXPOSE_PORT_TOOL_NAME = "expose_port";

const PREVIEW_URL_PREFIX = "Preview URL: ";

/** Formats the `expose_port` tool's success text -- also the durable `run_events.payload.summary` value. */
export function formatPreviewUrlSummary(url: string): string {
  return `${PREVIEW_URL_PREFIX}${url}`;
}

/** Parses a URL back out of a `formatPreviewUrlSummary` string, if it matches the expected shape. */
export function parsePreviewUrlFromSummary(summary: string): string | undefined {
  return summary.startsWith(PREVIEW_URL_PREFIX) ? summary.slice(PREVIEW_URL_PREFIX.length).trim() : undefined;
}
