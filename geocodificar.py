"""Localiza no mapa as ruas das notificações (OpenStreetMap/Nominatim) e guarda em docs/geocache.json.

Só entram no cache nome de rua + bairro (nada de paciente). A localização é da RUA, não da casa:
o painel espalha levemente os pontos que caem no mesmo lugar. O log mostra apenas contagens.
"""
import json, os, re, sys, time, unicodedata
import requests

ARQ, CACHE = "docs/notificacoes.json", "docs/geocache.json"
URL = "https://nominatim.openstreetmap.org/search"
UA = "painel-sinan-ponta-pora/1.0 (vigilancia em saude; github.com/LucsDevPro/painel-sinan)"
MAX_BUSCAS = 60
# caixa aproximada de Ponta Porã e entorno rural (sul, oeste, norte, leste)
CAIXA = (-23.20, -56.30, -21.90, -55.20)

def sem_acento(s):
    return unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().lower().strip()

def chave(r):
    return f"{sem_acento(r.get('logradouro'))}|{sem_acento(r.get('bairro'))}"

def buscar(q):
    r = requests.get(URL, timeout=30, headers={"User-Agent": UA}, params={
        "q": q, "format": "jsonv2", "limit": 1, "countrycodes": "br",
        "viewbox": f"{CAIXA[1]},{CAIXA[2]},{CAIXA[3]},{CAIXA[0]}", "bounded": 1})
    r.raise_for_status()
    time.sleep(1.1)  # regra de uso: no máximo 1 consulta por segundo
    j = r.json()
    return [float(j[0]["lat"]), float(j[0]["lon"])] if j else None

ABREV = {"jd.": "Jardim", "res.": "Residencial", "vl.": "Vila", "pq.": "Parque", "cj.": "Conjunto",
         "lot.": "Loteamento", "núc.": "Núcleo", "nuc.": "Núcleo", "dist.": "Distrito"}

def expandir(b):
    p = (b or "").split(" ", 1)
    if p and p[0].lower() in ABREV:
        return ABREV[p[0].lower()] + (" " + p[1] if len(p) > 1 else "")
    return b or ""

def tentativas(r):
    rua = re.sub(r"\s+(km\b|n[ºo°]\b|\d).*$", "", r.get("logradouro") or "", flags=re.I)
    b = expandir(r.get("bairro"))
    t = sem_acento((r.get("logradouro") or "") + " " + (r.get("bairro") or ""))
    out = []
    if rua: out += [(f"{rua}, {b}, Ponta Porã, MS", "rua"), (f"{rua}, Ponta Porã, MS", "rua")]
    if "itamarati" in t: out.append(("Itamarati, Ponta Porã, MS", "bairro"))
    if "cabeceira do apa" in t: out.append(("Cabeceira do Apa, Ponta Porã, MS", "bairro"))
    if b and "rural" not in sem_acento(b): out.append((f"{b}, Ponta Porã, MS", "bairro"))
    return out

def main():
    regs = json.load(open(ARQ, encoding="utf-8"))
    cache = json.load(open(CACHE, encoding="utf-8")) if os.path.exists(CACHE) else {}
    faltam = {}
    for r in regs:
        k = chave(r)
        if k != "|" and (k not in cache or cache[k] is None):
            faltam.setdefault(k, r)
    print(f"Endereços distintos: {len({chave(r) for r in regs})}; a localizar: {len(faltam)}")
    feitos = falhas = 0
    for k, r in list(faltam.items())[:MAX_BUSCAS]:
        achou = None
        try:
            for q, prec in tentativas(r):
                p = buscar(q)
                if p:
                    achou = {"lat": p[0], "lng": p[1], "prec": prec}; break
        except Exception as e:
            print("Falha de rede:", type(e).__name__); falhas += 1; break
        cache[k] = achou
        feitos += 1 if achou else 0
        if not achou: falhas += 1
    json.dump(cache, open(CACHE, "w", encoding="utf-8"), ensure_ascii=False, indent=0, sort_keys=True)
    print(f"Localizados agora: {feitos}; sem resultado: {falhas}; total no cache: {sum(1 for v in cache.values() if v)}")

if __name__ == "__main__":
    try: main()
    except Exception as e:
        print("Mapa: não foi possível atualizar as localizações:", type(e).__name__); sys.exit(0)
