import { HttpException, HttpStatus } from '@nestjs/common';

export type SafeErrorResponse = {
  error: {
    code: string;
    message: string;
    statusCode: number;
    timestamp: string;
    path?: string;
    details?: unknown;
  };
};

const STATUS_CODE_NAMES: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'BAD_REQUEST',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'PAYLOAD_TOO_LARGE',
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: 'UNSUPPORTED_MEDIA_TYPE',
  [HttpStatus.TOO_MANY_REQUESTS]: 'TOO_MANY_REQUESTS',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'INTERNAL_SERVER_ERROR',
  [HttpStatus.BAD_GATEWAY]: 'BAD_GATEWAY',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
};

export function createSafeErrorResponse(
  exception: unknown,
  options: { path?: string; exposeDetails?: boolean } = {},
): SafeErrorResponse {
  const statusCode = getStatusCode(exception);
  const response = exception instanceof HttpException ? exception.getResponse() : null;
  const responseRecord = isRecord(response) ? response : null;
  const rawMessage = responseRecord?.message ?? (typeof response === 'string' ? response : null);
  const message = normalizeMessage(rawMessage, statusCode);
  const code = normalizeCode(responseRecord?.code, statusCode);
  const details = options.exposeDetails ? normalizeDetails(rawMessage) : undefined;

  return {
    error: {
      code,
      message,
      statusCode,
      timestamp: new Date().toISOString(),
      ...(options.path ? { path: options.path } : {}),
      ...(details ? { details } : {}),
    },
  };
}

export function getStatusCode(exception: unknown): number {
  if (exception instanceof HttpException) {
    return exception.getStatus();
  }

  return HttpStatus.INTERNAL_SERVER_ERROR;
}

function normalizeMessage(value: unknown, statusCode: number): string {
  if (Array.isArray(value)) {
    return value.filter((item) => typeof item === 'string').join('; ') || defaultMessage(statusCode);
  }

  if (typeof value === 'string' && value.trim()) {
    return value;
  }

  return defaultMessage(statusCode);
}

function normalizeDetails(value: unknown): unknown {
  if (!Array.isArray(value) || value.length <= 1) {
    return undefined;
  }

  return value.filter((item) => typeof item === 'string');
}

function normalizeCode(value: unknown, statusCode: number): string {
  if (typeof value === 'string' && /^[A-Z0-9_]+$/.test(value)) {
    return value;
  }

  return STATUS_CODE_NAMES[statusCode] ?? 'ERROR';
}

function defaultMessage(statusCode: number): string {
  if (statusCode >= 500) {
    return 'Internal server error';
  }

  return STATUS_CODE_NAMES[statusCode]?.replace(/_/g, ' ').toLowerCase() ?? 'Request failed';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}