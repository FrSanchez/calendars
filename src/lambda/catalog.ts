import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { defaultFormatId, loadFormats } from '../formats.js';
import { log } from '../log.js';
import { errorResponse, jsonResponse } from './auth.js';

export async function health(): Promise<APIGatewayProxyStructuredResultV2> {
  log.info('catalog.health');
  return jsonResponse(200, { status: 'ok' });
}

export async function catalog(): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const formats = [...loadFormats().values()];
    log.info('catalog.list', { count: formats.length });
    return jsonResponse(200, {
      formats,
      defaultFormatId: defaultFormatId(),
    });
  } catch (err) {
    return errorResponse(err, 'Could not load calendar formats.');
  }
}
