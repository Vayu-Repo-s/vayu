import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// ECB publishes once per working day (~16:00 CET); hourly keeps us within an hour of it.
crons.interval("refresh fx rates", { hours: 1 }, internal.markets.refreshFx, {});
// Safety net: status is also recomputed exactly at each session boundary by a scheduled run.
crons.interval("refresh market status", { minutes: 15 }, internal.markets.refreshStatus, {});
// Automations schedule themselves; this puts back any chain that missed its time.
crons.interval("repair automations", { hours: 1 }, internal.automations.repair, {});

// Undo rows (backend.md §7.22) are kept 30 days past expiry so old ids still read as expired.
crons.interval("clean up old undo rows", { hours: 24 }, internal.undo.cleanup, {});

export default crons;
