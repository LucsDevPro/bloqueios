"""Avisa no celular quando entram notificações novas (compara o JSON antes e depois da coleta).

Canais (todos opcionais, configurados em GitHub Secrets):
  - WhatsApp via CallMeBot: WHATSAPP_PHONE (com DDI, ex. 5567999999999) + CALLMEBOT_APIKEY
  - Telegram: TELEGRAM_TOKEN + TELEGRAM_CHAT_ID
O texto da mensagem nunca é impresso no log (o repositório é público): só contagens.
"""
import json, os, subprocess, sys, urllib.parse
import requests

ARQ = "docs/notificacoes.json"
MAX_DETALHE = 8

def ids_antes():
    try:
        out = subprocess.run(["git", "show", f"HEAD:{ARQ}"], capture_output=True, text=True, check=True).stdout
        return {r["id"] for r in json.loads(out)}
    except Exception:
        return None

def montar(novas):
    linhas = [f"\u2800\u2003\u2003\u2003🤖 *MENSAGEM AUTOMÁTICA* 🤖\n🦟 {len(novas)} nova(s) notificação(ões) de dengue/chikungunya"]
    for r in novas[:MAX_DETALHE]:
        bairro = "Verificar" if str(r.get("bairro") or "").strip().isdigit() else r.get("bairro")
        end = ", ".join(x for x in [r.get("logradouro"), r.get("numero"), bairro] if x)
        d = r.get("data_notificacao") or ""
        d = f"{d[8:10]}/{d[5:7]}" if len(d) >= 10 else ""
        rural = " (zona rural)" if r.get("zona") == "Rural" else ""
        linhas.append(f"• {r.get('nome_exibicao','')} · {r.get('doenca','')} · {d}\n  {end}{rural}")
    if len(novas) > MAX_DETALHE:
        linhas.append(f"… e mais {len(novas) - MAX_DETALHE}. Veja no painel.")
    linhas.append("Prazo do bloqueio: 14 dias.\nhttps://lucsdevpro.github.io/painel-sinan/")
    return "\n".join(linhas)

def enviar(texto):
    ok = 0
    fone, chave = os.environ.get("WHATSAPP_PHONE"), os.environ.get("CALLMEBOT_APIKEY")
    if fone and chave:
        r = requests.get("https://api.callmebot.com/whatsapp.php", timeout=30,
                         params={"phone": fone, "apikey": chave, "text": texto})
        print("WhatsApp:", "enviado" if r.ok else f"falhou ({r.status_code})"); ok += r.ok
    tok, chat = os.environ.get("TELEGRAM_TOKEN"), os.environ.get("TELEGRAM_CHAT_ID")
    if tok and chat:
        r = requests.post(f"https://api.telegram.org/bot{tok}/sendMessage", timeout=30,
                          data={"chat_id": chat, "text": texto, "disable_web_page_preview": "true"})
        print("Telegram:", "enviado" if r.ok else f"falhou ({r.status_code})"); ok += r.ok
    if not ok and not (fone and chave) and not (tok and chat):
        print("Nenhum canal de aviso configurado; nada enviado.")
    return ok

def main():
    antes = ids_antes()
    if antes is None:
        print("Sem versão anterior para comparar; nada enviado."); return
    atual = json.load(open(ARQ, encoding="utf-8"))
    novas = [r for r in atual if r["id"] not in antes]
    novas.sort(key=lambda r: r.get("data_notificacao") or "")
    print(f"Notificações novas: {len(novas)}")
    if novas:
        enviar(montar(novas))

if __name__ == "__main__":
    try: main()
    except Exception as e:
        print("Aviso não enviado:", type(e).__name__); sys.exit(0)   # nunca derruba a atualização
