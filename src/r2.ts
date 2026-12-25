import type { R2Bucket } from "@cloudflare/workers-types";
import type { IS3Util } from "../upstream/lambda/utils/s3";

type PutArgs = Parameters<IS3Util["putObject"]>[0];

/** Upstream's S3 buckets as prefixes of one R2 bucket. */
export class R2Storage implements IS3Util {
  constructor(private readonly r2: R2Bucket) {}

  public async listObjects(args: { bucket: string; prefix: string }): Promise<string[]> {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.r2.list({ prefix: `${args.bucket}/${args.prefix}`, cursor });
      keys.push(...page.objects.map(({ key }) => key.slice(args.bucket.length + 1)));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return keys;
  }

  public async getObject(args: { bucket: string; key: string }): Promise<Buffer | undefined> {
    const object = await this.r2.get(`${args.bucket}/${args.key}`);
    return object ? Buffer.from(await object.arrayBuffer()) : undefined;
  }

  public async putObject({ bucket, key, body, opts }: PutArgs): Promise<void> {
    if (typeof body !== "string" && !(body instanceof Uint8Array)) {
      throw new Error("s3.putObject with a stream is not supported");
    }
    await this.r2.put(`${bucket}/${key}`, body, { httpMetadata: { contentType: opts?.contentType } });
  }

  public async deleteObject(args: { bucket: string; key: string }): Promise<void> {
    await this.r2.delete(`${args.bucket}/${args.key}`);
  }

  public async getPresignedUploadUrl(): Promise<string> {
    throw new Error("s3.getPresignedUploadUrl is not supported");
  }

  public async getPresignedDownloadUrl(): Promise<string> {
    throw new Error("s3.getPresignedDownloadUrl is not supported");
  }
}
