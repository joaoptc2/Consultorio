import type { FastifyRequest } from 'fastify';

/**
 * Rate limit counted per signed-in user (IP only as a fallback). A clinic's whole team usually
 * sits behind one NAT/IP, so per-IP limits on authenticated routes would throttle everyone at once.
 * `preHandler`: runs after the route's `onRequest` auth guard has set `request.userOrNull`.
 */
export function perUserRateLimit(name: string, max: number, timeWindow: string) {
  return {
    max,
    timeWindow,
    hook: 'preHandler' as const,
    keyGenerator: (r: FastifyRequest) => `${name}|${r.userOrNull?.id ?? r.ip}`,
  };
}
