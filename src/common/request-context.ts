import { AsyncLocalStorage } from 'node:async_hooks';

/** Carries the request id (the same id as the x-request-id response header and every log line) through async work. */
export const requestContext = new AsyncLocalStorage<{ requestId: string }>();
export const currentRequestId = (): string | undefined => requestContext.getStore()?.requestId;

/** Express middleware: runs the rest of the request inside the context. Install after pino-http assigned req.id. */
export function requestContextMiddleware() {
  return (req: { id?: unknown }, _res: unknown, next: () => void): void => {
    const id = req.id ? String(req.id) : undefined;
    if (id) requestContext.run({ requestId: id }, next);
    else next();
  };
}
