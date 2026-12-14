import crypto from 'node:crypto';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { defaultYear } from '../../public/shared/calendarMath.js';
import { MAX_UPLOAD_BYTES } from '../config.js';
import { ApiError, badRequest } from '../errors.js';
import { defaultFormatId, getFormat } from '../formats.js';
import { log } from '../log.js';
import { drawPdf, type PdfPhoto } from '../pdf/drawPdf.js';
import { loadFontFromDisk } from '../pdf/nodeFonts.js';
import type { ImageFit } from '../types.js';
import { parsePlacement, parseSettings } from '../validate.js';
import { errorResponse, jsonResponse, requireApprovedUser } from './auth.js';

const MAX_BODY_BYTES = 32 * 1024;

export interface GeneratePhotoInput {
  key: string;
  fit?: ImageFit;
  panX?: number;
  panY?: number;
}

export interface GenerateDeps {
  bucketName: () => string;
  getObjectBytes: (bucket: string, key: string) => Promise<Uint8Array>;
  putPdfObject: (params: {
    bucket: string;
    key: string;
    body: Uint8Array;
    filename: string;
  }) => Promise<void>;
  getSignedDownloadUrl: (params: { bucket: string; key: string; filename: string }) => Promise<string>;
  loadFont?: (file: string) => Promise<Uint8Array>;
  maxUploadBytes?: number;
}

/** Checks JPEG (FF D8 FF) or PNG (89 50 4E 47 0D 0A 1A 0A) magic bytes without sharp. */
export function isValidImageBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return true;
  }
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return true;
  }
  return false;
}

function isScopedUploadKey(key: string, sub: string): boolean {
  if (!key.startsWith(`uploads/${sub}/`)) return false;
  if (key.includes('..') || key.includes('\\')) return false;
  return /^uploads\/[^/]+\/[^/]+\/month(?:[1-9]|1[0-2])\.(?:jpg|png)$/.test(key);
}

function parseGenerateBody(event: APIGatewayProxyEventV2WithJWTAuthorizer, sub: string) {
  if (!event.body) throw badRequest('Send the calendar settings as JSON.');
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
    throw new ApiError(413, 'payload_too_large', 'Calendar settings are too large.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw badRequest('Calendar settings are not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw badRequest('Settings must be a JSON object.');
  }
  const { photos, ...rest } = parsed as Record<string, unknown>;
  const settings = parseSettings(rest);
  const photoEntries: Record<string, GeneratePhotoInput> = {};

  if (photos !== undefined) {
    if (!photos || typeof photos !== 'object' || Array.isArray(photos)) {
      throw badRequest('photos must be a JSON object keyed by month.');
    }
    for (const [month, value] of Object.entries(photos as Record<string, unknown>)) {
      if (!/^(?:[1-9]|1[0-2])$/.test(month)) {
        throw badRequest('Photo months must be integers from 1 to 12.');
      }
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw badRequest(`Photo entry for month ${month} must be a JSON object.`);
      }
      const { key, ...placementRaw } = value as Record<string, unknown>;
      if (typeof key !== 'string' || !key) {
        throw badRequest(`Photo entry for month ${month} requires an S3 key.`);
      }
      if (!isScopedUploadKey(key, sub)) {
        throw new ApiError(403, 'forbidden', `Photo key for month ${month} does not belong to your account.`);
      }
      const placement = Object.keys(placementRaw).length ? parsePlacement(placementRaw) : {};
      photoEntries[month] = { key, ...placement };
    }
  }

  return { settings, photoEntries };
}

export function createGenerateHandler(deps: GenerateDeps) {
  const maxBytes = deps.maxUploadBytes ?? MAX_UPLOAD_BYTES;
  const loadFont = deps.loadFont ?? loadFontFromDisk;

  return async (event: APIGatewayProxyEventV2WithJWTAuthorizer): Promise<APIGatewayProxyStructuredResultV2> => {
    const startedAt = Date.now();
    try {
      const { sub } = requireApprovedUser(event);
      const { settings, photoEntries } = parseGenerateBody(event, sub);
      const bucket = deps.bucketName();
      if (!bucket) throw new Error('BUCKET_NAME is not configured.');

      const format = getFormat(settings.formatId ?? defaultFormatId())!;
      const year = settings.year ?? defaultYear();
      const name = settings.name ?? `My ${year} calendar`;
      const holidays = settings.holidays ?? [...format.defaultHolidays];
      const margin = settings.margin ?? 'standard';
      const photoCount = Object.keys(photoEntries).length;

      log.info('generate.start', { sub, year, formatId: format.id, margin, photoCount });

      const pdfPhotos: Record<string, PdfPhoto> = {};
      await Promise.all(
        Object.entries(photoEntries).map(async ([month, entry]) => {
          const bytes = await deps.getObjectBytes(bucket, entry.key);
          if (bytes.byteLength === 0) {
            throw badRequest(`Photo for month ${month} is empty.`);
          }
          if (bytes.byteLength > maxBytes) {
            throw new ApiError(413, 'file_too_large', 'Each photo must be 25 MiB or smaller.');
          }
          if (!isValidImageBytes(bytes)) {
            throw badRequest(`Photo for month ${month} is not a valid JPEG or PNG image.`);
          }
          log.debug('generate.photo_fetched', { month, key: entry.key, bytes: bytes.byteLength });
          pdfPhotos[month] = {
            bytes,
            fit: entry.fit ?? 'contain',
            panX: entry.panX ?? 0.5,
            panY: entry.panY ?? 0.5,
          };
        }),
      );

      const pdfBytes = await drawPdf({
        name,
        year,
        holidays,
        margin,
        format,
        photos: pdfPhotos,
        loadFont,
      });

      const safeName = name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'calendar';
      const filename = `${safeName}-${year}.pdf`;
      const pdfKey = `pdfs/${sub}/${crypto.randomUUID()}.pdf`;

      await deps.putPdfObject({
        bucket,
        key: pdfKey,
        body: pdfBytes,
        filename,
      });
      log.debug('generate.pdf_uploaded', { pdfKey, bytes: pdfBytes.byteLength });

      const url = await deps.getSignedDownloadUrl({
        bucket,
        key: pdfKey,
        filename,
      });

      log.info('generate.done', { sub, pdfKey, bytes: pdfBytes.byteLength, durationMs: Date.now() - startedAt });
      return jsonResponse(200, { url, filename });
    } catch (err) {
      return errorResponse(err, 'The PDF could not be generated.');
    }
  };
}

let s3Client: S3Client | undefined;
function getS3() {
  return (s3Client ??= new S3Client({}));
}

export const handler = createGenerateHandler({
  bucketName: () => process.env.BUCKET_NAME ?? '',
  getObjectBytes: async (bucket, key) => {
    const res = await getS3().send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if (!res.Body) throw badRequest('Uploaded photo could not be read.');
    return res.Body.transformToByteArray();
  },
  putPdfObject: async ({ bucket, key, body, filename }) => {
    await getS3().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: 'application/pdf',
        ContentDisposition: `attachment; filename="${filename.replace(/"/g, '')}"`,
      }),
    );
  },
  getSignedDownloadUrl: ({ bucket, key, filename }) =>
    getSignedUrl(
      getS3(),
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentDisposition: `attachment; filename="${filename.replace(/"/g, '')}"`,
      }),
      { expiresIn: 900 },
    ),
});
