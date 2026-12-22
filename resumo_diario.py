"""Envia todo dia o resumo dos últimos 14 dias (igual ao botão "Resumo 14 dias" do painel).

Lê as notificações de docs/notificacoes.json e o estado dos bloqueios na planilha do Google
(mesmo endereço do docs/config.js). Manda para o seu WhatsApp (CallMeBot) e/ou Telegram.
O texto nunca é impresso no log do GitHub (repositório público); só contagens.
Uso local para testar o formato: python resumo_diario.py --seco
"""
import json, os, re, sys, time
from datetime import date, datetime, timedelta, timezone
from collections import Counter
import requests
import notificar

ARQ = "docs/notificacoes.json"
TITULO = "\u2800\u2003\u2003\u2003🤖 *MENSAGEM AUTOMÁTICA* 🤖"   # espaços largos aproximam o centro (o WhatsApp não centraliza)
ESTADO = "docs/estado.json"   # só guarda a data do último resumo enviado
DIAS_PRAZO = 14
LIMITE = 1200   # caracteres por mensagem (o CallMeBot recusa textos muito longos)

def hoje():
    return (datetime.now(timezone.utc) - timedelta(hours=4)).date()   # horário de Manaus/Ponta Porã

def dbr(iso):
    return f"{iso[8:10]}/{iso[5:7]}/{iso[:4]}" if iso else ""

def ler_bloqueios():
    cfg = open("docs/config.js", encoding="utf-8").read()
    url = re.search(r'url:\s*"([^"]+)"', cfg)
    if not url or not url.group(1):
        return {}
    r = requests.get(url.group(1), timeout=60)
    r.raise_for_status()
    j = r.json(); j.pop("_v", None)
    return j

def motivo(b):
    m = (b.get("outro") or "outro motivo") if b.get("motivo") == "Outro" else (b.get("motivo") or "motivo não informado")
    return m.lower()

def falta(r, b, h):
    st = (b or {}).get("status")
    if st == "feito":
        return "✅ Feito" + (f" em {dbr(b.get('data'))}" if b.get("data") else "") + (f" ({b['semana_feito']})" if b.get("semana_feito") else "")
    resta = DIAS_PRAZO - (h - date.fromisoformat(r["data_notificacao"])).days
    venc = dbr((date.fromisoformat(r["data_notificacao"]) + timedelta(days=DIAS_PRAZO)).isoformat())[:5]
    prazo = "⚠️ prazo vence hoje" if resta <= 0 else (f"⚠️ faltam {resta} {'dia' if resta == 1 else 'dias'} (vence {venc})" if resta <= 3 else f"faltam {resta} dias (vence {venc})")
    base = f"❌ Não feito. Motivo: {motivo(b)}" if st == "nao" else "⏳ Pendente"
    return f"{base} · {prazo}"

DIAS_UTEIS_NOVA = 5   # notificação "nova": dos últimos 5 dias úteis (segunda a sexta)

def inicio_novas(h):
    d, n = h, 0
    while True:
        if d.weekday() < 5:
            n += 1
            if n == DIAS_UTEIS_NOVA:
                return d
        d -= timedelta(days=1)

def corrigir_bairro(r):
    """Bairro que é só número (ex.: "88") quase sempre é o número da casa: mostra "Verificar"."""
    if re.fullmatch(r"\d+", (r.get("bairro") or "").strip()):
        return {**r, "bairro": "Verificar"}
    return r

def montar(regs, bloq, h, rural):
    regs = [corrigir_bairro(r) for r in regs]
    lista = [r for r in regs if r.get("data_notificacao") and 0 <= (h - date.fromisoformat(r["data_notificacao"])).days <= DIAS_PRAZO
             and (r.get("zona") == "Rural") == rural]
    # bairros com mais notificações primeiro; "Verificar" e sem bairro por último
    cont_b = Counter(r.get("bairro") or "Sem bairro" for r in lista)
    ultimo = lambda b: b in ("Verificar", "Sem bairro")
    lista.sort(key=lambda r: (ultimo(r.get("bairro") or "Sem bairro"), -cont_b[r.get("bairro") or "Sem bairro"],
                              (r.get("bairro") or "Sem bairro").lower(), r["data_notificacao"]))
    zona = "zona rural" if rural else "zona urbana"
    if not lista:
        return [TITULO + f"\n*Notificações dos últimos {DIAS_PRAZO} dias · {zona}*\nNenhuma notificação."]
    st = lambda r: (bloq.get(r["id"]) or {}).get("status")
    feitos = sum(st(r) == "feito" for r in lista); nao = sum(st(r) == "nao" for r in lista); pend = len(lista) - feitos - nao
    venc = sum(st(r) != "feito" and DIAS_PRAZO - (h - date.fromisoformat(r["data_notificacao"])).days <= 3 for r in lista)
    cont = Counter(r["doenca"] for r in lista)
    partes = [f"{n} {d.lower()}" for d, n in cont.items()]
    cab = [TITULO,
           f"*Notificações dos últimos {DIAS_PRAZO} dias · {zona}*",
           f"{len(lista)} {'caso' if len(lista) == 1 else 'casos'} ({', '.join(partes)})",
           f"Bloqueios: {feitos} feito{'s' if feitos != 1 else ''}, {nao} não feito{'s' if nao != 1 else ''}, {pend} pendente{'s' if pend != 1 else ''}"]
    ini_nova = inicio_novas(h)
    eh_nova = lambda r: ini_nova <= date.fromisoformat(r["data_notificacao"]) <= h
    novas = sum(eh_nova(r) for r in lista)
    if novas: cab.append(f"🆕 {novas} {'nova' if novas == 1 else 'novas'} nos últimos {DIAS_UTEIS_NOVA} dias úteis")
    if venc: cab.append(f"⚠️ {venc} {'prazo vence' if venc == 1 else 'prazos vencem'} em até 3 dias")
    blocos, atual, bairro, n = [], [], None, 0
    for r in lista:
        nb = r.get("bairro") or "Sem bairro"
        if nb != bairro:
            if atual: blocos.append("\n".join(atual)); atual = []
            bairro = nb
            q = sum((x.get("bairro") or "Sem bairro") == nb for x in lista)
            atual.append(f"📍 *{nb}* ({q} {'caso' if q == 1 else 'casos'})")
        n += 1
        end = ", ".join(x for x in [r.get("logradouro"), r.get("numero")] if x) or "Endereço não lido"
        nova = "🆕 *NOVA* · " if eh_nova(r) else ""
        atual += [f"{n}) {nova}{r.get('nome_exibicao') or 'Nome não lido'}" + (f", {r['faixa_etaria']}" if r.get("faixa_etaria") else ""),
                  f"{r['doenca']} • {dbr(r['data_notificacao'])}", end, f"Unidade: {r.get('unidade') or 'não lida'}",
                  f"Bloqueio: {falta(r, bloq.get(r['id']), h)}", ""]
    if atual: blocos.append("\n".join(atual).strip())
    # junta em mensagens de até LIMITE caracteres, sem cortar um bairro ao meio quando possível
    msgs, cur = [], "\n".join(cab) + "\n"
    for b in blocos:
        if len(cur) + len(b) + 2 > LIMITE and cur.strip():
            msgs.append(cur.strip()); cur = ""
        cur += "\n" + b + "\n"
    msgs.append(cur.strip())
    return msgs

def main():
    seco = "--seco" in sys.argv
    forcar = os.environ.get("RESUMO_FORCAR") == "true"
    h = hoje()
    estado = json.load(open(ESTADO, encoding="utf-8")) if os.path.exists(ESTADO) else {}
    if not seco and not forcar and estado.get("resumo") == h.isoformat():
        print("O resumo de hoje já foi enviado."); return
    regs = json.load(open(ARQ, encoding="utf-8"))
    try:
        bloq = ler_bloqueios()
    except Exception as e:
        print("Não consegui ler a planilha de bloqueios:", type(e).__name__)
        if not seco: notificar.enviar("⚠️ O resumo diário não foi enviado: não consegui ler a planilha de bloqueios hoje. Veja o painel.")
        return
    msgs = montar(regs, bloq, h, False) + montar(regs, bloq, h, True)
    print(f"Resumo diário: {len(msgs)} mensagem(ns)")
    if seco:
        print("\n\n----\n".join(msgs)); return
    enviadas = 0
    for i, m in enumerate(msgs, 1):
        topo = f"({i}/{len(msgs)}) " if len(msgs) > 1 else ""
        enviadas += bool(notificar.enviar(topo + m))
        time.sleep(4)   # o CallMeBot limita mensagens em sequência
    if enviadas:   # só marca como enviado se algum canal aceitou
        estado["resumo"] = h.isoformat()
        json.dump(estado, open(ESTADO, "w", encoding="utf-8"))

if __name__ == "__main__":
    try: main()
    except Exception as e:
        print("Resumo diário não enviado:", type(e).__name__); sys.exit(0)
