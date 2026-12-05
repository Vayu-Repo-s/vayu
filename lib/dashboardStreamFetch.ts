const CONNECT_TIMEOUT_MS = 20_000;
const IDLE_TIMEOUT_MS = 25_000;
const POLL_IDLE_TIMEOUT_MS = 20_000;
const MAX_STREAM_MS = 90_000;
const PROBE_TIMEOUT_MS = 8_000;

const TERMINAL_STATUSES = new Set(["completed", "ready", "succeeded", "done"]);
const FAILED_STATUSES = new Set(["failed", "error", "errored", "cancelled"]);

function extractRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function extractRequestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof Request !== "undefined" && input instanceof Request) {
    return input.method.toUpperCase();
  }
  return "GET";
}

function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function buildSseEvent(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(formatSseEvent(event, data));
}

function linkAbortSignal(source: AbortSignal | null | undefined, target: AbortController): () => void {
  if (!source) return () => {};
  if (source.aborted) {
    target.abort(source.reason);
    return () => {};
  }
  const onAbort = () => target.abort(source.reason);
  source.addEventListener("abort", onAbort, { once: true });
  return () => source.removeEventListener("abort", onAbort);
}

function toJsonProbeHeaders(initHeaders: HeadersInit | undefined, input: RequestInfo | URL): Headers {
  const baseHeaders =
    initHeaders ??
    (typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined);
  const headers = new Headers(baseHeaders);
  headers.set("Accept", "application/json");
  return headers;
}

function makeArtifactFetchError(code: string, message: string): Response {
  return new Response(formatSseEvent("error", { code, message }), {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

async function probeArtifactOnStall(
  baseFetch: typeof fetch,
  streamUrl: string,
  headers: Headers,
  signal: AbortSignal | undefined,
  sawProgram: boolean,
): Promise<Uint8Array[]> {
  const artifactUrl = streamUrl.replace(/\/stream(?:\?.*)?$/, "");
  const probeController = new AbortController();
  const unlink = linkAbortSignal(signal, probeController);
  const timer = setTimeout(() => probeController.abort(), PROBE_TIMEOUT_MS);

  try {
    const res = await baseFetch(artifactUrl, {
      method: "GET",
      headers,
      signal: probeController.signal,
    });
    if (res.status === 404) {
      return [buildSseEvent("error", { code: "not-found", message: "Dashboard not found." })];
    }
    if (res.status === 401 || res.status === 403) {
      return [
        buildSseEvent("error", {
          code: "unauthorized",
          message: "You do not have access to this dashboard.",
        }),
      ];
    }
    if (res.ok) {
      const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const status = typeof payload?.status === "string" ? payload.status.toLowerCase() : "";
      if (FAILED_STATUSES.has(status) || payload?.error) {
        return [
          buildSseEvent("error", {
            code: "generation-failed",
            message:
              "Dashboard generation failed on OpenUI Cloud. Click Refresh data or ask Vayu to create it again.",
          }),
        ];
      }
      if (
        !sawProgram &&
        TERMINAL_STATUSES.has(status) &&
        typeof payload?.content === "string" &&
        payload.content.trim().length > 0
      ) {
        return [
          buildSseEvent("reference", {
            version: payload.version,
            tag: payload.type,
            is_owner: payload.is_owner,
            is_editable: payload.is_editable,
          }),
          buildSseEvent("delta", { text: payload.content }),
          buildSseEvent("end", {}),
        ];
      }
    }
  } catch {
    // Fall through to generic stalled-stream error so caller leaves "Generating..." cleanly.
  } finally {
    clearTimeout(timer);
    unlink();
  }

  return [
    buildSseEvent("error", {
      code: "network-error",
      message:
        "Dashboard generation stalled before finishing. Click Try again or Refresh data, or ask Vayu to create it again.",
    }),
  ];
}

export function createDashboardCloudFetch(baseFetch: typeof fetch = globalThis.fetch): typeof fetch {
  return async (input, init) => {
    const url = extractRequestUrl(input);
    const method = extractRequestMethod(input, init);
    let parsedUrl: URL | null = null;
    try {
      parsedUrl = new URL(url, "http://localhost");
    } catch {
      parsedUrl = null;
    }

    const isArtifactStream =
      method === "GET" && parsedUrl !== null && /\/v1\/artifacts\/[^/]+\/stream$/.test(parsedUrl.pathname);

    if (!isArtifactStream) {
      return baseFetch(input, init);
    }

    const upstreamSignal =
      init?.signal ?? (typeof Request !== "undefined" && input instanceof Request ? input.signal : undefined);
    const isPoll = parsedUrl?.searchParams.has("fetch_latest") ?? false;
    const idleTimeoutMs = isPoll ? POLL_IDLE_TIMEOUT_MS : IDLE_TIMEOUT_MS;

    const connectController = new AbortController();
    const unlinkUpstream = linkAbortSignal(upstreamSignal, connectController);
    const connectTimer = setTimeout(() => {
      connectController.abort(new Error("connect-timeout"));
    }, CONNECT_TIMEOUT_MS);

    let upstreamResponse: Response;
    try {
      upstreamResponse = await baseFetch(input, {
        ...init,
        signal: connectController.signal,
      });
    } catch (err) {
      clearTimeout(connectTimer);
      unlinkUpstream();
      if (upstreamSignal?.aborted) {
        throw err;
      }
      return makeArtifactFetchError(
        "network-error",
        "Timed out reaching the dashboard stream. Click Try again or Refresh data.",
      );
    }
    clearTimeout(connectTimer);

    if (upstreamResponse.status === 304 || !upstreamResponse.ok || !upstreamResponse.body) {
      unlinkUpstream();
      return upstreamResponse;
    }

    const probeHeaders = toJsonProbeHeaders(init?.headers, input);
    const reader = upstreamResponse.body.getReader();
    const decoder = new TextDecoder("utf-8");

    let buffer = "";
    let currentEvent = "";
    let sawFramePayload = false;
    let sawProgram = false;
    let sawTerminal = false;
    let closed = false;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let maxTimer: ReturnType<typeof setTimeout> | null = null;

    const clearAllTimers = () => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (maxTimer !== null) {
        clearTimeout(maxTimer);
        maxTimer = null;
      }
    };

    const inspectText = (text: string): boolean => {
      let meaningful = false;
      buffer += text;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line === "") {
          if (
            sawFramePayload &&
            (currentEvent === "end" || currentEvent === "error" || currentEvent === "unchanged")
          ) {
            sawTerminal = true;
          }
          if (currentEvent === "unchanged") {
            sawTerminal = true;
          }
          currentEvent = "";
          sawFramePayload = false;
          continue;
        }
        if (line.startsWith(":")) continue;
        meaningful = true;
        if (line.startsWith("event:")) {
          currentEvent = line.slice(6).trim();
          sawFramePayload = true;
        } else if (line.startsWith("data:")) {
          sawFramePayload = true;
          if (currentEvent === "delta") {
            sawProgram = true;
          }
        }
      }
      return meaningful;
    };

    const wrappedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        const finalize = async (reason: "idle" | "max" | "eof") => {
          if (closed) return;
          closed = true;
          clearAllTimers();
          unlinkUpstream();
          connectController.abort(new Error(reason));
          await reader.cancel().catch(() => {});

          if (upstreamSignal?.aborted || sawTerminal) {
            try {
              controller.close();
            } catch {}
            return;
          }

          const syntheticEvents = await probeArtifactOnStall(
            baseFetch,
            url,
            probeHeaders,
            upstreamSignal,
            sawProgram,
          );
          for (const chunk of syntheticEvents) {
            try {
              controller.enqueue(chunk);
            } catch {}
          }
          try {
            controller.close();
          } catch {}
        };

        const armIdleTimer = () => {
          if (closed) return;
          if (idleTimer !== null) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => {
            void finalize("idle");
          }, idleTimeoutMs);
        };

        armIdleTimer();
        maxTimer = setTimeout(() => {
          void finalize("max");
        }, MAX_STREAM_MS);

        (async () => {
          try {
            while (!closed) {
              const { value, done } = await reader.read();
              if (closed) break;
              if (done) {
                inspectText(decoder.decode() + "\n");
                if (sawTerminal) {
                  closed = true;
                  clearAllTimers();
                  unlinkUpstream();
                  try {
                    controller.close();
                  } catch {}
                } else {
                  await finalize("eof");
                }
                break;
              }
              if (value && value.byteLength > 0) {
                const text = decoder.decode(value, { stream: true });
                const meaningful = inspectText(text);
                if (meaningful) {
                  armIdleTimer();
                }
                try {
                  controller.enqueue(value);
                } catch {
                  break;
                }
              }
            }
          } catch {
            if (!closed) {
              await finalize("eof");
            }
          }
        })();
      },
      cancel() {
        if (!closed) {
          closed = true;
          clearAllTimers();
          unlinkUpstream();
          connectController.abort();
          void reader.cancel().catch(() => {});
        }
      },
    });

    return new Response(wrappedStream, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: upstreamResponse.headers,
    });
  };
}
