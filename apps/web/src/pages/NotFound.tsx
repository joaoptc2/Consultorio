import { Compass } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { PLATFORM_HOME, homePathForRole, useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { EmptyState, buttonClasses } from '@/core/ui';

/** 404 page (any unknown route). Links back to the right home for the current user. */
export default function NotFoundPage() {
  const t = useT();
  const { role } = useAuth();
  const { pathname } = useLocation();
  const home = pathname.startsWith('/plataforma') ? PLATFORM_HOME : role ? homePathForRole(role) : '/';
  return (
    <main id="conteudo" className="flex min-h-dvh items-center justify-center bg-bg px-6">
      <EmptyState
        icon={Compass}
        title={t('notFound.title')}
        description={t('notFound.description')}
        action={
          <Link to={home} className={buttonClasses({ variant: 'primary' })}>
            {t('notFound.home')}
          </Link>
        }
      />
    </main>
  );
}
