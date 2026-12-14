import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { defaultFormatId, loadFormats } from '../formats.js';
import { errorResponse, jsonResponse } from './auth.js';

export async function health(): Promise<APIGatewayProxyStructuredResultV2> {
  return jsonResponse(200, { status: 'ok' });
}

export async function catalog(): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    return jsonResponse(200, {
      formats: [...loadFormats().values()],
      defaultFormatId: defaultFormatId(),
    });
  } catch (err) {
    return errorResponse(err, 'Could not load calendar formats.');
  }
}
