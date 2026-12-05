// Who is calling. Clerk is the OAuth authorization server (Dynamic Client Registration, decided with the user
// 2026-11-28); this server is the resource server. Each bearer token is verified with Clerk's Backend API, which
// also catches revoked and expired tokens. The owner is `<Clerk issuer>|<user id>`, the same tokenIdentifier the
// Vayu web app uses, so MCP and the web app see the same journals.

import { createClerkClient } from "@clerk/backend";
import { AuthorizationError, multiAuth, remoteAuth, staticTokenVerifier, type AccessToken, type TokenVerifier } from "@prefecthq/fastmcp-ts/server";
import type { Config } from "./config.js";

function clerkVerifier(config: Config, secretKey: string): TokenVerifier {
  const clerk = createClerkClient({ secretKey });
  return {
    async verify(token: string): Promise<AccessToken> {
      const t = await clerk.idPOAuthAccessToken.verify(token, config.audience ? { audience: config.audience } : undefined);
      if (t.revoked || t.expired) throw new Error("Token is revoked or expired.");
      if (!/^user_[A-Za-z0-9]+$/.test(t.subject)) throw new AuthorizationError("This token isn't for a Vayu user.");
      return {
        token,
        clientId: t.clientId,
        scopes: t.scopes,
        ...(t.expiration ? { expiresAt: t.expiration } : {}),
        claims: { owner: `${config.clerkIssuer}|${t.subject}` },
      };
    },
  };
}

export function makeAuth(config: Config) {
  const verifiers: TokenVerifier[] = [];
  if (config.devToken)
    verifiers.push(staticTokenVerifier({ [config.devToken.token]: { clientId: "vayu-dev", scopes: [], claims: { owner: config.devToken.owner } } }));
  if (config.clerkSecretKey) verifiers.push(clerkVerifier(config, config.clerkSecretKey));
  return remoteAuth({
    verifier: verifiers.length === 1 ? verifiers[0] : multiAuth(...verifiers),
    authorizationServers: [config.clerkIssuer],
    baseUrl: config.baseUrl,
    scopesSupported: ["openid", "profile", "email"],
    resourceName: "Vayu trading journal",
  });
}

/** The verified owner of the current request. */
export function ownerOf(auth: AccessToken | undefined): string {
  const owner = auth?.claims.owner;
  if (typeof owner !== "string" || !owner) throw new AuthorizationError("Sign in to Vayu to use your journal.");
  return owner;
}
