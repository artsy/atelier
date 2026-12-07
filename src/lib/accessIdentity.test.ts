import { createLocalJWKSet, exportJWK, generateKeyPair, type KeyLike, SignJWT } from "jose";
import { getVerifiedEmail, verifyAccessJwt } from "./accessIdentity";

const access = { teamDomain: "artsy.cloudflareaccess.com", aud: "atelier-aud" };
const issuer = `https://${access.teamDomain}`;

interface SigningKeys {
  privateKey: KeyLike;
  keys: ReturnType<typeof createLocalJWKSet>;
}

async function createSigningKeys(): Promise<SigningKeys> {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const publicJwk = await exportJWK(publicKey);
  const keys = createLocalJWKSet({ keys: [{ ...publicJwk, kid: "test-key", alg: "RS256" }] });
  return { privateKey, keys };
}

interface TokenOptions {
  privateKey: KeyLike;
  claims?: Record<string, unknown>;
  audience?: string;
  tokenIssuer?: string;
  expiresIn?: string | number;
}

function signToken({
  privateKey,
  claims = { email: "somebody@artsymail.com" },
  audience = access.aud,
  tokenIssuer = issuer,
  expiresIn = "10m",
}: TokenOptions): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer(tokenIssuer)
    .setAudience([audience])
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(privateKey);
}

describe("verifyAccessJwt", () => {
  let signing: SigningKeys;

  beforeAll(async () => {
    signing = await createSigningKeys();
  });

  it("returns the email from a valid token", async () => {
    const token = await signToken({ privateKey: signing.privateKey });

    expect(await verifyAccessJwt(token, access, signing.keys)).toBe("somebody@artsymail.com");
  });

  it("lowercases the email", async () => {
    const token = await signToken({
      privateKey: signing.privateKey,
      claims: { email: "SomeBody@ArtsyMail.com" },
    });

    expect(await verifyAccessJwt(token, access, signing.keys)).toBe("somebody@artsymail.com");
  });

  it("rejects a token for a different audience", async () => {
    const token = await signToken({ privateKey: signing.privateKey, audience: "other-app" });

    expect(await verifyAccessJwt(token, access, signing.keys)).toBeNull();
  });

  it("rejects a token from a different issuer", async () => {
    const token = await signToken({
      privateKey: signing.privateKey,
      tokenIssuer: "https://attacker.cloudflareaccess.com",
    });

    expect(await verifyAccessJwt(token, access, signing.keys)).toBeNull();
  });

  it("rejects an expired token", async () => {
    const token = await signToken({
      privateKey: signing.privateKey,
      expiresIn: Math.floor(Date.now() / 1000) - 3600,
    });

    expect(await verifyAccessJwt(token, access, signing.keys)).toBeNull();
  });

  it("rejects a token signed by a key that is not in the key set", async () => {
    const stranger = await createSigningKeys();
    const token = await signToken({ privateKey: stranger.privateKey });

    expect(await verifyAccessJwt(token, access, signing.keys)).toBeNull();
  });

  it("returns null for a valid token with no email, as service tokens have none", async () => {
    const token = await signToken({
      privateKey: signing.privateKey,
      claims: { common_name: "service-token-client-id.access" },
    });

    expect(await verifyAccessJwt(token, access, signing.keys)).toBeNull();
  });

  it("returns null for a malformed token", async () => {
    expect(await verifyAccessJwt("not-a-jwt", access, signing.keys)).toBeNull();
  });
});

describe("getVerifiedEmail", () => {
  let signing: SigningKeys;

  beforeAll(async () => {
    signing = await createSigningKeys();
  });

  it("verifies the Cf-Access-Jwt-Assertion header", async () => {
    const token = await signToken({ privateKey: signing.privateKey });

    const email = await getVerifiedEmail(
      { "cf-access-jwt-assertion": token },
      access,
      signing.keys,
    );

    expect(email).toBe("somebody@artsymail.com");
  });

  it("ignores the unverified email header when the token is missing", async () => {
    const email = await getVerifiedEmail(
      { "cf-access-authenticated-user-email": "somebody@artsymail.com" },
      access,
      signing.keys,
    );

    expect(email).toBeNull();
  });

  it("returns null when Access is not configured", async () => {
    const token = await signToken({ privateKey: signing.privateKey });

    const email = await getVerifiedEmail(
      { "cf-access-jwt-assertion": token },
      undefined,
      signing.keys,
    );

    expect(email).toBeNull();
  });
});
