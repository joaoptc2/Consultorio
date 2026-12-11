/**
 * LGPD texts (terms/privacy documents, consent, data export, anonymization, data-subject
 * requests). Spread into `coreMessages`.
 */
export const privacyMessages = {
  // ------------------------------------------------------------------ documents
  'legal.terms': 'Termos de uso',
  'legal.privacy': 'Política de privacidade',
  'legal.version': 'Versão {version} · publicada em {date}',
  'legal.back': 'Voltar',
  'legal.error': 'Não foi possível carregar o documento.',
  'auth.invite.readTerms': 'Ler os termos de uso',
  'auth.invite.readPrivacy': 'Ler a política de privacidade',
  'auth.invite.versionChanged': 'Os termos foram atualizados enquanto você preenchia. Leia a nova versão e aceite novamente.',

  // ------------------------------------------------------------------ consent gate (patient)
  'consent.gate.eyebrow': 'Privacidade',
  'consent.gate.title': 'Atualizamos nossos documentos',
  'consent.gate.description': 'Para continuar usando o app da {clinic}, leia e aceite a versão atual:',
  'consent.gate.accept': 'Li e aceito os documentos acima.',
  'consent.gate.submit': 'Aceitar e continuar',
  'consent.gate.logout': 'Sair da conta',

  // ------------------------------------------------------------------ account → privacy (patient)
  'account.privacy': 'Privacidade',
  'account.privacy.open': 'Privacidade e meus dados',
  'account.privacy.openDescription': 'Termos aceitos, cópia dos seus dados e pedidos à clínica.',
  'privacy.page.eyebrow': 'Conta',
  'privacy.page.title': 'Privacidade e meus dados',
  'privacy.documents': 'Documentos aceitos',
  'privacy.acceptedAt': 'Aceito em {date} (versão {version})',
  'privacy.revokedAt': 'Revogado em {date}',
  'privacy.pending': 'Aceite pendente da versão {version}',
  'privacy.read': 'Ler',
  'privacy.revoke': 'Revogar aceite',
  'privacy.revoke.title': 'Revogar o aceite?',
  'privacy.revoke.description':
    'A clínica será avisada. Sem o aceite, o app volta a pedir que você aceite antes de continuar. O prontuário continua guardado pela clínica pelo prazo legal.',
  'privacy.revoke.confirm': 'Revogar',
  'privacy.revoked': 'Aceite revogado. A clínica foi avisada.',
  'privacy.export.title': 'Baixar meus dados',
  'privacy.export.description': 'Arquivo com seus dados de conta, jornada, mensagens, agenda e registros de acesso (JSON).',
  'privacy.export.done': 'Download iniciado.',
  'privacy.requests': 'Pedidos à clínica',
  'privacy.requests.description': 'Você pode pedir uma cópia dos dados ou a eliminação deles. A clínica responde por aqui.',
  'privacy.requests.new.export': 'Pedir cópia dos dados à clínica',
  'privacy.requests.new.deletion': 'Pedir eliminação dos dados',
  'privacy.requests.message': 'Mensagem (opcional)',
  'privacy.requests.send': 'Enviar pedido',
  'privacy.requests.sent': 'Pedido enviado. A clínica vai responder pelo app.',
  'privacy.requests.deletionNotice':
    'A clínica avalia o pedido: dados de contato e de acesso podem ser eliminados, mas o prontuário médico precisa ser guardado pelo prazo legal (20 anos).',
  'privacy.requests.empty': 'Nenhum pedido feito.',
  'privacy.request.kind.export': 'Cópia dos dados',
  'privacy.request.kind.deletion': 'Eliminação dos dados',
  'privacy.request.status.open': 'Em análise',
  'privacy.request.status.done': 'Atendido',
  'privacy.request.status.rejected': 'Respondido',
  'privacy.request.createdAt': 'Pedido em {date}',

  // ------------------------------------------------------------------ team: patient detail
  'patient.privacy.title': 'Privacidade (LGPD)',
  'patient.privacy.consents': 'Aceites registrados',
  'patient.privacy.noConsents': 'Nenhum aceite registrado.',
  'patient.privacy.channel.invite': 'ao criar a senha',
  'patient.privacy.channel.app': 'no app',
  'patient.privacy.consentLine': '{document} v{version} · {date} · {channel}',
  'patient.privacy.pending': 'Aceite pendente: {documents}',
  'patient.privacy.export': 'Exportar dados',
  'patient.privacy.anonymize': 'Anonimizar',
  'patient.privacy.anonymized': 'Paciente anonimizado em {date}.',
  'patient.anonymize.title': 'Anonimizar paciente',
  'patient.anonymize.description':
    'Apaga nome, e-mail, telefone, CPF, data de nascimento, observações e foto, encerra o acesso ao app e apaga notificações. Jornada, exames, agenda e mensagens ficam guardados como prontuário (prazo legal), sem identificação. Não há como desfazer.',
  'patient.anonymize.name': 'Digite o nome completo do paciente: {name}',
  'patient.anonymize.word': 'Digite {word} para confirmar',
  'patient.anonymize.submit': 'Anonimizar definitivamente',
  'patient.anonymize.done': 'Paciente anonimizado.',

  // ------------------------------------------------------------------ team: settings → privacy
  'settings.section.privacy': 'Privacidade (LGPD)',
  'settings.privacy.title': 'Privacidade (LGPD)',
  'settings.privacy.description': 'Termos de uso e política de privacidade mostrados aos pacientes, e pedidos de titulares.',
  'settings.privacy.documents': 'Documentos',
  'settings.privacy.defaultNotice':
    'Texto padrão da plataforma. Revise com o jurídico da clínica e publique a sua versão — os pacientes aceitam de novo na próxima vez que abrirem o app.',
  'settings.privacy.publish': 'Publicar nova versão',
  'settings.privacy.publishing': 'Publicando…',
  'settings.privacy.published': 'Versão {version} publicada. Os pacientes vão aceitar a nova versão.',
  'settings.privacy.content': 'Texto (Markdown simples: # título, ## seção, - item)',
  'settings.privacy.history': 'Versões publicadas',
  'settings.privacy.historyItem': '{document} v{version} · {date}',
  'settings.privacy.by': 'por {name}',
  'settings.privacy.platformDefault': 'padrão da plataforma',
  'settings.privacy.requests': 'Pedidos dos pacientes',
  'settings.privacy.requests.empty': 'Nenhum pedido em aberto.',
  'settings.privacy.requests.showAll': 'Mostrar respondidos',
  'settings.privacy.requests.open': 'Somente em aberto',
  'settings.privacy.resolve': 'Responder',
  'settings.privacy.resolve.title': 'Responder pedido de {name}',
  'settings.privacy.resolve.done': 'Atendido',
  'settings.privacy.resolve.rejected': 'Recusado / respondido',
  'settings.privacy.resolve.resolution': 'Resposta enviada ao paciente',
  'settings.privacy.resolve.hint':
    'Exportação: baixe os dados na ficha do paciente e combine a entrega. Eliminação: use “Anonimizar” na ficha (o prontuário fica guardado pelo prazo legal).',
  'settings.privacy.resolve.submit': 'Enviar resposta',
  'settings.privacy.resolved': 'Resposta enviada ao paciente.',
  'settings.privacy.openPatient': 'Abrir ficha',

  // ------------------------------------------------------------------ invite panel (recovery)
  'invite.panel.recoveryTitle': 'Link de recuperação de {name}',
  'invite.panel.recoveryEmailed':
    'Esta conta já estava ativa: enviamos um link para criar uma nova senha somente para o e-mail cadastrado. Por segurança, o link não aparece para a equipe.',
  'invite.panel.recoveryWarning':
    'Esta conta já estava ativa: o link abaixo redefine a senha. Entregue somente à própria pessoa — o uso fica registrado e ela é avisada.',
  'invite.panel.recoveryLink': 'Link de recuperação',

  // ------------------------------------------------------------------ audit labels
  'audit.action.auth.recovery_completed': 'Redefiniu a senha por link da equipe',
  'audit.action.patient.recovery_issued': 'Gerou link de recuperação de paciente',
  'audit.action.staff.recovery_issued': 'Gerou link de recuperação da equipe',
  'audit.action.patient.consents.view': 'Consultou aceites de paciente',
  'audit.action.patient.export': 'Exportou dados de paciente',
  'audit.action.patient.anonymize': 'Anonimizou paciente',
  'audit.action.consent.accepted': 'Aceitou termos/política',
  'audit.action.consent.revoked': 'Revogou aceite',
  'audit.action.legal.document_published': 'Publicou termos/política',
  'audit.action.data_request.create': 'Abriu pedido LGPD',
  'audit.action.data_request.resolve': 'Respondeu pedido LGPD',
  'audit.entity.data_request': 'Pedido LGPD',
  'audit.entity.tenant_document': 'Documento',
} as const satisfies Record<string, string>;
