export class HttpError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(status: number, message: string, opts?: { code?: string; details?: unknown }) {
    super(message);
    this.status = status;
    this.code = opts?.code;
    this.details = opts?.details;
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new HttpError(400, message, { code: 'BAD_REQUEST', details });

export const unauthorized = (message = 'Not authenticated') =>
  new HttpError(401, message, { code: 'UNAUTHORIZED' });

export const forbidden = (message = 'Forbidden') =>
  new HttpError(403, message, { code: 'FORBIDDEN' });

export const notFound = (message = 'Not found') =>
  new HttpError(404, message, { code: 'NOT_FOUND' });

export const conflict = (message: string, details?: unknown) =>
  new HttpError(409, message, { code: 'CONFLICT', details });
