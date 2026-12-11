# Google Agenda — sincronização da agenda cirúrgica

Este documento explica como o módulo `agenda` conversa com o Google Agenda (Google Calendar API v3), como
configurar o projeto no Google Cloud, o que sai da plataforma (LGPD) e como resolver problemas comuns.
Código em `apps/api/src/modules/agenda/google/`; contrato em `docs/MODULES.md → Módulo agenda`.

> A integração é opcional. Sem `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` e `GOOGLE_OAUTH_REDIRECT_URL` a agenda
> funciona normalmente, nenhuma chamada ao Google é feita e a tela de configurações mostra
> “Google Agenda não configurado”.

## 1. Como funciona

### Visão geral

```
 App (agenda_appointments) ──push──▶ Google (evento no calendário do profissional)
          ▲                                   │
          └──────pull (syncToken)◀── webhook ─┘   + varredura a cada 10 min
```

- **Conexões**: a gestão da clínica (admin) conecta uma conta Google (ex.: a agenda da clínica) e/ou cada
  profissional conecta a própria conta. Tokens ficam em `agenda_google_connections`, **cifrados com AES-256-GCM**
  (`APP_ENCRYPTION_KEY`). O token de acesso é renovado automaticamente com o refresh token e o novo valor é gravado
  cifrado.
- **Ligações profissional → calendário** (`agenda_calendar_links`): cada profissional tem no máximo um calendário.
  Quando um profissional conecta a própria conta, o calendário principal dele é ligado automaticamente. A gestão
  pode ligar qualquer profissional a qualquer calendário em que a conta tenha permissão de edição
  (`owner`/`writer`); o profissional só liga a si mesmo, com a própria conexão.
- **Fila**: toda comunicação acontece em jobs (pg-boss), nunca na requisição do usuário:

| Job | Quando | O que faz |
| --- | --- | --- |
| `agenda.google.push` | criar/alterar/cancelar agendamento (singleton por agendamento) | `events.insert` / `events.patch` / `events.delete` |
| `agenda.google.pull` | webhook, varredura, “Sincronizar agora”, nova ligação | lista as mudanças do calendário (incremental) |
| `agenda.google.watch` | nova ligação, canal perto de expirar | cria o canal de notificações (`events.watch`) |
| `agenda.google.tick` | cron `*/10 * * * *` | pull de todos os calendários, renova canais, reprocessa erros |

### Saída (app → Google)

- Ao criar/alterar/cancelar um agendamento de um profissional com calendário ligado, o agendamento fica com
  `sync_state = pending` e um job `agenda.google.push` é enfileirado. Alterações só de observações internas não
  geram envio.
- O evento recebe `extendedProperties.private = { jrTenant: <clínica>, jrAppointment: <agendamento> }` — é assim
  que reconhecemos nossos eventos na volta (eventos com `jrTenant` de outra clínica são tratados como de terceiros).
- Horários vão com o fuso da clínica (`start.timeZone = tenants.timezone`). Agendamentos aguardando confirmação
  vão como `tentative`; os demais como `confirmed`. Cancelado → evento removido.
- Título conforme a privacidade escolhida pela clínica (ver seção 3). A descrição traz status, horário de
  internação, profissional e um link para o agendamento no painel. **Observações internas nunca saem.**
- Guardamos `google_event_id`, `google_calendar_id` e o `etag` devolvido pelo Google.
- Trocar o profissional (ou o calendário ligado) remove o evento do calendário antigo e cria no novo.
- Falhas: `sync_state = error`, mensagem em `sync_error`, nova tentativa com backoff (1 min, 2, 4, 8… até 6 h;
  no máximo 8 tentativas automáticas). “Sincronizar agora” reenfileira tudo que está pendente/com erro.

### Entrada (Google → app)

- **Canal de notificações** (`events.watch`, válido por até 7 dias): o Google chama
  `POST /api/m/agenda/public/google/webhook` a cada mudança. Validamos o canal (`X-Goog-Channel-Id`), o token
  (`X-Goog-Channel-Token`, guardado apenas como hash SHA-256) e o recurso (`X-Goog-Resource-Id`); respondemos 200
  imediatamente e enfileiramos o pull. Respostas: `400` sem canal, `404` canal desconhecido, `403` token/recurso
  inválido.
- **Pull incremental** com `syncToken`. Se o Google responder **410** (token expirado), fazemos uma
  ressincronização completa a partir de 30 dias atrás; eventos externos que não voltam mais são apagados.
- Para cada evento recebido:
  - **é nosso** (`jrTenant` = esta clínica):
    - mesmo `etag` que gravamos → ignorado (é o eco da nossa própria escrita — evita loop);
    - cancelado no Google → agendamento **cancelado** (“Cancelado no Google Agenda”), auditoria, aviso para a
      equipe e evento de domínio `agenda.appointment.changed` (a jornada do paciente acompanha);
    - horário mudou → agendamento **remarcado** (internação desloca junto), paciente avisado, evento de domínio.
      Se o agendamento estava confirmado e o tipo exige confirmação, volta para “Aguardando confirmação”.
      Se havia uma alteração local ainda não enviada, o Google vence no horário e o restante é reenviado.
  - **não é nosso** → vira bloqueio “Ocupado” em `agenda_external_events` (entra na checagem de conflito e na grade).
    Eventos “Livre” (transparentes) e cancelados não bloqueiam. Dá para desligar a importação por ligação
    (`importExternal`).
- Só **horário** e **cancelamento** voltam do Google. Título, descrição e local editados no Google são
  sobrescritos no próximo envio. Mover o evento para outro calendário no Google equivale a apagá-lo do calendário
  ligado (o agendamento é cancelado).

### Varredura (cron a cada 10 min)

Para cada clínica com o módulo ligado: pull de todos os calendários (rede de segurança se o webhook falhar),
renovação dos canais que expiram em menos de 24 h (o canal antigo é encerrado), reenvio dos agendamentos com erro
cujo backoff venceu e dos pendentes parados há mais de 10 min, limpeza de `state` OAuth expirados e de eventos
externos antigos (> 60 dias).

### Conexão OAuth

1. `POST /api/m/agenda/google/connect` (admin ou profissional) devolve a URL de consentimento do Google
   (`access_type=offline`, `prompt=consent`, escopos abaixo).
2. O `state` é um JWT HS256 de 10 minutos, assinado com uma chave derivada de `JWT_SECRET`, com
   `{ tid (clínica), sub (usuário), rb (origem de retorno), nonce }`. O nonce é de uso único (hash em
   `agenda_oauth_states`).
3. Um **único** redirect URI atende todas as clínicas: `GOOGLE_OAUTH_REDIRECT_URL`
   (`https://<plataforma>/api/m/agenda/public/google/callback`). A clínica vem do `state`, não do domínio.
4. Depois de trocar o código, o navegador volta para
   `<origem da clínica>/painel/configuracoes/agenda?google=connected` (ou `?google=error&reason=<motivo>`).
   A origem só é usada se for um domínio cadastrado da própria clínica; senão usamos o domínio principal dela.
5. `state` adulterado, expirado ou já usado → página de erro (400), nada é gravado.

Motivos de erro no retorno: `access_denied` (usuário recusou), `exchange_failed`, `missing_scopes`,
`no_refresh_token`, `forbidden` (usuário perdeu a permissão), `module_disabled`, `oauth_error`.

Escopos pedidos:
- `https://www.googleapis.com/auth/calendar.events` — criar/alterar/apagar e ler eventos;
- `https://www.googleapis.com/auth/calendar.calendarlist.readonly` — listar os calendários da conta.

## 2. Configuração no Google Cloud

1. Acesse <https://console.cloud.google.com/> e crie um projeto (ex.: “Jornada — Agenda”).
2. **APIs e serviços → Biblioteca**: ative a **Google Calendar API**.
3. **Tela de consentimento OAuth** (Google Auth Platform → Branding/Público-alvo):
   - Tipo de usuário **Externo** (ou **Interno**, se todas as contas forem do mesmo Google Workspace);
   - nome do app, e-mail de suporte, logotipo opcional, links de política de privacidade e termos;
   - domínio autorizado: o domínio da plataforma (ex.: `seudominio.com.br`);
   - **Acesso a dados/Escopos**: adicione `.../auth/calendar.events` e `.../auth/calendar.calendarlist.readonly`
     (são escopos *sensíveis*).
   - Enquanto o app estiver em **Teste**, só os “usuários de teste” cadastrados conseguem conectar e os refresh
     tokens **expiram em 7 dias**. Para uso real, publique o app (“Em produção”); com escopos sensíveis o Google
     pede verificação do app (análise da tela de consentimento e da política de privacidade).
4. **Credenciais → Criar credenciais → ID do cliente OAuth**:
   - tipo **Aplicativo da Web**;
   - **URIs de redirecionamento autorizados**: exatamente o valor de `GOOGLE_OAUTH_REDIRECT_URL`, por exemplo
     `https://plataforma.seudominio.com.br/api/m/agenda/public/google/callback`;
   - não é preciso cadastrar origens JavaScript.
5. Copie o ID e a chave secreta para o `.env` do servidor:

```dotenv
GOOGLE_CLIENT_ID=1234567890-abc.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
GOOGLE_OAUTH_REDIRECT_URL=https://plataforma.seudominio.com.br/api/m/agenda/public/google/callback
# já exigidas pela plataforma:
APP_ENCRYPTION_KEY=...      # 32 bytes em base64 — cifra os tokens do Google
JWT_SECRET=...              # deriva a chave do state OAuth
PUBLIC_BASE_URL_TEMPLATE=https://{domain}   # links do evento para o painel da clínica
```

6. Reinicie a API. Em **Configurações → Agenda → Google Agenda** aparece “Conectar Google Agenda”.

**Webhook**: o endereço de notificações é derivado do redirect URI (mesma origem +
`/api/m/agenda/public/google/webhook`) e só é usado quando o redirect é **HTTPS** com certificado válido
(não autoassinado). Com `http://` (ex.: desenvolvimento local) o webhook fica desligado e a sincronização de
entrada acontece pela varredura de 10 minutos e pelo botão “Sincronizar agora”. O status mostra isso em
`webhookEnabled`/`channelActive`.

**Desenvolvimento local**: o Google aceita `http://localhost:<porta>/api/m/agenda/public/google/callback` como
redirect URI para clientes Web. Cadastre-o no cliente OAuth de desenvolvimento e use a conta como usuário de teste.

**Proxy reverso**: as rotas `/api/m/agenda/public/google/*` precisam chegar à API sem autenticação, sem
reescrita de cabeçalhos `X-Goog-*` e sem exigir o domínio de uma clínica (são rotas da plataforma).

## 3. Privacidade e LGPD

O Google Agenda está **fora** da plataforma: tudo que vai para um evento passa a ser tratado também pelo Google
(operador, com possível transferência internacional). A clínica decide o nível de detalhe em
**Configurações → Agenda → Privacidade no Google Agenda** (`googleEventPrivacy`):

| Modo | Título do evento | Dados pessoais enviados |
| --- | --- | --- |
| `type_only` (padrão) | “Cirurgia”, “Primeira consulta” | nenhum dado do paciente; local só pelo nome |
| `name_and_type` | “Mariana Costa · Cirurgia” | nome do paciente; local só pelo nome |
| `full` | “Cirurgia · Mastopexia com prótese — Mariana Costa” | nome, procedimento, telefone, endereço do local e horário de internação |

Privacidade por padrão: os modos com dados de pacientes só valem depois que um administrador da clínica lê o
aviso de LGPD e confirma (`PUT /api/m/agenda/google/privacy` com `acknowledged: true`). A confirmação fica em
`googleEventPrivacyAck` (quem, quando, versão do aviso `AGENDA_GOOGLE_PRIVACY_NOTICE_VERSION`) e no log de auditoria
(`agenda.google.privacy_update`). Sem confirmação válida — inclusive para valores gravados pela plataforma ou antes
desta regra — os eventos saem como `type_only` (`effectiveGooglePrivacy`). Ao mudar o modo aplicado, os eventos
futuros são reenviados ao Google. A rota genérica de configurações da clínica não altera este campo.

Em todos os modos:
- **nunca** enviamos observações internas, dados da jornada (exames, documentos, mensagens) ou CPF;
- o paciente não é convidado para o evento (sem `attendees`) — o Google não manda e-mails a ele;
- o evento traz apenas: tipo/título conforme a tabela, status, profissional, nome do local e o link para o painel
  (que exige login); endereço do local, horário de internação e telefone só no modo `full`.

Eventos pessoais importados como “Ocupado”: só guardamos início/fim/dia inteiro. O título só é armazenado no modo
`full`; nos demais fica nulo e a grade mostra “Ocupado”.

Segurança e governança:
- tokens cifrados (AES-256-GCM) com `APP_ENCRYPTION_KEY`; nunca aparecem em respostas da API ou logs;
- o `state` OAuth é assinado, expira em 10 min, é de uso único e carrega a sessão que iniciou o fluxo: o callback
  não troca o código; devolve o navegador para `…/painel/configuracoes/agenda?google=finish&code&state` e a página
  chama `POST /api/m/agenda/google/finish` com a própria sessão. Outra sessão/usuário (ex.: alguém que recebeu o link
  de consentimento) recebe `session_mismatch`, o fluxo é encerrado e a tentativa vai para a auditoria
  (`agenda.google.connect_rejected`); o token dos canais de webhook é guardado como hash;
- conectar, ligar/desligar calendários, sincronizar agora e desconectar ficam no log de auditoria;
- **Desconectar** revoga o token no Google, encerra os canais e apaga a conexão e as ligações. Os eventos já
  criados **permanecem** no calendário do Google (são dados da clínica lá) — apague-os no Google se necessário;
- recomenda-se informar na política de privacidade da clínica o uso do Google Agenda e o modo escolhido, e usar
  `type_only` quando o calendário for compartilhado com pessoas fora da equipe assistencial.

## 4. Solução de problemas

| Sintoma | Causa provável | O que fazer |
| --- | --- | --- |
| “Google Agenda não configurado” | Falta `GOOGLE_CLIENT_ID`/`SECRET`/`OAUTH_REDIRECT_URL` | Preencha as três variáveis e reinicie a API. |
| Google mostra `redirect_uri_mismatch` | URI cadastrado no Google ≠ `GOOGLE_OAUTH_REDIRECT_URL` | Cadastre exatamente o mesmo valor (protocolo, domínio, caminho, sem barra final). |
| “Link de autorização inválido ou expirado” | `state` passou de 10 min, foi alterado ou `JWT_SECRET` mudou | Volte ao app e clique em “Conectar” de novo. |
| “Este link de autorização já foi usado” | Recarregou a página de retorno / clicou duas vezes | Conecte de novo a partir do app. |
| `?google=error&reason=access_denied` | Usuário recusou o consentimento | Conecte de novo e aceite. |
| `reason=missing_scopes` | Usuário desmarcou permissões na tela do Google | Conecte de novo marcando “ver e editar eventos” e “ver a lista de agendas”. |
| `reason=no_refresh_token` | Conta já tinha autorizado o app antes e o Google não reenviou o refresh token | Remova o acesso em <https://myaccount.google.com/permissions> e conecte de novo. |
| Conexão “revogada” / “Conexão com o Google expirada ou revogada” | Senha alterada, acesso removido pelo usuário, app em modo **Teste** (tokens de 7 dias) | Publique o app no Google Cloud e reconecte a conta. |
| “Sem permissão para editar este calendário no Google” | Calendário compartilhado só para leitura | Peça permissão “Fazer alterações nos eventos” ou escolha outro calendário. |
| Mudanças feitas no Google demoram a aparecer | Webhook desligado (redirect `http://`), certificado inválido ou proxy bloqueando `/public/google/webhook` | Verifique `webhookEnabled` e `channelActive` em `GET /google/status`; sem webhook a varredura roda a cada 10 min; use “Sincronizar agora”. |
| Webhook responde 403/404 nos logs | Canal antigo (renovado/desligado) ou token divergente | Normal após renovação; o canal novo assume. Se persistir, “Sincronizar agora” recria o canal. |
| Agendamento ficou com “Erro de sincronização” | Falha temporária do Google (429/5xx), calendário apagado, conexão revogada | A nova tentativa é automática (backoff); veja a mensagem no detalhe do agendamento; corrija a conexão/ligação e use “Sincronizar agora”. |
| Evento duplicado no Google | Calendário foi religado a outra conta sem acesso ao calendário antigo | Apague o evento antigo no Google; a ligação nova já mantém o evento correto. |
| Agendamento cancelado sozinho | O evento foi apagado (ou movido para outro calendário) no Google | Recrie o agendamento no app; o histórico fica na auditoria (“Cancelado no Google Agenda”). |
| Horários deslocados | Fuso da clínica (`tenants.timezone`) diferente do calendário | Ajuste o fuso da clínica; os eventos são enviados com o fuso da clínica. |

Para depurar, `GET /api/m/agenda/google/status` mostra o estado geral (`overall`), pendências (`pendingCount`),
erros (`errorCount`), cada conexão e cada ligação (último pull/push, último erro, canal ativo e expiração).
