import assert from 'node:assert/strict';
import test from 'node:test';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import { parseGroupsClaim } from '../src/lambda/auth.js';
import { createGenerateHandler } from '../src/lambda/generate.js';
import { createUploadsHandler } from '../src/lambda/uploads.js';

function makeEvent(
  body: unknown,
  claims: Record<string, unknown> = { sub: 'user-123', 'cognito:groups': ['approved'] },
): APIGatewayProxyEventV2WithJWTAuthorizer {
  return {
    version: '2.0',
    routeKey: 'POST /api/test',
    rawPath: '/api/test',
    rawQueryString: '',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    isBase64Encoded: false,
    requestContext: {
      accountId: '000000000000',
      apiId: 'api',
      domainName: 'api.example.com',
      domainPrefix: 'api',
      http: {
        method: 'POST',
        path: '/api/test',
        protocol: 'HTTP/1.1',
        sourceIp: '127.0.0.1',
        userAgent: 'test',
      },
      requestId: 'req-1',
      routeKey: 'POST /api/test',
      stage: '$default',
      time: '',
      timeEpoch: 0,
      authorizer: {
        jwt: {
          claims: claims as Record<string, string | number | boolean | string[]>,
          scopes: ['openid'],
        },
      },
    },
  };
}

function parseRes(res: APIGatewayProxyStructuredResultV2) {
  return {
    status: res.statusCode ?? 0,
    json: res.body ? JSON.parse(res.body) : null,
  };
}

async function makeTinyJpeg() {
  return sharp({
    create: { width: 10, height: 10, channels: 3, background: { r: 200, g: 100, b: 50 } },
  })
    .jpeg()
    .toBuffer();
}

test('parseGroupsClaim handles arrays, JSON strings, and API Gateway bracketed strings', () => {
  assert.deepEqual(parseGroupsClaim(['approved', 'beta']), ['approved', 'beta']);
  assert.deepEqual(parseGroupsClaim('["approved"]'), ['approved']);
  assert.deepEqual(parseGroupsClaim('[approved]'), ['approved']);
  assert.deepEqual(parseGroupsClaim('[other approved]'), ['other', 'approved']);
  assert.deepEqual(parseGroupsClaim('approved'), ['approved']);
  assert.deepEqual(parseGroupsClaim(undefined), []);
});

test('uploads handler enforces authentication and approved group', async () => {
  const handler = createUploadsHandler({
    bucketName: () => 'test-bucket',
    createPutUrl: async ({ key, contentType }) => ({
      url: `https://s3.example.com/${key}`,
      headers: { 'Content-Type': contentType },
    }),
  });

  const unauth = parseRes(await handler(makeEvent({ months: { '1': 'image/jpeg' } }, {})));
  assert.equal(unauth.status, 401);
  assert.equal(unauth.json.error.code, 'unauthorized');

  const unapproved = parseRes(
    await handler(makeEvent({ months: { '1': 'image/jpeg' } }, { sub: 'user-123' })),
  );
  assert.equal(unapproved.status, 403);
  assert.equal(unapproved.json.error.code, 'not_approved');

  const wrongGroup = parseRes(
    await handler(makeEvent({ months: { '1': 'image/jpeg' } }, { sub: 'user-123', 'cognito:groups': '[pending]' })),
  );
  assert.equal(wrongGroup.status, 403);

  const bracketed = parseRes(
    await handler(makeEvent({ months: { '1': 'image/jpeg' } }, { sub: 'user-123', 'cognito:groups': '[approved]' })),
  );
  assert.equal(bracketed.status, 200);
  assert.match(bracketed.json.uploads['1'].key, /^uploads\/user-123\/[^/]+\/month1\.jpg$/);
});

test('uploads handler validates months, content types, and unknown fields', async () => {
  const handler = createUploadsHandler({
    bucketName: () => 'test-bucket',
    createPutUrl: async ({ key, contentType }) => ({
      url: `https://s3.example.com/${key}`,
      headers: { 'Content-Type': contentType },
    }),
  });

  assert.equal(parseRes(await handler(makeEvent({ months: {} }))).status, 400);
  assert.equal(parseRes(await handler(makeEvent({ months: { '13': 'image/jpeg' } }))).status, 400);
  assert.equal(parseRes(await handler(makeEvent({ months: { '1': 'image/gif' } }))).status, 400);
  assert.equal(parseRes(await handler(makeEvent({ months: { '1': 'image/jpeg' }, extra: true }))).status, 400);
  assert.equal(
    parseRes(await handler(makeEvent({ months: { '1': { contentType: 'image/jpeg', size: 30 * 1024 * 1024 } } }))).status,
    413,
  );

  const ok = parseRes(
    await handler(makeEvent({ months: { '1': { contentType: 'image/jpeg', size: 1024 }, '12': 'image/png' } })),
  );
  assert.equal(ok.status, 200);
  assert.match(ok.json.uploads['1'].key, /^uploads\/user-123\/[^/]+\/month1\.jpg$/);
  assert.match(ok.json.uploads['12'].key, /^uploads\/user-123\/[^/]+\/month12\.png$/);
});

test('generate handler enforces key-prefix scoping and validates image content', async () => {
  const tinyJpeg = await makeTinyJpeg();
  const objects = new Map<string, Uint8Array>();
  objects.set('uploads/user-123/job1/month1.jpg', tinyJpeg);
  objects.set('uploads/user-123/job1/month2.jpg', Buffer.from('not an image'));
  objects.set('uploads/other-user/job1/month1.jpg', tinyJpeg);

  const handler = createGenerateHandler({
    bucketName: () => 'test-bucket',
    getObjectBytes: async (_bucket, key) => {
      const data = objects.get(key);
      if (!data) throw new Error('NoSuchKey');
      return data;
    },
    putPdfObject: async ({ key, body }) => {
      objects.set(key, body);
    },
    getSignedDownloadUrl: async ({ key }) => `https://s3.example.com/${key}?signed=1`,
  });

  // Cross-user key must be rejected with 403
  const crossUser = parseRes(
    await handler(
      makeEvent({
        year: 2027,
        photos: { '1': { key: 'uploads/other-user/job1/month1.jpg' } },
      }),
    ),
  );
  assert.equal(crossUser.status, 403);
  assert.equal(crossUser.json.error.code, 'forbidden');

  // Path traversal must be rejected with 403
  const traversal = parseRes(
    await handler(
      makeEvent({
        year: 2027,
        photos: { '1': { key: 'uploads/user-123/../other-user/month1.jpg' } },
      }),
    ),
  );
  assert.equal(traversal.status, 403);

  // Invalid magic bytes must be rejected with 400
  const badMagic = parseRes(
    await handler(
      makeEvent({
        year: 2027,
        photos: { '2': { key: 'uploads/user-123/job1/month2.jpg' } },
      }),
    ),
  );
  assert.equal(badMagic.status, 400);

  // Valid request produces a 26-page PDF in S3 and returns a presigned URL
  const ok = parseRes(
    await handler(
      makeEvent({
        name: 'Family 2027',
        year: 2027,
        formatId: 'modern',
        holidays: ['us-federal'],
        margin: 'standard',
        photos: { '1': { key: 'uploads/user-123/job1/month1.jpg', fit: 'width', panY: 0.25 } },
      }),
    ),
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.json.filename, 'Family-2027-2027.pdf');
  assert.match(ok.json.url, /^https:\/\/s3\.example\.com\/pdfs\/user-123\/[^/]+\.pdf\?signed=1$/);

  const pdfKey = [...objects.keys()].find((k) => k.startsWith('pdfs/user-123/'));
  assert.ok(pdfKey, 'PDF should be written to S3 under pdfs/<sub>/');
  const doc = await PDFDocument.load(objects.get(pdfKey)!);
  assert.equal(doc.getPageCount(), 26);
});
