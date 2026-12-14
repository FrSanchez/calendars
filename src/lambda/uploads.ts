import crypto from 'node:crypto';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { MAX_UPLOAD_BYTES } from '../config.js';
import { ApiError, badRequest } from '../errors.js';
import { log } from '../log.js';
import { errorResponse, jsonResponse, requireApprovedUser } from './auth.js';

const MAX_BODY_BYTES = 16 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png']);

export interface UploadSlotRequest {
  contentType: 'image/jpeg' | 'image/png';
  size?: number;
}

export interface PresignedUploadResult {
  url: string;
  headers: Record<string, string>;
}

export interface UploadsDeps {
  bucketName: () => string;
  createPutUrl: (params: {
    bucket: string;
    key: string;
    contentType: string;
    contentLength?: number;
  }) => Promise<PresignedUploadResult>;
  maxUploadBytes?: number;
}

function parseUploadsBody(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  maxBytes: number,
): Record<string, UploadSlotRequest> {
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
  const out: Record<string, UploadSlotRequest> = {};
  for (const [month, val] of entries) {
    if (!/^(?:[1-9]|1[0-2])$/.test(month)) {
      throw badRequest('Photo months must be integers from 1 to 12.');
    }
    if (typeof val === 'string') {
      if (!ALLOWED_TYPES.has(val)) {
        throw badRequest('Only image/jpeg and image/png uploads are supported.');
      }
      out[month] = { contentType: val as 'image/jpeg' | 'image/png' };
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      const obj = val as Record<string, unknown>;
      const ct = obj.contentType;
      if (typeof ct !== 'string' || !ALLOWED_TYPES.has(ct)) {
        throw badRequest('Only image/jpeg and image/png uploads are supported.');
      }
      let size: number | undefined;
      if (obj.size !== undefined) {
        if (typeof obj.size !== 'number' || !Number.isInteger(obj.size) || obj.size < 1) {
          throw badRequest('Photo size must be a positive integer.');
        }
        if (obj.size > maxBytes) {
          throw new ApiError(413, 'file_too_large', 'Each photo must be 25 MiB or smaller.');
        }
        size = obj.size;
      }
      out[month] = { contentType: ct as 'image/jpeg' | 'image/png', size };
    } else {
      throw badRequest('Each month entry must be a contentType string or { contentType, size }.');
    }
  }
  return out;
}

export function createUploadsHandler(deps: UploadsDeps) {
  const maxBytes = deps.maxUploadBytes ?? MAX_UPLOAD_BYTES;
  return async (event: APIGatewayProxyEventV2WithJWTAuthorizer): Promise<APIGatewayProxyStructuredResultV2> => {
    try {
      const { sub } = requireApprovedUser(event);
      const months = parseUploadsBody(event, maxBytes);
      const monthCount = Object.keys(months).length;
      log.info('uploads.start', { sub, monthCount });
      const bucket = deps.bucketName();
      if (!bucket) throw new Error('BUCKET_NAME is not configured.');

      const jobId = crypto.randomUUID();
      const uploads: Record<string, { key: string; url: string; headers: Record<string, string> }> = {};

      await Promise.all(
        Object.entries(months).map(async ([month, req]) => {
          const ext = req.contentType === 'image/png' ? 'png' : 'jpg';
          const key = `uploads/${sub}/${jobId}/month${month}.${ext}`;
          const put = await deps.createPutUrl({
            bucket,
            key,
            contentType: req.contentType,
            contentLength: req.size,
          });
          uploads[month] = { key, url: put.url, headers: put.headers };
        }),
      );

      log.info('uploads.done', { sub, jobId, monthCount });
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
  createPutUrl: async ({ bucket, key, contentType, contentLength }) => {
    const url = await getSignedUrl(
      getS3(),
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        ContentType: contentType,
        ...(contentLength !== undefined ? { ContentLength: contentLength } : {}),
      }),
      { expiresIn: 300 },
    );
    return { url, headers: { 'Content-Type': contentType } };
  },
});
