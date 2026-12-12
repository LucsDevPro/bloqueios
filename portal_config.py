"""Configurações da coleta no portal. Nenhuma credencial fica aqui: tudo vem de variáveis de ambiente
(GitHub Secrets). Só a página notificacoes.php é usada; admin.php nunca é acessado."""
import os

PORTAL_URL = os.environ.get("PORTAL_URL") or "https://www.smsapp.com.br/inicio/vig/notificacoes.php"
USUARIO = os.environ.get("PORTAL_USERNAME", "")
SENHA = os.environ.get("PORTAL_PASSWORD", "")

# diagnostico: entra, lê a lista e a primeira notificação e imprime SÓ a forma (nomes de campos, contagens).
# sincronizar: lê a lista, abre cada notificação nova e acrescenta os dados em docs/notificacoes.json (sem PDF, sem Drive).
MODO = (os.environ.get("PORTAL_MODO") or "sincronizar").strip().lower()
POR_PAGINA = os.environ.get("PORTAL_POR_PAGINA", "200")
MAX_NOVAS = int(os.environ.get("PORTAL_MAX_NOVAS", "100"))
AGRAVO = "dengue_chikungunya"
SITUACOES_IGNORAR = ("cancelada", "rascunho")
TIMEOUT = 40
# API que a própria página usa ao clicar em "Ver" (var API no JavaScript da página), relativa a notificacoes.php.
API_NOTIFICACOES = os.environ.get("PORTAL_API") or "../impressos/notificacao/api_notificacoes.php"
