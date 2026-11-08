import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ErrorTrackerPort } from '../../infrastructure/observability/error-tracking';

interface ProblemBody {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: unknown;
  correlationId?: string;
}

function isClientHttpError(
  e: unknown,
): e is { status?: number; statusCode?: number; expose?: boolean } {
  const x = e as { status?: unknown; statusCode?: unknown; expose?: unknown } | null;
  const code =
    typeof x?.status === 'number' ? x.status : typeof x?.statusCode === 'number' ? x.statusCode : 0;
  return !!x && x.expose === true && code >= 400 && code < 500;
}

/** Uniform RFC7807-style errors. Never leaks stack traces or internals. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly tracker?: ErrorTrackerPort) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const correlationId = String(req.id ?? req.headers['x-request-id'] ?? '');

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let title = 'Internal Server Error';
    let detail: unknown;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      title = exception.message;
      const body = exception.getResponse();
      if (typeof body === 'object' && body !== null && 'message' in body) {
        const {
          message,
          error: _error,
          statusCode: _status,
          ...extra
        } = body as Record<string, unknown>;
        void _error;
        void _status;
        // Structured errors (e.g. { reasons: [...] }) keep their fields; plain ones keep a string/array message.
        detail = Object.keys(extra).length > 0 ? { message, ...extra } : message;
      }
    } else if (isClientHttpError(exception)) {
      // body-parser / http-errors (payload too large, malformed JSON ...): a client mistake, not a server fault
      status = exception.status ?? exception.statusCode ?? 400;
      title = status === 413 ? 'Payload Too Large' : 'Bad Request';
    } else {
      this.logger.error({ err: exception, correlationId }, 'Unhandled exception');
    }

    if (status >= 500)
      this.tracker?.capture(exception, {
        requestId: correlationId || undefined,
        route: req.route?.path ? `${req.baseUrl ?? ''}${String(req.route.path)}` : 'unmatched',
        method: req.method,
        status,
      });

    const problem: ProblemBody = {
      type: 'about:blank',
      title: status >= 500 ? 'Internal Server Error' : title,
      status,
      code: HttpStatus[status] ?? 'ERROR',
      correlationId,
      ...(status < 500 && detail !== undefined ? { detail } : {}),
    };
    res.status(status).json(problem);
  }
}
