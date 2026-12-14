"""Lê a Central de Notificações (notificacoes.php) e acrescenta os casos novos em docs/notificacoes.json.

Sem baixar PDF e sem Drive: usa a lista da página e a notificação aberta ("Ver", ?acao=carregar), com a conta
autorizada. Só notificacoes.php; nunca admin.php. Os logs não trazem nome, CPF, CNS, telefone, endereço ou
dado clínico: só contagens e nomes de campos (os logs do Actions de um repositório público são públicos).
Variáveis: PORTAL_URL, PORTAL_USERNAME, PORTAL_PASSWORD (Secrets); PORTAL_MODO = diagnostico | sincronizar.
"""
import hashlib
import html as htmllib
import json
import re
import sys
import time
from collections import Counter
from datetime import date
from urllib.parse import urljoin

import requests

import portal_config as cfg

PADROES_CSRF = [
    ("body", re.compile(r"""data-csrf=["']([^"']+)["']""", re.I)),   # o portal usa <body data-csrf="...">
    ("meta", re.compile(r"""<meta[^>]+name=["']csrf[-_]?token["'][^>]+content=["']([^"']+)["']""", re.I)),
    ("meta2", re.compile(r"""<meta[^>]+content=["']([^"']+)["'][^>]+name=["']csrf[-_]?token["']""", re.I)),
    ("js", re.compile(r"""csrf[_-]?token["']?\s*[:=]\s*["']([A-Za-z0-9+/=_\-]{16,})["']""", re.I)),
    ("input", re.compile(r"""<input[^>]+name=["']csrf_token["'][^>]+value=["']([^"']+)["']""", re.I)),
    ("input2", re.compile(r"""<input[^>]+value=["']([^"']+)["'][^>]+name=["']csrf_token["']""", re.I)),
]


VERSAO_COLETA = 3      # sobe quando a leitura dos campos muda: os casos antigos do portal são lidos de novo


class Falha(Exception):
    pass


def log(msg):
    print(msg, flush=True)


def erro_curto(e):
    st = getattr(getattr(e, "response", None), "status_code", "")
    return type(e).__name__ + (f" HTTP {st}" if st else f": {str(e)[:140]}")


def cpf_formatos(cpf):
    d = re.sub(r"\D", "", cpf)
    f = [cpf]
    if len(d) == 11:
        mascarado = f"{d[:3]}.{d[3:6]}.{d[6:9]}-{d[9:]}"
        f = [mascarado, d] if cpf == d else [cpf, mascarado]
    return list(dict.fromkeys(f))


def tem_form_login(html):
    return 'name="senha_login"' in html or "name='senha_login'" in html


def extrair_csrf(html, so=None):
    for nome, rx in PADROES_CSRF:
        if so and nome not in so:
            continue
        m = rx.search(html)
        if m:
            return m.group(1), nome
    return None, None


# ---------- lista (HTML) ----------
def _g(rx, bloco, grupo=1):
    m = re.search(rx, bloco, re.S)
    return htmllib.unescape(m.group(grupo)).strip() if m else ""


def parse_lista(html):
    """Uma notificação por <tr id="notif-row-N">. Devolve dicts com o que a lista mostra."""
    itens = []
    partes = re.split(r'<tr id="notif-row-(\d+)"', html)
    for i in range(1, len(partes), 2):
        bloco = partes[i + 1].split("</tr>")[0]
        d, mes, ano = (_g(r'class="t-forte">(\d\d)/(\d\d)/(\d{4})', bloco, g) for g in (1, 2, 3))
        itens.append({
            "num": partes[i],
            "uuid": _g(r'data-uuid="([0-9a-f-]{36})"', bloco).lower(),
            "agravo": _g(r'data-agravo="([^"]+)"', bloco),
            "data": f"{ano}-{mes}-{d}" if ano else "",
            "se": _g(r'class="se-tag">\s*SE\s*(\d+)', bloco),
            "paciente": _g(r'class="c-paciente">.*?title="([^"]*)"', bloco),
            "unidade": _g(r'class="unidade-nome" title="([^"]*)"', bloco),
            "situacao": _g(r'class="s-badge-txt">([^<]*)<', bloco),
        })
    return itens


def proxima_pagina(html):
    m = re.search(r'<a[^>]+href="([^"]+)"[^>]*rel="next"', html) or re.search(r'rel="next"[^>]*href="([^"]+)"', html)
    return htmllib.unescape(m.group(1)) if m else ""


# ---------- sessão ----------
class Portal:
    def __init__(self):
        self.s = requests.Session()
        self.s.headers["User-Agent"] = "painel-sinan/1.0 (vigilancia epidemiologica)"
        self.html = ""
        self.csrf_xhr = None

    def get(self, url, **kw):
        kw.setdefault("timeout", cfg.TIMEOUT)
        r = self.s.get(url, **kw)
        time.sleep(0.4)
        return r

    def login(self):
        if not (cfg.USUARIO and cfg.SENHA):
            raise Falha("PORTAL_USERNAME/PORTAL_PASSWORD não configurados.")
        for n, usuario in enumerate(cpf_formatos(cfg.USUARIO), 1):
            self.s.cookies.clear()
            r = self.get(cfg.PORTAL_URL)
            r.raise_for_status()
            token, _ = extrair_csrf(r.text, {"input", "input2"})
            if not token:
                if not tem_form_login(r.text):
                    self.html = r.text
                    return
                raise Falha("Token CSRF do formulário de login não encontrado.")
            p = self.s.post(cfg.PORTAL_URL, data={"csrf_token": token, "cpf_login": usuario,
                                                  "senha_login": cfg.SENHA}, timeout=cfg.TIMEOUT)
            p.raise_for_status()
            conf = self.get(cfg.PORTAL_URL)           # HTTP 200 não prova login: o formulário tem que ter sumido
            if conf.ok and not tem_form_login(conf.text):
                self.html = conf.text
                log(f"Login: ok (tentativa {n}).")
                return
            log(f"Login: recusado na tentativa {n}.")
        raise Falha("Login não confirmado (usuário/senha inválidos ou formulário diferente do esperado).")

    def cabecalhos_xhr(self):
        if self.csrf_xhr is None:
            self.csrf_xhr = extrair_csrf(self.html, {"body", "meta", "meta2", "js"})[0] or ""
        h = {"X-Requested-With": "XMLHttpRequest", "Accept": "application/json"}
        if self.csrf_xhr:
            h["X-CSRF-Token"] = self.csrf_xhr
        return h

    def listar(self):
        itens, url, params, vistos = [], cfg.PORTAL_URL, {"agravo": cfg.AGRAVO, "pp": cfg.POR_PAGINA}, set()
        for _ in range(30):
            r = self.get(url, params=params)
            r.raise_for_status()
            if tem_form_login(r.text):
                raise Falha("Sessão perdida ao listar.")
            novos = [it for it in parse_lista(r.text) if it["num"] not in vistos]
            for it in novos:
                vistos.add(it["num"])
                itens.append(it)
            if not novos:
                break
            nxt = proxima_pagina(r.text)
            if not nxt:
                break
            url, params = urljoin(r.url, nxt), None
        return itens

    def carregar(self, item):
        """Abre a notificação. Tenta pelo número da lista e, se não servir, pelo UUID."""
        ultimo = None
        for ident in (item["num"], item["uuid"]):
            if not ident:
                continue
            try:
                r = self.get(urljoin(cfg.PORTAL_URL, cfg.API_NOTIFICACOES), params={"acao": "carregar", "id": ident}, headers=self.cabecalhos_xhr())
                r.raise_for_status()
                dados = r.json()
                if isinstance(dados, dict) and (dados.get("dados") or dados.get("notificacao")):
                    return dados, ("número" if ident == item["num"] else "uuid")
                ultimo = Falha("resposta sem dados.notificacao")
            except (requests.RequestException, ValueError) as e:
                ultimo = e
        raise ultimo or Falha("sem identificador")


# ---------- extração dos campos da notificação aberta ----------
def achatar(o, caminho=""):
    if isinstance(o, dict):
        for k, v in o.items():
            yield from achatar(v, f"{caminho}.{k}" if caminho else k)
    elif isinstance(o, list):
        for n, v in enumerate(o[:3]):
            yield from achatar(v, f"{caminho}[{n}]")
    else:
        yield caminho, o


def _chave(t):
    import unicodedata
    t = unicodedata.normalize("NFD", str(t))
    return "".join(c for c in t if unicodedata.category(c) != "Mn").lower()


EXCLUIR = re.compile(r"unidade|estab|profission|notificador|(^|[._])ip([._]|$)|usuario|medico|laborat|cnes|hospital|email|telefone|fone|(^|[._])mae|responsavel|acompanhante", re.I)
# Padrões (em ordem de preferência) aplicados ao ÚLTIMO trecho do nome do campo. Ajuste aqui depois do diagnóstico.
CAMPOS_JSON = {
    "logradouro": [r"^fill-logradouro$", r"^(logradouro|rua|endereco)$", r"logradouro"],
    "numero": [r"^fill-(numero|num|nro)(-res(idencia)?)?$", r"^(numero|num|nro)(_res(idencia)?)?$"],
    "bairro": [r"^fill-bairro$", r"^paciente_bairro$", r"bairro"],
    "distrito": [r"^fill-distrito$", r"distrito"],
    "zona": [r"^fill-zona$", r"^zona"],
    "nascimento": [r"^paciente_data_nasc$", r"^(dt_?nasc(imento)?|data_?nasc(imento)?|nascimento)$"],
    "idade": [r"^paciente_idade$", r"^fill-idade$", r"^idade$"],
    "classificacao": [r"^fill-campo2-agravo$", r"(doenca|agravo_?esp|cid|classif|diagn)"],
}


def achar_campo(plano, campo):
    """Devolve (caminho, valor) do primeiro campo cujo nome bate com os padrões e não é de unidade/profissional."""
    for padrao in CAMPOS_JSON[campo]:
        rx = re.compile(padrao, re.I)
        for caminho, v in plano:
            if EXCLUIR.search(caminho) or v in (None, "", [], {}):
                continue
            ultimo = _chave(re.split(r"[.\[]", caminho.replace("]", ""))[-1] if "." in caminho else caminho)
            if rx.search(ultimo):
                return caminho, v
    return "", ""


# O número da residência (campo 22 da ficha) é preenchido em 6 caixinhas, uma por dígito: input_88 a input_93.
CELULAS_NUMERO = [f"dados_formulario.input_{n}" for n in range(88, 94)]


def numero_das_celulas(plano):
    valores = dict(plano)
    texto = "".join(str(valores.get(k, "")).strip() for k in CELULAS_NUMERO)
    # A última caixinha às vezes traz o complemento junto ("656CASA", "SNAREA RURAL"): fica só o número ou S/N.
    m = re.match(r"\s*(\d{1,6}|s/?n)", texto, re.I)
    return (CELULAS_NUMERO[0], m.group(1)) if m else ("", "")


def extrair_campos(dados):
    plano = list(achatar(dados.get("dados", dados)))
    campos = {c: achar_campo(plano, c) for c in CAMPOS_JSON}
    if not campos["numero"][0]:
        campos["numero"] = numero_das_celulas(plano)
    return campos, plano


def data_de(valor):
    s8 = re.fullmatch(r"\s*(\d{8})\s*", str(valor))
    if s8:                                               # 14111999 (ddmmaaaa) ou 19991114 (aaaammdd)
        t = s8.group(1)
        for d, mo, y in ((t[:2], t[2:4], t[4:]), (t[6:], t[4:6], t[:4])):
            try:
                x = date(int(y), int(mo), int(d))
                if 1900 <= x.year <= date.today().year:
                    return x
            except ValueError:
                pass
        return None
    m = re.search(r"(\d{4})-(\d\d)-(\d\d)", str(valor)) or None
    if m:
        return date(int(m[1]), int(m[2]), int(m[3]))
    m = re.search(r"(\d\d)/(\d\d)/(\d{4})", str(valor)) or re.fullmatch(r"\s*(\d\d)(\d\d)(\d{4})\s*", str(valor))
    try:
        return date(int(m[3]), int(m[2]), int(m[1])) if m else None
    except ValueError:
        return None


def montar_registro(item, campos):
    import processar as p
    val = lambda c: str(campos[c][1]).strip()
    bairro = p.formatar_bairro(p.limpar_campo(val("bairro")))
    distrito = p.formatar_bairro(p.limpar_campo(val("distrito")))
    if distrito and (not bairro or bairro.lower() == "rural"):
        bairro = distrito
    logradouro = p.titulo_br(p.limpar_campo(val("logradouro")))
    numero = val("numero").strip()
    m = re.search(r"[,\s]+(\d{1,6}|s/?n)\s*$", logradouro, re.I)        # número escrito junto da rua: "Rua X, 123"
    if m and not numero:
        numero, logradouro = m.group(1), logradouro[:m.start()].rstrip(" ,-")
    if numero.upper() in ("SN", "S N", "S/N") or numero.strip("0") == "":
        numero = "S/N"
    unidade = p.simplificar_unidade(item["unidade"])
    chave = p._chave_bairro(" ".join([bairro, logradouro, unidade, val("zona")]))
    zona = "Rural" if (any(l in chave for l in p.LUGARES_RURAIS) or _chave(val("zona")) in ("2", "rural")) else "Urbana"
    class_txt = _chave(val("classificacao")).strip()
    doenca = ("Chikungunya" if "chikungunya" in class_txt or class_txt == "2" else
              "Dengue")        # a ficha é de dengue/chikungunya; fora de 2/chikungunya, vale dengue
    nasc = data_de(val("nascimento"))
    dt = date.fromisoformat(item["data"]) if item["data"] else None
    if nasc and dt:
        anos = p.idade_anos(nasc, item["data"])
    else:
        m = re.search(r"\d+", val("idade"))
        anos = int(m.group()) if m else None
    sem = p.semana_epi(item["data"])
    pend = [n for n, ok in [("logradouro", logradouro), ("bairro", bairro), ("dengue/chikungunya", doenca != "REVISAR"),
                            ("idade", anos is not None), ("unidade de saúde", unidade)] if not ok]
    return {
        "id": hashlib.sha256(("portal:" + item["uuid"]).encode()).hexdigest()[:16],
        "origem": "portal",
        "nome_exibicao": p.abreviar_nome(item["paciente"]),
        "bairro": bairro, "logradouro": logradouro, "numero": numero, "zona": zona,
        "endereco": " ".join(x for x in [logradouro, numero, bairro] if x),
        "unidade": unidade, "doenca": doenca, "faixa_etaria": p.faixa_etaria(anos),
        "data_notificacao": item["data"],
        "ano_epi": sem["ano"] if sem else None,
        "semana_epi": int(item["se"]) if item["se"].isdigit() else (sem["semana"] if sem else None),
        "revisar": bool(pend), "pendencias": pend, "coleta": VERSAO_COLETA,
    }


# ---------- modos ----------
def mostrar_codigo_da_pagina(p):
    """Imprime só linhas de CÓDIGO (fetch, acao=, cabeçalhos) da página e dos scripts dela, para achar a chamada real."""
    textos = [("página", p.html)]
    for src in sorted(set(re.findall(r"""<script[^>]+src=["']([^"']+)["']""", p.html, re.I)))[:12]:
        if src.startswith(("http", "//")) and "smsapp" not in src:
            continue
        try:
            textos.append((src.split("?")[0].split("/")[-1], p.get(urljoin(cfg.PORTAL_URL, src)).text))
        except requests.RequestException:
            pass
    rx = re.compile(r"\b(API|PF_ENDPOINT|ENDPOINT|BASE_URL)\b\s*=|acao=|acao[\"']?\s*:|fetch\(|X-CSRF|csrf|method\s*:|credentials|data-act|JSON\.stringify", re.I)
    for nome, t in textos:
        if nome == "página":                       # na página, só dentro de <script>
            t = "\n".join(re.findall(r"<script(?![^>]+src)[^>]*>(.*?)</script>", t, re.S | re.I))
        linhas = [l.strip()[:170] for l in t.splitlines() if rx.search(l) and len(l) < 400]
        if linhas:
            log(f"-- código em {nome} ({len(linhas)} linhas relevantes):")
            for l in linhas[:30]:
                log("   " + l)


def auditar_classificacao(p):
    """Conta (sem dados de pacientes) o que o portal informa como dengue/chikungunya em CADA notificação."""
    log("== AUDITORIA DE CLASSIFICAÇÃO (só contagens) ==")
    itens = p.listar()
    log(f"Notificações na lista: {len(itens)}")
    log("data-agravo na lista: " + json.dumps(dict(Counter(i.get("agravo", "?") for i in itens)), ensure_ascii=False))
    padrao = re.compile(r"agravo|cid|classif|diagn|doenca|campo2|alarme|grave|sorot|tipo_ficha|formulario_tipo", re.I)
    tally, falhas, vazios = Counter(), 0, 0
    for n, it in enumerate(itens, 1):
        try:
            dados, _ = p.carregar(it)
        except Exception as e:
            falhas += 1; continue
        _, plano = extrair_campos(dados)
        achou = False
        for k, v in plano:
            fim = k.split(".")[-1]
            if padrao.search(fim) and len(str(v)) <= 25:
                tally[(fim, str(v) if str(v).strip() else "(vazio)")] += 1
                if fim == "fill-campo2-agravo": achou = True
        if not achou: vazios += 1
        time.sleep(0.7)
    log(f"Falhas ao abrir: {falhas}; sem o campo fill-campo2-agravo: {vazios}")
    for (k, v), q in sorted(tally.items()):
        log(f"  {k} = {v!r}: {q}")

def diagnostico(p):
    log("== DIAGNÓSTICO (sem dados de pacientes) ==")
    itens = p.listar()
    log(f"Notificações na lista (todas as páginas, agravo {cfg.AGRAVO}): {len(itens)}")
    log("Por situação: " + json.dumps(dict(Counter(i["situacao"] for i in itens)), ensure_ascii=False))
    log(f"Com UUID: {sum(bool(i['uuid']) for i in itens)}; com data: {sum(bool(i['data']) for i in itens)}; "
        f"com nome: {sum(bool(i['paciente']) for i in itens)}; com unidade: {sum(bool(i['unidade']) for i in itens)}")
    _, onde = extrair_csrf(p.html, {"body", "meta", "meta2", "js"})
    log("CSRF para a chamada AJAX: " + (f"encontrado ({onde})" if onde else "não encontrado na página (pode não ser exigido)"))
    if not itens:
        return
    mostrar_codigo_da_pagina(p)
    try:
        dados, como = p.carregar(itens[0])
    except Exception as e:
        log(f"Falha ao abrir a notificação: {erro_curto(e)}")
        r = p.get(urljoin(cfg.PORTAL_URL, cfg.API_NOTIFICACOES), params={"acao": "carregar", "id": itens[0]["num"]}, headers=p.cabecalhos_xhr())
        log(f"Resposta crua (só o formato): HTTP {r.status_code}, tipo {r.headers.get('content-type', '?')}, "
            f"{len(r.content)} bytes, começa com '{r.text[:1] if r.text else ''}'")
        return
    log(f"Notificação aberta com sucesso pelo identificador: {como}")
    campos, plano = extrair_campos(dados)
    log("Quantidade de campos na notificação: %d" % len(plano))
    forma_v = lambda v: re.sub(r"[A-Za-zÀ-ÿ]", "a", re.sub(r"\d", "9", str(v)))[:40]
    log("Formato (9=dígito, a=letra) de campos sem identificação: " + "; ".join(
        f"{k.split('.')[-1]}='{forma_v(v)}'" for k, v in plano
        if k.split(".")[-1] in ("paciente_data_nasc", "paciente_idade", "fill-idade", "fill-ck-idade", "data_notificacao",
                                "semana_epidemiologica", "ano_epidemiologico", "agravo_slug")))
    log("Valores de classificação/zona: " + "; ".join(f"{k.split('.')[-1]}='{str(v)[:30]}'" for k, v in plano
        if k.split(".")[-1] in ("fill-campo2-agravo", "fill-zona", "status")))
    log("Campos do formulário que parecem endereço (só nomes): " + ", ".join(
        k.split(".")[-1] for k, _ in plano if k.startswith("dados_formulario") and re.search(r"num|dist|compl|ref|cep|bairro|logr|zona|resid|end", k, re.I)))
    chaves = [k for k, _ in plano]
    if "dados_formulario.fill-logradouro" in chaves:
        i = chaves.index("dados_formulario.fill-logradouro")
        log("Campos vizinhos ao logradouro (ordem do formulário, formato): " + "; ".join(
            f"{k.split('.')[-1]}='{forma_v(v)}'" for k, v in plano[max(0, i - 2):i + 6]))
    for nome, (caminho, valor) in campos.items():
        log(f"  {nome}: " + (f"campo '{caminho}' preenchido ({len(str(valor))} caracteres)" if caminho else "NÃO encontrado"))


def sincronizar(p):
    caminho = __import__("pathlib").Path(__file__).parent / "docs" / "notificacoes.json"
    registros = json.loads(caminho.read_text(encoding="utf-8")) if caminho.exists() else []
    por_id = {r["id"]: r for r in registros}
    ja_tem = {(r.get("nome_exibicao"), r.get("data_notificacao")) for r in registros if r.get("origem") != "portal"}
    import processar as proc
    itens = [i for i in p.listar() if i["uuid"] and not any(s in i["situacao"].lower() for s in cfg.SITUACOES_IGNORAR)]
    log(f"Notificações no portal: {len(itens)}")
    st = {"novas": 0, "ja_pdf": 0, "ja_tinha": 0, "erros": 0, "incompletas": 0}
    fila = []
    for it in itens:
        rid = hashlib.sha256(("portal:" + it["uuid"]).encode()).hexdigest()[:16]
        if (proc.abreviar_nome(it["paciente"]), it["data"]) in ja_tem:
            st["ja_pdf"] += 1                         # já veio de um PDF do Drive
        elif rid in por_id and por_id[rid].get("coleta") == VERSAO_COLETA and not (
                por_id[rid].get("revisar") and "logradouro" in por_id[rid].get("pendencias", [])):
            st["ja_tinha"] += 1
        else:
            fila.append((it, rid))
    for it, rid in fila[:cfg.MAX_NOVAS]:
        try:
            dados, _ = p.carregar(it)
            campos, _ = extrair_campos(dados)
            reg = montar_registro(it, campos)
            novo = rid not in por_id
            por_id[rid] = reg
            st["novas" if novo else "ja_tinha"] += 1
            st["incompletas"] += 1 if reg["revisar"] else 0
        except Exception as e:                        # uma falha não derruba as outras
            st["erros"] += 1
            log(f"Erro ao abrir uma notificação: {erro_curto(e)}")
    manter = [r for r in registros if r["id"] not in por_id]
    caminho.write_text(json.dumps(manter + list(por_id.values()), ensure_ascii=False, indent=2), encoding="utf-8")
    return st, len(itens)


def main():
    log(f"Coleta no portal (modo: {cfg.MODO}).")
    p = Portal()
    try:
        p.login()
        if cfg.MODO == "diagnostico":
            diagnostico(p)
            return 0
        if cfg.MODO == "classificacao":
            auditar_classificacao(p)
            return 0
        st, total = sincronizar(p)
    except (Falha, requests.RequestException) as e:
        log(f"::error::Coleta interrompida: {erro_curto(e)}")
        return 1
    log("\nEXECUÇÃO CONCLUÍDA\n"
        f"Notificações encontradas: {total}\nNovas notificações: {st['novas']}\n"
        f"Já existentes (portal): {st['ja_tinha']}\nJá existentes (PDF do Drive): {st['ja_pdf']}\n"
        f"Com campos a conferir: {st['incompletas']}\nErros: {st['erros']}")
    if st["erros"]:
        log(f"::warning::{st['erros']} notificação(ões) com erro; serão tentadas de novo na próxima execução.")
    return 1 if st["erros"] and not st["novas"] and not st["ja_tinha"] else 0


if __name__ == "__main__":
    sys.exit(main())
