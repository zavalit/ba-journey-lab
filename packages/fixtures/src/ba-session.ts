import type { Seed } from "./model.ts";

/**
 * A signed-in state for the original login component, in the form its own code reads:
 * an OIDC user in sessionStorage plus the two cookies it compares with the token.
 * The token is decoded by the frontend and carries no signature. It would be worthless to any real service.
 */
export type Person = Readonly<{ name: string; id: string }>;

const authority = "https://sso.arbeitsagentur.de/auth/realms/OCP";
/** The applications of this journey. Each signs in under its own name and stores the result at its own origin. */
const applications = [
  { origin: "https://web.arbeitsagentur.de", client: "profil-online" },
  { origin: "https://www.arbeitsagentur.de", client: "vermittlung-oalo-ui" },
] as const;
/** The basic login. */
const level = "STORK-QAA-Level-1";
const hour = 3_600_000;

const base64url = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");

/** The component renews a token whose groups or name differ from the ones the cookie was written for. */
function profileHash(groups: readonly string[], actingProfileName: string): string {
  let hash = 2166136261;
  const text = JSON.stringify({ groups, actingProfileName });
  for (let i = 0; i < text.length; i++) {
    hash ^= text.codePointAt(i)!;
    hash = (16777619 * hash) >>> 0;
  }
  return hash.toString(16);
}

export function signedInAs(person: Person, now: number): Seed {
  const identity = `urn:bafor:step:person:kundennummer:${person.id}`;
  const groups: readonly string[] = [];
  const sessionId = "local-fixture-session";
  const started = now - 60_000;
  const claimsFor = (client: string) => ({
    // The header shows the profile menu and the login level only if this is a text that does not start with "2.4". The real value is unknown.
    "jwt-version": "local-fixture",
    iss: authority, sub: "local-fixture-subject", sid: sessionId, aud: client,
    iat: Math.floor(started / 1000), auth_time: Math.floor(started / 1000),
    // The longest session this login level allows, so that expiry dialogs do not interrupt exploration.
    exp: Math.floor((started + 12 * hour) / 1000),
    identity, groups, amr: ["pwd"], "authn-level": level,
    "acting-type": "privatperson", "acting-on-behalf-of": [identity], "acting-profile-name": person.name,
  });
  const storageFor = (client: string) => {
    const claims = claimsFor(client);
    const token = `${base64url({ alg: "none", typ: "JWT" })}.${base64url(claims)}.local-fixture`;
    return {
      [`oidc.user:${authority}:${client}`]: JSON.stringify({
        access_token: token, id_token: token, token_type: "Bearer", scope: "openid", session_state: sessionId, profile: claims, expires_at: claims.exp,
      }),
      "oiam-oauth-wc-state": JSON.stringify({ [client]: "logged-in" }),
    };
  };
  const cookie = {
    instance: "local-fixture", clientid: applications[0].client, actingOnBehalfOf: [identity], actingType: "privatperson",
    maxstart: Math.floor(started / 1000), idlestart: now, authnlevel: level, profileHash: profileHash(groups, person.name),
  };
  const at = { domain: ".arbeitsagentur.de", path: "/" };
  return {
    storage: applications.map(({ origin, client }) => ({ origin, sessionStorage: storageFor(client) })),
    cookies: [{ name: "BA-SessionId", value: sessionId, ...at }, { name: "oiamsession", value: base64url(cookie), ...at }],
  };
}
