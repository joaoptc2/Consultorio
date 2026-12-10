import type { CoreErrorCode } from '@jornada/shared';

/**
 * Application error rendered as `{"error":{"code","message","details"}}` with the given status.
 * `message` is user-facing pt-BR text. Modules may use their own codes (SNAKE_UPPER).
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: unknown;

  constructor(statusCode: number, code: CoreErrorCode | (string & {}), message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }

  toJSON(): { error: { code: string; message: string; details?: unknown } } {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details !== undefined ? { details: this.details } : {}),
      },
    };
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

/** Shorthands for the common errors (messages in pt-BR; pass a custom one when useful). */
export const Errors = {
  validation: (message = 'Dados inválidos.', details?: unknown) => new AppError(400, 'VALIDATION_ERROR', message, details),
  badRequest: (message = 'Requisição inválida.', details?: unknown) => new AppError(400, 'BAD_REQUEST', message, details),
  unauthenticated: (message = 'Faça login para continuar.') => new AppError(401, 'UNAUTHENTICATED', message),
  forbidden: (message = 'Você não tem permissão para esta ação.') => new AppError(403, 'FORBIDDEN', message),
  notFound: (message = 'Não encontrado.') => new AppError(404, 'NOT_FOUND', message),
  conflict: (message = 'Conflito com o estado atual.', details?: unknown) => new AppError(409, 'CONFLICT', message, details),
  moduleDisabled: () => new AppError(403, 'MODULE_DISABLED', 'Este recurso não está disponível para esta clínica.'),
  tenantNotFound: () => new AppError(404, 'TENANT_NOT_FOUND', 'Clínica não encontrada para este endereço.'),
  tenantSuspended: () => new AppError(403, 'TENANT_SUSPENDED', 'Esta clínica está temporariamente indisponível.'),
  rateLimited: (message = 'Muitas tentativas. Aguarde um momento e tente novamente.') =>
    new AppError(429, 'RATE_LIMITED', message),
} as const;

/** Generic code for an HTTP status (used for framework errors without a code of ours). */
export function codeForStatus(status: number): { code: string; message: string } {
  switch (status) {
    case 400:
      return { code: 'BAD_REQUEST', message: 'Requisição inválida.' };
    case 401:
      return { code: 'UNAUTHENTICATED', message: 'Faça login para continuar.' };
    case 403:
      return { code: 'FORBIDDEN', message: 'Você não tem permissão para esta ação.' };
    case 404:
      return { code: 'NOT_FOUND', message: 'Não encontrado.' };
    case 405:
      return { code: 'METHOD_NOT_ALLOWED', message: 'Método não permitido.' };
    case 406:
      return { code: 'NOT_ACCEPTABLE', message: 'Formato não suportado.' };
    case 409:
      return { code: 'CONFLICT', message: 'Conflito com o estado atual.' };
    case 413:
      return { code: 'PAYLOAD_TOO_LARGE', message: 'Arquivo ou conteúdo grande demais.' };
    case 415:
      return { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Tipo de conteúdo não suportado.' };
    case 429:
      return { code: 'RATE_LIMITED', message: 'Muitas tentativas. Aguarde um momento e tente novamente.' };
    case 503:
      return { code: 'SERVICE_UNAVAILABLE', message: 'Serviço temporariamente indisponível.' };
    default:
      return status >= 500
        ? { code: 'INTERNAL_ERROR', message: 'Erro interno. Tente novamente em instantes.' }
        : { code: 'BAD_REQUEST', message: 'Requisição inválida.' };
  }
}
