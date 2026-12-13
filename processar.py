from pathlib import Path
from datetime import datetime, date
import json, re, hashlib, unicodedata

import fitz
import numpy as np
import pytesseract
from PIL import Image, ImageEnhance, ImageFilter, ImageOps

BASE = Path(__file__).parent
ENTRADA = BASE / "entrada"
PROCESSADOS = BASE / "processados"
SITE = BASE / "docs"
JSON_OUT = SITE / "notificacoes.json"
CSV_OUT = SITE / "notificacoes.csv"

# Coordenadas normalizadas (0 a 1) do modelo SINAN enviado (ficha de 14/03/2016).
# Se o formulário mudar, ajuste estas regiões e teste com novos PDFs.

# Campos de texto livre.
CAMPOS = {
    "nome":       (0.055, 0.277, 0.740, 0.298),
    # Caixa do bairro vai de ~5,8% a ~23,3% da largura; a do logradouro, de ~24% a ~84%.
    "distrito":   (0.815, 0.434, 0.985, 0.452),
    "bairro":     (0.058, 0.463, 0.231, 0.481),
    "logradouro": (0.243, 0.463, 0.835, 0.481),
    "unidade":    (0.062, 0.2495, 0.605, 0.2610),
}

# Campos preenchidos em caixinhas (uma letra/dígito por célula). As linhas das
# caixas são apagadas antes do OCR, senão confundem a leitura.
CAMPOS_CAIXAS = {
    "numero": (0.0585, 0.4955, 0.150, 0.5095),
    "data":   (0.7775, 0.1835, 0.945, 0.2025),
    "nascimento": (0.742, 0.2807, 0.904, 0.2934),
    "idade":      (0.060, 0.3215, 0.1165, 0.3342),
}

# Campo 10: unidade da idade (1 hora, 2 dia, 3 mês, 4 ano).
CAMPO_IDADE_UNIDADE = (0.1344, 0.3017, 0.1484, 0.3116)

# Caixa única do campo 2 (1 = dengue, 2 = chikungunya), só o dígito.
CAMPO_AGRAVO = (0.6135, 0.1865, 0.6235, 0.1925)

def normalizar(s):
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", s).strip()

def recortar(img, coords):
    w, h = img.size
    x1, y1, x2, y2 = coords
    return img.crop((int(x1*w), int(y1*h), int(x2*w), int(y2*h)))

def ocr_crop(img, coords, whitelist=None):
    crop = recortar(img, coords)
    crop = crop.resize((max(1, crop.width*2), max(1, crop.height*2)))
    crop = ImageEnhance.Contrast(crop.convert("L")).enhance(2.2)
    crop = crop.filter(ImageFilter.SHARPEN)
    config = "--psm 7"
    if whitelist:
        config += f" -c tessedit_char_whitelist={whitelist}"
    return pytesseract.image_to_string(crop, lang="por", config=config).strip()

def apagar_linhas(crop, fracao=0.55, margem=2):
    # fracao=None mantém a imagem como está (um "1" fino pode ser confundido com borda).
    # Remove traços verticais/horizontais longos (bordas das caixinhas).
    a = np.array(crop.convert("L")) < 140
    altura, largura = a.shape
    if fracao is None:
        return Image.fromarray(np.where(a, 0, 255).astype("uint8"))
    for c in np.where(a.sum(axis=0) > fracao*altura)[0]:
        a[:, max(0, c-margem):c+margem+1] = False
    for r in np.where(a.sum(axis=1) > fracao*largura)[0]:
        a[max(0, r-margem):r+margem+1, :] = False
    return Image.fromarray(np.where(a, 0, 255).astype("uint8"))

def ocr_caixas(img, coords, whitelist, fracao=0.55):
    crop = apagar_linhas(recortar(img, coords), fracao)
    crop = crop.resize((crop.width*3, crop.height*3), Image.LANCZOS)
    crop = ImageOps.expand(crop, border=40, fill=255)
    config = f"--psm 7 -c tessedit_char_whitelist={whitelist}"
    return pytesseract.image_to_string(crop, lang="por", config=config).strip()

def ocr_digito(img, coords, whitelist="12"):
    crop = recortar(img, coords).convert("L")
    crop = crop.resize((crop.width*4, crop.height*4), Image.LANCZOS)
    crop = ImageOps.expand(ImageEnhance.Contrast(crop).enhance(2.0), border=40, fill=255)
    config = f"--psm 10 -c tessedit_char_whitelist={whitelist}"
    return pytesseract.image_to_string(crop, lang="por", config=config).strip()

def renderizar(pdf_path):
    doc = fitz.open(pdf_path)
    # A ficha SINAN de investigação usa a primeira página para os campos de interesse.
    page = doc[0]
    pix = page.get_pixmap(matrix=fitz.Matrix(3, 3), alpha=False)
    img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
    texto = pytesseract.image_to_string(img, lang="por", config="--psm 6")
    doc.close()
    return img, texto

def limpar_campo(valor):
    valor = re.sub(r"[\[\]|_]+", " ", valor or "")
    return re.sub(r"\s+", " ", valor).strip(" :-")

_LIGACAO = {"DE", "DA", "DO", "DAS", "DOS", "E"}

def _titulo(texto):
    palavras = texto.split()
    return " ".join(p.lower() if p.upper() in _LIGACAO and i else p.capitalize() for i, p in enumerate(palavras))

def simplificar_unidade(nome):
    """Abrevia o nome da unidade de saúde: UBS, AMA, USF, ESF. Nome desconhecido fica como está."""
    base = normalizar(nome or "").upper().strip()
    if not base:
        return ""
    padroes = [
        (r"^UNIDADE BASICA DE SAUDE\b\s*", "UBS"),
        (r"^UNIDADE DE SAUDE DA FAMILIA\b\s*", "USF"),
        (r"^ESTRATEGIA (DE )?SAUDE DA FAMILIA\b\s*", "ESF"),
        (r"^CENTRO DE ATENDIMENTO (MEDICO )?AMBULATORIAL\b\s*", "AMA"),
        (r"^AMA\b\s*", "AMA"),
    ]
    for regex, sigla in padroes:
        if re.match(regex, base):
            resto = re.sub(regex, "", base).strip()
            resto = re.sub(r"^(AMA|UBS)\b\s*", "", resto).strip()   # "…AMBULATORIAL AMA" vira só "AMA"
            resto = re.sub(r"^(DE|DA|DO|DAS|DOS)\s+", "", resto)       # "UBS DA VILA X" vira "UBS Vila X"
            return f"{sigla} {_titulo(resto)}".strip()
    return " ".join(nome.split())

def nome_do_arquivo(nome_arquivo):
    # Padrão do Drive: DENGUE_CHIKUNGUNYA_NOME_DO_PACIENTE_AAAA-MM-DD.pdf
    m = re.match(r"^DENGUE_CHIKUNGUNYA_(.+?)_\d{4}-\d{2}-\d{2}\.pdf$", nome_arquivo, re.I)
    return m.group(1).replace("_", " ").strip() if m else ""

CONECTIVOS = {"de", "da", "do", "das", "dos", "e"}

def limitar_palavras(texto, maximo=3):
    """Mantém até `maximo` palavras; "de/da/do/das/dos/e" não entram na contagem,
    mas nunca ficam sobrando no fim ("Residencial Júlia de Oliveira")."""
    saida, contadas = [], 0
    for p in (texto or "").split():
        if p.lower() in CONECTIVOS:
            if contadas >= maximo:
                break
        else:
            if contadas >= maximo:
                break
            contadas += 1
        saida.append(p)
    while saida and saida[-1].lower() in CONECTIVOS:
        saida.pop()
    return " ".join(saida)

# Bairros que aparecem escritos de formas diferentes nas fichas.
# Formato: "Nome que vai aparecer": ["variações", ...]. Sem acento e sem diferenciar maiúsculas.
# Para unir outros bairros, basta incluir mais uma linha aqui.
BAIRROS_IGUAIS = {
    "Salgado Filho": ["salgado filho", "ministro salgado filho", "vila salgado filho",
                      "vila ministro salgado filho", "vila ministro salgado", "ministro salgado"],
    "Jd. Altos da Glória": ["jd. altos da gloria", "jardim altos da gloria", "altos da gloria", "jd altos da gloria"],
}

def _chave_bairro(t):
    import unicodedata
    t = unicodedata.normalize("NFD", t or "")
    return " ".join("".join(ch for ch in t if unicodedata.category(ch) != "Mn").lower().split())

_ALIAS_BAIRRO = {_chave_bairro(v): nome for nome, vs in BAIRROS_IGUAIS.items() for v in vs}

def canonizar_bairro(texto):
    return _ALIAS_BAIRRO.get(_chave_bairro(texto), texto)

def titulo_br(texto):
    """Primeiras letras maiúsculas; de/da/do/das/dos/e em minúsculas."""
    palavras = (texto or "").lower().split()
    # O OCR lê "II" como "L"/"Il"/"ll" no fim do nome (Loteamento Itamarati II).
    if len(palavras) > 1 and palavras[-1] in ("l", "il", "ll", "i1", "li"):
        palavras[-1] = "ii"
    def uma(i, p):
        if i and p in CONECTIVOS:
            return p
        if re.fullmatch(r"(ii|iii|iv|vi|vii|viii|ix|xi|xii)", p):   # algarismos romanos
            return p.upper()
        return p[:1].upper() + p[1:]
    return " ".join(uma(i, p) for i, p in enumerate(palavras))

# Só a primeira palavra do bairro é abreviada.
PREFIXOS_BAIRRO = {"vila": "Vl.", "residencial": "Res.", "jardim": "Jd.", "parque": "Pq.",
                   "conjunto": "Cj.", "loteamento": "Lot.", "nucleo": "Núc.", "núcleo": "Núc.", "distrito": "Dist."}

def formatar_bairro(texto):
    texto = " ".join((texto or "").split())
    # A ficha corta o texto no fim da caixa: "Ponta Por" -> "Ponta Porã"; sobra de 1-2 letras ("Ca") é descartada.
    if texto.lower().endswith("ponta por"):
        texto += "ã"
    partes = texto.split()
    if len(partes) > 2 and len(partes[-1]) <= 2 and partes[-1].lower() not in CONECTIVOS:
        texto = " ".join(partes[:-1])
    nome = canonizar_bairro(texto)          # junta grafias do mesmo bairro
    palavras = titulo_br(nome).split()
    if len(palavras) > 1 and palavras[0].lower() in PREFIXOS_BAIRRO:
        palavras[0] = PREFIXOS_BAIRRO[palavras[0].lower()]
    return " ".join(palavras)

def abreviar_nome(nome):
    partes = [p for p in normalizar(nome).split() if p]
    if not partes:
        return ""
    if len(partes) == 1:
        return partes[0].title()
    return partes[0].title() + " " + " ".join(p[0].upper() + "." for p in partes[1:])

def data_valida(d):
    # Descarta leituras impossíveis (ex.: ano 2086 por erro de OCR).
    return 2025 <= d.year <= date.today().year + 1  # 2016 é a data de revisão impressa no rodapé da ficha

# Campo 3 (data da notificação), lido por grupo (dd, mm, aaaa) como o nascimento.
GRUPOS_DATA = [
    (0.7805, 0.1835, 0.8145, 0.2025, 2),
    (0.8235, 0.1835, 0.8575, 0.2025, 2),
    (0.8665, 0.1835, 0.9400, 0.2025, 4),
]

# Células individuais do campo 3 (px relativos a um recorte de 900 px de largura que começa em x=0,77).
CELULAS_DATA = [(48, 132), (138, 218), (252, 332), (338, 420), (456, 540), (546, 628), (632, 716), (722, 808)]

def ler_data_celulas(img):
    """Lê cada caixinha como um dígito; o OCR costuma não ver o "0", então o 1º dígito do dia e o 3º do ano
    (sempre 0 em 20xx) são completados."""
    dig = []
    for a, b in CELULAS_DATA:
        x1, x2 = 0.77 + (a + 6) / 900 * 0.19, 0.77 + (b - 6) / 900 * 0.19
        dig.append(re.sub(r"\D", "", ocr_digito(img, (x1, 0.1868, x2, 0.1990), "0123456789"))[:1])
    for i in (0, 5):
        if not dig[i]:
            dig[i] = "0"
    if not all(dig):
        return ""
    try:
        d = datetime.strptime("".join(dig), "%d%m%Y").date()
    except ValueError:
        return ""
    return d.isoformat() if data_valida(d) else ""

def ler_data_grupos(img):
    for fracao in (0.55, 0.8, None):
        partes = []
        for x1, y1, x2, y2, n in GRUPOS_DATA:
            dig = re.sub(r"\D", "", ocr_caixas(img, (x1, y1, x2, y2), "0123456789", fracao))
            partes.append(dig if len(dig) == n else "")
        if all(partes):
            try:
                d = datetime.strptime("".join(partes), "%d%m%Y").date()
            except ValueError:
                continue
            if data_valida(d):
                return d.isoformat()
    return ""

def extrair_data(texto, crop_data):
    # 1) Recorte do campo 3 (caixinhas): 8 dígitos seguidos, ddmmaaaa.
    digitos = re.sub(r"\D", "", crop_data or "")
    if len(digitos) == 8:
        try:
            d = datetime.strptime(digitos, "%d%m%Y").date()
            if data_valida(d):
                return d.isoformat()
        except ValueError:
            pass
    # 2) Texto da página inteira, com separadores.
    origem = (texto or "").replace("|", "/").replace(" ", "")
    m = re.search(r"(?<!\d)(\d{2})[/.-](\d{2})[/.-](20\d{2})(?!\d)", origem)
    if m:
        try:
            d = datetime.strptime("/".join(m.groups()), "%d/%m/%Y").date()
            if data_valida(d):
                return d.isoformat()
        except ValueError:
            pass
    return ""

def extrair_nascimento(crop):
    digitos = re.sub(r"\D", "", crop or "")
    if len(digitos) == 8:
        try:
            d = datetime.strptime(digitos, "%d%m%Y").date()
            if 1900 <= d.year <= date.today().year:
                return d
        except ValueError:
            pass
    return None

# Grupos do campo 9 (dia, mês, ano): lidos separados para não pegar os traços
# duplos entre eles, que o OCR confunde com o dígito "1".
GRUPOS_NASCIMENTO = [
    (0.745, 0.2807, 0.779, 0.2934, 2),
    (0.788, 0.2807, 0.822, 0.2934, 2),
    (0.831, 0.2807, 0.902, 0.2934, 4),
]

def ler_nascimento(img):
    # 1) Por grupo (dd, mm, aaaa), cada um com o número exato de dígitos.
    for fracao in (0.55, 0.8, None):
        partes = []
        for x1, y1, x2, y2, n in GRUPOS_NASCIMENTO:
            dig = re.sub(r"\D", "", ocr_caixas(img, (x1, y1, x2, y2), "0123456789", fracao))
            partes.append(dig if len(dig) == n else "")
        if all(partes):
            d = extrair_nascimento("".join(partes))
            if d:
                return d
    # 2) Campo inteiro, com várias intensidades de remoção das bordas.
    for fracao in (0.55, 0.8, None):
        d = extrair_nascimento(ocr_caixas(img, CAMPOS_CAIXAS["nascimento"], "0123456789", fracao))
        if d:
            return d
    return None

def ler_idade_campo10(img):
    # Campo 10: unidade (4 = anos) + 3 dígitos. Só vale se a unidade for "anos".
    unidade = re.sub(r"\D", "", ocr_digito(img, CAMPO_IDADE_UNIDADE, "1234"))[:1]
    if unidade != "4":
        return None
    for fracao in (0.55, 0.8, None):
        dig = re.sub(r"\D", "", ocr_caixas(img, CAMPOS_CAIXAS["idade"], "0123456789", fracao))
        if len(dig) == 3 and 0 <= int(dig) <= 120:
            return int(dig)
    return None

def idade_anos(nascimento, referencia_iso):
    # Idade na data da notificação. A leitura do campo 10 (Idade) é instável no OCR,
    # então sem data de nascimento legível o registro vai para revisão.
    if not nascimento:
        return None
    ref = date.fromisoformat(referencia_iso) if referencia_iso else date.today()
    anos = ref.year - nascimento.year - ((ref.month, ref.day) < (nascimento.month, nascimento.day))
    return anos if 0 <= anos <= 120 else None

def faixa_etaria(anos):
    if anos is None:
        return ""
    if anos < 1: return "< 1 ano"
    for ate, nome in [(4,"1 a 4"),(9,"5 a 9"),(14,"10 a 14"),(19,"15 a 19"),(29,"20 a 29"),
                      (39,"30 a 39"),(49,"40 a 49"),(59,"50 a 59")]:
        if anos <= ate: return nome + " anos"
    return "60+ anos"

def semana_epi(data_iso):
    if not data_iso:
        return None
    d = date.fromisoformat(data_iso)
    # Calendário epidemiológico CDC: semana inicia no domingo.
    # Conferir a regra oficial adotada pelo município antes de fechar relatórios.
    domingo = d.toordinal() - ((d.weekday() + 1) % 7)
    ano = date.fromordinal(domingo + 3).year
    primeiro = date(ano, 1, 4)
    inicio = primeiro.toordinal() - ((primeiro.weekday() + 1) % 7)
    return {"ano": ano, "semana": ((domingo - inicio) // 7) + 1}

def classificar_agravo(crop):
    digitos = re.findall(r"[12]", crop)
    if len(digitos) == 1:
        return {"1": "Dengue", "2": "Chikungunya"}[digitos[0]]
    # Sem leitura inequívoca, não inventa classificação.
    return "REVISAR"

def id_registro(nome, data_iso, endereco, arquivo):
    # Só o nome do arquivo entra no id: ele não muda quando a leitura do OCR melhora.
    # O painel liga o bloqueio marcado pelo usuário a este id.
    return hashlib.sha256(arquivo.strip().lower().encode("utf-8")).hexdigest()[:16]

# Campo 29 (Zona): 1 urbana, 2 rural.
CAMPO_ZONA = (0.522, 0.536, 0.549, 0.557)
# Lugares que são zona rural mesmo quando a ficha marca zona urbana ou deixa em branco.
LUGARES_RURAIS = ("rural", "itamarati", "cabeceira do apa", "distrito", "assentamento", "fazenda", "sitio",
                  "chacara", "colonia", "aldeia", "reserva indigena")

def classificar_zona(img, *textos):
    chave = _chave_bairro(" ".join(t for t in textos if t))
    if any(l in chave for l in LUGARES_RURAIS):
        return "Rural"
    if re.sub(r"\D", "", ocr_digito(img, CAMPO_ZONA, "12")) == "2":
        return "Rural"
    return "Urbana"

def processar_pdf(pdf_path):
    img, texto = renderizar(pdf_path)
    valores = {k: ocr_crop(img, v) for k, v in CAMPOS.items()}
    # O nome do arquivo é mais confiável que o OCR; sem o padrão, usa o OCR.
    nome = nome_do_arquivo(pdf_path.name) or limpar_campo(valores["nome"])
    bairro = formatar_bairro(limpar_campo(valores["bairro"]))
    bruto = limpar_campo(valores.get("distrito", ""))
    letras = sum(ch.isalpha() for ch in bruto)
    # Linha em branco costuma virar lixo ("—>—>—"): só vale com 4+ letras e maioria de letras.
    distrito = formatar_bairro(bruto) if letras >= 4 and letras >= 0.7 * len(bruto.replace(" ", "")) else ""
    # Zona rural: o bairro vem só como "Rural"; o distrito diz o lugar de verdade.
    if distrito and len(distrito) > 3 and (not bairro or bairro.lower() == "rural"):
        bairro = distrito
    logradouro = titulo_br(limpar_campo(valores["logradouro"]))
    unidade = simplificar_unidade(limpar_campo(valores["unidade"]))
    numero = limpar_campo(ocr_caixas(img, CAMPOS_CAIXAS["numero"], "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"))
    if numero.upper() in ("SN", "S N") or numero.strip("0") == "":   # vazio ou 0 = sem número
        numero = "S/N"
    data_iso = ler_data_celulas(img) or ler_data_grupos(img) or extrair_data(texto, ocr_caixas(img, CAMPOS_CAIXAS["data"], "0123456789"))
    agravo = classificar_agravo(ocr_digito(img, CAMPO_AGRAVO))
    semana = semana_epi(data_iso)
    anos = idade_anos(ler_nascimento(img), data_iso)
    if anos is None:
        anos = ler_idade_campo10(img)

    endereco = " ".join(p for p in [logradouro, numero, bairro] if p)
    pendencias = []
    if not nome: pendencias.append("nome")
    if not logradouro: pendencias.append("logradouro")
    if not bairro: pendencias.append("bairro")
    if not data_iso: pendencias.append("data da notificação")
    if not unidade: pendencias.append("unidade de saúde")
    if agravo == "REVISAR": pendencias.append("dengue/chikungunya")
    if anos is None: pendencias.append("idade")

    return {
        "id": id_registro(nome, data_iso, endereco, pdf_path.name),
        "arquivo": pdf_path.name,
        "nome_exibicao": abreviar_nome(nome),
        "bairro": bairro,
        "logradouro": logradouro,
        "numero": numero,
        "zona": classificar_zona(img, bairro, logradouro, unidade),
        "endereco": endereco,
        "unidade": unidade,
        "doenca": agravo,
        "faixa_etaria": faixa_etaria(anos),
        "data_notificacao": data_iso,
        "ano_epi": semana["ano"] if semana else None,
        "semana_epi": semana["semana"] if semana else None,
        "revisar": bool(pendencias),
        "pendencias": pendencias,
    }

def main():
    ENTRADA.mkdir(exist_ok=True)
    PROCESSADOS.mkdir(exist_ok=True)
    SITE.mkdir(exist_ok=True)
    registros = []
    for pdf in sorted(ENTRADA.glob("*.pdf")):
        try:
            r = processar_pdf(pdf)
            registros.append(r)
            destino = PROCESSADOS / pdf.name
            if not destino.exists():
                destino.write_bytes(pdf.read_bytes())
            print(f"{pdf.name}: semana={r['semana_epi']} doença={r['doenca']} revisar={r['revisar']}")
        except Exception as e:
            print(f"ERRO em {pdf.name}: {e}")

    # JSON alimenta a página HTML. Não publicar em hospedagem pública com dados identificáveis.
    # O nome do arquivo traz o nome completo do paciente: fica fora do JSON público.
    publicos = [{k: v for k, v in r.items() if k != "arquivo"} for r in registros]
    # Casos coletados direto do portal (portal_sync.py) não têm PDF: ficam preservados.
    # Se depois chegar um PDF do mesmo paciente e dia, vale o PDF.
    if JSON_OUT.exists():
        try:
            antigos = json.loads(JSON_OUT.read_text(encoding="utf-8"))
        except ValueError:
            antigos = []
        com_pdf = {(r["nome_exibicao"], r["data_notificacao"]) for r in publicos}
        publicos += [r for r in antigos if r.get("origem") == "portal"
                     and (r.get("nome_exibicao"), r.get("data_notificacao")) not in com_pdf]
    JSON_OUT.write_text(json.dumps(publicos, ensure_ascii=False, indent=2), encoding="utf-8")
    import csv
    campos = ["nome_exibicao","bairro","logradouro","numero","unidade","faixa_etaria","doenca","data_notificacao","ano_epi","semana_epi","revisar","arquivo"]
    with CSV_OUT.open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=campos)
        writer.writeheader()
        for r in registros:
            writer.writerow({k:r.get(k,"") for k in campos})
    print(f"Concluído: {len(registros)} PDF(s).")

if __name__ == "__main__":
    main()
