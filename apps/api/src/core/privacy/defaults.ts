import type { LegalDocumentKind } from '@jornada/shared';

/**
 * Platform default texts (pt-BR, Markdown subset: `#`/`##` headings, paragraphs, `- ` lists).
 * `{clinic}` is replaced by the clinic brand when version 1 is materialized for a tenant. Each
 * clinic should review them with its legal counsel and publish its own version in
 * Configurações → Privacidade (that creates version 2 and asks patients to accept again).
 */
export const DEFAULT_LEGAL_TEXTS: Record<LegalDocumentKind, string> = {
  terms: `# Termos de uso do app da {clinic}

## 1. O que é o app
Este app é um canal da {clinic} para acompanhar a sua jornada cirúrgica: orientações, tarefas, exames, agenda e conversa com a equipe. Ele não substitui consultas, exames presenciais nem atendimento de urgência.

## 2. Emergências
Em caso de emergência, procure o pronto-socorro mais próximo ou ligue 192 (SAMU). Mensagens pelo app são respondidas no horário de atendimento da clínica.

## 3. Sua conta
- O acesso é pessoal: não compartilhe sua senha.
- Mantenha seus dados de contato atualizados em Conta.
- Avise a clínica se perceber um acesso que não reconhece.

## 4. Conteúdo enviado
Você é responsável pelas informações e arquivos que envia (por exemplo, fotos e resultados de exames). Envie apenas o que for necessário para o seu atendimento.

## 5. Disponibilidade
A clínica pode atualizar, suspender ou encerrar o app, avisando com antecedência sempre que possível. Seus dados continuam tratados conforme a Política de Privacidade.

## 6. Alterações destes termos
Quando estes termos mudarem, o app mostrará a nova versão e pedirá o seu aceite antes de continuar.
`,
  privacy: `# Política de privacidade da {clinic}

## 1. Quem trata os seus dados
A {clinic} é a controladora dos dados pessoais tratados neste app, nos termos da Lei Geral de Proteção de Dados (Lei 13.709/2018 — LGPD).

## 2. Quais dados tratamos
- Identificação e contato: nome, e-mail, telefone, data de nascimento e CPF (quando informado).
- Dados de saúde: procedimento, datas de cirurgia e consultas, tarefas, exames, fotos e mensagens trocadas com a equipe.
- Dados de uso: data e hora de acesso, endereço IP e dispositivo, para segurança e registro de auditoria.

## 3. Para que usamos
- Prestar o atendimento e acompanhar o pré e o pós-operatório.
- Agendar, confirmar e lembrar consultas e procedimentos.
- Comunicar orientações e responder às suas mensagens.
- Cumprir obrigações legais e regulatórias, como a guarda do prontuário.

## 4. Bases legais
Tratamos dados de saúde para a tutela da saúde e para cumprir obrigações legais (LGPD, art. 11, II, "a" e "f"), e os demais dados para executar o atendimento contratado e pelo seu consentimento para o uso do app (art. 7º).

## 5. Compartilhamento
Os dados são acessados apenas pela equipe da clínica. Usamos fornecedores que operam em nosso nome (hospedagem, envio de e-mails e notificações). Se a clínica usar o Google Agenda, por padrão só o tipo do compromisso é enviado, sem o seu nome.

## 6. Por quanto tempo guardamos
O prontuário é guardado pelo prazo mínimo exigido pelas normas do Conselho Federal de Medicina (20 anos). Dados de acesso e notificações são apagados periodicamente.

## 7. Seus direitos
Você pode pedir confirmação e acesso aos seus dados, correção, portabilidade, anonimização ou eliminação quando a lei permitir, e revogar o consentimento. No app, use Conta → Privacidade e meus dados: lá você baixa uma cópia dos seus dados e abre pedidos para a clínica.

## 8. Segurança
O acesso é protegido por senha, a conexão é criptografada e cada consulta à sua ficha fica registrada.

## 9. Contato
Fale com a {clinic} pelos canais de atendimento ou pelo chat do app para qualquer dúvida sobre os seus dados.
`,
};
