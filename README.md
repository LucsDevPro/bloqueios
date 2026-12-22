# Painel SINAN — protótipo inicial

Este projeto lê PDFs digitalizados do formulário SINAN de investigação de dengue e chikungunya, tenta extrair nome, bairro, logradouro, número, agravo e data da notificação, e monta uma tabela HTML com filtros e cópia.

## Estrutura

- `entrada/`: coloque os PDFs aqui.
- `processar.py`: OCR e extração.
- `docs/index.html`, `docs/style.css`, `docs/app.js`: painel web (estrutura, estilo e lógica separados). A tabela tem ordenação por coluna e filtros por semana, doença, bairro, busca e "só para revisar".
- `docs/notificacoes.json`: dados usados pelo painel (gerado).
- `docs/notificacoes.csv`: planilha (gerada).
- `.github/workflows/processar.yml`: executa ao adicionar PDFs e disponibiliza os resultados como artefato da execução.

## Testar no computador

1. Instale Python 3.12 ou superior.
2. Instale Tesseract OCR e o pacote de idioma português (`por`).
3. Execute `pip install -r requirements.txt`.
4. Copie os PDFs para `entrada/`.
5. Execute `python processar.py`.
6. Abra `docs/index.html` em um servidor local (por exemplo: `python -m http.server 8000 --directory docs`).

A faixa etária é calculada pela data de nascimento (campo 9) na data da notificação. Se ela não for legível, o registro vai para revisão.

## Calibração da leitura

As regiões lidas ficam no início de `processar.py` (`CAMPOS`, `CAMPOS_CAIXAS`, `CAMPO_AGRAVO`), em coordenadas de 0 a 1 da página. Foram calibradas com a ficha de investigação de dengue/chikungunya (SVS, 14/03/2016) em PDF digital. Campos em caixinhas (número, data) têm as linhas das caixas apagadas antes do OCR. Se a digitalização sair deslocada ou o modelo da ficha mudar, ajuste essas coordenadas.

## Importante: validar antes de usar

Este é um protótipo de OCR baseado no modelo de ficha enviado. O posicionamento dos campos pode variar entre digitalizações. O OCR pode errar letras, números, datas e caixas marcadas. Todo registro com `revisar=true` deve ser conferido manualmente. Faça testes com vários PDFs antes de utilizar os dados em atividades de campo.

A semana epidemiológica está calculada com calendário que inicia no domingo; confirme a regra oficial adotada pela vigilância municipal e ajuste `semana_epi()` se necessário.

## Privacidade

As notificações contêm dados pessoais sensíveis de saúde. Não publique os PDFs, `notificacoes.json`, CSV ou o painel com dados identificáveis em GitHub Pages público. Repositório privado, por si só, não garante que um site publicado pelo Pages tenha autenticação. Antes de publicar, proteja o acesso com uma camada de autenticação apropriada (por exemplo, Cloudflare Access) e avalie as regras institucionais/LGPD. O workflow deste protótipo não publica o site; apenas gera os arquivos como artefato privado da execução do GitHub Actions.

## Atualização automática pelo Drive

Os PDFs ficam só na pasta do Google Drive. O workflow `Atualizar painel a partir do Drive` roda todo dia ao meio-dia (horário de Manaus), baixa os PDFs, extrai os campos e atualiza `docs/notificacoes.json`. Também dá para rodar na hora em **Actions → Atualizar painel a partir do Drive → Run workflow**.

Configuração única:
1. No Google Cloud, crie um projeto, ative a **Google Drive API** e crie uma **conta de serviço**; gere uma chave JSON.
2. No Drive, compartilhe a pasta com o e-mail da conta de serviço (permissão de leitor).
3. No GitHub: **Settings → Secrets and variables → Actions → New repository secret**, nome `GDRIVE_SA_KEY`, valor = o conteúdo do JSON.
4. Se trocar a pasta, atualize `GDRIVE_FOLDER_ID` no workflow.

## Recursos de vigilância

- **Arquivo:** notificação com mais de 30 dias é arquivada automaticamente (`DIAS_ARQUIVO` em `docs/app.js`), mas continua visível e nos totais; o filtro "Arquivo" mostra só essas.
- **Notificação nova:** notificada nos últimos 5 dias úteis (segunda a sexta, feriados não descontados). Aparece como 🆕 no resumo e no filtro "Novas 5 d.u.".
- **Prazo do bloqueio:** 14 dias a partir da data da notificação (`DIAS_PRAZO` em `docs/app.js`). Pendentes e "não feitos" ficam em âmbar nos últimos 3 dias e em vermelho depois do prazo. O filtro Bloqueio tem a opção "Atrasado".
- **Abrir no mapa:** link do Google Maps com rua, número e bairro. "Agrupar por bairro" e "Rota do dia" (pendentes agrupados por bairro) ajudam a montar o roteiro.
- **Alertas de agrupamento:** 2 ou mais casos na mesma rua ou no mesmo bairro em até 7 dias (`JANELA_DIAS`).
- **Casos por bairro:** blocos por bairro na semana escolhida, comparados com a semana anterior (não é um mapa geográfico).
- **Boletim em PDF:** botão "Boletim em PDF" abre a impressão do navegador; escolha "Salvar como PDF". O arquivo é gerado no navegador e não vai para o repositório.
- **Bairro e rua:** nome completo, com a primeira letra de cada palavra maiúscula. Vila, Residencial, Jardim, Parque, Conjunto, Loteamento, Núcleo e Distrito viram Vl., Res., Jd., Pq., Cj., Lot., Núc. e Dist. (`PREFIXOS_BAIRRO` em `processar.py`).

## Coleta automática no portal (portal_sync.py)

Lê a Central de Notificações (`notificacoes.php`, só essa página, com a conta autorizada) e acrescenta os casos novos em
`docs/notificacoes.json`. **Não baixa PDF e não usa o Drive**: pega a lista (data, semana, paciente, unidade) e abre cada
notificação nova (o "Ver" do portal) para ler o endereço, o nascimento e a classificação. O CNS e o nome completo não são publicados.

Fluxo diário: `drive_sync.py` → `processar.py` (fichas em PDF do Drive, como antes) → `portal_sync.py` (casos do portal).
O passo só roda quando o Secret `PORTAL_USERNAME` existe. Casos do portal têm `origem: "portal"`, ficam preservados entre as
execuções e são descartados se o mesmo paciente e dia chegarem depois por PDF (vale o PDF).

**Secrets:** `PORTAL_USERNAME` (CPF), `PORTAL_PASSWORD` e, se quiser, `PORTAL_URL`.

**Primeira vez, em Actions > Atualizar painel > Run workflow > modo:**
1. `diagnostico`: entra no portal e imprime só a forma dos dados (contagens e nomes de campos, sem dados de pacientes) e quais campos de endereço foram reconhecidos. Não altera nada.
2. `sincronizar`: é o modo do agendamento diário.

Se um campo não for reconhecido, ajuste `CAMPOS_JSON` em `portal_sync.py` com o nome que o diagnóstico mostrou.
Casos com campo faltando entram com `revisar: true` e são tentados de novo na execução seguinte.

**Logs:** só contagens; os logs do Actions de um repositório público são públicos.

## Avisos automáticos de notificação nova (`notificar.py`)
A atualização roda 5 vezes por dia, a cada 4 horas (06h, 10h, 14h, 18h e 22h, horário de Ponta Porã). Quando entra notificação nova, `notificar.py` manda um aviso (nome abreviado, doença, data, endereço) para o seu celular. Configure em *Settings → Secrets and variables → Actions* (nunca cole chaves no chat):
- **WhatsApp (CallMeBot, gratuito):** `WHATSAPP_PHONE` (DDI+DDD+número) e `CALLMEBOT_APIKEY`.
- **Telegram (gratuito, mais estável):** `TELEGRAM_TOKEN` e `TELEGRAM_CHAT_ID`.
Sem secrets, nada é enviado. O log só mostra contagens. O GitHub pode atrasar o horário agendado em alguns minutos.

## Resumo diário no WhatsApp (`resumo_diario.py`)
Na primeira atualização de cada dia (cerca de 06:00 em Manaus) o GitHub manda para o seu WhatsApp o mesmo texto do botão "Resumo 14 dias" (zona urbana e zona rural em mensagens separadas, por bairro, com o tempo que falta para o prazo e o estado do bloqueio lido da planilha). Usa os mesmos secrets do aviso de notificação nova (`WHATSAPP_PHONE` + `CALLMEBOT_APIKEY`, ou `TELEGRAM_TOKEN` + `TELEGRAM_CHAT_ID`). Para testar na hora: Actions → Atualizar notificações → Run workflow → marque "Enviar o resumo de 14 dias agora". Só envia uma vez por dia. O texto não aparece no log.
