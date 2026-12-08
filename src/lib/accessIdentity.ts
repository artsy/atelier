import type { IncomingHttpHeaders } from "node:http";
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import type { AccessConfig } from "../config";
import { getHeader } from "./getHeader";

const remoteKeySets = new Map<string, JWTVerifyGetKey>();

// jose caches the fetched keys and refetches when it sees an unknown key id,
// so one key set per team domain is kept for the life of the process.
function remoteKeySet(teamDomain: string): JWTVerifyGetKey {
  let keys = remoteKeySets.get(teamDomain);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`https://${teamDomain}/cdn-cgi/access/certs`));
    remoteKeySets.set(teamDomain, keys);
  }
  return keys;
}

/**
 * Verifies a Cloudflare Access token and returns the signed-in user's email,
 * lowercased. Anything that fails verification, and tokens that carry no
 * email (service tokens), yield null. The token is signed with a key only
 * our Access team holds, so unlike the plain identity headers it can't be
 * forged by a request that reaches the origin another way.
 */
export async function verifyAccessJwt(
  token: string,
  access: AccessConfig,
  keys: JWTVerifyGetKey = remoteKeySet(access.teamDomain),
): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, keys, {
      issuer: `https://${access.teamDomain}`,
      audience: access.aud,
    });
    const email = payload.email;
    return typeof email === "string" && email.length > 0 ? email.toLowerCase() : null;
  } catch {
    return null;
  }
}

export async function getVerifiedEmail(
  headers: IncomingHttpHeaders,
  access: AccessConfig | undefined,
  keys?: JWTVerifyGetKey,
): Promise<string | null> {
  if (!access) {
    return null;
  }
  const token = getHeader(headers, "Cf-Access-Jwt-Assertion");
  if (!token) {
    return null;
  }
  return verifyAccessJwt(token, access, keys);
}
