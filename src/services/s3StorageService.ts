import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const globalForS3 = globalThis as unknown as {
  karishyaS3Client?: S3Client;
  karishyaS3Warned?: boolean;
};

function getS3Config() {
  const endpoint = process.env.S3_ENDPOINT?.trim() || undefined;
  const region = process.env.S3_REGION?.trim() || "auto";
  const bucket = process.env.S3_BUCKET?.trim() || "karishya-leads-storage";
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim() || "";
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim() || "";
  const publicBaseUrl = process.env.S3_PUBLIC_BASE_URL?.trim() || "";

  return {
    endpoint,
    region,
    bucket,
    accessKeyId,
    secretAccessKey,
    publicBaseUrl,
  };
}

export function isS3Configured(): boolean {
  const cfg = getS3Config();
  return Boolean(cfg.bucket && cfg.accessKeyId && cfg.secretAccessKey);
}

function getS3Client(): S3Client | null {
  const cfg = getS3Config();
  if (!cfg.bucket || !cfg.accessKeyId || !cfg.secretAccessKey) {
    if (!globalForS3.karishyaS3Warned) {
      globalForS3.karishyaS3Warned = true;
      console.warn(
        "[S3] S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY / S3_BUCKET not configured. Object storage operations will no-op gracefully."
      );
    }
    return null;
  }

  if (!globalForS3.karishyaS3Client) {
    globalForS3.karishyaS3Client = new S3Client({
      region: cfg.region,
      endpoint: cfg.endpoint,
      forcePathStyle: Boolean(cfg.endpoint),
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
    });
  }

  return globalForS3.karishyaS3Client;
}

export async function getPresignedDownloadUrl(
  key: string,
  expiresInSeconds = 3600
): Promise<string | null> {
  const client = getS3Client();
  if (!client) return null;

  const cfg = getS3Config();
  const cmd = new GetObjectCommand({
    Bucket: cfg.bucket,
    Key: key,
  });
  return getSignedUrl(client, cmd, { expiresIn: expiresInSeconds });
}

export async function uploadBufferToS3(params: {
  key: string;
  body: Buffer | Uint8Array | string;
  contentType: string;
  metadata?: Record<string, string>;
}): Promise<{
  key: string;
  url: string | null;
  skipped: boolean;
}> {
  const client = getS3Client();
  if (!client) {
    return {
      key: params.key,
      url: null,
      skipped: true,
    };
  }

  const cfg = getS3Config();
  const buffer =
    typeof params.body === "string"
      ? Buffer.from(params.body, "utf8")
      : Buffer.from(params.body);

  await client.send(
    new PutObjectCommand({
      Bucket: cfg.bucket,
      Key: params.key,
      Body: buffer,
      ContentType: params.contentType,
      ...(params.metadata ? { Metadata: params.metadata } : {}),
    })
  );

  const publicUrl = cfg.publicBaseUrl
    ? `${cfg.publicBaseUrl.replace(/\/$/, "")}/${params.key.replace(/^\//, "")}`
    : await getPresignedDownloadUrl(params.key, 3600);

  return {
    key: params.key,
    url: publicUrl,
    skipped: false,
  };
}

export async function listS3Objects(prefix: string): Promise<
  Array<{
    key: string;
    size: number;
    lastModified: Date | null;
  }>
> {
  const client = getS3Client();
  if (!client) return [];

  const cfg = getS3Config();
  const results: Array<{ key: string; size: number; lastModified: Date | null }> = [];
  let continuationToken: string | undefined;

  do {
    const res = await client.send(
      new ListObjectsV2Command({
        Bucket: cfg.bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      })
    );
    for (const item of res.Contents ?? []) {
      if (item.Key) {
        results.push({
          key: item.Key,
          size: item.Size ?? 0,
          lastModified: item.LastModified ?? null,
        });
      }
    }
    continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
  } while (continuationToken);

  return results;
}

export async function headS3Object(key: string): Promise<Record<string, string>> {
  const client = getS3Client();
  if (!client) return {};
  const cfg = getS3Config();
  const res = await client.send(
    new HeadObjectCommand({
      Bucket: cfg.bucket,
      Key: key,
    })
  );
  return res.Metadata ?? {};
}

export async function getS3ObjectBuffer(key: string): Promise<Buffer> {
  const client = getS3Client();
  if (!client) {
    throw new Error("S3/R2 storage is not configured.");
  }
  const cfg = getS3Config();
  const res = await client.send(
    new GetObjectCommand({
      Bucket: cfg.bucket,
      Key: key,
    })
  );
  if (!res.Body) {
    throw new Error(`Empty response body for key ${key}`);
  }
  const bytes = await res.Body.transformToByteArray();
  return Buffer.from(bytes);
}

export async function deleteS3Objects(keys: string[]): Promise<number> {
  const client = getS3Client();
  if (!client || keys.length === 0) return 0;
  const cfg = getS3Config();
  await client.send(
    new DeleteObjectsCommand({
      Bucket: cfg.bucket,
      Delete: {
        Objects: keys.map((Key) => ({ Key })),
        Quiet: true,
      },
    })
  );
  return keys.length;
}
