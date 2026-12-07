import type { S3Client } from "@aws-sdk/client-s3";
import type { ThumbnailConfig } from "../config";
import { putThumbnail } from "./s3";
import { captureThumbnail, refreshThumbnail } from "./thumbnail";

jest.mock("./s3");
jest.mock("./deps", () => ({ getConfig: () => ({ publicDomain: "artsy.dev" }) }));

const mockPutThumbnail = putThumbnail as jest.MockedFunction<typeof putThumbnail>;

const cf: ThumbnailConfig = {
  accountId: "acct",
  apiToken: "api-token",
  accessClientId: "id.access",
  accessClientSecret: "secret",
};

function imageResponse(bytes: number[] = [1, 2, 3]) {
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": "image/jpeg" } });
}

function accessResponse(jwt = "access-jwt") {
  return new Response(null, {
    status: 200,
    headers: { "Set-Cookie": `CF_Authorization=${jwt}; Path=/; Secure; HttpOnly` },
  });
}

function captureFetch(screenshot: Response = imageResponse()) {
  return jest.fn().mockResolvedValueOnce(accessResponse()).mockResolvedValueOnce(screenshot);
}

describe("captureThumbnail", () => {
  it("exchanges the service token for an Access session on the site only", async () => {
    const fetchFn = captureFetch();

    await captureThumbnail("my-site", cf, fetchFn);

    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe("https://my-site.artsy.dev");
    expect(init).toEqual({
      method: "HEAD",
      redirect: "manual",
      headers: {
        "CF-Access-Client-Id": "id.access",
        "CF-Access-Client-Secret": "secret",
      },
    });
  });

  it("asks Cloudflare to screenshot the site with a cookie scoped to the site's host", async () => {
    const fetchFn = captureFetch();

    await captureThumbnail("my-site", cf, fetchFn);

    const [url, init] = fetchFn.mock.calls[1];
    expect(url).toBe("https://api.cloudflare.com/client/v4/accounts/acct/browser-run/screenshot");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: "Bearer api-token" });
    expect(JSON.parse(init.body)).toEqual({
      url: "https://my-site.artsy.dev",
      viewport: { width: 1280, height: 800, deviceScaleFactor: 0.5 },
      gotoOptions: { waitUntil: "networkidle0", timeout: 20000 },
      screenshotOptions: { type: "jpeg", quality: 80 },
      cookies: [
        {
          name: "CF_Authorization",
          value: "access-jwt",
          domain: "my-site.artsy.dev",
          path: "/",
          secure: true,
          httpOnly: true,
        },
      ],
    });
  });

  it("never gives the browser the service token itself", async () => {
    const fetchFn = captureFetch();

    await captureThumbnail("my-site", cf, fetchFn);

    const [, init] = fetchFn.mock.calls[1];
    expect(init.body).not.toContain("secret");
    expect(init.body).not.toContain("id.access");
    expect(JSON.parse(init.body)).not.toHaveProperty("setExtraHTTPHeaders");
  });

  it("throws without screenshotting when Access does not issue a session", async () => {
    const fetchFn = jest.fn().mockResolvedValue(new Response(null, { status: 302 }));

    await expect(captureThumbnail("my-site", cf, fetchFn)).rejects.toThrow(
      /Access session for "my-site".*302/,
    );
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("returns the image bytes", async () => {
    const fetchFn = captureFetch(imageResponse([9, 8, 7]));

    const bytes = await captureThumbnail("my-site", cf, fetchFn);

    expect(Array.from(bytes)).toEqual([9, 8, 7]);
  });

  it("throws with the status and body on a failed response", async () => {
    const fetchFn = captureFetch(new Response("rate limited", { status: 429 }));

    await expect(captureThumbnail("my-site", cf, fetchFn)).rejects.toThrow(/429.*rate limited/);
  });

  it("throws when a 200 response is not an image", async () => {
    const fetchFn = captureFetch(
      new Response(JSON.stringify({ success: false }), {
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(captureThumbnail("my-site", cf, fetchFn)).rejects.toThrow(/not an image/i);
  });
});

describe("refreshThumbnail", () => {
  const s3Client = {} as S3Client;

  it("captures the site and stores the thumbnail", async () => {
    const fetchFn = captureFetch(imageResponse([1, 2, 3]));

    await refreshThumbnail(
      { s3Client, bucket: "artsy-atelier", thumbnails: cf },
      "my-site",
      fetchFn,
    );

    expect(mockPutThumbnail).toHaveBeenCalledWith(
      s3Client,
      "artsy-atelier",
      "my-site",
      new Uint8Array([1, 2, 3]),
    );
  });

  it("does nothing when thumbnails are not configured", async () => {
    const fetchFn = jest.fn();

    await refreshThumbnail({ s3Client, bucket: "artsy-atelier" }, "my-site", fetchFn);

    expect(fetchFn).not.toHaveBeenCalled();
    expect(mockPutThumbnail).not.toHaveBeenCalled();
  });

  it("does not store anything when the capture fails", async () => {
    const fetchFn = captureFetch(new Response("boom", { status: 500 }));

    await expect(
      refreshThumbnail({ s3Client, bucket: "artsy-atelier", thumbnails: cf }, "my-site", fetchFn),
    ).rejects.toThrow(/500/);
    expect(mockPutThumbnail).not.toHaveBeenCalled();
  });
});
