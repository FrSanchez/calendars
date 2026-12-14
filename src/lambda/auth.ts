import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { ApiError } from '../errors.js';

export const APPROVED_GROUP = 'approved';

/**
 * Parses the `cognito:groups` claim from an API Gateway v2 JWT authorizer event.
 * API Gateway HTTP APIs may pass array claims as an actual string[], a JSON array string,
 * or a bracketed space/comma-separated string like "[approved]" or "[approved other]".
 */
export function parseGroupsClaim(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === 'string');
  if (typeof raw !== 'string') return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === 'string');
    } catch {
      // Fall through to bracketed token splitting (e.g. "[approved]" or "[a b]")
    }
    return trimmed
      .slice(1, -1)
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return trimmed
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Verifies the caller has a Cognito `sub` and belongs to the `approved` group.
 * Throws 401 if unauthenticated or 403 if not yet approved.
 */
export function requireApprovedUser(event: APIGatewayProxyEventV2WithJWTAuthorizer): { sub: string } {
  const claims = event.requestContext?.authorizer?.jwt?.claims as Record<string, unknown> | undefined;
  const sub = typeof claims?.sub === 'string' && claims.sub.trim() ? claims.sub.trim() : undefined;
  if (!sub) {
    throw new ApiError(401, 'unauthorized', 'Please sign in to continue.');
  }
  const groups = parseGroupsClaim(claims?.['cognito:groups']);
  if (!groups.includes(APPROVED_GROUP)) {
    throw new ApiError(403, 'not_approved', 'Your account is waiting for approval.');
  }
  return { sub };
}

export function jsonResponse(statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    },
    body: JSON.stringify(body),
  };
}

export function errorResponse(err: unknown, fallbackMessage = 'Request failed.'): APIGatewayProxyStructuredResultV2 {
  if (err instanceof ApiError) {
    return jsonResponse(err.status, { error: { code: err.code, message: err.message } });
  }
  console.error(err);
  return jsonResponse(500, { error: { code: 'internal', message: fallbackMessage } });
}
