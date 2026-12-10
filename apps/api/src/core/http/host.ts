import type { FastifyReply, FastifyRequest } from 'fastify';
import { normalizeHost } from '../tenancy/resolver.js';

/** True when the request Host is PLATFORM_HOST (platform panel host, may have no clinic). */
export function isPlatformHost(request: FastifyRequest): boolean {
  const platformHost = request.server.core.env.PLATFORM_HOST;
  return Boolean(platformHost) && normalizeHost(request.host) === platformHost;
}

/** Whether the request's `If-None-Match` matches the ETag (weak comparison). */
export function etagMatches(request: FastifyRequest, etag: string): boolean {
  const header = request.headers['if-none-match'];
  if (!header) return false;
  const strip = (v: string) => v.trim().replace(/^W\//, '');
  const target = strip(etag);
  return header.split(',').some((v) => strip(v) === target || v.trim() === '*');
}

/**
 * Cache headers for public, versioned resources (icons, logos): immutable for a year when the
 * request carries the current `?v=`, otherwise `maxAgeSeconds` + ETag revalidation.
 */
export function setPublicCache(reply: FastifyReply, opts: { etag: string; version?: string; requestedVersion?: unknown; maxAgeSeconds?: number }): void {
  const immutable = opts.version !== undefined && typeof opts.requestedVersion === 'string' && opts.requestedVersion === opts.version;
  reply.header('etag', opts.etag);
  reply.header('cache-control', immutable ? 'public, max-age=31536000, immutable' : `public, max-age=${opts.maxAgeSeconds ?? 300}`);
  // Public brand images may be embedded by e-mail clients / other origins.
  reply.header('cross-origin-resource-policy', 'cross-origin');
}
