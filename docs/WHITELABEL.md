# Guia do operador — clínicas, domínios, aparência e módulos

Este guia é para **você, operador da plataforma**: quem cria as clínicas, aponta os domínios,
define a aparência de cada uma e decide quais módulos cada clínica usa. Tudo é feito pelo
**painel da plataforma**, sem mexer em código e sem reiniciar o servidor.

> Pré-requisito: a plataforma já está no ar (veja [`DEPLOY-HOSTINGER.md`](DEPLOY-HOSTINGER.md)).
> Os nomes de botões citados aqui podem variar ligeiramente na interface; os caminhos (URLs) são
> os definidos em [`ARCHITECTURE.md`](ARCHITECTURE.md).

---

## 1. Conceitos em 1 minuto

| Termo | O que é |
|---|---|
| **Plataforma** | A sua instalação (um VPS). Atende quantas clínicas você quiser. |
| **Clínica** (*tenant*) | Um cliente seu. Tem domínio(s), marca, cores, fontes, ícone do app, textos, equipe, pacientes e módulos próprios. Os dados de uma clínica nunca aparecem para outra. |
| **Domínio** | Endereço pelo qual pacientes e equipe acessam a clínica (ex.: `app.fadelclinic.com.br`). A clínica é identificada pelo domínio acessado. |
| **Módulo** | Um conjunto de funcionalidades que pode ser ligado ou desligado por clínica: `journey` (Jornada), `chat` (Mensagens), `agenda` (Agenda cirúrgica). |
| **PLATFORM_HOST** | O domínio do **seu** painel (ex.: `plataforma.seudominio.com.br`), definido no `deploy/.env`. |

Quem acessa o quê:

- `https://PLATFORM_HOST/plataforma` → **você** (administrador da plataforma);
- `https://<domínio da clínica>/painel` → equipe da clínica (admin, médicos, atendimento);
- `https://<domínio da clínica>/` → pacientes (app instalável).

---

## 2. Acessar o painel da plataforma

1. Crie o seu usuário de operador (uma vez), no servidor:
   ```bash
   cd ~/jornada
   ./deploy/scripts/create-platform-admin.sh
   ```
   Informe e-mail, nome e uma senha forte (mínimo 8 caracteres; recomendado 16+) — ou deixe a
   senha em branco para gerar uma aleatória, exibida uma única vez. Rodar de novo com o mesmo
   e-mail redefine a senha.
2. Acesse `https://PLATFORM_HOST/plataforma` e entre com esse e-mail e senha.

Você pode criar mais operadores repetindo o comando. Operadores **não** pertencem a nenhuma
clínica e não aparecem para as clínicas.

---

## 3. Criar uma clínica

Em **Clínicas → Nova clínica**, informe:

| Campo | Exemplo | Observações |
|---|---|---|
| Nome | `Fadel Serviços Médicos Ltda` | Nome **cadastral/interno**: aparece só no painel da plataforma, na lista de clínicas e em logs. Pacientes e equipe veem o **nome da marca** (seção 5.1), nunca este nome. Ao criar, a marca começa igual a este nome — ajuste em **Aparência** se a razão social for diferente do nome comercial. |
| Identificador (*slug*) | `fadel` | Letras minúsculas, números e hífen. É **permanente** (usado internamente e em logs). |
| Fuso horário | `America/Sao_Paulo` | Usado para “hoje”, contagem de dias até a cirurgia, lembretes e agenda. Clínicas no Norte/Nordeste podem precisar de outro fuso (ex.: `America/Manaus`, `America/Fortaleza`). |
| Domínio principal | `app.suaclinica.com.br` | Opcional aqui (dá para cadastrar depois, seção 4), mas **obrigatório para convidar o administrador** já na criação: o link do convite usa esse domínio. |
| Módulos | Jornada, Agenda… | Os módulos ligados desde o início (mudam depois na aba Módulos, seção 7). |
| Convidar o administrador da clínica | Nome e e-mail do gestor | Vem marcado. Ao criar, aparece o **link do convite** para copiar (sem SMTP, o convite não sai por e-mail). |
| Status | Ativa | “Suspensa” bloqueia o acesso de equipe e pacientes sem apagar dados (no detalhe da clínica). |

Ao criar, a clínica recebe o **tema padrão** (visual neutro do protótipo) e os módulos que você
escolher. Em seguida:

1. **Domínio** (seção 4);
2. **Aparência**, logo e ícone (seções 5 e 6);
3. **Módulos** e suas configurações (seção 7);
4. **Administrador da clínica** (se não convidou ao criar): cadastre o e-mail do gestor da clínica — o sistema gera um
   **link de convite** (válido por 7 dias), que pode ser enviado pelo WhatsApp ou, se o SMTP estiver
   configurado, por e-mail. Ele define a senha e, a partir daí, cadastra a própria equipe e os
   pacientes em `/painel`.

---

## 4. Domínio da clínica (com HTTPS automático)

Cada clínica precisa de pelo menos um domínio. Opções comuns:

| Opção | Exemplo | Quando usar |
|---|---|---|
| Subdomínio do site da clínica | `app.fadelclinic.com.br` | **Recomendado.** O paciente vê a marca da clínica no endereço. |
| Subdomínio seu | `fadel.seudominio.com.br` | Clínica sem domínio próprio, ou para testes. |
| Domínio dedicado | `jornadafadel.com.br` | Quando a clínica quer um endereço exclusivo para o app. |

### 4.1 Cadastrar o domínio na plataforma

Em **Clínicas → (clínica) → Domínios**, adicione o domínio:

- só o nome, **sem** `https://`, sem barra e sem porta: `app.fadelclinic.com.br`;
- marque um domínio como **principal** — ele é usado nos links de convite e nas notificações;
- uma clínica pode ter vários domínios (ex.: `app.fadelclinic.com.br` e `fadel.seudominio.com.br`);
- um domínio só pode pertencer a uma clínica.

### 4.2 Apontar o DNS

Quem administra o DNS do domínio (a clínica, a agência dela, ou você) cria **um** destes
registros:

| Situação | Tipo | Nome | Valor |
|---|---|---|---|
| Subdomínio (recomendado) | `CNAME` | `app` | `plataforma.seudominio.com.br` (o seu PLATFORM_HOST) |
| Subdomínio (alternativa) | `A` | `app` | IP do VPS (ex.: `203.0.113.10`) |
| Domínio raiz (`jornadafadel.com.br`) | `A` | `@` | IP do VPS |

- O `CNAME` para o PLATFORM_HOST tem a vantagem de que, se o IP do servidor mudar, só o seu
  registro precisa ser alterado.
- **Não** crie registro `AAAA` (IPv6) a menos que ele aponte para o IPv6 do **mesmo** VPS — um
  `AAAA` errado impede a emissão do certificado.
- Se o domínio usa **Cloudflare**, deixe o registro como **“DNS only”** (nuvem cinza). O proxy da
  Cloudflare (nuvem laranja) interfere na emissão do certificado.
- Domínios `.com.br` geridos no **Registro.br**: *Registro.br → seu domínio → DNS → Editar zona*
  (é preciso estar usando os servidores DNS do Registro.br; senão, edite no provedor indicado lá).
- Domínios na **Hostinger**: *hPanel → Domínios → (domínio) → DNS / Servidores de nomes →
  Gerenciar registros DNS*.

Conferir a propagação (no seu computador ou no servidor):

```bash
dig +short app.fadelclinic.com.br      # deve mostrar o IP do VPS (ou o CNAME e depois o IP)
```

Ou use <https://dnschecker.org>. A propagação costuma levar de minutos a algumas horas.

### 4.3 Certificado HTTPS

Não há nada para configurar. No **primeiro acesso** a `https://app.fadelclinic.com.br`, o Caddy
pergunta à aplicação se o domínio pertence a alguma clínica e, se sim, emite o certificado
Let's Encrypt na hora (leva alguns segundos; o primeiro carregamento pode demorar um pouco mais).
Domínios **não cadastrados** nunca recebem certificado — isso impede abuso do servidor.

Se o certificado não sair, veja a seção *Solução de problemas* do
[`DEPLOY-HOSTINGER.md`](DEPLOY-HOSTINGER.md#solução-de-problemas).

---

## 5. Aparência (white label)

Em **Clínicas → (clínica) → Aparência** (`/plataforma/clinicas/:id/aparencia`) você edita **toda**
a identidade visual. A **pré-visualização ao vivo** mostra as telas do paciente e do painel da
equipe enquanto você altera. Ao salvar, a mudança vale imediatamente para todos os acessos novos
(o app instalado pega a nova aparência ao ser reaberto).

### 5.1 Marca

| Campo | Exemplo | Onde aparece |
|---|---|---|
| Nome da marca | `Fadel Clinic` | Tudo o que o paciente vê: título da página, app instalado, e-mails, notificações e push, mensagens do chat (“Equipe Fadel Clinic”), lembretes e convites de agenda (.ics). |
| Nome curto | `Fadel` | Espaços pequenos. |
| Wordmark → texto | `FADEL CLINIC` | Logotipo em texto no topo do app e na barra lateral do painel (usado quando não há logo). Curto fica melhor: na barra lateral cabem ~12 caracteres por linha com o espaçamento padrão; um texto maior quebra em até 2 linhas e o resto vira “…”. |
| Wordmark → espaçamento | `0.32em` | Espaço entre letras (`em`, `rem` ou `px`). |
| Wordmark → peso | `600` | Espessura da fonte (100–900). |
| Wordmark → maiúsculas | sim | Força caixa alta. |

### 5.2 Cores

Cores em `#RRGGBB` (ou `rgb()`/`hsl()`). Cada cor é um *token* usado de forma consistente em todas
as telas — por isso trocar poucas cores já muda a identidade inteira.

| Token | Padrão | Uso |
|---|---|---|
| `bg` | `#F3F3F1` | Fundo geral das telas. |
| `surface` | `#FFFFFF` | Cards, painéis, campos. |
| `surfaceMuted` | `#ECECE9` | Fundos secundários, linhas de tabela, chips. |
| `border` | `#E4E4E0` | Bordas e divisores. |
| `text` | `#1F2321` | Texto principal. |
| `textMuted` | `#6C706E` | Texto secundário, legendas. |
| `primary` | `#2B302E` | Botão principal, card do procedimento, bolhas do paciente. |
| `primaryFg` | `#FFFFFF` | Texto sobre `primary`. |
| `accent` | `#C0592E` | Destaques: pendências, badges, etapa atual. |
| `accentSoft` | `#FBE9E0` | Fundo suave de destaques (ícones de tarefas, “Aguardando confirmação”). |
| `accentFg` | `#FFFFFF` | Texto sobre `accent`. |
| `success` / `successSoft` | `#2F6B48` / `#E6EEE8` | “Confirmado”, “Pré · tudo pronto”. |
| `warning` / `warningSoft` | `#A86A12` / `#FBF0DC` | Avisos. |
| `danger` / `dangerSoft` | `#B3261E` / `#FBE4E2` | Erros, cancelamentos. |
| `info` / `infoSoft` | `#45507A` / `#E2E7F2` | Informações, “Avaliação feita”. |
| `sidebarBg` | `#272C2A` | Barra lateral do painel da equipe. |
| `sidebarFg` | `#FFFFFF` | Texto da barra lateral. |
| `sidebarMuted` | `#A7ABA9` | Itens inativos da barra lateral. |
| `sidebarActive` | `#3A403D` | Item ativo da barra lateral. |
| `eventSurgery` / `eventSurgeryFg` | `#2B302E` / `#FFFFFF` | Cirurgias na agenda. |
| `eventConsult` / `eventConsultBorder` | `#E2E7F2` / `#9CA6C9` | Consultas na agenda. |
| `eventReturn` / `eventReturnBorder` | `#FBE9E0` / `#E2A383` | Retornos na agenda. |

Dicas de acessibilidade (contraste AA):

- texto normal precisa de contraste **≥ 4,5:1** com o fundo (`text` sobre `bg`/`surface`,
  `primaryFg` sobre `primary`, `accentFg` sobre `accent`, `sidebarFg` sobre `sidebarBg`);
- confira em <https://webaim.org/resources/contrastchecker/>;
- os pares `*Soft` são fundos claros: o texto sobre eles usa a cor forte correspondente.
- **Texto pequeno colorido é ajustado sozinho.** O app deriva uma versão “tinta” de `accent`, `success`,
  `warning`, `danger`, `info` e `textMuted`, só um pouco mais escura ou mais clara, até ficar legível
  (≥ 4,5:1) sobre o fundo `*Soft` correspondente e sobre `surface`, `bg` e `surfaceMuted`. Isso vale
  para etiquetas, avisos e legendas, com qualquer cor escolhida. Uma cor que já passa fica igual. As
  cores fortes de fundo (botões, barras) não mudam.
- O contador de não lidas (`accentFg` sobre `accent`) é texto curto em negrito e tem aviso a partir de 3:1.
  O padrão do protótipo dá 4,46:1. Para chegar a 4,5:1, escureça um pouco o `accent`.

### 5.3 Tipografia

| Campo | Exemplo | Observações |
|---|---|---|
| Fonte do texto | `'Montserrat', system-ui, sans-serif` | Lista de fontes CSS (a primeira disponível é usada). |
| Fonte dos títulos | `'Playfair Display', Georgia, serif` | Pode ser diferente da do texto (ex.: serifada para um visual mais clássico). |
| URL do Google Fonts | `https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700&display=swap` | Só são aceitas URLs de `fonts.googleapis.com`. Deixe vazio para usar apenas fontes do sistema. |
| Tamanho base | `16` | Em px (12–22). |

Como obter a URL: em <https://fonts.google.com>, escolha a(s) família(s) e os pesos → *Get font →
Get embed code* → copie só o endereço do `<link href="...">`. Use os **mesmos nomes** de família
nos campos de fonte.

### 5.4 Formas

| Campo | Padrão | Efeito |
|---|---|---|
| Raio dos cards | `22` | Arredondamento de cards e painéis (px). |
| Raio dos controles | `999` | Botões e chips. `999` = formato “pílula”; `8` = levemente arredondado; `0` = reto. |
| Raio dos campos | `14` | Campos de texto e busca. |

### 5.5 App instalado (PWA)

| Campo | Exemplo | Observações |
|---|---|---|
| Nome do app | `Fadel Clinic` | Nome completo (tela de instalação, multitarefa). |
| Nome curto | `Fadel` | Nome sob o ícone na tela de início. Mantenha **até ~12 caracteres** para não ser cortado. |
| Cor do tema | `#F3F3F1` | Cor da barra do navegador/sistema no Android e da barra de status. |
| Cor de fundo | `#F3F3F1` | Fundo da tela de abertura (splash) no Android. |

### 5.6 Textos da interface

Qualquer texto da interface pode ser trocado por clínica (por exemplo, “Sua jornada” → “Seu
tratamento”). Em **Textos**, informe a **chave** do texto e o novo valor; as chaves disponíveis
são as do dicionário padrão (núcleo e módulos) e aparecem no editor — por exemplo
`journey.home.title`. Alguns textos contêm marcadores de variáveis (como o nome do paciente);
mantenha os mesmos marcadores do texto original.

As **notificações enviadas pelo servidor** (lista de notificações do app e push) também entram
nessa lista, com chaves `notify.<tipo>.title` e `notify.<tipo>.body` — por exemplo
`notify.agenda.reminder.title` (padrão “Lembrete: {appointment}”; pode virar
“Lembrete da {clinic}”) ou `notify.journey.exam.approved.body`. Marcadores disponíveis: `{clinic}`
(nome da marca) e os que aparecem no texto padrão de cada notificação (`{when}`, `{exam}`,
`{appointment}`, `{patient}`…). Um marcador que não existe para aquela notificação aparece como
está, com as chaves; sem personalização, vale o texto padrão.

### 5.7 Regras de validação

Para segurança, o editor recusa cores fora dos formatos acima, fontes com caracteres especiais,
URLs de fontes fora do Google Fonts e textos com `<`, `>`, `{` ou `}` nos campos de marca.

---

## 6. Logo e ícone do app

Na mesma tela de **Aparência**:

| Arquivo | Recomendações |
|---|---|
| **Logo** | PNG com fundo transparente (ou SVG), horizontal, para fundos claros (cabeçalho do app). Se não houver logo, o *wordmark* em texto é usado. |
| **Logo para fundo escuro** | Versão clara do logo, para a barra lateral escura do painel. |
| **Ícone do app** | Imagem **quadrada**, de preferência **1024×1024 px** (mínimo 512×512), PNG. |

A partir do ícone enviado, a plataforma gera automaticamente todos os tamanhos: 192 px e 512 px
(Android), 512 px *maskable* (Android adaptativo), 180 px `apple-touch-icon` (iOS) e favicon de
32 px. **Sem upload**, é gerado um ícone com as **iniciais** da clínica sobre a cor `primary`.

Para o ícone ficar bonito em todos os aparelhos:

- deixe o símbolo dentro da **área central de ~80%** da imagem — o Android recorta o ícone em
  círculo/squircle;
- prefira **fundo sólido** (sem transparência): o iOS preenche áreas transparentes de preto;
- evite textos pequenos — o ícone aparece com cerca de 60 px na tela.

Atualização em aparelhos que **já instalaram** o app:

- **Android**: o Chrome atualiza nome e ícone sozinho, mas pode levar alguns dias;
- **iOS**: o ícone e o nome ficam “congelados” na instalação — o paciente precisa remover o app
  da tela de início e adicioná-lo de novo para ver o novo ícone.

Por isso, defina o ícone **antes** de divulgar o app aos pacientes.

---

## 7. Módulos

Em **Clínicas → (clínica) → Módulos** (`/plataforma/clinicas/:id/modulos`) você liga e desliga os
módulos e ajusta as configurações de cada um.

| Módulo | Chave | O que a clínica ganha |
|---|---|---|
| Jornada do paciente | `journey` | Caso cirúrgico (procedimento, cirurgião, data, local), etapas da jornada, orientações pré e pós-operatórias, exames exigidos e envio de exames/fotos pelo paciente; painel “Pacientes em acompanhamento”. |
| Mensagens | `chat` | Conversa em tempo real entre paciente e equipe, respostas rápidas, horário de atendimento, resposta automática fora do horário, notificações. |
| Agenda cirúrgica | `agenda` | Agenda de cirurgias, consultas e retornos por profissional; confirmação e pedido de remarcação pelo paciente; lembretes; sincronização com o Google Agenda. |

### 7.1 O que acontece ao ligar/desligar

- **Desligar** um módulo, para aquela clínica: some a aba do app do paciente, o item do menu do
  painel, os cards e painéis do Painel, as ações que ele fornecia em outras telas (ex.: “Abrir
  conversa” na agenda), as rotas da API (respondem `MODULE_DISABLED`) e os jobs (lembretes,
  sincronização). **Os dados não são apagados**: ao religar, tudo volta como estava.
- **Ligar** um módulo exige que os módulos dos quais ele depende estejam ligados (o painel avisa).
  Hoje os três módulos são independentes entre si — e se integram automaticamente quando estão
  ligados juntos (ex.: com `chat` ligado, a agenda também envia lembretes pela conversa; com
  `journey` ligado, o chat mostra o resumo clínico do paciente).
- A mudança vale na hora; usuários com o app aberto veem a mudança ao recarregar/reabrir.

Combinações típicas:

| Clínica | Módulos |
|---|---|
| Completa | `journey` + `chat` + `agenda` |
| Já usa WhatsApp para conversar | `journey` + `agenda` |
| Só acompanhamento pós-operatório | `journey` |

### 7.2 Configurações dos módulos

Cada módulo tem configurações por clínica. Algumas só você (operador) altera; outras o **admin da
clínica** também pode alterar em `/painel/configuracoes/...`.

**Mensagens (`chat`)** — nome da equipe exibido ao paciente (ex.: “Equipe Fadel”) e iniciais do
avatar (“FC”); horário de atendimento (texto exibido e horários por dia da semana); resposta
automática fora do horário (opcional); aviso de WhatsApp exibido no topo da conversa (opcional);
permitir anexos.

**Agenda (`agenda`)** — dias da semana de atendimento, início e fim do expediente, duração do
intervalo da grade (ex.: 30 min), quantas horas antes enviar lembretes (ex.: 24 h), privacidade
dos eventos enviados ao Google Agenda (nome e tipo / só o tipo / completo) e se o paciente pode
pedir remarcação. A conexão com o Google é feita pelo **admin da clínica** em
`/painel/configuracoes/agenda` (requer as credenciais do Google configuradas no servidor — veja
[`DEPLOY-HOSTINGER.md`](DEPLOY-HOSTINGER.md#google-agenda)).

**Jornada (`journey`)** — os conteúdos (procedimentos e modelos de jornada com etapas,
orientações e exames) são cadastrados pelo admin da clínica em `/painel/configuracoes/jornada`.

---

## 8. Suspender ou encerrar uma clínica

- **Suspender** (status “Suspensa”): ninguém da clínica consegue entrar; os dados ficam guardados.
  Reative quando quiser.
- **Remover um domínio**: o endereço deixa de abrir a clínica. O certificado antigo expira sozinho.
- Antes de qualquer remoção definitiva, faça um backup (`./deploy/scripts/backup.sh`) — dados de
  saúde têm obrigações legais de guarda (LGPD e normas do CFM).

---

## 9. Checklist de uma nova clínica

- [ ] Clínica criada (nome, slug, fuso horário).
- [ ] Domínio cadastrado e marcado como principal.
- [ ] DNS apontado (`dig +short <domínio>` mostra o IP do VPS).
- [ ] `https://<domínio>` abre com cadeado (certificado emitido).
- [ ] Aparência: marca, cores, fontes, formas, nome do app.
- [ ] Logo, logo para fundo escuro e ícone do app enviados (antes de divulgar aos pacientes!).
- [ ] Módulos ligados e configurados (nome da equipe e horário no chat; expediente na agenda).
- [ ] Admin da clínica convidado e com acesso ao `/painel`.
- [ ] (Agenda) Google Agenda conectado e profissionais mapeados aos calendários.
- [ ] Teste completo com um paciente de teste: convite → instalar o app → ativar notificações →
      receber uma mensagem/lembrete.

---

## 10. Como o paciente instala o app

Envie ao paciente o link de convite (gerado no painel ao cadastrá-lo). Depois de definir a senha:

- **Android (Chrome)**: toque em **Instalar app** no aviso que aparece, ou no menu **⋮ → Instalar
  app** (ou *Adicionar à tela inicial*).
- **iPhone (Safari)**: toque em **Compartilhar** (quadrado com seta para cima) → **Adicionar à Tela
  de Início** → **Adicionar**. Depois, abra o app **pelo ícone** e toque em **Ativar
  notificações** (no iPhone, as notificações só funcionam com o app instalado, iOS 16.4 ou mais
  recente).
- **iPhone com Chrome, Firefox ou Edge**: o botão **Compartilhar** fica na barra de endereço. Os passos são
  os mesmos (iOS 16.4 ou mais recente).
- **Link aberto dentro do Instagram, Facebook ou outro app**: esse navegador interno não instala.
  Toque no menu **⋯** e escolha **Abrir no Safari** (ou no navegador). O app mostra esse passo antes dos
  outros.
- **Sem internet**: o app instalado abre e avisa que está sem conexão. Ele entra sozinho quando a
  internet volta. Os dados de saúde não ficam guardados no aparelho.

Mensagem pronta para enviar pelo WhatsApp (ajuste o nome da clínica):

> Olá! Este é o app da **Fadel Clinic** para acompanhar a sua cirurgia: orientações, exames,
> mensagens com a equipe e seus horários. Toque no link para criar sua senha: *(link do convite)*.
> Depois, instale o app: no **Android**, toque em “Instalar app”; no **iPhone**, abra no
> **Safari**, toque em **Compartilhar → Adicionar à Tela de Início**. Abra pelo ícone e ative as
> notificações.

---

## 11. Perguntas frequentes

**Posso ter uma clínica sem domínio próprio?**
Sim: crie um subdomínio seu (ex.: `fadel.seudominio.com.br`) apontando para o VPS e cadastre-o na
clínica.

**Trocar a aparência afeta pacientes que já usam o app?**
Cores, fontes, logo e textos mudam na próxima abertura do app. O ícone e o nome sob o ícone
seguem as regras da seção 6.

**Posso mudar o slug depois?**
Não é recomendado: ele identifica a clínica internamente. Mude o nome à vontade.

**Desligar um módulo apaga as conversas/agendamentos?**
Não. Os dados ficam no banco e voltam ao religar o módulo.

**Quantas clínicas cabem em um VPS?**
Depende do uso, mas um VPS KVM 2 (2 vCPU, 8 GB) atende confortavelmente várias clínicas de porte
médio. Acompanhe CPU, memória e disco (veja *Monitoramento* no guia de deploy).
