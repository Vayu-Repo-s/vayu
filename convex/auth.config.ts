import type { AuthConfig } from "convex/server";

// Clerk issues a JWT from its "convex" JWT template; Convex verifies it against
// this issuer. Set CLERK_JWT_ISSUER_DOMAIN on the deployment
// (`npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<slug>.clerk.accounts.dev`).
const domain = process.env.CLERK_JWT_ISSUER_DOMAIN;

export default {
  providers: domain ? [{ domain, applicationID: "convex" }] : [],
} satisfies AuthConfig;
