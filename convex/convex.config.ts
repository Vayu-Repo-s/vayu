import agent from "@convex-dev/agent/convex.config";
import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    // Clerk Frontend API URL (JWT issuer), e.g. https://<slug>.clerk.accounts.dev
    CLERK_JWT_ISSUER_DOMAIN: v.optional(v.string()),
    OPENAI_API_KEY: v.optional(v.string()),
    // Override the chat model; defaults to gpt-6-luna (OpenAI Responses API).
    VAYU_CHAT_MODEL: v.optional(v.string()),
    // OpenUI Cloud (Thesys) key for live dashboards. Unset = dashboards are off.
    THESYS_API_KEY: v.optional(v.string()),
    // Model OpenUI Cloud uses to build and edit dashboards; defaults to openai/gpt-5.4.
    VAYU_DASHBOARD_MODEL: v.optional(v.string()),
    // Vayu MCP server bridge (POST /mcp/v1): shared secret, at least 32 characters. Unset = bridge off (503).
    MCP_SERVICE_SECRET: v.optional(v.string()),
    // Dev only: "true" lets the MCP bridge act for admin smoke-test owners (dev-smoke|<name>).
    MCP_ALLOW_DEV_OWNERS: v.optional(v.string()),
    // Web push for automation reminders (feature 8): VAPID key pair (web-push generate-vapid-keys) and a contact
    // subject (mailto: or https:). Unset = runs are recorded as failed with push_not_configured.
    VAPID_PUBLIC_KEY: v.optional(v.string()),
    VAPID_PRIVATE_KEY: v.optional(v.string()),
    VAPID_SUBJECT: v.optional(v.string()),
  },
});
app.use(agent);

export default app;
