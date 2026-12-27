import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import pino from 'pino';
export const log = pino({ level: process.env.NODE_ENV === 'test' ? 'silent' : 'info' });
export function trace(req, res, next) {
  const start = performance.now();
  req.id = randomUUID();
  res.set({ 'X-Request-Id': req.id, 'Cache-Control': 'no-store' });
  res.on('finish', () =>
    log.info({
      requestId: req.id,
      method: req.method,
      route: req.route?.path,
      status: res.statusCode,
      ms: Math.round(performance.now() - start),
    }),
  );
  next();
}
export function errors(err, req, res, next) {
  if (res.headersSent) return next(err);
  let status = 500,
    code = 'INTERNAL_ERROR',
    fields;
  if (err instanceof ZodError) {
    status = 422;
    code = 'VALIDATION_ERROR';
    fields = err.issues.map((i) => i.path.join('.'));
  } else if (err.publicCode) {
    status = err.status;
    code = err.publicCode;
  } else if (err.code === '23505') {
    status = 409;
    code = err.constraint === 'accounts_user_code_unique' ? 'USER_CODE_TAKEN' : 'ALREADY_EXISTS';
  } else if (['23503', '23514', '22P05', '22008', '22P02'].includes(err.code)) {
    status = 422;
    code = 'INVALID_DATA';
  } else if ([400, 413, 415].includes(err.status)) {
    status = err.status;
    code = status === 413 ? 'BODY_TOO_LARGE' : 'INVALID_BODY';
  } else if (
    ['ECONNREFUSED', 'ECONNRESET', '57014', '57P01', '53300', '40P01', '40001', 'ENOTFOUND'].includes(
      err.code,
    ) ||
    err.message?.includes('timeout exceeded')
  ) {
    status = 503;
    code = 'SERVICE_BUSY';
  }
  if (status >= 500)
    log.error({
      requestId: req.id,
      code: err.code,
      type: err.name,
      frame: err.stack?.split('\n').find((l) => l.trim().startsWith('at ')),
    });
  res.status(status).json({ error: { code, fields }, requestId: req.id });
}
