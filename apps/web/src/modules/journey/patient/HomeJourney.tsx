/**
 * Patient Home section of the journey module (prototype 1): greeting + phase headline, dark
 * procedure card with countdown, “Para fazer agora” and the “Sua jornada” timeline.
 * One section on purpose: the four blocks share one query and disappear together.
 */
import type { JourneyHeadline, JourneyPatientCaseDto, JourneyTodoItem } from '@jornada/shared';
import { Book, Check, CircleCheck, FileUp, type LucideIcon, Sparkles, SquareCheck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '@/core/api';
import { useCurrentUser } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { firstName, formatDayMonth } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, SectionLabel, Skeleton, Timeline, TimelineItem, buttonClasses, useToast } from '@/core/ui';
import { PATIENT_EXAMS_PATH } from '../api';
import { useCompleteTask, useMyCurrentCase } from '../hooks/patient';
import { useJourneyRealtime } from '../hooks/realtime';
import { countdownOf, splitLocation, stageDate, todoVisual } from '../lib/format';
import { timelineStatus } from '../lib/tones';
import { ReadingSheet } from './ReadingSheet';
import { TaskUploadSheet, type UploadTarget } from './TaskUploadSheet';

export function JourneyHomeSection() {
  useJourneyRealtime();
  const t = useT();
  const query = useMyCurrentCase();

  if (query.isPending) return <HomeSkeleton />;
  if (query.isError) {
    return (
      <div className="flex flex-col gap-6">
        <Greeting headline={null} />
        <Card padding="none">
          <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      </div>
    );
  }
  const c = query.data.case;
  if (!c) {
    return (
      <div className="flex flex-col gap-6">
        <Greeting headline={null} />
        <Card padding="none">
          <EmptyState icon={Sparkles} title={t('journey.home.empty.title')} description={t('journey.home.empty.description')} />
        </Card>
      </div>
    );
  }
  return <HomeContent c={c} />;
}

function HomeContent({ c }: { c: JourneyPatientCaseDto }) {
  const closed = c.status === 'completed' || c.status === 'cancelled';
  return (
    <div className="flex flex-col gap-6">
      <Greeting headline={c.headline} />
      <HeroCard c={c} />
      {!closed ? <TodoCard c={c} /> : null}
      {c.timeline.length > 0 ? <JourneyTimeline c={c} /> : null}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ greeting

function Greeting({ headline }: { headline: JourneyHeadline | null }) {
  const t = useT();
  const user = useCurrentUser();
  const key = headline ?? 'none';
  return (
    <div>
      <p className="text-[0.9375rem] text-text-muted">{t('journey.home.greeting', { firstName: firstName(user.name) })}</p>
      <h1 className="mt-1 font-heading text-[1.625rem] font-normal leading-[1.15] tracking-[-0.01em] text-text">
        {t(`journey.home.headline.${key}.start`)} <strong className="font-bold">{t(`journey.home.headline.${key}.emphasis`)}</strong>
      </h1>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ hero

function CountdownBox({ c }: { c: JourneyPatientCaseDto }) {
  const t = useT();
  const countdown = countdownOf(c);
  if (!countdown) return null;
  let value: ReactNode;
  let unit: string | null;
  let label: string;
  switch (countdown.kind) {
    case 'days':
      value = countdown.value;
      unit = t.plural('journey.hero.daysUnit', countdown.value);
      label = t.plural('journey.hero.daysLabel', countdown.value);
      break;
    case 'today':
      value = <span className="text-base">{t('journey.hero.today')}</span>;
      unit = null;
      label = t('journey.hero.todayLabel');
      break;
    case 'post':
      value = `${countdown.day}º`;
      unit = t('journey.hero.postUnit');
      label = t('journey.hero.postLabel', { day: countdown.day });
      break;
    case 'completed':
      value = <Check className="size-6" strokeWidth={2.5} aria-hidden="true" />;
      unit = t('journey.hero.completedUnit');
      label = t('journey.hero.completedLabel');
      break;
  }
  return (
    <div className="flex size-16 shrink-0 flex-col items-center justify-center rounded-[min(1rem,var(--jr-radius-card))] bg-primary-fg/10 text-primary-fg">
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="flex flex-col items-center">
        <span className="text-[1.625rem] font-bold leading-none">{value}</span>
        {unit ? <span className="mt-1 text-[0.625rem] font-semibold uppercase leading-none tracking-[0.14em] text-primary-fg/75">{unit}</span> : null}
      </span>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.8125rem] text-primary-fg/70">{label}</dt>
      <dd className="mt-0.5 break-words text-[0.9375rem] font-bold leading-snug">{children}</dd>
    </div>
  );
}

function HeroCard({ c }: { c: JourneyPatientCaseDto }) {
  const t = useT();
  const tz = useTimezone();
  const location = splitLocation(c.location);
  return (
    <Card variant="dark" padding="lg" as="section" aria-label={t('journey.hero.aria')}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <SectionLabel tone="inherit">{t('journey.hero.procedure')}</SectionLabel>
          <h2 className="mt-1.5 break-words font-heading text-[1.25rem] font-bold leading-[1.2]">{c.procedureName}</h2>
          {c.surgeon ? <p className="mt-1 text-[0.9375rem] text-primary-fg/75">{c.surgeon.name}</p> : null}
        </div>
        <CountdownBox c={c} />
      </div>
      <dl className="mt-3.5 grid grid-cols-3 gap-3 border-t border-primary-fg/15 pt-3.5">
        <Fact label={t('journey.hero.date')}>{c.surgeryAt ? formatDayMonth(c.surgeryAt, tz) : t('journey.toBeDefined')}</Fact>
        <Fact label={t('journey.hero.admission')}>{c.admissionTime || '—'}</Fact>
        <Fact label={t('journey.hero.location')}>
          {location ? (
            <>
              {location.main}
              {location.detail ? <span className="mt-0.5 block text-[0.75rem] font-medium text-primary-fg/70">{location.detail}</span> : null}
            </>
          ) : (
            '—'
          )}
        </Fact>
      </dl>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ to-do

const TODO_ICONS: Record<'upload' | 'reading' | 'check', LucideIcon> = { upload: FileUp, reading: Book, check: SquareCheck };

function TodoCard({ c }: { c: JourneyPatientCaseDto }) {
  const t = useT();
  const toast = useToast();
  const complete = useCompleteTask();
  const [readingId, setReadingId] = useState<string | null>(null);
  const [upload, setUpload] = useState<UploadTarget | null>(null);
  const count = c.todo.length;

  const markDone = async (item: JourneyTodoItem) => {
    if (!item.taskId) return;
    try {
      await complete.mutateAsync({ taskId: item.taskId });
    } catch (error) {
      toast.error(t('journey.task.error'), errorMessage(error));
    }
  };

  return (
    <Card as="section" padding="md" aria-labelledby="journey-todo-title">
      <CardHeader
        title={<span id="journey-todo-title">{t('journey.todo.title')}</span>}
        aside={count > 0 ? <span className="text-[0.875rem] text-accent-ink">{t.plural('journey.todo.count', count)}</span> : null}
        className="mb-[1.125rem]"
      />
      {count === 0 ? (
        <div className="flex items-center gap-3.5">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-[min(0.75rem,var(--jr-radius-input))] bg-success-soft text-success-ink">
            <CircleCheck className="size-5" strokeWidth={1.75} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[0.9375rem] font-semibold leading-snug">{t('journey.todo.empty.title')}</p>
            <p className="text-[0.8125rem] leading-snug text-text-muted">{t('journey.todo.empty.description')}</p>
          </div>
        </div>
      ) : (
        <ul className="flex flex-col gap-4">
          {c.todo.map((item) => {
            const Icon = TODO_ICONS[todoVisual(item)];
            return (
              <li key={item.id} className="flex items-center gap-3.5">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-[min(0.75rem,var(--jr-radius-input))] bg-accent-soft text-accent-ink">
                  <Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[0.9375rem] font-semibold leading-snug">
                    {item.title}
                    {item.overdue ? (
                      <Badge tone="danger" size="sm" className="ml-2 align-[0.125rem]">
                        {t('journey.todo.overdue')}
                      </Badge>
                    ) : null}
                  </p>
                  {item.description ? <p className="mt-0.5 text-[0.8125rem] leading-snug text-text-muted">{item.description}</p> : null}
                </div>
                <TodoAction
                  item={item}
                  onRead={() => item.taskId && setReadingId(item.taskId)}
                  onUpload={() => item.taskId && setUpload({ taskId: item.taskId, title: item.title, description: item.description })}
                  onDone={() => void markDone(item)}
                />
              </li>
            );
          })}
        </ul>
      )}
      <ReadingSheet taskId={readingId} onClose={() => setReadingId(null)} />
      <TaskUploadSheet target={upload} onClose={() => setUpload(null)} />
    </Card>
  );
}

function TodoAction({ item, onRead, onUpload, onDone }: { item: JourneyTodoItem; onRead: () => void; onUpload: () => void; onDone: () => void }) {
  const t = useT();
  const cls = 'shrink-0 px-[1.125rem]';
  switch (item.action) {
    case 'send_exams':
      return (
        <Link to={PATIENT_EXAMS_PATH} className={buttonClasses({ className: cls })} aria-label={`${t('journey.todo.send')}: ${item.title}`}>
          {t('journey.todo.send')}
        </Link>
      );
    case 'read':
      return (
        <Button variant="secondary" className={cls} onClick={onRead} aria-label={`${t('journey.todo.open')}: ${item.title}`}>
          {t('journey.todo.open')}
        </Button>
      );
    case 'upload':
      return (
        <Button className={cls} onClick={onUpload} aria-label={`${t('journey.todo.send')}: ${item.title}`}>
          {t('journey.todo.send')}
        </Button>
      );
    default:
      return (
        <Button variant="secondary" className={cls} onClick={onDone} aria-label={`${t('journey.todo.done')}: ${item.title}`}>
          {t('journey.todo.done')}
        </Button>
      );
  }
}

// ------------------------------------------------------------------------------------------------ timeline

function JourneyTimeline({ c }: { c: JourneyPatientCaseDto }) {
  const t = useT();
  const tz = useTimezone();
  return (
    <section aria-labelledby="journey-timeline-title">
      <h2 id="journey-timeline-title" className="font-heading text-base font-bold leading-tight">
        {t('journey.timeline.title')}
      </h2>
      <Timeline className="mt-4" aria-label={t('journey.timeline.title')}>
        {c.timeline.map((stage, index) => {
          const date = stageDate(stage, tz);
          const skipped = stage.status === 'skipped';
          return (
            <TimelineItem
              key={stage.id}
              status={timelineStatus(stage.status)}
              title={<span className={cn(skipped && 'line-through decoration-text-muted/60')}>{stage.title}</span>}
              description={stage.progress?.label ?? stage.description ?? undefined}
              meta={date ? (date.until ? t('journey.timeline.until', { date: date.date }) : date.date) : undefined}
              statusLabel={t(`journey.timeline.status.${stage.status}`)}
              last={index === c.timeline.length - 1}
            />
          );
        })}
      </Timeline>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ loading

function HomeSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-7 w-36" />
      </div>
      <Skeleton className="h-[12.5rem] rounded-card" />
      <Skeleton className="h-44 rounded-card" />
      <div className="flex flex-col gap-4">
        <Skeleton className="h-5 w-32" />
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex gap-3.5">
            <Skeleton className="size-6 rounded-full" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3.5 w-1/2" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
