// The plan provider (lib/access.ts). The open-source build has none: every AI feature is open. Vayu's hosted
// service plugs in its billing (Free/Pro, trial) here; a self-hoster can plug in their own.
import type { PlanProvider } from "../lib/access";
export const plans: PlanProvider | null = null;
