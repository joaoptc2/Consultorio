/**
 * Module "journey" — Jornada cirúrgica (docs/MODULES.md → Módulo journey): one case per patient
 * (procedure, surgeon, surgery date, status), timeline stages, pre/post-op guidance (tasks),
 * exams sent by the patient and reviewed by the team, clinic templates and procedures.
 *
 * Mounted at `/api/m/journey`. Provides the `journey` service (core/services/contracts.ts), emits
 * `journey.case.updated` / `journey.exam.submitted`, listens to `agenda.appointment.changed`,
 * runs an hourly tick (status advance + reminders) and pushes realtime `journey:case.updated`.
 */
import { type ModuleContext, defineModule } from '../../core/modules/types.js';
import { JourneyCaseContent } from './content.js';
import { JourneyDomain } from './domain.js';
import { exportJourneyPatientData } from './privacy.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerPatientRoutes } from './routes/patient.js';
import { registerStaffRoutes } from './routes/staff.js';
import { createJourneyService, registerJobs, registerListeners } from './runtime.js';
import { seedJourneyDemo } from './seed.js';
import { JOURNEY_CLINIC_EDITABLE_SETTINGS, journeyPublicSettings, journeySettingsSchema } from './settings.js';
import { JourneyTemplates } from './templates.js';

/** One domain instance per core (app or script), shared by routes and onReady. */
const domains = new WeakMap<object, JourneyDomain>();

export function journeyDomainFor(ctx: ModuleContext): JourneyDomain {
  let domain = domains.get(ctx.services);
  if (!domain) {
    domain = new JourneyDomain(ctx);
    domains.set(ctx.services, domain);
  }
  return domain;
}

export const journeyModule = defineModule({
  key: 'journey',
  settingsSchema: journeySettingsSchema,
  publicSettings: (settings) => ({ ...journeyPublicSettings(settings) }),
  clinicEditableSettings: [...JOURNEY_CLINIC_EDITABLE_SETTINGS],
  routes: async (app, ctx) => {
    const domain = journeyDomainFor(ctx);
    await registerPatientRoutes(app, domain);
    await registerStaffRoutes(app, domain, new JourneyCaseContent(domain));
    await registerAdminRoutes(app, new JourneyTemplates(ctx.db));
  },
  onReady: async (ctx) => {
    const domain = journeyDomainFor(ctx);
    ctx.services.provide('journey', createJourneyService(domain));
    registerListeners(domain);
    await registerJobs(domain);
  },
  seedDemo: seedJourneyDemo,
  // Anonymization keeps journeys untouched: they are the clinical record (no `anonymizePatient`).
  exportPatientData: exportJourneyPatientData,
});

export default journeyModule;
