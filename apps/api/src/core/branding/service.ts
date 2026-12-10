import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import { and, eq, inArray } from 'drizzle-orm';
import {
  ALLOWED_BRANDING_MIME,
  type BrandingUploadKind,
  ICON_SOURCE_MIN_SIZE,
  type TenantAssetDto,
  type TenantAssetKind,
  type ThemeConfig,
  defaultTheme,
} from '@jornada/shared';
import type { Db } from '../db/client.js';
import { type FileRow, files, tenantAssets } from '../db/schema.js';
import type { FilesService } from '../files/service.js';
import { AppError, Errors } from '../http/errors.js';
import { loadTenantTheme } from '../tenancy/theme.js';
import { ICON_KINDS, type IconKind, generateIconSet, iconInitials, inspectBrandingImage, renderDefaultIcon } from './icons.js';

/** Neutral theme used on PLATFORM_HOST (no clinic): default look, neutral label. */
export const PLATFORM_THEME: ThemeConfig = {
  ...defaultTheme,
  brand: { ...defaultTheme.brand, name: 'Plataforma', shortName: 'Plataforma', wordmark: { ...defaultTheme.brand.wordmark, text: 'PLATAFORMA' } },
  pwa: { ...defaultTheme.pwa, appName: 'Plataforma', shortName: 'Plataforma' },
};

/** Version string for cache-busting generated icons (changes with initials/colors). */
export function themeIconVersion(theme: ThemeConfig): string {
  return createHash('sha256')
    .update(`${iconInitials(theme)}|${theme.colors.primary}|${theme.colors.primaryFg}|${theme.pwa.backgroundColor}`)
    .digest('hex')
    .slice(0, 10);
}

/** Short version derived from a file id (asset URLs `?v=`). */
export function fileVersion(fileId: string): string {
  return fileId.replace(/-/g, '').slice(0, 12);
}

export interface ServedImage {
  body: Buffer | Readable;
  mime: string;
  size: number;
  etag: string;
  /** Version used in `?v=` URLs (immutable caching when it matches the request). */
  version: string;
}

interface CacheEntry {
  buf: Buffer;
  etag: string;
}

const ICON_CACHE_MAX = 600;

/**
 * Tenant brand assets (`tenant_assets` → `files`): logo uploads, app icon upload + generated sizes,
 * and default initials icons (generated with sharp, cached in memory by tenant + theme version).
 */
export class BrandingService {
  private readonly iconCache = new Map<string, CacheEntry>();

  constructor(
    private readonly db: Db,
    private readonly files: FilesService,
    private readonly options: { maxBytes: number },
  ) {}

  /** Asset rows of a tenant joined with their files. */
  async assetFiles(tenantId: string, kinds?: readonly TenantAssetKind[]): Promise<Map<TenantAssetKind, { file: FileRow; updatedAt: Date }>> {
    const rows = await this.db
      .select({ kind: tenantAssets.kind, updatedAt: tenantAssets.updatedAt, file: files })
      .from(tenantAssets)
      .innerJoin(files, and(eq(files.id, tenantAssets.fileId), eq(files.tenantId, tenantAssets.tenantId)))
      .where(and(eq(tenantAssets.tenantId, tenantId), ...(kinds ? [inArray(tenantAssets.kind, [...kinds])] : [])));
    const out = new Map<TenantAssetKind, { file: FileRow; updatedAt: Date }>();
    for (const r of rows) out.set(r.kind as TenantAssetKind, { file: r.file, updatedAt: r.updatedAt });
    return out;
  }

  /** Platform admin view of the assets (preview URLs under `/api/platform`). */
  async listAssetDtos(tenantId: string): Promise<TenantAssetDto[]> {
    const map = await this.assetFiles(tenantId);
    const order: TenantAssetKind[] = ['logo', 'logo_dark', 'icon_source', ...ICON_KINDS];
    return order
      .filter((k) => map.has(k))
      .map((kind) => {
        const { file, updatedAt } = map.get(kind)!;
        return {
          kind,
          url: `/api/platform/tenants/${tenantId}/assets/${kind}?v=${fileVersion(file.id)}`,
          mime: file.mime,
          size: file.size,
          updatedAt: updatedAt.toISOString(),
        };
      });
  }

  /**
   * Stores a logo / dark logo / app icon (PNG, JPG, WebP or safe SVG). For `icon_source` (min
   * 512×512 for raster images) every PWA icon size is generated. Replaced files are deleted.
   */
  async upload(tenantId: string, kind: BrandingUploadKind, data: Buffer, originalName: string): Promise<void> {
    if (data.length === 0) throw Errors.validation('Arquivo vazio.');
    if (data.length > this.options.maxBytes) throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Arquivo grande demais.');
    const info = await inspectBrandingImage(data);
    if (!(ALLOWED_BRANDING_MIME as readonly string[]).includes(info.mime)) {
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Formato não suportado. Envie PNG, JPG, WebP ou SVG.');
    }
    if (kind === 'icon_source' && info.mime !== 'image/svg+xml' && Math.min(info.width, info.height) < ICON_SOURCE_MIN_SIZE) {
      throw new AppError(
        400,
        'INVALID_IMAGE',
        `O ícone precisa ter pelo menos ${ICON_SOURCE_MIN_SIZE}×${ICON_SOURCE_MIN_SIZE} px (recomendado 1024×1024). A imagem enviada tem ${info.width}×${info.height} px.`,
      );
    }

    const generated: Partial<Record<IconKind, Buffer>> =
      kind === 'icon_source' ? await generateIconSet(data, info, (await loadTenantTheme(this.db, tenantId)).pwa.backgroundColor) : {};

    const newFiles: { kind: TenantAssetKind; file: FileRow }[] = [];
    try {
      const source = await this.files.save({
        tenantId,
        uploadedBy: null,
        purpose: `branding.${kind}`,
        originalName,
        data,
        allowedMimes: ALLOWED_BRANDING_MIME,
        maxBytes: this.options.maxBytes,
        detectMime: () => info.mime,
      });
      newFiles.push({ kind, file: source });
      for (const iconKind of ICON_KINDS) {
        const buf = generated[iconKind];
        if (!buf) continue;
        const file = await this.files.save({
          tenantId,
          uploadedBy: null,
          purpose: `branding.${iconKind}`,
          originalName: `${iconKind}.png`,
          data: buf,
          allowedMimes: ['image/png'],
        });
        newFiles.push({ kind: iconKind, file });
      }
    } catch (err) {
      for (const f of newFiles) await this.files.delete(tenantId, f.file.id).catch(() => {});
      throw err;
    }

    const previous = await this.assetFiles(tenantId, newFiles.map((f) => f.kind));
    await this.db.transaction(async (tx) => {
      for (const { kind: k, file } of newFiles) {
        await tx
          .insert(tenantAssets)
          .values({ tenantId, kind: k, fileId: file.id })
          .onConflictDoUpdate({ target: [tenantAssets.tenantId, tenantAssets.kind], set: { fileId: file.id, updatedAt: new Date() } });
      }
    });
    for (const [, old] of previous) await this.files.delete(tenantId, old.file.id).catch(() => {});
    this.invalidate(tenantId);
  }

  /**
   * Regenerates the PWA icons from the stored `icon_source` (e.g. after `pwa.backgroundColor`
   * changed, which colors the maskable and apple-touch icons). No-op without an uploaded icon.
   */
  async regenerateIcons(tenantId: string): Promise<boolean> {
    const source = await this.openAsset(tenantId, 'icon_source');
    if (!source) return false;
    const chunks: Buffer[] = [];
    if (Buffer.isBuffer(source.body)) chunks.push(source.body);
    else for await (const chunk of source.body) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
    const data = Buffer.concat(chunks);
    const info = await inspectBrandingImage(data);
    const theme = await loadTenantTheme(this.db, tenantId);
    const generated = await generateIconSet(data, info, theme.pwa.backgroundColor);
    const previous = await this.assetFiles(tenantId, ICON_KINDS);
    const created: { kind: IconKind; file: FileRow }[] = [];
    try {
      for (const iconKind of ICON_KINDS) {
        const file = await this.files.save({
          tenantId,
          uploadedBy: null,
          purpose: `branding.${iconKind}`,
          originalName: `${iconKind}.png`,
          data: generated[iconKind],
          allowedMimes: ['image/png'],
        });
        created.push({ kind: iconKind, file });
      }
    } catch (err) {
      for (const f of created) await this.files.delete(tenantId, f.file.id).catch(() => {});
      throw err;
    }
    await this.db.transaction(async (tx) => {
      for (const { kind, file } of created) {
        await tx
          .insert(tenantAssets)
          .values({ tenantId, kind, fileId: file.id })
          .onConflictDoUpdate({ target: [tenantAssets.tenantId, tenantAssets.kind], set: { fileId: file.id, updatedAt: new Date() } });
      }
    });
    for (const [, old] of previous) await this.files.delete(tenantId, old.file.id).catch(() => {});
    this.invalidate(tenantId);
    return true;
  }

  /** Removes an uploaded asset (removing `icon_source` also removes the generated icons). */
  async remove(tenantId: string, kind: BrandingUploadKind): Promise<boolean> {
    const kinds: TenantAssetKind[] = kind === 'icon_source' ? ['icon_source', ...ICON_KINDS] : [kind];
    const existing = await this.assetFiles(tenantId, kinds);
    if (existing.size === 0) return false;
    await this.db.delete(tenantAssets).where(and(eq(tenantAssets.tenantId, tenantId), inArray(tenantAssets.kind, kinds)));
    for (const [, a] of existing) await this.files.delete(tenantId, a.file.id).catch(() => {});
    this.invalidate(tenantId);
    return true;
  }

  /** Stored asset bytes (null when not uploaded). */
  async openAsset(tenantId: string, kind: TenantAssetKind): Promise<ServedImage | null> {
    const map = await this.assetFiles(tenantId, [kind]);
    const asset = map.get(kind);
    if (!asset) return null;
    const { file, stream } = await this.files.open(tenantId, asset.file.id);
    return {
      body: stream,
      mime: file.mime,
      size: file.size,
      etag: `"${(file.sha256 ?? file.id).slice(0, 32)}"`,
      version: fileVersion(file.id),
    };
  }

  /**
   * PWA icon of a tenant: the generated file from the uploaded icon when present, otherwise the
   * default initials icon (theme primary color), cached in memory. `tenantId = null` → platform.
   */
  async icon(tenantId: string | null, kind: IconKind): Promise<ServedImage> {
    if (tenantId) {
      const stored = await this.openAsset(tenantId, kind).catch(() => null);
      if (stored) {
        // Generated icons share one `?v=` (the icon set version, see iconVersion) so every
        // versioned URL in the manifest/head is served as immutable.
        const setVersion = kind === 'icon_192' ? stored.version : await this.iconVersion(tenantId, null);
        return { ...stored, version: setVersion ?? stored.version };
      }
    }
    const theme = tenantId ? await loadTenantTheme(this.db, tenantId) : PLATFORM_THEME;
    const version = themeIconVersion(theme);
    const key = `${tenantId ?? 'platform'}|${kind}|${version}`;
    let entry = this.iconCache.get(key);
    if (!entry) {
      const buf = await renderDefaultIcon(theme, kind);
      entry = { buf, etag: `"${createHash('sha1').update(buf).digest('hex').slice(0, 27)}"` };
      if (this.iconCache.size >= ICON_CACHE_MAX) {
        const oldest = this.iconCache.keys().next().value;
        if (oldest !== undefined) this.iconCache.delete(oldest);
      }
      this.iconCache.set(key, entry);
    }
    return { body: entry.buf, mime: 'image/png', size: entry.buf.length, etag: entry.etag, version };
  }

  /** `?v=` version of the tenant icons (uploaded icon file id, else theme version). */
  async iconVersion(tenantId: string | null, theme: ThemeConfig): Promise<string>;
  async iconVersion(tenantId: string, theme: null): Promise<string | null>;
  async iconVersion(tenantId: string | null, theme: ThemeConfig | null): Promise<string | null> {
    if (tenantId) {
      const map = await this.assetFiles(tenantId, ['icon_192']);
      const icon = map.get('icon_192');
      if (icon) return fileVersion(icon.file.id);
    }
    return theme ? themeIconVersion(theme) : null;
  }

  /** Drops cached default icons of a tenant (or all). */
  invalidate(tenantId?: string): void {
    if (!tenantId) {
      this.iconCache.clear();
      return;
    }
    for (const key of [...this.iconCache.keys()]) if (key.startsWith(`${tenantId}|`)) this.iconCache.delete(key);
  }
}
