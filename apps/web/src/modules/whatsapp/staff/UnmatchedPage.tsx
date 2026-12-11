import type { PatientPhoneLookupResponse, WhatsAppUnmatchedDto, WhatsAppUnmatchedStatus } from '@jornada/shared';
import { useQuery } from '@tanstack/react-query';
import { EyeOff, Inbox, Link2, MessageCircle, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, endpoints, errorMessage } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { formatDateTime, formatRelative } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Badge, Button, Card, ConfirmDialog, Dialog, EmptyState, ErrorState, PageHeader, SegmentedControl, Skeleton, buttonClasses, useToast } from '@/core/ui';
import { PatientSearch, type PickedPatient } from '../components/PatientSearch';
import { useIgnoreUnmatched, useLinkUnmatched, useUnmatched } from '../hooks/queries';
import { useUnmatchedRealtime } from '../hooks/realtime';
import { displayPhone } from '../lib/format';

export const UNMATCHED_TABS = ['open', 'linked', 'ignored'] as const satisfies readonly WhatsAppUnmatchedStatus[];

/** Core “Novo paciente” prefilled with the number (and the WhatsApp profile name). */
export function newPatientPath(item: Pick<WhatsAppUnmatchedDto, 'phoneE164' | 'waId' | 'profileName'>): string {
  const params = new URLSearchParams({ novo: '1' });
  const phone = item.phoneE164 ?? (item.waId ? `+${item.waId}` : '');
  if (phone) params.set('telefone', phone);
  if (item.profileName) params.set('nome', item.profileName);
  return `/painel/pacientes?${params.toString()}`;
}

/** Patients already registered with this number (e.g. right after “Criar paciente”). */
function usePhoneMatches(phone: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['whatsapp', 'phone-lookup', phone],
    queryFn: ({ signal }) => api.get<PatientPhoneLookupResponse>(endpoints.patients.phoneLookup, { query: { phone }, signal }),
    enabled: enabled && !!phone,
    staleTime: 10_000,
  });
}

function LinkDialog({ item, open, onOpenChange }: { item: WhatsAppUnmatchedDto; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const link = useLinkUnmatched();
  const matches = usePhoneMatches(item.phoneE164, open);
  const [picked, setPicked] = useState<PickedPatient | null>(null);
  const suggestions = [
    ...item.candidates,
    ...(matches.data?.duplicates ?? []).filter((d) => !item.candidates.some((c) => c.id === d.id)),
  ];

  const submit = async (patient: { id: string; name: string }) => {
    try {
      const result = await link.mutateAsync({ id: item.id, patientId: patient.id });
      onOpenChange(false);
      toast.toast({
        tone: 'success',
        title: t('whatsapp.unmatched.linked', { name: patient.name }),
        description: t.plural('whatsapp.unmatched.replayed', result.replayed),
        ...(result.conversationId
          ? { action: { label: t('whatsapp.unmatched.openConversation'), onClick: () => navigate(`/painel/mensagens/${result.conversationId}`) } }
          : {}),
      });
    } catch (error) {
      toast.error(t('whatsapp.unmatched.linkError'), errorMessage(error));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('whatsapp.unmatched.linkTitle')}
      description={t('whatsapp.unmatched.linkDescription', { phone: displayPhone(item.phoneE164) || item.waId || '' })}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={link.isPending}>
            {t('common.cancel')}
          </Button>
          <Button leftIcon={Link2} disabled={!picked} loading={link.isPending} onClick={() => picked && void submit(picked)}>
            {picked ? t('whatsapp.unmatched.linkTo', { name: picked.name }) : t('whatsapp.unmatched.link')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {suggestions.length > 0 ? (
          <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold">{t('whatsapp.unmatched.suggestions')}</span>
            <div className="flex flex-wrap gap-2">
              {suggestions.map((s) => (
                <Button key={s.id} variant="secondary" size="sm" leftIcon={Link2} disabled={link.isPending} onClick={() => void submit(s)}>
                  {s.name}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        <PatientSearch value={picked} onChange={setPicked} autoFocus disabled={link.isPending} />
        <p className="text-[0.8125rem] leading-relaxed text-text-muted">{t('whatsapp.unmatched.linkHint')}</p>
      </div>
    </Dialog>
  );
}

function UnmatchedItem({ item }: { item: WhatsAppUnmatchedDto }) {
  const t = useT();
  const tz = useTimezone();
  const toast = useToast();
  const { can } = useAuth();
  const ignore = useIgnoreUnmatched();
  const [linking, setLinking] = useState(false);
  const [ignoring, setIgnoring] = useState(false);
  const phone = displayPhone(item.phoneE164) || (item.waId ? `+${item.waId}` : t('whatsapp.unmatched.noNumber'));

  const doIgnore = async () => {
    try {
      await ignore.mutateAsync(item.id);
      setIgnoring(false);
      toast.success(t('whatsapp.unmatched.ignored'));
    } catch (error) {
      toast.error(t('whatsapp.unmatched.ignoreError'), errorMessage(error));
    }
  };

  return (
    <Card as="li" padding="lg" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[1rem] font-bold">{item.profileName ?? t('whatsapp.unmatched.noName')}</p>
          <p className="text-[0.875rem] text-text-muted">{phone}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Badge tone={item.status === 'open' ? 'accent' : 'neutral'} size="sm">
            {t.plural('whatsapp.unmatched.count', item.count)}
          </Badge>
          <span className="text-[0.75rem] text-text-muted">{formatRelative(item.lastMessageAt, tz)}</span>
        </div>
      </div>

      {item.preview ? (
        <p className="flex items-start gap-2 rounded-input bg-surface-muted px-3 py-2 text-[0.875rem] leading-relaxed">
          <MessageCircle className="mt-0.5 size-4 shrink-0 text-text-muted" aria-hidden="true" />
          <span className="min-w-0 break-words">{item.preview}</span>
        </p>
      ) : null}

      {item.candidates.length > 0 && item.status === 'open' ? (
        <p className="text-[0.8125rem] text-text-muted">
          {t('whatsapp.unmatched.ambiguous', { names: item.candidates.map((c) => c.name).join(', ') })}
        </p>
      ) : null}

      {item.status === 'linked' && item.linkedPatient ? (
        <p className="text-[0.875rem]">
          {t('whatsapp.unmatched.linkedTo')}{' '}
          <Link to={`/painel/pacientes/${item.linkedPatient.id}`} className="font-semibold underline underline-offset-2">
            {item.linkedPatient.name}
          </Link>
          {item.resolvedAt ? <span className="text-text-muted"> · {formatDateTime(item.resolvedAt, tz)}</span> : null}
        </p>
      ) : null}
      {item.status === 'ignored' && item.resolvedAt ? (
        <p className="text-[0.875rem] text-text-muted">{t('whatsapp.unmatched.ignoredAt', { date: formatDateTime(item.resolvedAt, tz) })}</p>
      ) : null}

      {item.status === 'open' ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" leftIcon={EyeOff} onClick={() => setIgnoring(true)}>
            {t('whatsapp.unmatched.ignore')}
          </Button>
          {can('patients.write') ? (
            <Link to={newPatientPath(item)} className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
              <UserPlus className="size-4" aria-hidden="true" />
              {t('whatsapp.unmatched.createPatient')}
            </Link>
          ) : null}
          <Button size="sm" leftIcon={Link2} onClick={() => setLinking(true)}>
            {t('whatsapp.unmatched.link')}
          </Button>
        </div>
      ) : null}

      {linking ? <LinkDialog item={item} open={linking} onOpenChange={setLinking} /> : null}
      <ConfirmDialog
        open={ignoring}
        onOpenChange={setIgnoring}
        title={t('whatsapp.unmatched.ignoreTitle')}
        description={t('whatsapp.unmatched.ignoreDescription')}
        confirmLabel={t('whatsapp.unmatched.ignore')}
        loading={ignore.isPending}
        onConfirm={() => void doIgnore()}
      />
    </Card>
  );
}

/**
 * `/painel/whatsapp/nao-identificados`: WhatsApp messages from numbers that match no patient (or
 * several). Link to an existing patient (search or suggestion), create the patient (core flow,
 * prefilled phone) or ignore. Realtime via `whatsapp:unmatched`.
 */
export default function UnmatchedPage() {
  const t = useT();
  const [tab, setTab] = useState<WhatsAppUnmatchedStatus>('open');
  const query = useUnmatched(tab);
  useUnmatchedRealtime();
  const items = query.data?.items ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={t('whatsapp.unmatched.eyebrow')} title={t('whatsapp.unmatched.title')} description={t('whatsapp.unmatched.description')} />
      <SegmentedControl
        aria-label={t('whatsapp.unmatched.filter')}
        size="md"
        className="self-start [&>button]:whitespace-nowrap"
        value={tab}
        onChange={setTab}
        options={UNMATCHED_TABS.map((value) => ({
          value,
          label: t(`whatsapp.unmatched.tab.${value}`),
          ...(value === 'open' && query.data ? { count: query.data.openCount } : {}),
        }))}
      />
      {query.isPending ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : query.isError ? (
        <Card padding="none">
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : items.length === 0 ? (
        <Card padding="none">
          <EmptyState icon={Inbox} title={t(`whatsapp.unmatched.empty.${tab}`)} description={tab === 'open' ? t('whatsapp.unmatched.emptyHint') : undefined} />
        </Card>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">{items.map((item) => <UnmatchedItem key={item.id} item={item} />)}</ul>
      )}
    </div>
  );
}
