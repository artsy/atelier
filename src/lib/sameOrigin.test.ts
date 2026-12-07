import { isSameOriginRequest } from "./sameOrigin";

describe("isSameOriginRequest", () => {
  it("accepts a browser-declared same-origin request", () => {
    expect(isSameOriginRequest({ "sec-fetch-site": "same-origin" })).toBe(true);
  });

  it("rejects requests the browser declares cross-site or same-site", () => {
    expect(isSameOriginRequest({ "sec-fetch-site": "cross-site" })).toBe(false);
    expect(isSameOriginRequest({ "sec-fetch-site": "same-site" })).toBe(false);
  });

  it("rejects a declared cross-site request even when the Origin header matches", () => {
    const headers = {
      "sec-fetch-site": "cross-site",
      origin: "https://atelier.artsy.dev",
      host: "atelier.artsy.dev",
    };

    expect(isSameOriginRequest(headers)).toBe(false);
  });

  it("falls back to comparing Origin with Host when Sec-Fetch-Site is absent", () => {
    const headers = { origin: "https://atelier.artsy.dev", host: "atelier.artsy.dev" };

    expect(isSameOriginRequest(headers)).toBe(true);
  });

  it("rejects an Origin that differs from Host", () => {
    const headers = { origin: "https://evil.artsy.dev", host: "atelier.artsy.dev" };

    expect(isSameOriginRequest(headers)).toBe(false);
  });

  it("rejects a request with no way to tell where it came from", () => {
    expect(isSameOriginRequest({ host: "atelier.artsy.dev" })).toBe(false);
  });

  it("rejects an unparseable Origin", () => {
    expect(isSameOriginRequest({ origin: "null", host: "atelier.artsy.dev" })).toBe(false);
  });
});
