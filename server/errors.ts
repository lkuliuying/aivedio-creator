import type { ErrorCode } from '../shared/index.ts';

export class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(status: number, code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function badRequest(message: string): never {
  throw new HttpError(400, 'BAD_REQUEST', message);
}

export function forbidden(message: string): never {
  throw new HttpError(403, 'FORBIDDEN_TRANSITION', message);
}

function missingResource(): HttpError {
  return new HttpError(404, 'NOT_FOUND', '找不到请求的作品、文件或接口');
}

export function notFound(): never {
  throw missingResource();
}

export function invalid(message: string): never {
  throw new HttpError(422, 'CONFIG_INVALID', message);
}

export function isMissing(error: unknown): boolean {
  return (error instanceof HttpError && error.status === 404) ||
    error instanceof Error && 'code' in error &&
    ['ENOENT', 'ENOTDIR', 'EISDIR', 'ELOOP', 'ENAMETOOLONG'].includes(String(error.code));
}

export function asHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  if (isMissing(error)) return missingResource();
  console.error('处理请求时出错', error);
  return new HttpError(500, 'INTERNAL', '服务器内部错误，请稍后重试');
}
