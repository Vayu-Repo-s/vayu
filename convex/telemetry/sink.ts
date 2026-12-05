// The telemetry sink (lib/telemetry.ts). The open-source build has none: nothing is sent. Vayu's hosted service
// plugs in its own sink here; a self-hoster can plug in their own sink the same way.
import type { TelemetrySink } from "../lib/telemetry";
export const sink: TelemetrySink | null = null;
