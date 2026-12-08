import type { NextApiRequest, NextApiResponse } from "next";
import { getVerifiedEmail } from "../../../../lib/accessIdentity";
import { invalidateSlug } from "../../../../lib/cloudfront";
import { getCloudFrontClient, getConfig, getS3Client } from "../../../../lib/deps";
import { deletePrefix, deleteThumbnail, headIndex } from "../../../../lib/s3";
import { isSameOriginRequest } from "../../../../lib/sameOrigin";
import { validateSlug } from "../../../../lib/slug";
import { withErrorHandler } from "../../../../middleware/withErrorHandler";

// Only the verified email of the last uploader may delete a site. Sites with
// no recorded uploader, or uploaded anonymously, can't be deleted here.
function isUploader(uploadedBy: string | undefined, email: string): boolean {
  return uploadedBy !== undefined && uploadedBy.toLowerCase() === email;
}

export default withErrorHandler(async (req: NextApiRequest, res: NextApiResponse) => {
  if (req.method !== "DELETE") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const slug = typeof req.query.slug === "string" ? req.query.slug : "";
  const validation = validateSlug(slug);
  if (!validation.valid) {
    res.status(400).json({ error: validation.error });
    return;
  }

  if (!isSameOriginRequest(req.headers)) {
    res.status(403).json({ error: "Cross-origin requests are not allowed" });
    return;
  }

  const { s3Bucket: bucket, cloudfrontDistributionId: distributionId, access } = getConfig();

  const email = await getVerifiedEmail(req.headers, access);
  if (!email) {
    res.status(401).json({ error: "Sign-in could not be verified" });
    return;
  }

  const s3Client = getS3Client();
  const existing = await headIndex(s3Client, bucket, slug);
  if (!existing.exists) {
    res.status(404).json({ error: `No site "${slug}"` });
    return;
  }
  if (!isUploader(existing.uploadedBy, email)) {
    res.status(403).json({ error: "Only the uploader can delete this site" });
    return;
  }

  const deletedFiles = await deletePrefix(s3Client, bucket, slug);

  try {
    await deleteThumbnail(s3Client, bucket, slug);
  } catch (err) {
    console.error(`Thumbnail removal failed for slug "${slug}":`, err);
  }

  try {
    await invalidateSlug(getCloudFrontClient(), distributionId, slug);
  } catch (err) {
    console.error(`CloudFront invalidation failed for slug "${slug}":`, err);
  }

  console.log(JSON.stringify({ event: "delete", slug, files: deletedFiles, deletedBy: email }));
  res.status(200).json({ ok: true, deletedFiles });
});
