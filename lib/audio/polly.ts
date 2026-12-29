/**
 * Amazon Polly's request authentication: AWS Signature Version 4.
 * https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html
 *
 * Signed here rather than through the AWS SDK so that Polly calls go out
 * through the same address-checked fetch as every other TTS provider.
 */
import { createHash, createHmac } from 'node:crypto';

const DEFAULT_REGION = 'ap-southeast-1';

export interface PollyCredentials {
  accessKeyId: string;
  secretAccessKey: string;
}

/** The key pair stored as one key: `accessKeyId:secretAccessKey`. */
export function parsePollyKey(key: string): PollyCredentials {
  const colon = key.indexOf(':');
  const accessKeyId = key.slice(0, Math.max(0, colon)).trim();
  const secretAccessKey = key.slice(colon + 1).trim();
  if (colon < 0 || !accessKeyId || !secretAccessKey) {
    throw new Error('Amazon Polly needs its key as "accessKeyId:secretAccessKey".');
  }
  return { accessKeyId, secretAccessKey };
}

/** The region a Polly endpoint names, else Singapore's. */
export function pollyRegion(baseUrl: string): string {
  const { hostname } = new URL(baseUrl);
  return hostname.match(/^polly\.([a-z0-9-]+)\.amazonaws\.com$/)?.[1] ?? DEFAULT_REGION;
}

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const hmac = (key: string | Buffer, value: string) =>
  createHmac('sha256', key).update(value, 'utf8').digest();

/** The headers of a signed JSON POST to Polly. `url` must have no query. */
export function signPollyRequest(input: {
  url: string;
  body: string;
  region: string;
  credentials: PollyCredentials;
  now?: Date;
}): Record<string, string> {
  const { host, pathname } = new URL(input.url);
  const amzDate = (input.now ?? new Date()).toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = amzDate.slice(0, 8);
  const signedHeaders = 'content-type;host;x-amz-date';
  const canonicalRequest = [
    'POST',
    pathname,
    '',
    'content-type:application/json',
    `host:${host}`,
    `x-amz-date:${amzDate}`,
    '',
    signedHeaders,
    sha256(input.body),
  ].join('\n');
  const scope = `${day}/${input.region}/polly/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
  const signingKey = [input.region, 'polly', 'aws4_request'].reduce<Buffer>(
    hmac,
    hmac(`AWS4${input.credentials.secretAccessKey}`, day),
  );
  const signature = hmac(signingKey, stringToSign).toString('hex');
  return {
    'Content-Type': 'application/json',
    'X-Amz-Date': amzDate,
    Authorization:
      `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}
