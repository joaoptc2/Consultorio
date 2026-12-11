# WhatsApp oficial — guia do operador (modo manual)

Este guia mostra, passo a passo, como ligar o WhatsApp oficial de uma clínica no Jornada usando a
**WhatsApp Cloud API** da Meta com o **número da própria clínica**. Ele cobre o que se faz na Meta, o que se cola
no Jornada, custos, LGPD, limites e solução de problemas.
Código: `apps/api/src/modules/whatsapp/` e `apps/web/src/modules/whatsapp/`. Contrato: `docs/MODULES.md →
Módulo whatsapp`. Detalhes técnicos: `docs/modules/whatsapp.md`.

> **Atualizado em 11/12/2026.** A Meta muda nomes de menus com frequência. Onde aparece **(confirme no painel da
> Meta)**, o caminho pode estar diferente na sua tela: procure pelo termo equivalente. Valores de preço e de limite
> mudam: a referência é sempre a página oficial da Meta.

## Sumário

1. [Como funciona](#1-como-funciona)
2. [Antes de começar](#2-antes-de-começar)
3. [Passo a passo na Meta](#3-passo-a-passo-na-meta)
4. [Conectar no Jornada](#4-conectar-no-jornada)
5. [Modelos de mensagem](#5-modelos-de-mensagem)
6. [Forma de pagamento e custos](#6-forma-de-pagamento-e-custos)
7. [Verificação da empresa e limite de 250 pessoas por dia](#7-verificação-da-empresa-e-limite-de-250-pessoas-por-dia)
8. [LGPD, política da Meta e armazenamento no Brasil](#8-lgpd-política-da-meta-e-armazenamento-no-brasil)
9. [Solução de problemas](#9-solução-de-problemas)
10. [Limitações do modo manual](#10-limitações-do-modo-manual)
11. [Migrar depois para o botão “Conectar” (Embedded Signup)](#11-migrar-depois-para-o-botão-conectar-embedded-signup)
12. [Para quem opera a instalação](#12-para-quem-opera-a-instalação)

---

## 1. Como funciona

```
 Paciente (WhatsApp) ──▶ Meta (Cloud API) ──webhook──▶ Jornada ──▶ conversa no chat da clínica
 Equipe no Jornada  ──▶ Jornada ──Graph API──▶ Meta ──▶ Paciente (WhatsApp)
```

- **Modo manual:** cada clínica tem o **próprio app na Meta**, dentro do **próprio portfólio empresarial**, e o
  **próprio número**. A clínica paga a Meta diretamente. O Jornada não tem app nem segredo de plataforma na Meta.
- No Jornada a clínica cola quatro dados: **WABA ID**, **Phone Number ID**, **token permanente** de um usuário do
  sistema e **App Secret** do app. Token e App Secret ficam **criptografados** no servidor (AES-256-GCM) e nunca
  aparecem de novo na tela.
- O Jornada gera, por clínica, uma **URL de retorno (webhook)** e um **token de verificação**, que são colados no
  app da Meta. Cada evento recebido tem a assinatura conferida com o App Secret da clínica.
- As mensagens caem **na mesma conversa do chat** que a paciente já tem no app. A equipe responde no Jornada:
  dentro da janela de 24 horas a resposta sai pelo WhatsApp; fora dela, só **modelos aprovados** pela Meta
  (lembrete de compromisso, orientações pendentes, “nova mensagem” e convite do app).
- Mensagens de números que não batem com uma única paciente vão para a fila **“A identificar”** (página “Números
  não identificados”), onde a equipe vincula o número a uma paciente ou cadastra uma nova.
- Nada sai para a paciente sem **autorização registrada** (opt-in) que nomeia a clínica. Ela pode parar a
  qualquer momento respondendo **PARAR**, **SAIR**, **STOP** ou **CANCELAR** (lista configurável) ou desligando a
  opção em **Conta** no app.

## 2. Antes de começar

Separe antes de começar (de preferência com quem tem acesso de administrador às contas da clínica):

| Item | Por quê |
| --- | --- |
| **Portfólio empresarial da clínica** na Meta (antigo “Gerenciador de Negócios”), em <https://business.facebook.com>, com o CNPJ da clínica. | O app, a conta do WhatsApp e a cobrança ficam no nome da clínica, não no da plataforma. |
| Uma pessoa com **perfil pessoal no Facebook** que seja administradora desse portfólio. | A Meta exige um perfil pessoal para administrar portfólios e apps. |
| Um **número de telefone** que receba SMS ou ligação e **não esteja em uso** no aplicativo WhatsApp nem no WhatsApp Business do celular. | No modo manual o número fica só na Cloud API (sem coexistência, veja a [seção 10](#10-limitações-do-modo-manual)). |
| **Cartão de crédito** (ou outra forma aceita pela Meta) para a conta do WhatsApp. | Sem forma de pagamento a Meta não entrega mensagens pagas (lembretes e modelos). |
| Documentos para a **verificação da empresa**: cartão CNPJ, contrato social ou documento equivalente, comprovante de endereço ou telefone no nome da empresa, e o site/domínio da clínica. | Sem verificação o número fica limitado a 250 pessoas por dia em mensagens iniciadas pela clínica. |
| Uma **URL de política de privacidade** da clínica (pode ser uma página do site). | A Meta pede essa URL para colocar o app em modo ativo. |
| O módulo **WhatsApp ligado** para a clínica no Jornada (Plataforma → Clínicas → a clínica → Módulos; depende do módulo Mensagens). | Sem o módulo ligado a página Configurações → WhatsApp não aparece. |
| O **domínio da clínica** no Jornada com **HTTPS válido**. | A Meta só aceita webhook em HTTPS com certificado válido. |

> **Quem faz o quê.** O operador da plataforma pode fazer tudo isso pela clínica, desde que a clínica o adicione
> ao portfólio dela (Configurações do negócio → Usuários → Pessoas → Convidar, com acesso de administrador
> **(confirme no painel da Meta)**). Prefira que a clínica continue dona do portfólio e da cobrança.

## 3. Passo a passo na Meta

### 3.1 Criar o app

1. Entre em <https://developers.facebook.com/apps> com o perfil administrador do portfólio da clínica.
2. **Criar app** → no caso de uso, escolha **“Conectar-se com clientes pelo WhatsApp”** (ou “WhatsApp”) → tipo
   **Negócios** **(confirme no painel da Meta)**.
3. Dê um nome reconhecível (ex.: “Jornada — Clínica Fadel”), informe um e-mail de contato e **vincule ao portfólio
   empresarial da clínica**.
4. Ao final, o app abre com o produto **WhatsApp** adicionado. Se não abrir, adicione o produto WhatsApp no
   painel do app.

> Use **o portfólio da clínica**. Um app criado no portfólio de outra empresa (por exemplo, o da plataforma)
> coloca a conta do WhatsApp e a cobrança no nome errado.

### 3.2 Adicionar e verificar o número da clínica

1. No app: **WhatsApp → Configuração da API** (em inglês, *API Setup*) **(confirme no painel da Meta)**. A Meta
   mostra um número de teste: ele **não** serve para pacientes.
2. Clique em **Adicionar número de telefone** e preencha:
   - **Nome de exibição** (o nome que a paciente vê). Precisa ter relação clara com o nome da clínica (ex.:
     “Clínica Fadel”). A Meta analisa o nome e pode reprovar nomes genéricos.
   - Categoria (ex.: Saúde/Medicina), fuso e descrição.
   - O **número** e a forma de verificação (SMS ou ligação). Digite o código recebido.
3. O número **não pode** estar ativo no app WhatsApp ou WhatsApp Business. Se estiver, a clínica precisa antes
   apagar a conta do WhatsApp no celular (WhatsApp → Configurações → Conta → Apagar conta **(confirme no
   aplicativo)**). **Isso apaga o histórico do aplicativo**: faça backup ou use um número novo.
4. **Registrar o número na Cloud API com armazenamento no Brasil.** Em alguns fluxos a Meta já registra o número
   ao adicioná-lo; em outros ele fica “pendente” até o registro. Recomendamos registrar você mesmo, já pedindo o
   **armazenamento local no Brasil** ([seção 8](#83-armazenamento-dos-dados-no-brasil)). Com o token do passo 3.3 e
   o Phone Number ID do passo 3.4:

   ```bash
   curl -X POST "https://graph.facebook.com/v25.0/<PHONE_NUMBER_ID>/register" \
     -H "Authorization: Bearer <TOKEN_PERMANENTE>" \
     -H "Content-Type: application/json" \
     -d '{"messaging_product":"whatsapp","pin":"<PIN_DE_6_DIGITOS>","data_localization_region":"BR"}'
   ```

   - O `pin` é a **verificação em duas etapas** do número. Se ainda não existe, ele é criado com esse valor; se já
     existe, precisa ser o mesmo. Guarde o PIN em local seguro (cofre de senhas da clínica).
   - Resposta esperada: `{"success":true}`. Se o número já estava registrado sem armazenamento local, a Meta pode
     pedir para cancelar o registro (`/deregister`) e registrar de novo **(confirme na documentação da Meta)**.
   - O Jornada **não** registra o número nem guarda o PIN: este passo é feito uma vez, fora do Jornada.

### 3.3 Usuário do sistema e token permanente

O token temporário que aparece na Configuração da API expira em horas: **não use**.

1. Em <https://business.facebook.com/settings>: **Usuários → Usuários do sistema → Adicionar**
   **(confirme no painel da Meta)**. Nome: “Jornada”. Função: **Administrador**.
2. Selecione o usuário criado → **Atribuir ativos**:
   - **Apps** → o app do passo 3.1 → controle total (gerenciar app);
   - **Contas do WhatsApp** → a conta da clínica → controle total.
3. **Gerar novo token** → escolha o app → validade **Nunca** (sem expiração) → marque as permissões
   **`whatsapp_business_messaging`** e **`whatsapp_business_management`** → Gerar.
4. **Copie o token na hora** (a Meta não mostra de novo) e guarde no cofre de senhas da clínica.

> Se um dia o token for revogado (troca de administrador, remoção do usuário do sistema, mudança de senha com
> “sair de todas as sessões”), o Jornada avisa os administradores da clínica e mostra a conta em erro. Gere outro
> token igual e cole em **Alterar credenciais**.

### 3.4 Copiar os IDs e a chave secreta

| Dado | Onde fica na Meta **(confirme no painel da Meta)** |
| --- | --- |
| **ID da conta do WhatsApp Business (WABA ID)** | App → WhatsApp → Configuração da API, no bloco do número (também em WhatsApp Manager → Configurações da conta). |
| **Identificação do número (Phone Number ID)** | Mesma tela, logo abaixo do número escolhido. **Não é o telefone**: é um número longo. |
| **Chave secreta do app (App Secret)** | App → **Configurações do app → Básico** → Chave secreta do app → Mostrar (pede a senha do Facebook). |

### 3.5 Deixar o app em modo ativo

1. App → **Configurações do app → Básico**: preencha a **URL da política de privacidade** (e a categoria do app).
2. No topo do painel, mude o app de **Desenvolvimento** para **Ativo** (*Live*) **(confirme no painel da Meta)**.

Com o app em desenvolvimento a Meta pode não entregar ao webhook os eventos de números reais.

## 4. Conectar no Jornada

Quem faz: um administrador da clínica (permissão de gerenciar o WhatsApp), em
**Painel → Configurações → WhatsApp** (`/painel/configuracoes/whatsapp`).

![Configurações do WhatsApp antes de conectar](screenshots/whatsapp/staff-settings-connect.png)

### 4.1 Credenciais

1. Em **Conectar o número da clínica**, preencha WABA ID, Phone Number ID, token permanente e App Secret.
2. Clique em **Conectar**. O Jornada confere na Meta, nesta ordem:
   - se o token lê o número (e traz nome verificado, qualidade e limite);
   - se o número pertence à WABA informada;
   - e inscreve o app nos eventos da WABA (`subscribed_apps`).
3. Deu certo: aparece **Número conectado** e o cartão da conta mostra número, nome, qualidade e limite.
   Deu errado: a mensagem diz o motivo e o código da Meta ([seção 9](#9-solução-de-problemas)).

![Erro ao conectar](screenshots/whatsapp/staff-settings-connect-error.png)

Para trocar credenciais depois, use **Alterar credenciais**. No mesmo número, token e App Secret podem ficar em
branco (o Jornada mantém os guardados). Um número da mesma instalação só pode estar conectado a uma clínica.

### 4.2 Webhook

1. Ainda na página, no cartão **Webhook (recebimento de mensagens)**, copie a **URL de retorno** e o **token de
   verificação**. O token aparece **uma vez só**: se perder, use **Gerar novo token** (o anterior deixa de valer).
2. Na Meta: app → **WhatsApp → Configuração** (*Configuration*) → **Webhook → Editar** **(confirme no painel da
   Meta)**. Cole a URL em “URL de retorno de chamada” e o token em “Verificar token” → **Verificar e salvar**.
3. Ainda em Webhook, em **Campos do webhook**, clique em **Gerenciar** e **assine**:
   - `messages` (obrigatório: mensagens e status de entrega);
   - `message_template_status_update`, `template_category_update`, `phone_number_quality_update` e
     `account_update` (avisos de modelos, qualidade e conta), quando aparecerem na lista.
4. Volte ao Jornada: a situação do webhook passa a mostrar **URL verificada pela Meta em …**. Peça para alguém
   mandar um “oi” para o número da clínica: deve aparecer **Último evento recebido …** e a mensagem cai no chat
   (ou na fila “A identificar”, se o número não for de uma paciente cadastrada).

A URL tem a forma `https://<domínio da clínica>/api/m/whatsapp/public/webhook/<id-aleatório>`. Ela não expõe a
clínica, e um evento com assinatura errada é recusado (401) sem ser processado.

### 4.3 Conferir e ajustar

- **Testar conexão** consulta a Meta de novo e atualiza qualidade e limite.
- O **Passo a passo** da página marca sozinho o que dá para conferir (credenciais, webhook verificado, modelos
  aprovados); os itens que só a Meta confirma contam como feitos quando o número está funcionando.
- Em **Como o WhatsApp funciona na clínica** a clínica escolhe: respostas da equipe pelo WhatsApp, aviso também no
  app, receber fotos/áudios/documentos, lembretes de compromissos e de orientações pelo WhatsApp, convite do app
  pelo WhatsApp, palavras de saída, versão do texto de autorização, o que fazer com números desconhecidos e a
  resposta automática para eles.
- **Desconectar** pede para digitar `DESCONECTAR`. Nada mais sai nem entra pelo WhatsApp; o histórico continua no
  app. O app, a conta e o número continuam na Meta (apague lá, se for o caso).

![Configurações do WhatsApp conectado](screenshots/whatsapp/staff-settings-whatsapp.png)

## 5. Modelos de mensagem

Fora da janela de 24 horas a Meta só aceita **modelos aprovados**. O Jornada traz quatro, em português, categoria
**Utilidade**, **sem dado clínico** (nunca procedimento, exame ou resultado):

| Modelo | Quando sai | Conteúdo |
| --- | --- | --- |
| `jr_lembrete_compromisso` | Lembrete automático da agenda (se ligado) ou envio manual da equipe | Nome, clínica, data e hora + botões “Confirmar presença” e “Preciso remarcar” (a resposta atualiza o compromisso como no app). |
| `jr_orientacoes_pendentes` | Lembrete de tarefas da jornada (se ligado) ou envio manual | Nome, clínica + botão que abre as orientações no app. |
| `jr_nova_mensagem` | Envio manual da equipe para reabrir a conversa | Avisa que a clínica quer falar com a paciente; a resposta reabre a janela. |
| `jr_convite` | Convite do app pelo WhatsApp (se ligado) | Nome, clínica + botão com o link do convite. |

1. Depois de conectar, o Jornada **cria os modelos na WABA sozinho**. Se algum falhar, use **Criar modelos na
   Meta** no cartão **Modelos de mensagem**.
2. A Meta analisa cada modelo (de minutos a 24 horas, às vezes mais). O status aparece no cartão e é atualizado
   pelo webhook e por uma sincronização diária. **Sincronizar** força a leitura.
3. Reprovado (`REJECTED`), pausado (`PAUSED`) ou desativado: os administradores recebem aviso e o cartão mostra o
   motivo informado pela Meta. Pausa costuma vir de baixa qualidade (muitas pacientes bloqueando ou denunciando):
   reveja quem está recebendo lembretes.
4. A Meta pode **mudar a categoria** de um modelo (por exemplo, de Utilidade para Marketing). Isso muda o preço e
   pode trazer o erro 131049. Não edite os modelos `jr_*` na Meta: o texto precisa bater com o que o Jornada envia.

Para enviar um modelo à mão: na conversa, **Enviar modelo** (escolha o compromisso, quando houver, e confira a
prévia, que é exatamente o texto que a paciente recebe). Na agenda, **Enviar lembrete pelo WhatsApp** abre o mesmo
diálogo já com o compromisso.

O convite do app (`jr_convite`) sai pela ficha da paciente: **Consentimento WhatsApp** → **Enviar convite**. O
bloco só aparece para quem pode convidar pacientes e quando a paciente já autorizou o WhatsApp; o envio ainda exige
a opção **Permitir enviar o convite do app pelo WhatsApp** ligada, o modelo aprovado e uma paciente que ainda não
criou o acesso (se faltar algo, o Jornada diz o quê). Cada envio gera um link novo e o anterior deixa de valer.
Quando o servidor informa que o convite não sairia agora (`inviteAvailable: false`: opção desligada, modelo não
aprovado, conta bloqueada ou paciente que já tem acesso), o bloco nem aparece. Servidores antigos, que não mandam
essa informação, mantêm o comportamento de antes: o bloco aparece e o motivo vem ao enviar.

Na conversa, a faixa do WhatsApp (janela de 24 h, consentimento) e a chave **Responder só pelo app** ocupam
pouco espaço no celular: a explicação da faixa e o selo de consentimento ficam atrás do botão **Ver detalhes do
WhatsApp**, e a descrição da chave só aparece da largura de tablet para cima (o leitor de tela lê as duas sempre).
Os botões **Enviar modelo** e **Registrar consentimento** continuam visíveis. A chave some quando o número da
clínica está desconectado (`connected: false` nas configurações públicas do módulo).

Na caixa de Mensagens, a prévia de uma mensagem do sistema (cópia de um modelo enviado, lembrete, resposta
automática) começa com **Clínica:**. A lista não sabe o tipo de cada mensagem; dentro da conversa, a resposta
automática continua identificada como “Resposta automática”.

O número da clínica aparece no mesmo formato dos telefones das pacientes (`+55 (11) 4000-1234`) em toda a
interface; números de fora do Brasil ficam como a Meta mostra. Os campos dos modelos têm nomes em português
(**Primeiro nome**, **Nome da clínica**, **Data**, **Hora**).

![Diálogo de modelo](screenshots/whatsapp/staff-template-dialog.png)

## 6. Forma de pagamento e custos

### 6.1 Forma de pagamento

A cobrança é da Meta direto para a clínica. Em <https://business.facebook.com/settings> → **Contas → Contas do
WhatsApp → a conta → Configurações → Pagamento** (ou WhatsApp Manager → **Cobrança e pagamentos**)
**(confirme no painel da Meta)**, adicione o cartão. Sem forma de pagamento válida a Meta recusa as mensagens
pagas (erro 131042: o Jornada mostra o aviso na conta e na mensagem).

### 6.2 Custos (referência de dezembro de 2026)

**Página oficial, sempre atual: <https://developers.facebook.com/docs/whatsapp/pricing>.** O Jornada não guarda
preços: os valores abaixo são só uma referência e mudam.

- Desde 1/7/2025 a Meta cobra **por mensagem entregue**, conforme a **categoria do modelo** e o país da paciente.
- Desde 1/10/2026:
  - mensagens livres de atendimento (respostas dentro da janela de 24 horas) são cobradas **depois de 1.000
    grátis por número por mês**;
  - modelos de **Utilidade** enviados com a janela aberta **voltaram a ser cobrados**.
- Valores de referência para o Brasil informados em outubro de 2026 (confirme no painel da Meta):
  - Utilidade, autenticação e atendimento: cerca de **US$ 0,0068** por mensagem (≈ R$ 0,035);
  - Marketing: cerca de **US$ 0,0625** (≈ R$ 0,32).
- Na prática da clínica: cada lembrete, orientação, “nova mensagem” e convite é uma mensagem de **Utilidade**.
  Respostas da equipe dentro da janela entram na franquia de atendimento. O consumo aparece no WhatsApp Manager
  (**Insights**/**Análises** **(confirme no painel da Meta)**).
- Para gastar menos: deixe os lembretes de orientações desligados se a jornada já avisa pelo app (padrão), e
  use **Responder só pelo app** quando a paciente também usa o app.

## 7. Verificação da empresa e limite de 250 pessoas por dia

- Enquanto a empresa da clínica **não for verificada**, a Meta limita as mensagens **iniciadas pela clínica**
  (modelos) a **250 pessoas diferentes em 24 horas**. Respostas dentro da janela não contam.
- Para verificar: <https://business.facebook.com/settings> → **Central de segurança → Verificação da empresa →
  Iniciar verificação** **(confirme no painel da Meta)**. Informe razão social, CNPJ, endereço e telefone iguais
  aos documentos, e confirme por e-mail do domínio, telefone ou documento. Leva de dias a semanas.
- Depois da verificação (e com o nome de exibição aprovado e boa qualidade) o limite sobe por níveis (1.000,
  10.000, 100.000, ilimitado). As regras de subida e a forma de contagem mudam de tempos em tempos (a Meta passou a
  contar o limite por portfólio em vez de por número **(confirme no painel da Meta)**): veja o nível atual no cartão da conta no Jornada
  (**Testar conexão** atualiza) e no WhatsApp Manager.
- Mais de um número no mesmo portfólio: o limite pode ser compartilhado.

## 8. LGPD, política da Meta e armazenamento no Brasil

### 8.1 Papéis

- **Clínica**: controladora dos dados das pacientes (decide o uso do WhatsApp e responde por ele).
- **Plataforma (Jornada)**: operadora (trata os dados por conta da clínica).
- **Meta**: suboperadora, com **transferência internacional**. As cláusulas-padrão da ANPD (Resolução CD/ANPD
  nº 19/2024) estão incorporadas aos termos da Meta para o WhatsApp Business. A clínica deve citar o WhatsApp
  (Meta) na própria política de privacidade.

### 8.2 O que o Jornada faz para cumprir

- **Consentimento antes de qualquer envio**: modelos e lembretes só saem com a autorização registrada (texto que
  **nomeia a clínica**, versão, hash do texto, data, IP, aparelho e canal: app, convite, equipe com observação
  obrigatória, ou palavra-chave). Respostas livres só dentro da janela aberta pela própria paciente.
- **Saída imediata**: PARAR/SAIR/STOP/CANCELAR (configurável) ou o interruptor em **Conta** no app. Depois disso
  nada mais sai pelo WhatsApp até ela autorizar de novo.
- **Sem dado clínico no WhatsApp**: modelos só com nome, clínica, data e hora; exames, fotos clínicas e
  orientações ficam no app. A equipe não deve pedir CPF, cartão ou senha pelo chat (regra da Meta e boa prática).
- **Mínimo de dados guardados**: o conteúdo das mensagens fica só na conversa do chat (como as do app). As
  tabelas do WhatsApp guardam metadados (ids, status, erros); conteúdo só fica guardado para números ainda “A
  identificar” e é apagado ao vincular. Os trabalhos em fila com conteúdo são apagados 1 hora depois.
- **Direitos do titular**: exportação e anonimização da paciente incluem contato, histórico de consentimento e
  metadados das mensagens. A prova de consentimento (datas, versão, hash) sobrevive à anonimização.
- **Troca de telefone** revoga a autorização do número anterior.
- Token e App Secret ficam criptografados; o verify token só como hash; os logs mascaram assinatura e tokens.

### 8.3 Armazenamento dos dados no Brasil

A Cloud API oferece **armazenamento local** (*local storage*): a Meta guarda as mensagens em repouso num país
escolhido, e o Brasil está entre os disponíveis **(confirme na documentação da Meta)**. Recomendamos ativar:

- no registro do número, com `"data_localization_region":"BR"` (passo 3.2, item 4); ou
- pelo WhatsApp Manager, nas configurações do número, se a opção aparecer **(confirme no painel da Meta)**.

Mesmo com armazenamento local, dados em trânsito e em uso podem passar por outros países: registre isso na
avaliação de impacto da clínica. Se a Meta oferecer um modo sem armazenamento de conteúdo para a Cloud API,
ele também atende; o Jornada funciona igual nos dois casos.

### 8.4 Política da Meta (resumo)

- Use o WhatsApp para **logística** (agendamento, lembretes, recados), não para telemedicina nem para enviar dado
  de saúde sensível.
- Só mande modelos para quem autorizou e ofereça sempre um caminho para falar com uma pessoa.
- Não use bibliotecas ou extensões que imitam o WhatsApp Web: risco de banimento do número. O Jornada usa só a
  API oficial.
- Políticas: WhatsApp Business Messaging Policy e Termos Comerciais da Meta (links no painel da Meta).

## 9. Solução de problemas

### 9.1 Ao conectar (cartão de credenciais)

| Mensagem no Jornada | O que fazer |
| --- | --- |
| **A Meta recusou as credenciais** + token inválido (códigos 190, 102, 10, 200) | Token expirado, revogado ou sem as duas permissões. Gere o token do usuário do sistema de novo (passo 3.3) com validade “Nunca”. |
| Phone Number ID inválido | Você colou o telefone em vez do Phone Number ID, ou o usuário do sistema não tem acesso à conta do WhatsApp (atribua o ativo). |
| O número não pertence a essa WABA | WABA ID e Phone Number ID de contas diferentes: copie os dois da mesma tela (passo 3.4). |
| Não foi possível inscrever o app nos eventos | O usuário do sistema precisa de controle total na conta do WhatsApp e no app. |
| **Não foi possível falar com a Meta** | A Meta não respondeu (rede, firewall ou instabilidade). Nada foi recusado: tente de novo e confira a saída HTTPS do servidor para `graph.facebook.com`. |
| Número já conectado em outra clínica | Cada número só serve uma clínica na instalação. Desconecte na outra clínica primeiro. |

### 9.2 Webhook

| Sintoma | Causa provável |
| --- | --- |
| A Meta diz que não validou a URL | Token de verificação errado (gere outro e cole de novo), domínio sem HTTPS válido ou que não aponta para o servidor, ou o módulo desligado. |
| “URL verificada”, mas nenhuma mensagem chega | Campo `messages` não assinado, app em modo de desenvolvimento (passo 3.5) ou o app não está inscrito na WABA (salvar de novo em **Alterar credenciais** refaz a inscrição). |
| Eventos recusados com 401 nos logs | O App Secret colado não é do mesmo app que envia o webhook. Cole o App Secret certo em **Alterar credenciais**. |
| A mensagem não aparece na conversa | O número não bate com uma única paciente: veja **A identificar**. Telefones são comparados com e sem o 9º dígito. |

### 9.3 Códigos de erro da Meta em mensagens

Na conversa, a mensagem da equipe fica marcada com **Falhou**; o motivo em português e o código da Meta aparecem
ao passar o mouse sobre a marca (e são lidos por leitores de tela). A mensagem continua no app da paciente.

| Código | Significado | O que fazer |
| --- | --- | --- |
| **131047** | Janela de 24 horas expirada. | Envie um modelo (**Enviar modelo**). Quando a paciente responder, a janela reabre. |
| **131026** | Não entregável: o número pode não ter WhatsApp, não ter aceitado os termos novos ou usar versão antiga do app. | Confirme o número com a paciente; use o app. A Meta não diz o motivo exato (inclusive bloqueio). |
| **131049** | A Meta segurou a mensagem para preservar o engajamento (limite de mensagens de marketing por pessoa). | Confira se algum modelo virou Marketing ([seção 5](#5-modelos-de-mensagem)); tente mais tarde. |
| **131056** | Muitas mensagens para o mesmo número em pouco tempo (limite por par). | Aguarde alguns segundos ou minutos; o Jornada tenta de novo sozinho. |
| **131042** | Problema de pagamento. | Cadastre ou regularize a forma de pagamento ([seção 6](#6-forma-de-pagamento-e-custos)). |
| **131031** | Conta do WhatsApp Business bloqueada ou restrita. | Veja o motivo no WhatsApp Manager (Qualidade da conta) e peça revisão à Meta. |
| **190** | Token inválido ou expirado. | Gere outro token (passo 3.3) e cole em **Alterar credenciais**. Os administradores recebem aviso. |
| **100** | Parâmetro inválido (algum campo da chamada não foi aceito). | Normalmente versão da Graph API ou id errado; confira o Phone Number ID. Se persistir, anote o horário e chame o suporte da plataforma. |
| **132000** | Quantidade de parâmetros do modelo não confere. | O modelo foi editado na Meta: apague e use **Criar modelos na Meta**. |
| **132001** | Modelo não existe ou não está aprovado em pt_BR. | **Criar modelos na Meta** / **Sincronizar** e aguarde a aprovação. |
| **132005** | Texto do modelo grande demais depois de preenchido. | Nome da paciente ou da clínica muito longo; encurte o nome de exibição da marca. |
| **132007** | Conteúdo do modelo viola a política. | Não edite os modelos `jr_*`; veja o motivo no WhatsApp Manager. |
| **132012** | Formato de parâmetro inválido. | Raro (o Jornada já limpa quebras de linha); chame o suporte da plataforma. |
| **132015 / 132016** | Modelo pausado / desativado por qualidade. | Reveja quem recebe lembretes; peça revisão na Meta ou aguarde a reativação. |
| **133010** | Número não registrado na Cloud API. | Registre o número (passo 3.2, item 4). |

Erros de rede, 5xx, 429 e limites temporários são reenviados automaticamente (até 5 tentativas).

> O Jornada lê as respostas da Meta de forma **tolerante**: um status, nível de limite ou qualidade que a Meta
> passe a usar e o Jornada ainda não conheça aparece como “Desconhecido” ou com o texto original, sem quebrar a
> página. Os nomes desses campos foram conferidos com a documentação conhecida até 2026 e não com uma conta real
> nesta versão: teste com a primeira clínica antes de abrir para todas.

## 10. Limitações do modo manual

- **Sem coexistência**: o número não pode ser usado ao mesmo tempo no aplicativo WhatsApp Business do celular.
  A coexistência só existe pelo Embedded Signup de um provedor de tecnologia (fora desta versão).
- **Um número por clínica.**
- Cada clínica cria e mantém o próprio app na Meta (token, App Secret, modo ativo). Trocar o administrador do
  portfólio pode revogar o token.
- Sem ligações (Calling API), pagamentos pelo WhatsApp, Marketing Messages API ou robô de atendimento.
- O Jornada não registra o número nem guarda o PIN de duas etapas (passo 3.2).
- O texto para a paciente cita “PARAR” mesmo que a clínica mude as palavras de saída (as palavras configuradas
  continuam valendo).

## 11. Migrar depois para o botão “Conectar” (Embedded Signup)

Numa próxima versão a plataforma pode virar **provedor de tecnologia** da Meta (verificação da empresa da
plataforma, análise das permissões `whatsapp_business_management` e `whatsapp_business_messaging`, configuração do
Embedded Signup). Aí a clínica conecta com um botão, sem criar app nem copiar token. O que muda e o que fica:

- O Jornada já guarda o **modo** da conta (`manual`, `demo`; futuramente `embedded`). Conversas, consentimentos,
  contatos, fila e histórico de envios **continuam**: o canal do chat é o mesmo.
- A **WABA, o número e os modelos são da clínica** e continuam na Meta. No Embedded Signup a clínica escolhe a
  mesma WABA e o mesmo número; os modelos aprovados seguem valendo.
- Depois de migrar, a clínica pode remover a inscrição do app próprio na WABA e apagar o app manual.
- A coexistência com o aplicativo WhatsApp Business passa a ser possível nesse fluxo.
- Até lá, o modo manual é o caminho oficial e suportado.

## 12. Para quem opera a instalação

- Variáveis em `deploy/.env.example`:
  - `WHATSAPP_GRAPH_VERSION` (padrão `v25.0`; troque só depois de testar; a Meta desativa versões antigas, por
    exemplo a v21 em janeiro de 2027);
  - `WHATSAPP_GRAPH_BASE_URL` (não mude em produção);
  - `WHATSAPP_FAKE_GATEWAY` (só desenvolvimento; com `NODE_ENV=production` o servidor não inicia se for `true`).
- **`APP_ENCRYPTION_KEY` não pode mudar**: os tokens e App Secrets das clínicas estão criptografados com ela.
  Trocar a chave obriga cada clínica a colar as credenciais de novo. Os backups do banco levam as credenciais
  criptografadas (sem a chave elas não servem).
- O servidor precisa de saída HTTPS para `graph.facebook.com` e para os endereços de mídia da Meta
  (`lookaside.fbsbx.com` e afins) para baixar fotos e áudios.
- A URL do webhook usa o domínio principal da clínica (`https://<domínio>`, ou o modelo
  `PUBLIC_BASE_URL_TEMPLATE` com `{domain}` no lugar do domínio, por exemplo `https://{domain}`). Só quando a
  clínica não tem nenhum domínio cadastrado ela cai em `https://PLATFORM_HOST`. Cadastre o domínio da clínica
  **antes** de conectar o número: se o domínio mudar depois, a URL muda e precisa ser colada de novo na Meta. O
  proxy deve repassar o corpo cru e não pode bloquear `POST` grandes (até 3 MiB); o Caddy de `deploy/` já faz
  isso.
- A Meta às vezes avisa “entregue” antes de o Jornada terminar de gravar o envio. Esses avisos são
  reprocessados sozinhos (3 tentativas em até ~1 min e meio); não é preciso fazer nada.
- Painel da plataforma (Plataforma → Clínicas → a clínica → Módulos → WhatsApp) mostra se a clínica conectou e
  qual número, sem acesso às credenciais.
- **Demonstração**: o seed liga o WhatsApp da clínica `fadel` com uma conta de demonstração (gateway falso, status
  simulados). Na página de configurações há um simulador para “receber” mensagens de uma paciente ou de um
  número desconhecido. Contas de demonstração não podem ser criadas pela API.

![Painel da plataforma](screenshots/whatsapp/platform-whatsapp.png)
