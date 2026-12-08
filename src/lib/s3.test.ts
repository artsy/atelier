import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { mockClient } from "aws-sdk-client-mock";
import {
  deletePrefix,
  deleteThumbnail,
  getObjectStream,
  getThumbnail,
  headIndex,
  listPrefix,
  listSlugs,
  putFile,
  putThumbnail,
} from "./s3";

const s3Mock = mockClient(S3Client);
const client = new S3Client({ region: "us-east-1" });
const bucket = "artsy-atelier";

beforeEach(() => {
  s3Mock.reset();
});

describe("headIndex", () => {
  it("returns exists: false when the index object is missing", async () => {
    s3Mock
      .on(HeadObjectCommand)
      .rejects(Object.assign(new Error("Not Found"), { name: "NotFound" }));

    const result = await headIndex(client, bucket, "marketing-dashboard");
    expect(result).toEqual({ exists: false });
  });

  it("returns the uploader metadata when the index object exists", async () => {
    s3Mock.on(HeadObjectCommand).resolves({
      Metadata: {
        "uploaded-by": "roop@artsymail.com",
        "uploaded-at": "2026-07-16T12:00:00.000Z",
      },
    });

    const result = await headIndex(client, bucket, "marketing-dashboard");
    expect(result).toEqual({
      exists: true,
      uploadedBy: "roop@artsymail.com",
      uploadedAt: "2026-07-16T12:00:00.000Z",
    });
  });

  it("re-throws errors other than NotFound", async () => {
    s3Mock
      .on(HeadObjectCommand)
      .rejects(Object.assign(new Error("Forbidden"), { name: "Forbidden" }));

    await expect(headIndex(client, bucket, "marketing-dashboard")).rejects.toThrow("Forbidden");
  });
});

describe("listPrefix", () => {
  it("returns all keys under the slug prefix", async () => {
    s3Mock.on(ListObjectsV2Command).resolves({
      Contents: [{ Key: "marketing-dashboard/index.html" }, { Key: "marketing-dashboard/app.js" }],
      IsTruncated: false,
    });

    const keys = await listPrefix(client, bucket, "marketing-dashboard");
    expect(keys).toEqual(["marketing-dashboard/index.html", "marketing-dashboard/app.js"]);
  });

  it("skips prefixes that cannot be sites, like the thumbnails folder", async () => {
    s3Mock.on(ListObjectsV2Command).resolves({
      CommonPrefixes: [{ Prefix: "_thumbnails/" }, { Prefix: "price-game/" }],
      IsTruncated: false,
    });

    const slugs = await listSlugs(client, bucket);
    expect(slugs).toEqual(["price-game"]);
  });

  it("follows continuation tokens across pages", async () => {
    s3Mock
      .on(ListObjectsV2Command)
      .resolvesOnce({
        Contents: [{ Key: "big-site/a.html" }],
        IsTruncated: true,
        NextContinuationToken: "token-1",
      })
      .resolvesOnce({
        Contents: [{ Key: "big-site/b.html" }],
        IsTruncated: false,
      });

    const keys = await listPrefix(client, bucket, "big-site");
    expect(keys).toEqual(["big-site/a.html", "big-site/b.html"]);
  });

  it("returns an empty array when the slug has no objects", async () => {
    s3Mock.on(ListObjectsV2Command).resolves({ Contents: [], IsTruncated: false });

    const keys = await listPrefix(client, bucket, "empty-slug");
    expect(keys).toEqual([]);
  });
});

describe("listSlugs", () => {
  it("returns top-level slugs from CommonPrefixes", async () => {
    s3Mock.on(ListObjectsV2Command).resolves({
      CommonPrefixes: [{ Prefix: "price-game/" }, { Prefix: "hammer-price/" }],
      IsTruncated: false,
    });

    const slugs = await listSlugs(client, bucket);
    expect(slugs).toEqual(["price-game", "hammer-price"]);
  });

  it("follows continuation tokens across pages", async () => {
    s3Mock
      .on(ListObjectsV2Command)
      .resolvesOnce({
        CommonPrefixes: [{ Prefix: "price-game/" }],
        IsTruncated: true,
        NextContinuationToken: "token-1",
      })
      .resolvesOnce({
        CommonPrefixes: [{ Prefix: "hammer-price/" }],
        IsTruncated: false,
      });

    const slugs = await listSlugs(client, bucket);
    expect(slugs).toEqual(["price-game", "hammer-price"]);
  });

  it("returns an empty array when the bucket has no slugs", async () => {
    s3Mock.on(ListObjectsV2Command).resolves({ CommonPrefixes: [], IsTruncated: false });

    const slugs = await listSlugs(client, bucket);
    expect(slugs).toEqual([]);
  });
});

describe("deletePrefix", () => {
  it("deletes every key found under the prefix in a single batch", async () => {
    s3Mock.on(ListObjectsV2Command).resolves({
      Contents: [{ Key: "old-site/index.html" }, { Key: "old-site/app.js" }],
      IsTruncated: false,
    });
    s3Mock
      .on(DeleteObjectsCommand)
      .callsFake((input) => ({ Deleted: input.Delete?.Objects ?? [] }));

    const deletedCount = await deletePrefix(client, bucket, "old-site");

    expect(deletedCount).toBe(2);
    const deleteCalls = s3Mock.commandCalls(DeleteObjectsCommand);
    expect(deleteCalls).toHaveLength(1);
    expect(deleteCalls[0]?.args[0]?.input.Delete?.Objects).toEqual([
      { Key: "old-site/index.html" },
      { Key: "old-site/app.js" },
    ]);
  });

  it("batches deletes in groups of 1000 keys", async () => {
    const keys = Array.from({ length: 1500 }, (_, i) => ({
      Key: `big-site/file-${i}.html`,
    }));
    s3Mock.on(ListObjectsV2Command).resolves({ Contents: keys, IsTruncated: false });
    s3Mock
      .on(DeleteObjectsCommand)
      .callsFake((input) => ({ Deleted: input.Delete?.Objects ?? [] }));

    const deletedCount = await deletePrefix(client, bucket, "big-site");

    expect(deletedCount).toBe(1500);
    const deleteCalls = s3Mock.commandCalls(DeleteObjectsCommand);
    expect(deleteCalls).toHaveLength(2);
    expect(deleteCalls[0]?.args[0]?.input.Delete?.Objects).toHaveLength(1000);
    expect(deleteCalls[1]?.args[0]?.input.Delete?.Objects).toHaveLength(500);
  });

  it("does nothing when the slug has no objects", async () => {
    s3Mock.on(ListObjectsV2Command).resolves({ Contents: [], IsTruncated: false });

    const deletedCount = await deletePrefix(client, bucket, "empty-slug");

    expect(deletedCount).toBe(0);
    expect(s3Mock.commandCalls(DeleteObjectsCommand)).toHaveLength(0);
  });

  it("throws and names the keys when S3 partially fails a delete", async () => {
    s3Mock.on(ListObjectsV2Command).resolves({
      Contents: [{ Key: "old-site/index.html" }, { Key: "old-site/app.js" }],
      IsTruncated: false,
    });
    s3Mock.on(DeleteObjectsCommand).resolves({
      Deleted: [{ Key: "old-site/index.html" }],
      Errors: [{ Key: "old-site/app.js", Code: "AccessDenied", Message: "Access Denied" }],
    });

    await expect(deletePrefix(client, bucket, "old-site")).rejects.toThrow(/old-site\/app\.js/);
  });
});

describe("putFile", () => {
  it("uploads the file with uploader metadata and no-cache headers", async () => {
    s3Mock.on(PutObjectCommand).resolves({});

    await putFile(
      client,
      bucket,
      "marketing-dashboard",
      "index.html",
      "<html></html>",
      "text/html",
      "roop@artsymail.com",
    );

    const calls = s3Mock.commandCalls(PutObjectCommand);
    expect(calls).toHaveLength(1);
    const input = calls[0]?.args[0]?.input;
    expect(input?.Bucket).toBe(bucket);
    expect(input?.Key).toBe("marketing-dashboard/index.html");
    expect(input?.Body).toBe("<html></html>");
    expect(input?.ContentType).toBe("text/html");
    expect(input?.CacheControl).toBe("no-cache");
    expect(input?.Metadata?.["uploaded-by"]).toBe("roop@artsymail.com");
    expect(input?.Metadata?.["uploaded-at"]).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
    );
  });
});

describe("putThumbnail", () => {
  it("stores the image under the reserved thumbnails prefix", async () => {
    s3Mock.on(PutObjectCommand).resolves({});

    await putThumbnail(client, bucket, "price-game", new Uint8Array([1, 2, 3]));

    const input = s3Mock.commandCalls(PutObjectCommand)[0]?.args[0].input;
    expect(input).toMatchObject({
      Bucket: bucket,
      Key: "_thumbnails/price-game.jpg",
      ContentType: "image/jpeg",
    });
    expect(input?.Body).toEqual(new Uint8Array([1, 2, 3]));
  });
});

describe("deleteThumbnail", () => {
  it("removes the site's thumbnail from the reserved thumbnails prefix", async () => {
    s3Mock.on(DeleteObjectCommand).resolves({});

    await deleteThumbnail(client, bucket, "price-game");

    const input = s3Mock.commandCalls(DeleteObjectCommand)[0]?.args[0].input;
    expect(input).toEqual({ Bucket: bucket, Key: "_thumbnails/price-game.jpg" });
  });
});

describe("getObjectStream", () => {
  it("returns the object body as a readable stream", async () => {
    s3Mock.on(GetObjectCommand, { Bucket: bucket, Key: "price-game/index.html" }).resolves({
      Body: Readable.from([Buffer.from("<html></html>")]) as never,
    });

    const stream = await getObjectStream(client, bucket, "price-game/index.html");

    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }
    expect(Buffer.concat(chunks).toString()).toBe("<html></html>");
  });

  it("passes the abort signal to the S3 request", async () => {
    s3Mock.on(GetObjectCommand).resolves({ Body: Readable.from([]) as never });
    const controller = new AbortController();

    await getObjectStream(client, bucket, "price-game/index.html", controller.signal);

    const firstCall = s3Mock.commandCalls(GetObjectCommand)[0];
    const callArgs = firstCall?.args as unknown[];
    expect(callArgs[1]).toEqual({ abortSignal: controller.signal });
  });

  it("throws when the object has no body", async () => {
    s3Mock.on(GetObjectCommand).resolves({});

    await expect(getObjectStream(client, bucket, "price-game/index.html")).rejects.toThrow(
      "price-game/index.html",
    );
  });
});

describe("getThumbnail", () => {
  it("returns the stored image bytes", async () => {
    s3Mock.on(GetObjectCommand, { Bucket: bucket, Key: "_thumbnails/price-game.jpg" }).resolves({
      Body: { transformToByteArray: async () => new Uint8Array([1, 2, 3]) } as never,
    });

    const bytes = await getThumbnail(client, bucket, "price-game");
    expect(bytes && Array.from(bytes)).toEqual([1, 2, 3]);
  });

  it("returns undefined when there is no thumbnail", async () => {
    s3Mock
      .on(GetObjectCommand)
      .rejects(
        Object.assign(new Error("The specified key does not exist."), { name: "NoSuchKey" }),
      );

    expect(await getThumbnail(client, bucket, "price-game")).toBeUndefined();
  });

  it("rethrows unexpected errors", async () => {
    s3Mock.on(GetObjectCommand).rejects(new Error("Forbidden"));

    await expect(getThumbnail(client, bucket, "price-game")).rejects.toThrow("Forbidden");
  });
});
