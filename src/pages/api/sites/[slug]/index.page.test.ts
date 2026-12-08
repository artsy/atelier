import type { CloudFrontClient } from "@aws-sdk/client-cloudfront";
import type { S3Client } from "@aws-sdk/client-s3";
import request from "supertest";
import { getVerifiedEmail } from "../../../../lib/accessIdentity";
import { invalidateSlug } from "../../../../lib/cloudfront";
import { getCloudFrontClient, getConfig, getS3Client } from "../../../../lib/deps";
import { deletePrefix, deleteThumbnail, headIndex } from "../../../../lib/s3";
import { createTestServer } from "../../../../lib/testApiRouteHandler";
import handler from "./index.page";

jest.mock("../../../../lib/s3");
jest.mock("../../../../lib/cloudfront");
jest.mock("../../../../lib/accessIdentity", () => ({ getVerifiedEmail: jest.fn() }));
jest.mock("../../../../lib/deps", () => ({
  ...jest.requireActual("../../../../lib/deps"),
  getS3Client: jest.fn(),
  getCloudFrontClient: jest.fn(),
  getConfig: jest.fn(),
}));

const mockHeadIndex = headIndex as jest.MockedFunction<typeof headIndex>;
const mockDeletePrefix = deletePrefix as jest.MockedFunction<typeof deletePrefix>;
const mockDeleteThumbnail = deleteThumbnail as jest.MockedFunction<typeof deleteThumbnail>;
const mockInvalidateSlug = invalidateSlug as jest.MockedFunction<typeof invalidateSlug>;
const mockGetVerifiedEmail = getVerifiedEmail as jest.MockedFunction<typeof getVerifiedEmail>;
const mockGetS3Client = getS3Client as jest.MockedFunction<typeof getS3Client>;
const mockGetCloudFrontClient = getCloudFrontClient as jest.MockedFunction<
  typeof getCloudFrontClient
>;
const mockGetConfig = getConfig as jest.MockedFunction<typeof getConfig>;

const s3Client = {} as S3Client;
const cloudFrontClient = {} as CloudFrontClient;
const bucket = "artsy-atelier";
const distributionId = "E123EXAMPLE";
const access = { teamDomain: "artsy.cloudflareaccess.com", aud: "atelier-aud" };

beforeEach(() => {
  mockGetS3Client.mockReturnValue(s3Client);
  mockGetCloudFrontClient.mockReturnValue(cloudFrontClient);
  mockGetConfig.mockReturnValue({
    s3Bucket: bucket,
    cloudfrontDistributionId: distributionId,
    access,
  } as ReturnType<typeof getConfig>);
  mockGetVerifiedEmail.mockResolvedValue("somebody@artsymail.com");
  mockHeadIndex.mockResolvedValue({
    exists: true,
    uploadedBy: "somebody@artsymail.com",
    uploadedAt: "2026-07-20T12:00:00.000Z",
  });
  mockDeletePrefix.mockResolvedValue(2);
  mockDeleteThumbnail.mockResolvedValue(undefined);
  mockInvalidateSlug.mockResolvedValue(undefined);
  jest.spyOn(console, "log").mockImplementation(() => undefined);
  jest.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

function del(path: string, headers: Record<string, string> = { "Sec-Fetch-Site": "same-origin" }) {
  return request(createTestServer(handler)).delete(path).set(headers);
}

describe("DELETE /api/sites/[slug]", () => {
  it("rejects methods other than DELETE", async () => {
    const res = await request(createTestServer(handler)).get("/?slug=price-game");

    expect(res.status).toBe(405);
  });

  it("rejects an invalid slug", async () => {
    const res = await del("/?slug=Not_A_Slug");

    expect(res.status).toBe(400);
    expect(mockDeletePrefix).not.toHaveBeenCalled();
  });

  it("rejects a request that is not same-origin", async () => {
    const res = await del("/?slug=price-game", { "Sec-Fetch-Site": "cross-site" });

    expect(res.status).toBe(403);
    expect(mockDeletePrefix).not.toHaveBeenCalled();
  });

  it("responds 401 when there is no verified signed-in user", async () => {
    mockGetVerifiedEmail.mockResolvedValue(null);

    const res = await del("/?slug=price-game");

    expect(res.status).toBe(401);
    expect(mockDeletePrefix).not.toHaveBeenCalled();
  });

  it("responds 404 when the site does not exist", async () => {
    mockHeadIndex.mockResolvedValue({ exists: false });

    const res = await del("/?slug=price-game");

    expect(res.status).toBe(404);
    expect(mockDeletePrefix).not.toHaveBeenCalled();
  });

  it("responds 403 when someone else uploaded the site", async () => {
    mockHeadIndex.mockResolvedValue({ exists: true, uploadedBy: "else@artsymail.com" });

    const res = await del("/?slug=price-game");

    expect(res.status).toBe(403);
    expect(mockDeletePrefix).not.toHaveBeenCalled();
  });

  it("responds 403 for a site with no recorded uploader", async () => {
    mockHeadIndex.mockResolvedValue({ exists: true });

    const res = await del("/?slug=price-game");

    expect(res.status).toBe(403);
    expect(mockDeletePrefix).not.toHaveBeenCalled();
  });

  it("responds 403 for an anonymous upload", async () => {
    mockHeadIndex.mockResolvedValue({ exists: true, uploadedBy: "anonymous" });

    const res = await del("/?slug=price-game");

    expect(res.status).toBe(403);
  });

  it("verifies identity with the configured Access settings", async () => {
    await del("/?slug=price-game", {
      "Sec-Fetch-Site": "same-origin",
      "Cf-Access-Jwt-Assertion": "signed-token",
    });

    expect(mockGetVerifiedEmail).toHaveBeenCalledWith(
      expect.objectContaining({ "cf-access-jwt-assertion": "signed-token" }),
      access,
    );
  });

  it("deletes the site, its thumbnail and the cached copies for the uploader", async () => {
    const res = await del("/?slug=price-game");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, deletedFiles: 2 });
    expect(mockDeletePrefix).toHaveBeenCalledWith(s3Client, bucket, "price-game");
    expect(mockDeleteThumbnail).toHaveBeenCalledWith(s3Client, bucket, "price-game");
    expect(mockInvalidateSlug).toHaveBeenCalledWith(cloudFrontClient, distributionId, "price-game");
  });

  it("matches the uploader regardless of email case", async () => {
    mockHeadIndex.mockResolvedValue({ exists: true, uploadedBy: "SomeBody@ArtsyMail.com" });

    const res = await del("/?slug=price-game");

    expect(res.status).toBe(200);
  });

  it("still succeeds when the CloudFront invalidation fails", async () => {
    mockInvalidateSlug.mockRejectedValue(new Error("throttled"));

    const res = await del("/?slug=price-game");

    expect(res.status).toBe(200);
  });

  it("still succeeds when removing the thumbnail fails, since the site is already gone", async () => {
    mockDeleteThumbnail.mockRejectedValue(new Error("denied"));

    const res = await del("/?slug=price-game");

    expect(res.status).toBe(200);
    expect(mockInvalidateSlug).toHaveBeenCalled();
  });

  it("logs the deletion with who did it", async () => {
    await del("/?slug=price-game");

    const logged = (console.log as jest.Mock).mock.calls.map(([line]) => JSON.parse(line));
    expect(logged).toContainEqual({
      event: "delete",
      slug: "price-game",
      files: 2,
      deletedBy: "somebody@artsymail.com",
    });
  });

  it("does not remove the thumbnail when deleting the files fails", async () => {
    mockDeletePrefix.mockRejectedValue(new Error("boom"));

    const res = await del("/?slug=price-game");

    expect(res.status).toBe(500);
    expect(mockDeleteThumbnail).not.toHaveBeenCalled();
  });
});
