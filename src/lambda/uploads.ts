import crypto from 'node:crypto';
import { S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { MAX_UPLOAD_BYTES } from '../config.js';
import { ApiError, badRequest } from '../errors.js';
import { errorResponse, jsonResponse, requireApprovedUser } from './auth.js';

const MAX_BODY_BYTES = 16 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png']);

export interface PresignedPostResult {
  url: string;
  fields: Record<string, string>;
}

export interface UploadsDeps {
  bucketName: () => string;
  createPost: (params: {
    bucket: string;
    key: string;
    contentType: string;
    maxBytes: number;
  }) => Promise<PresignedPostResult>;
  maxUploadBytes?: number;
}

function parseUploadsBody(event: APIGatewayProxyEventV2WithJWTAuthorizer): Record<string, 'image/jpeg' | 'image/png'> {
  if (!event.body) throw badRequest('Send a JSON body with a "months" map.');
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
    throw new ApiError(413, 'payload_too_large', 'Upload request body is too large.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw badRequest('Request body is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw badRequest('Request body must be a JSON object.');
  }
  const b = parsed as Record<string, unknown>;
  const unknownKeys = Object.keys(b).filter((k) => k !== 'months');
  if (unknownKeys.length) {
    throw badRequest(`Unknown field(s): ${unknownKeys.join(', ')}. Allowed: months.`);
  }
  if (!b.months || typeof b.months !== 'object' || Array.isArray(b.months)) {
    throw badRequest('months must be a JSON object keyed by month number (1 to 12).');
  }
  const entries = Object.entries(b.months as Record<string, unknown>);
  if (!entries.length) {
    throw badRequest('Request at least one upload slot in months.');
  }
  if (entries.length > 12) {
    throw badRequest('At most 12 upload slots may be requested.');
  }
  const out: Record<string, 'image/jpeg' | 'image/png'> = {};
  for (const [month, contentType] of entries) {
    if (!/^(?:[1-9]|1[0-2])$/.test(month)) {
      throw badRequest('Photo months must be integers from 1 to 12.');
    }
    if (typeof contentType !== 'string' || !ALLOWED_TYPES.has(contentType)) {
      throw badRequest('Only image/jpeg and image/png uploads are supported.');
    }
    out[month] = contentType as 'image/jpeg' | 'image/png';
  }
  return out;
}

export function createUploadsHandler(deps: UploadsDeps) {
  const maxBytes = deps.maxUploadBytes ?? MAX_UPLOAD_BYTES;
  return async (event: APIGatewayProxyEventV2WithJWTAuthorizer): Promise<APIGatewayProxyStructuredResultV2> => {
    try {
      const { sub } = requireApprovedUser(event);
      const months = parseUploadsBody(event);
      const bucket = deps.bucketName();
      if (!bucket) throw new Error('BUCKET_NAME is not configured.');

      const jobId = crypto.randomUUID();
      const uploads: Record<string, { key: string; url: string; fields: Record<string, string> }> = {};

      await Promise.all(
        Object.entries(months).map(async ([month, contentType]) => {
          const ext = contentType === 'image/png' ? 'png' : 'jpg';
          const key = `uploads/${sub}/${jobId}/month${month}.${ext}`;
          const post = await deps.createPost({ bucket, key, contentType, maxBytes });
          uploads[month] = { key, url: post.url, fields: post.fields };
        }),
      );

      return jsonResponse(200, { jobId, uploads });
    } catch (err) {
      return errorResponse(err, 'Could not prepare photo uploads.');
    }
  };
}

let s3Client: S3Client | undefined;
function getS3() {
  return (s3Client ??= new S3Client({}));
}

export const handler = createUploadsHandler({
  bucketName: () => process.env.BUCKET_NAME ?? '',
  createPost: ({ bucket, key, contentType, maxBytes }) =>
    createPresignedPost(getS3(), {
      Bucket: bucket,
      Key: key,
      Conditions: [
        ['content-length-range', 1, maxBytes],
        ['eq', '$Content-Type', contentType],
      ],
      Fields: {
        'Content-Type': contentType,
      },
      Expires: 300,
    }),
});
