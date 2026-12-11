import { ALLOWED_BRANDING_MIME, type BrandingUploadKind, ICON_SOURCE_MIN_SIZE, type TenantAssetDto, type TenantAssetKind, type ThemeConfig } from '@jornada/shared';
import { ImageUp, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatBytes } from '@/core/lib/format';
import { Button, ConfirmDialog, Notice, useToast } from '@/core/ui';
import { useDeleteAsset, useUploadAsset } from '../queries';
import { EditorSection } from './sections';

const GENERATED: { kind: TenantAssetKind; size: number; shape: 'square' | 'maskable' | 'apple' }[] = [
  { kind: 'icon_192', size: 192, shape: 'square' },
  { kind: 'icon_512', size: 512, shape: 'square' },
  { kind: 'icon_maskable_512', size: 512, shape: 'maskable' },
  { kind: 'apple_touch_180', size: 180, shape: 'apple' },
];

function UploadCard({
  tenantId,
  kind,
  asset,
  theme,
}: {
  tenantId: string;
  kind: BrandingUploadKind;
  asset: TenantAssetDto | undefined;
  theme: ThemeConfig;
}) {
  const t = useT();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const upload = useUploadAsset(tenantId);
  const remove = useDeleteAsset(tenantId);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const dark = kind === 'logo_dark';

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!(ALLOWED_BRANDING_MIME as readonly string[]).includes(file.type)) {
      setError(t('platform.assets.invalidType'));
      return;
    }
    try {
      await upload.mutateAsync({ kind, file });
      toast.success(t('platform.assets.uploaded'));
    } catch (err) {
      setError(errorMessage(err, t('common.error.generic')));
    } finally {
      if (input.current) input.current.value = '';
    }
  };

  const onRemove = async () => {
    try {
      await remove.mutateAsync(kind);
      setConfirming(false);
      toast.success(t('platform.assets.removed'));
    } catch (err) {
      toast.error(t('platform.assets.removeError'), errorMessage(err));
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-input border border-border p-4">
      <div>
        <p className="text-sm font-semibold">{t(`platform.assets.${kind}`)}</p>
        <p className="mt-0.5 text-[0.8125rem] text-text-muted">{t(`platform.assets.${kind}.hint`, { min: ICON_SOURCE_MIN_SIZE })}</p>
      </div>
      <div
        className="flex h-28 items-center justify-center overflow-hidden rounded-[min(0.75rem,var(--jr-radius-input))] border border-dashed border-border p-3"
        // Preview on the clinic's own backgrounds (draft colors, user data).
        style={{ background: dark ? theme.colors.sidebarBg : theme.colors.bg, color: dark ? theme.colors.sidebarFg : theme.colors.text }}
      >
        {asset ? (
          <img src={asset.url} alt={t(`platform.assets.${kind}`)} className={cn('max-h-full max-w-full object-contain', kind === 'icon_source' && 'size-20 rounded-[1rem]')} />
        ) : (
          <span className="wordmark text-sm" translate="no">
            {kind === 'icon_source' ? t('platform.assets.defaultIcon') : theme.brand.wordmark.text}
          </span>
        )}
      </div>
      {asset ? (
        <p className="text-[0.75rem] text-text-muted">
          {asset.mime.replace('image/', '').toUpperCase()} · {formatBytes(asset.size)}
        </p>
      ) : (
        <p className="text-[0.75rem] text-text-muted">{t(kind === 'icon_source' ? 'platform.assets.noIcon' : 'platform.assets.noLogo')}</p>
      )}
      {error ? (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <input
          ref={input}
          type="file"
          accept={ALLOWED_BRANDING_MIME.join(',')}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => void onFile(e.target.files?.[0])}
        />
        <Button size="sm" variant="secondary" leftIcon={ImageUp} loading={upload.isPending} onClick={() => input.current?.click()}>
          {asset ? t('platform.assets.replace') : t('platform.assets.upload')}
        </Button>
        {asset ? (
          <Button size="sm" variant="ghost" leftIcon={Trash2} onClick={() => setConfirming(true)}>
            {t('common.remove')}
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('platform.assets.removeTitle', { name: t(`platform.assets.${kind}`) })}
        description={t(kind === 'icon_source' ? 'platform.assets.removeIconDescription' : 'platform.assets.removeDescription')}
        confirmLabel={t('common.remove')}
        confirmVariant="danger"
        loading={remove.isPending}
        onConfirm={() => void onRemove()}
      />
    </div>
  );
}

/** “Arquivos”: logo, dark logo and app icon (the API generates 192/512/maskable/Apple icons). */
export function AssetsEditor({ tenantId, assets, theme }: { tenantId: string; assets: TenantAssetDto[]; theme: ThemeConfig }) {
  const t = useT();
  const byKind = new Map(assets.map((a) => [a.kind, a]));
  const generated = GENERATED.filter((g) => byKind.has(g.kind));
  return (
    <EditorSection title={t('platform.theme.section.assets')} description={t('platform.assets.description')}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {(['logo', 'logo_dark', 'icon_source'] as const).map((kind) => (
          <UploadCard key={kind} tenantId={tenantId} kind={kind} asset={byKind.get(kind)} theme={theme} />
        ))}
      </div>
      <div className="flex flex-col gap-3">
        <h3 className="text-sm font-bold">{t('platform.assets.generated')}</h3>
        {generated.length === 0 ? (
          <p className="text-[0.8125rem] text-text-muted">{t('platform.assets.generatedEmpty')}</p>
        ) : (
          <ul className="flex flex-wrap items-end gap-5">
            {generated.map((g) => {
              const asset = byKind.get(g.kind)!;
              return (
                <li key={g.kind} className="flex flex-col items-center gap-2">
                  <span className="relative flex size-20 items-center justify-center">
                    <img
                      src={asset.url}
                      alt={t(`platform.assets.${g.kind}`)}
                      className={cn(
                        'size-20 border border-border object-cover',
                        g.shape === 'maskable' ? 'rounded-full' : g.shape === 'apple' ? 'rounded-[1.1rem]' : 'rounded-[0.5rem]',
                      )}
                    />
                  </span>
                  <span className="text-center text-[0.75rem] leading-tight text-text-muted">
                    {t(`platform.assets.${g.kind}`)}
                    <br />
                    {g.size}×{g.size}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-[0.8125rem] text-text-muted">{t('platform.assets.maskableHint')}</p>
      </div>
    </EditorSection>
  );
}
