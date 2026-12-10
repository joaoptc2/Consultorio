/**
 * Services that modules expose to each other. Extend via declaration merging in the provider:
 *
 * ```ts
 * declare module '../../core/services/types.js' {
 *   interface ModuleServices { chat: ChatService }
 * }
 * ctx.services.provide('chat', chatService); // in onReady
 * ```
 * Consumers call `ctx.services.get('chat')` (undefined when the module is not installed) and MUST
 * check `ctx.modules.isEnabled(tenantId, 'chat')` before using it for a tenant.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface ModuleServices {}

export type ModuleServiceKey = keyof ModuleServices;
