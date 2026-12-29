// Painel SINAN — lê notificacoes.json (gerado por processar.py) e monta a tabela.

const $ = id => document.getElementById(id);

// Aviso rápido no rodapé da tela.
function aviso(texto, tipo = "ok") {
  const el = document.createElement("div");
  el.className = "aviso " + tipo;
  el.textContent = texto;
  $("avisos").append(el);
  setTimeout(() => { el.classList.add("saindo"); setTimeout(() => el.remove(), 260); }, 2600);
}

const semanaLabel = r => r.semana_epi ? `SE ${r.semana_epi}/${r.ano_epi}` : "Sem semana";
const semanaChave = r => r.semana_epi ? r.ano_epi * 100 + r.semana_epi : 0;
const dataBR = iso => iso ? iso.split("-").reverse().join("/") : "";

const ORDEM_FAIXAS = ["< 1 ano","1 a 4 anos","5 a 9 anos","10 a 14 anos","15 a 19 anos",
  "20 a 29 anos","30 a 39 anos","40 a 49 anos","50 a 59 anos","60+ anos"];

// Uma única definição de colunas alimenta cabeçalho, tabela, cópia e CSV.
const COLUNAS = [
  { id: "paciente", titulo: "Paciente",   texto: r => r.nome_exibicao,        ordem: r => r.nome_exibicao || "" },
  { id: "bairro",   titulo: "Bairro",     texto: r => r.bairro,               ordem: r => r.bairro || "" },
  { id: "rua",      titulo: "Logradouro", texto: r => r.logradouro,           ordem: r => r.logradouro || "" },
  { id: "numero",   titulo: "Nº",         texto: r => r.numero,               ordem: r => r.numero || "" },
  { id: "faixa",    titulo: "Faixa etária", texto: r => r.faixa_etaria,       ordem: r => ORDEM_FAIXAS.indexOf(r.faixa_etaria) },
  { id: "doenca",   titulo: "Doença",     texto: r => r.doenca,               ordem: r => r.doenca || "" },
  { id: "unidade",  titulo: "Unidade de saúde", texto: r => r.unidade,      ordem: r => r.unidade || "" },
  { id: "data",     titulo: "Data",       texto: r => dataBR(r.data_notificacao), ordem: r => r.data_notificacao || "" },
  { id: "bloqueio", titulo: "Bloqueio",   texto: textoBloq,                   ordem: r => ["pendente", "nao", "feito"].indexOf(estadoBloq(r)) },
  { id: "semana",   titulo: "Semana",     texto: semanaLabel,                 ordem: semanaChave },
];

// Motivos para o bloqueio não ter sido feito (edite esta lista para trocar as opções).
const MOTIVOS = ["Chuva", "Vento", "Falta de equipe", "Outro"];

// Bloqueios ficam salvos neste navegador, ligados ao id da notificação.
const CHAVE_BLOQ = "painel_sinan_bloqueios_v1";
let bloqueios = {};
try { bloqueios = JSON.parse(localStorage.getItem(CHAVE_BLOQ) || "{}"); } catch (e) { bloqueios = {}; }
function salvarBloqueios() {
  try { localStorage.setItem(CHAVE_BLOQ, JSON.stringify(bloqueios)); }
  catch (e) { $("status").textContent = "Não foi possível salvar os bloqueios neste navegador."; }
}
// ---- Sincronização com a planilha do Google (opcional; veja config.js) ----
const API = window.BLOQUEIO_API || {};
const CHAVE_FILA = "painel_sinan_fila_v1";
let fila = [];
try { fila = JSON.parse(localStorage.getItem(CHAVE_FILA) || "[]"); } catch (e) { fila = []; }
const salvarFila = () => { try { localStorage.setItem(CHAVE_FILA, JSON.stringify(fila)); } catch (e) {} };

function avisoSync(texto) { const el = $("sync"); if (el) el.textContent = texto; }

// ---- PIN de quem lança os bloqueios (conferido pela planilha; veja apps-script/Code.gs) ----
const CHAVE_PIN = "painel_sinan_pin_v1";
let pinExigido = false;
const lerPin = () => { try { return JSON.parse(localStorage.getItem(CHAVE_PIN) || "null"); } catch (e) { return null; } };
const guardarPin = v => { try { v ? localStorage.setItem(CHAVE_PIN, JSON.stringify(v)) : localStorage.removeItem(CHAVE_PIN); } catch (e) {} };
const quemLanca = () => { const p = lerPin(); return p && p.nome ? ` Lançando como ${p.nome}.` : ""; };
async function postar(corpo) {
  // text/plain evita a verificação prévia (CORS) que o Apps Script não responde.
  const res = await fetch(API.url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ chave: API.chave, pin: (lerPin() || {}).pin || "", ...corpo }) });
  const j = await res.json();
  if (!j.ok) throw new Error(j.erro || "erro");
}

async function enviarFila(notificar = false) {
  if (!API.url) return;
  let falhou = false, semPin = false;
  for (const id of [...fila]) {
    const r = dados.find(x => x.id === id);
    const b = bloqueios[id] || {};
    try {
      await postar({ id, paciente: r ? r.nome_exibicao : "", bairro: r ? r.bairro : "", logradouro: r ? r.logradouro : "",
        numero: r ? r.numero : "", semana: r ? semanaLabel(r) : "", unidade: r ? r.unidade : "",
        status: b.status || "", motivo: b.motivo || "", outro: b.outro || "", data: b.data || "",
        semana_feito: b.semana_feito || "", quarteiroes: b.quarteiroes ?? "", imoveis: b.imoveis ?? "", duracao: b.duracao ?? "", litros: b.litros ?? "" });
      fila = fila.filter(x => x !== id); salvarFila();
    } catch (e) { falhou = true; semPin = /^(pin|bloqueado)$/.test(e.message); if (semPin) { pinExigido = true; guardarPin(null); } break; }
  }
  if (semPin) {
    avisoSync("PIN ausente ou inválido. As marcações estão salvas neste aparelho e serão enviadas com o PIN correto.");
    if (!pinAberto) pedirPin().then(ok => { if (ok) enviarFila(true); });
    return;
  }
  avisoSync(falhou
    ? "Sem conexão com a planilha. As marcações estão salvas neste aparelho e serão enviadas depois."
    : "Bloqueios salvos na planilha." + quemLanca());
  if (notificar) falhou ? aviso("Sem conexão: salvo só neste aparelho", "erro") : aviso("Bloqueio salvo na planilha");
}

let pinAberto = false;
function pedirPin() {
  return new Promise(resolve => {
    const d = $("pinDlg"), f = $("pinForm"), inp = $("pinValor"), er = $("pinErro");
    pinAberto = true; inp.value = ""; er.hidden = true; d.showModal(); inp.focus();
    const fim = ok => { pinAberto = false; d.close(); f.onsubmit = null; $("pinCancelar").onclick = null; resolve(ok); };
    $("pinCancelar").onclick = () => fim(false);
    d.oncancel = () => { pinAberto = false; resolve(false); };
    f.onsubmit = async ev => {
      ev.preventDefault();
      const pin = inp.value.trim(); if (!pin) return;
      $("pinSalvar").disabled = true;
      try {
        const res = await fetch(API.url, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ chave: API.chave, acao: "pin", pin }) });
        const j = await res.json();
        if (j.ok) { guardarPin({ pin, nome: j.nome || "" }); aviso(j.nome ? "Olá, " + j.nome : "PIN confirmado"); fim(true); }
        else { er.textContent = j.erro === "bloqueado" ? "Muitas tentativas. Aguarde alguns minutos e tente de novo." : "PIN incorreto. Confira com o responsável pelo painel."; er.hidden = false; inp.select(); }
      } catch (e) { er.textContent = "Sem conexão para conferir o PIN. Tente de novo."; er.hidden = false; }
      $("pinSalvar").disabled = false;
    };
  });
}
async function garantirPin() {
  if (!API.url || !pinExigido || lerPin()) return true;
  return pedirPin();
}

async function gravarBloqueio(r, valor) {
  if (!(await garantirPin())) { aviso("Sem o PIN não dá para lançar bloqueios", "erro"); render(); return; }
  if (valor) bloqueios[r.id] = valor; else delete bloqueios[r.id]; // sem valor = volta a "pendente"
  salvarBloqueios();
  if (API.url) {
    if (!fila.includes(r.id)) fila.push(r.id);
    salvarFila();
    avisoSync("Salvando na planilha…");
    enviarFila(true);
  }
  render();
}

async function carregarBloqueios() {
  if (!API.url) { avisoSync("Bloqueios salvos só neste navegador."); return; }
  avisoSync("Carregando bloqueios da planilha…");
  try {
    const res = await fetch(API.url);
    const remoto = await res.json();
    const versaoScript = remoto._v; delete remoto._v;
    pinExigido = !!remoto._pin; delete remoto._pin;
    const local = bloqueios;
    Object.values(remoto).forEach(b => {   // a planilha devolve texto: volta para número
      if (b.quarteiroes !== undefined && b.quarteiroes !== "") b.quarteiroes = Number(String(b.quarteiroes).replace(",", "."));
      if (b.imoveis !== undefined && b.imoveis !== "") b.imoveis = Number(String(b.imoveis).replace(",", "."));
      if (b.duracao !== undefined && b.duracao !== "") b.duracao = Number(String(b.duracao).replace(",", "."));
      if (b.litros !== undefined && b.litros !== "") b.litros = Number(String(b.litros).replace(",", "."));
    });
    bloqueios = remoto;
    fila.forEach(id => { if (local[id]) bloqueios[id] = local[id]; else delete bloqueios[id]; }); // o que ainda não foi enviado vale mais
    // Script novo (v2): reenvia uma vez as marcações existentes para completar bairro, rua e número na planilha.
    try {
      if (versaoScript >= 2 && !localStorage.getItem("painel_sinan_enderecos_v1")) {
        Object.keys(bloqueios).forEach(id => { if (!fila.includes(id)) fila.push(id); });
        salvarFila();
        localStorage.setItem("painel_sinan_enderecos_v1", "1");
      }
    } catch (e) {}
    salvarBloqueios();
    render();
    await enviarFila();
  } catch (e) {
    avisoSync("Não foi possível ler a planilha. Mostrando os bloqueios salvos neste aparelho.");
  }
}
window.addEventListener("online", () => enviarFila());

const fmtNum = n => Number(n).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
const estadoBloq = r => (bloqueios[r.id] && bloqueios[r.id].status) || "pendente";
function textoBloq(r) {
  const b = bloqueios[r.id] || {};
  if (b.status === "feito") {
    const d = [b.data ? "em " + dataBR(b.data) : "", b.semana_feito || "", b.quarteiroes !== undefined && b.quarteiroes !== "" ? b.quarteiroes + " quart." : "",
      b.imoveis !== undefined && b.imoveis !== "" ? b.imoveis + (Number(b.imoveis) === 1 ? " imóvel" : " imóveis") : "",
      b.duracao !== undefined && b.duracao !== "" ? b.duracao + " min" : "",
      b.litros !== undefined && b.litros !== "" ? fmtNum(b.litros) + " L" : ""].filter(Boolean);
    return "Feito" + (d.length ? " " + d.join(" · ") : "");
  }
  if (b.status === "nao") {
    const m = b.motivo === "Outro" ? (b.outro || "outro motivo") : (b.motivo || "motivo não informado");
    return "Não feito (" + m.toLowerCase() + ")";
  }
  return "⏳ Pendente";
}
// Texto do bloqueio para o resumo do WhatsApp: situação e, se não foi feito, o motivo.
function motivoBloq(r) {
  const b = bloqueios[r.id] || {};
  const m = b.motivo === "Outro" ? (b.outro || "outro motivo") : (b.motivo || "motivo não informado");
  return m.toLowerCase();
}
function bloqResumo(r) {
  const b = bloqueios[r.id] || {};
  if (b.status === "feito") return "✅ Feito" + (b.data ? " em " + dataBR(b.data) : "") + (b.semana_feito ? " (" + b.semana_feito + ")" : "");
  if (b.status === "nao") return "❌ Não feito. Motivo: " + motivoBloq(r);
  return "⏳ Pendente";
}
const hojeISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

// ---- Prazo do bloqueio (14 dias a partir da data da notificação) ----
const DIAS_ARQUIVO = 30;   // depois disso a notificação passa para o arquivo (segue visível)
const DIAS_PRAZO = 14;
const diasDesde = iso => iso ? Math.round((Date.parse(hojeISO()) - Date.parse(iso)) / 864e5) : null;
function prazoInfo(r) {
  if (estadoBloq(r) === "feito") return null;
  const d = diasDesde(r.data_notificacao);
  if (d === null || d < 0) return null;
  const resta = DIAS_PRAZO - d;
  if (resta < 0) return { nivel: "atrasado", texto: `Atrasado há ${-resta} ${-resta === 1 ? "dia" : "dias"}` };
  if (resta === 0) return { nivel: "atencao", texto: "Prazo vence hoje" };
  return { nivel: resta <= 3 ? "atencao" : "ok", texto: `Prazo: ${resta} ${resta === 1 ? "dia" : "dias"}` };
}
const nivelPrazo = r => (prazoInfo(r) || {}).nivel || "";

// ---- Mapa (Google Maps) ----
function linkMapa(r) {
  const fim = [r.logradouro, r.numero && r.numero !== "S/N" ? r.numero : "", r.bairro].filter(Boolean).join(", ");
  if (!r.logradouro && !r.bairro) return "";
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(fim + ", Ponta Porã, MS");
}

// ---- Agrupamentos: 2 ou mais casos na mesma rua ou bairro em até 7 dias ----
const JANELA_DIAS = 7;
const semAcento = s => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
let agrupamentos = [];       // { tipo, nome, ids, inicio, fim }
let marcaAgrup = new Map();  // id -> { tipo, n }
function calcularAgrupamentos() {
  agrupamentos = []; marcaAgrup = new Map();
  const achar = (tipo, chave, nomeDe) => {
    const m = new Map();
    dados.forEach(r => { const k = semAcento(chave(r)); if (k && r.data_notificacao) (m.get(k) || m.set(k, []).get(k)).push(r); });
    m.forEach(lista => {
      lista.sort((a, b) => a.data_notificacao.localeCompare(b.data_notificacao));
      let grupo = [lista[0]];
      const fechar = () => {
        if (grupo.length >= 2) agrupamentos.push({ tipo, nome: nomeDe(grupo[0]), ids: grupo.map(x => x.id),
          inicio: grupo[0].data_notificacao, fim: grupo[grupo.length - 1].data_notificacao });
      };
      for (let i = 1; i < lista.length; i++) {
        const dif = (Date.parse(lista[i].data_notificacao) - Date.parse(grupo[grupo.length - 1].data_notificacao)) / 864e5;
        if (dif <= JANELA_DIAS) grupo.push(lista[i]); else { fechar(); grupo = [lista[i]]; }
      }
      fechar();
    });
  };
  achar("rua", r => r.logradouro, r => r.logradouro);
  achar("bairro", r => semAcento(r.bairro) === "rural" ? "" : r.bairro, r => r.bairro);   // "Rural" é genérico demais para agrupar
  // bairro com os mesmos casos de uma rua já aparece como rua
  agrupamentos = agrupamentos.filter(g => g.tipo === "rua" ||
    !agrupamentos.some(o => o.tipo === "rua" && g.ids.every(id => o.ids.includes(id)) && o.ids.length === g.ids.length));
  agrupamentos.sort((a, b) => b.fim.localeCompare(a.fim) || b.ids.length - a.ids.length);
  [...agrupamentos].sort((a, b) => (a.tipo === "rua" ? 0 : 1) - (b.tipo === "rua" ? 0 : 1)).forEach(g =>
    g.ids.forEach(id => { if (!marcaAgrup.has(id)) marcaAgrup.set(id, { tipo: g.tipo, n: g.ids.length }); }));
}

let alertaPeriodo = "30";
document.querySelectorAll("#alertaSeg button").forEach(b => b.onclick = () => { alertaPeriodo = b.dataset.a; atualizarAlertas(); });
function atualizarAlertas() {
  const box = $("alertas"), lista = $("alertaLista");
  lista.innerHTML = "";
  box.hidden = !agrupamentos.length;
  const visiveis = agrupamentos.filter(g => alertaPeriodo === "total" || (diasDesde(g.fim) ?? 999) <= 30);
  document.querySelectorAll("#alertaSeg button").forEach(b => {
    const n = agrupamentos.filter(g => b.dataset.a === "total" || (diasDesde(g.fim) ?? 999) <= 30).length;
    b.textContent = (b.dataset.a === "total" ? "Total" : "Últimos 30 dias") + ` (${n})`;
    b.classList.toggle("ligado", b.dataset.a === alertaPeriodo);
    b.setAttribute("aria-pressed", b.dataset.a === alertaPeriodo);
  });
  if (!visiveis.length) { const p = document.createElement("p"); p.className = "muted"; p.textContent = "Nenhum agrupamento nos últimos 30 dias."; lista.append(p); }
  const zonaG = g => g.ids.some(id => { const r = dados.find(x => x.id === id); return r && zonaDe(r) === "Rural"; }) ? "Rural" : "Urbana";
  const rodar = ruralAberta || $("zona").value === "Rural";
  const nRural = visiveis.filter(g => zonaG(g) === "Rural").length;
  [["Zona urbana", visiveis.filter(g => zonaG(g) !== "Rural")], ...(rodar ? [["Zona rural", visiveis.filter(g => zonaG(g) === "Rural")]] : [])].forEach(([titulo, grupo]) => {
    if (!grupo.length) return;
    const h = document.createElement("h3");
    h.className = "blocos-zona" + (titulo === "Zona rural" ? " rural" : "");
    h.textContent = `${titulo} · ${grupo.length}`;
    const linha = document.createElement("div");
    linha.className = "alerta-linha";
    grupo.slice(0, 8).forEach(g => {
      const bt = document.createElement("button");
      bt.type = "button"; bt.className = "alerta " + g.tipo;
      const dias = Math.round((Date.parse(g.fim) - Date.parse(g.inicio)) / 864e5);
      bt.innerHTML = '<b></b><span></span>';
      bt.querySelector("b").textContent = (g.tipo === "rua" ? "" : "Bairro ") + g.nome;
      bt.querySelector("span").textContent = `${g.ids.length} casos` + (dias ? ` em ${dias + 1} dias` : " no mesmo dia") + ` · ${dataBR(g.inicio)} a ${dataBR(g.fim)}`;
      bt.onclick = () => {
        if (g.tipo === "bairro") {
          const alvo = dados.find(r => semAcento(r.bairro) === semAcento(g.nome));
          if (alvo) { $("busca").value = ""; definirFiltro("bairro", alvo.bairro); }
        } else { $("busca").value = g.nome; $("busca").dispatchEvent(new Event("input")); }
        $("barra").scrollIntoView({ behavior: "smooth" });
      };
      linha.append(bt);
    });
    lista.append(h, linha);
    if (grupo.length > 8) { const p = document.createElement("p"); p.className = "muted"; p.textContent = `E mais ${grupo.length - 8} agrupamentos.`; lista.append(p); }
  });
  if (!rodar && nRural) { const p = document.createElement("p"); p.className = "muted"; p.textContent = `${nRural} agrupamento${nRural > 1 ? "s" : ""} na zona rural. Abra a Zona rural para ver.`; lista.append(p); }
}

// ---- Semana anterior ----
function semanaAnteriorChave(chave) {
  const ano = Math.floor(chave / 100), s = chave % 100;
  return s > 1 ? chave - 1 : (ano - 1) * 100 + 52;
}
const chaveParaLabel = c => `SE ${c % 100}/${Math.floor(c / 100)}`;
function semanaBase() {
  const esc = $("semana").value;
  if (esc) { const r = dados.find(x => semanaLabel(x) === esc); return r ? semanaChave(r) : 0; }
  const cs = dados.filter(r => r.semana_epi).map(semanaChave);
  return cs.length ? Math.max(...cs) : 0;
}

let modoBairros = "semana";
document.querySelectorAll("#bairrosSeg button").forEach(b => b.onclick = () => { modoBairros = b.dataset.b; atualizarBairros(); });
function atualizarBairros() {
  const box = $("bairrosBox"), cont = $("bairrosBlocos");
  const base = semanaBase();
  cont.innerHTML = "";
  if (!base) { box.hidden = true; return; }
  box.hidden = false;
  const ant = semanaAnteriorChave(base);
  const ign = ["semana", "bairro", "periodo"];
  const lista = filtrados(ign);
  const dd = r => diasDesde(r.data_notificacao) ?? 999;
  let atual, antes, rotAtual, rotAnt = null;
  if (modoBairros === "30") {
    atual = contar(lista.filter(r => dd(r) <= 30), r => r.bairro);
    antes = contar(lista.filter(r => dd(r) > 30 && dd(r) <= 60), r => r.bairro);
    rotAtual = "nos últimos 30 dias"; rotAnt = "nos 30 dias anteriores";
  } else if (modoBairros === "total") {
    atual = contar(lista, r => r.bairro); antes = new Map();
    rotAtual = "no total";
  } else {
    atual = contar(lista.filter(r => semanaChave(r) === base), r => r.bairro);
    antes = contar(lista.filter(r => semanaChave(r) === ant), r => r.bairro);
    rotAtual = `na ${chaveParaLabel(base)}`; rotAnt = `na ${chaveParaLabel(ant)}`;
  }
  document.querySelectorAll("#bairrosSeg button").forEach(b => {
    b.classList.toggle("ligado", b.dataset.b === modoBairros);
    b.setAttribute("aria-pressed", b.dataset.b === modoBairros);
  });
  const totA = [...atual.values()].reduce((a, b) => a + b, 0), totP = [...antes.values()].reduce((a, b) => a + b, 0);
  const dif = totA - totP;
  $("bairrosTitulo").textContent = `Casos por bairro ${rotAtual}`;
  $("bairrosSub").textContent = `${totA} ${totA === 1 ? "caso" : "casos"}` + (rotAnt ? ` contra ${totP} ${rotAnt} (${dif > 0 ? "+" : ""}${dif})` : "") + ". Cada bloco é um bairro; clique para filtrar.";
  const nomes = [...new Set([...atual.keys(), ...antes.keys()])]
    .sort((a, b) => (atual.get(b) || 0) - (atual.get(a) || 0) || (antes.get(b) || 0) - (antes.get(a) || 0) || a.localeCompare(b, "pt-BR"));
  const max = Math.max(1, ...atual.values());
  if (!nomes.length) { cont.innerHTML = '<p class="vazio-g">Sem casos nesse período.</p>'; return; }
  const criar = n => {
    const a = atual.get(n) || 0, p = antes.get(n) || 0, d = a - p;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "bloco" + ($("bairro").value === n ? " ativo" : "") + (a === 0 ? " zero" : "");
    b.style.setProperty("--i", (a / max).toFixed(2));
    b.setAttribute("aria-pressed", $("bairro").value === n);
    b.setAttribute("aria-label", `${n}: ${a} ${a === 1 ? "caso" : "casos"} ${rotAtual}` + (rotAnt ? `, ${p} ${rotAnt}` : ""));
    b.innerHTML = '<span class="bn"></span><b></b><span class="bd"></span>';
    b.querySelector(".bn").textContent = n;
    b.querySelector("b").textContent = a;
    const bd = b.querySelector(".bd");
    if (!rotAnt) bd.hidden = true;
    bd.textContent = !rotAnt ? "" : d > 0 ? `▲ +${d} vs anterior` : d < 0 ? `▼ ${d} vs anterior` : "= igual à anterior";
    bd.classList.add(d > 0 ? "sobe" : d < 0 ? "desce" : "igual");
    b.onclick = () => definirFiltro("bairro", n);
    return b;
  };
  // Cada bairro vai para a zona dos seus casos (rural se qualquer caso dele for rural).
  const ruralDe = new Set(dados.filter(r => zonaDe(r) === "Rural").map(r => r.bairro));
  [["Zona urbana", nomes.filter(n => !ruralDe.has(n))],
   ...(ruralAberta || $("zona").value === "Rural" ? [["Zona rural", nomes.filter(n => ruralDe.has(n))]] : [])].forEach(([titulo, lista]) => {
    if (!lista.length) return;
    const h = document.createElement("h3");
    h.className = "blocos-zona" + (titulo === "Zona rural" ? " rural" : "");
    h.textContent = `${titulo} · ${lista.reduce((s, n) => s + (atual.get(n) || 0), 0)} na semana`;
    const grade = document.createElement("div");
    grade.className = "blocos-grade";
    lista.forEach(n => grade.append(criar(n)));
    cont.append(h, grade);
  });
}

let agruparBairro = false;
let periodo = "recentes";    // padrão: últimos 14 dias (prazo do bloqueio químico)
// "novas" (5 dias úteis) · "recentes" (14) · "trinta" (30) · "antigas" (>14 dias) · "todas" · "arquivo" (mais de 30 dias)
let mesSel = "";             // "AAAA-MM": mostra o mês inteiro (inclusive o arquivo)
const noPeriodo = r => {
  if (mesSel) return (r.data_notificacao || "").slice(0, 7) === mesSel;
  const d = diasDesde(r.data_notificacao) ?? 999;
  switch (periodo) {
    case "todas": return true;
    case "arquivo": return !!r.arquivada;
    case "novas": return ehNova(r);
    case "recentes": return d <= DIAS_PRAZO;
    case "trinta": return d <= 30;
    default: return d > DIAS_PRAZO;
  }
};
let ruralAberta = false;     // a zona rural começa escondida
let dados = [];
const zonaDe = r => r.zona || "Urbana";
// Ordem padrão: semana mais recente primeiro; dentro da semana, zona urbana e depois rural; dentro da zona, por bairro.
let ordenacao = { col: "padrao", dir: 1 };

function filtrados(ignorar = []) {
  const v = id => ignorar.includes(id) ? "" : $(id).value;
  const s = v("semana"), d = v("doenca"), b = v("bairro"), f = v("faixa"), u = v("unidade"), bl = v("bloqueio"), z = v("zona");
  const q = $("busca").value.trim().toLowerCase(), so = $("soRevisar").checked;
  const col = COLUNAS.find(c => c.id === ordenacao.col) || COLUNAS.find(c => c.id === "data");
  const padrao = ordenacao.col === "padrao" && !agruparBairro;
  return dados
    .filter(r =>
      (!s || semanaLabel(r) === s) &&
      (!d || r.doenca === d) &&
      (!b || r.bairro === b) &&
      (!z || zonaDe(r) === z) &&
      (ignorar.includes("periodo") || noPeriodo(r)) &&
      (!f || r.faixa_etaria === f) &&
      (!u || r.unidade === u) &&
      (!bl || (bl === "atrasado" ? nivelPrazo(r) === "atrasado" : estadoBloq(r) === bl)) &&
      (!so || r.revisar) &&
      [r.nome_exibicao, r.bairro, r.logradouro, r.numero, r.unidade].join(" ").toLowerCase().includes(q))
    .sort((a, b2) => {
      if (padrao) {
        return (semanaChave(b2) - semanaChave(a))
          || (zonaDe(a) === "Rural") - (zonaDe(b2) === "Rural")
          || (a.bairro || "~").localeCompare(b2.bairro || "~", "pt-BR")
          || (a.data_notificacao || "").localeCompare(b2.data_notificacao || "")
          || (a.nome_exibicao || "").localeCompare(b2.nome_exibicao || "", "pt-BR");
      }
      if (agruparBairro) {
        const g = (a.bairro || "~").localeCompare(b2.bairro || "~", "pt-BR");
        if (g) return g;
      }
      const x = col.ordem(a), y = col.ordem(b2);
      const c = typeof x === "number" ? x - y : String(x).localeCompare(String(y), "pt-BR", { numeric: true });
      return c * ordenacao.dir;
    });
}

function sincronizarOrdenar() {
  const sel = $("ordenar");
  if (!sel.options.length) { sel.append(new Option("Semana e bairro", "padrao")); COLUNAS.forEach(c => sel.append(new Option(c.titulo, c.id))); }
  sel.value = ordenacao.col;
  $("ordemDir").textContent = ordenacao.dir === 1 ? "▲" : "▼";
}
$("ordenar").onchange = e => {
  ordenacao = { col: e.target.value, dir: e.target.value === "data" ? -1 : 1 };
  if (e.target.value === "padrao") ordenacao.dir = 1;
  montarCabecalho(); render();
};
$("ordemDir").onclick = () => { ordenacao = { ...ordenacao, dir: -ordenacao.dir }; montarCabecalho(); render(); };

function montarCabecalho() {
  sincronizarOrdenar();
  ["cabecalho", "cabecalhoRural"].forEach(montarCabecalhoEm);
}
function montarCabecalhoEm(idCab) {
  const tr = $(idCab);
  tr.innerHTML = "";
  COLUNAS.forEach(c => {
    const th = document.createElement("th");
    const ativo = ordenacao.col === c.id;
    th.setAttribute("aria-sort", ativo ? (ordenacao.dir === 1 ? "ascending" : "descending") : "none");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = c.titulo;
    const seta = document.createElement("span");
    seta.className = "seta";
    seta.textContent = ativo ? (ordenacao.dir === 1 ? "▲" : "▼") : "";
    btn.append(seta);
    btn.onclick = () => {
      ordenacao = { col: c.id, dir: ativo ? -ordenacao.dir : 1 };
      montarCabecalho();
      render();
    };
    th.append(btn);
    tr.append(th);
  });
}

function controleBloqueio(r) {
  const b = bloqueios[r.id] || {};
  const wrap = document.createElement("div");
  wrap.className = "bloq";
  const grupo = document.createElement("div");
  grupo.className = "bloq-bot";
  grupo.setAttribute("role", "group");
  grupo.setAttribute("aria-label", "Bloqueio de " + (r.nome_exibicao || "notificação"));
  [["feito", "Feito"], ["nao", "Não feito"]].forEach(([estado, rotulo]) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = rotulo;
    const ligado = b.status === estado;
    if (ligado) btn.className = "on-" + estado;
    btn.setAttribute("aria-pressed", ligado);
    btn.onclick = () => {
      // clicar de novo no botão ativo volta a "pendente"; "Feito" pergunta semana, quarteirões e inseticida
      if (!ligado && estado === "feito") return perguntarFeito(r);
      gravarBloqueio(r, ligado ? null : { status: "nao", motivo: "" });
    };
    grupo.append(btn);
  });
  wrap.append(grupo);

  if (b.status === "nao") {
    const sel = document.createElement("select");
    sel.setAttribute("aria-label", "Motivo do bloqueio não realizado");
    sel.append(new Option("Escolha o motivo", ""));
    MOTIVOS.forEach(m => sel.append(new Option(m, m)));
    sel.value = b.motivo || "";
    sel.onchange = () => gravarBloqueio(r, { status: "nao", motivo: sel.value, outro: "" });
    wrap.append(sel);
    if (b.motivo === "Outro") {
      const txt = document.createElement("input");
      txt.type = "text"; txt.maxLength = 60; txt.placeholder = "Qual motivo?";
      txt.setAttribute("aria-label", "Descreva o motivo");
      txt.value = b.outro || "";
      txt.onchange = () => gravarBloqueio(r, { ...bloqueios[r.id], outro: txt.value.trim() });
      wrap.append(txt);
    }
    if (!b.motivo) { const p = document.createElement("span"); p.className = "bloq-pend"; p.textContent = "Falta informar o motivo"; wrap.append(p); }
  } else if (b.status === "feito") {
    const i = document.createElement("button");
    i.type = "button"; i.className = "info editar"; i.textContent = textoBloq(r);
    i.title = "Editar semana, quarteirões e inseticida";
    i.onclick = () => perguntarFeito(r);
    wrap.append(i);
  } else {
    const i = document.createElement("span");
    i.className = "bloq-pend"; i.textContent = "Pendente";
    wrap.append(i);
  }
  const pz = prazoInfo(r);
  if (pz) {
    const s = document.createElement("span");
    s.className = "prazo " + pz.nivel; s.textContent = pz.texto;
    wrap.append(s);
  }
  return wrap;
}

function celula(c, r) {
  const td = document.createElement("td");
  td.dataset.label = c.titulo;
  const v = c.texto(r);
  if (c.id === "faixa" && v) {
    const span = document.createElement("span");
    span.className = "faixa-tag";
    span.textContent = v;
    td.append(span);
  } else if (c.id === "bloqueio") {
    td.append(controleBloqueio(r));
  } else if (c.id === "doenca") {
    const span = document.createElement("span");
    span.className = "tag " + (v === "Dengue" ? "dengue" : v === "Chikungunya" ? "chik" : "review");
    span.textContent = v || "REVISAR";
    td.append(span);
  } else {
    td.textContent = v || "—";
    if (c.id === "paciente" && marcaAgrup.has(r.id)) {
      const m = marcaAgrup.get(r.id), s = document.createElement("span");
      s.className = "agrup"; s.textContent = `Agrupamento · ${m.n} casos`;
      s.title = `${m.n} casos na mesma ${m.tipo === "rua" ? "rua" : "região"} em até 7 dias`;
      td.append(s);
    }
    if (c.id === "bairro" && zonaDe(r) === "Rural") {
      const z = document.createElement("span");
      z.className = "zona-rural"; z.textContent = "Zona rural";
      td.append(z);
    }
    if (c.id === "rua" && linkMapa(r)) {
      const a = document.createElement("a");
      a.className = "mapa"; a.href = linkMapa(r); a.target = "_blank"; a.rel = "noopener";
      a.textContent = "Abrir no mapa";
      a.setAttribute("aria-label", "Abrir no mapa: " + [r.logradouro, r.numero, r.bairro].filter(Boolean).join(", "));
      td.append(a);
    }
  }
  return td;
}

let primeiraRender = true;

function render() {
  const arr = filtrados();
  const urbanas = arr.filter(r => zonaDe(r) !== "Rural"), rurais = arr.filter(r => zonaDe(r) === "Rural");
  preencherTabela($("linhas"), urbanas, "Nenhum registro urbano com esses filtros.");
  preencherTabela($("linhasRural"), rurais, "");
  $("ruralBox").hidden = !rurais.length;
  const abrir = ruralAberta || $("zona").value === "Rural";
  $("ruralCorpo").hidden = !abrir;
  $("ruralToggle").setAttribute("aria-expanded", abrir);
  $("ruralToggle").classList.toggle("aberta", abrir);
  $("urbanaBox").hidden = !urbanas.length && !!rurais.length;
  $("contUrbana").textContent = urbanas.length ? `${urbanas.length} ${urbanas.length === 1 ? "caso" : "casos"}` : "";
  $("contRural").textContent = `${rurais.length} ${rurais.length === 1 ? "caso" : "casos"}`;
  $("status").textContent = `Exibindo ${arr.length} de ${dados.length} registros` + (descricaoPeriodo());
  primeiraRender = false;
  atualizarCartoes(filtrados(["periodo"]));   // estatísticas: todas as notificações; a lista e o resumo seguem o período
  atualizarGraficos();
  atualizarMapa();
  atualizarRelatorio();
  atualizarUrgente();
  atualizarBairros();
  atualizarAlertas();
  contarFiltros();
  atualizarBotoesZona();
  marcarPeriodo();
  if (!$("resumoBox").hidden) atualizarResumo();
}

function preencherTabela(corpo, arr, vazio) {
  corpo.innerHTML = "";
  if (!primeiraRender) { corpo.classList.remove("troca"); void corpo.offsetWidth; corpo.classList.add("troca"); }
  let bairroAtual = null;
  arr.forEach((r, i) => {
    if (agruparBairro && (r.bairro || "Sem bairro") !== bairroAtual) {
      bairroAtual = r.bairro || "Sem bairro";
      const doGrupo = arr.filter(x => (x.bairro || "Sem bairro") === bairroAtual);
      const pend = doGrupo.filter(x => estadoBloq(x) !== "feito").length;
      const gt = document.createElement("tr"), gd = document.createElement("td");
      gt.className = "grupo"; gd.colSpan = COLUNAS.length;
      gd.textContent = `${bairroAtual} · ${doGrupo.length} ${doGrupo.length === 1 ? "caso" : "casos"}` + (pend ? ` · ${pend} para bloquear` : " · tudo bloqueado");
      gt.append(gd); corpo.append(gt);
    }
    const tr = document.createElement("tr");
    if (primeiraRender && i < 14) { tr.classList.add("entra"); tr.style.animationDelay = (i * 45) + "ms"; }
    if (r.revisar) {
      tr.className = "revisar";
      tr.title = "Conferir manualmente: " + (r.pendencias || []).join(", ");
    }
    if (nivelPrazo(r) === "atrasado") tr.classList.add("atrasado");
    else if (nivelPrazo(r) === "atencao") tr.classList.add("atencao");
    COLUNAS.forEach(c => tr.append(celula(c, r)));
    corpo.append(tr);
  });
  if (!arr.length && vazio) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = COLUNAS.length;
    td.className = "vazio";
    td.textContent = dados.length ? vazio : "Sem registros.";
    tr.append(td);
    corpo.append(tr);
  }
}

// Botão "Filtros": mostra quantos estão ativos, mesmo com o painel fechado.
function contarFiltros() {
  const n = ["semana", "doenca", "bairro", "zona", "faixa", "unidade", "bloqueio"].filter(id => $(id).value).length
    + ($("soRevisar").checked ? 1 : 0);
  $("filtrosQtd").textContent = n;
  $("filtrosQtd").hidden = n === 0;
}

$("filtrosBtn").onclick = () => {
  const box = $("filtrosBox");
  box.hidden = !box.hidden;
  $("filtrosBtn").setAttribute("aria-expanded", String(!box.hidden));
};

function preencherFiltros() {
  const semanas = [...new Map(dados.filter(r => r.semana_epi).map(r => [semanaLabel(r), semanaChave(r)]))]
    .sort((a, b) => b[1] - a[1]); // semana mais recente primeiro
  semanas.forEach(([s]) => $("semana").append(new Option(s, s)));
  ORDEM_FAIXAS.forEach(f => $("faixa").append(new Option(f, f)));
  [...new Set(dados.map(r => r.unidade).filter(Boolean))]
    .sort((x, y) => x.localeCompare(y, "pt-BR"))
    .forEach(u => $("unidade").append(new Option(u, u)));
  [...new Set(dados.map(r => r.bairro).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "pt-BR"))
    .forEach(b => $("bairro").append(new Option(b, b)));
}

const reduzMovimento = matchMedia("(prefers-reduced-motion: reduce)").matches;

function animarNumero(el, alvo) {
  const de = el._valor ?? 0;
  el._valor = alvo;
  if (reduzMovimento || de === alvo) { el.textContent = alvo; return; }
  const inicio = performance.now(), dur = 650;
  const passo = agora => {
    const t = Math.min(1, (agora - inicio) / dur);
    el.textContent = Math.round(de + (alvo - de) * (1 - Math.pow(1 - t, 3)));
    if (t < 1 && el._valor === alvo) requestAnimationFrame(passo);
  };
  requestAnimationFrame(passo);
}

function atualizarCartoes(arr) {
  marcarPeriodo();
  animarNumero($("total"), arr.length);
  animarNumero($("dengue"), arr.filter(r => r.doenca === "Dengue").length);
  animarNumero($("chik"), arr.filter(r => r.doenca === "Chikungunya").length);
  animarNumero($("revisar"), arr.filter(r => r.revisar).length);
  animarNumero($("bloqPend"), arr.filter(r => estadoBloq(r) === "pendente").length);
  const atras = arr.filter(r => nivelPrazo(r) === "atrasado").length;
  animarNumero($("atrasados"), atras);
  $("atrasados").closest(".card").classList.toggle("alerta-on", atras > 0);
  const feitos = arr.filter(r => estadoBloq(r) === "feito").length;
  const pct = arr.length ? Math.round(feitos / arr.length * 100) : 0;
  $("anelProg").style.strokeDashoffset = 113.1 * (1 - pct / 100);
  $("anelPct").textContent = pct + "%";
  $("anelBloq").setAttribute("aria-label", `${pct}% dos bloqueios feitos`);
}

function inicioTxt() { return ""; }   // o arquivo agora entra nos totais; sem aviso de corte
function subtitulo() {
  const comSemana = dados.filter(r => r.semana_epi);
  if (!comSemana.length) { $("subtitulo").textContent = "Notificações do SINAN"; return; }
  const ultima = semanaLabel(comSemana.reduce((a, b) => semanaChave(b) > semanaChave(a) ? b : a));
  const n = comSemana.filter(r => semanaLabel(r) === ultima).length;
  $("subtitulo").textContent = `${n} ${n === 1 ? "notificação" : "notificações"} na ${ultima}, a semana mais recente.` + inicioTxt();
}

// ---- Gráficos (cada barra também funciona como filtro) ----
let primeiraVez = true;

function definirFiltro(id, valor) {
  const el = $(id);
  el.value = el.value === valor ? "" : valor; // clicar de novo desfaz
  el.dispatchEvent(new Event("input"));
}

function barraH(nome, qtd, max, ativo, aoClicar) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "lin" + (ativo ? " ativo" : "");
  b.setAttribute("aria-pressed", ativo);
  b.setAttribute("aria-label", `${nome}: ${qtd} ${qtd === 1 ? "caso" : "casos"}`);
  b.innerHTML = '<span class="nome"></span><span class="num"></span><span class="trilho"><span class="preench"></span></span>';
  b.querySelector(".nome").textContent = nome;
  b.querySelector(".nome").title = nome;
  b.querySelector(".num").textContent = qtd;
  b.querySelector(".preench").style.width = (qtd / max * 100) + "%";
  b.onclick = aoClicar;
  return b;
}

function contar(arr, chave) {
  const m = new Map();
  arr.forEach(r => { const k = chave(r); if (k) m.set(k, (m.get(k) || 0) + 1); });
  return m;
}

function atualizarGraficos() {
  // Semana: colunas empilhadas por doença, últimas 12 semanas.
  const gs = $("gSemana"); gs.innerHTML = "";
  const porSemana = new Map();
  filtrados(["semana", "periodo"]).filter(r => r.semana_epi).forEach(r => {
    const k = semanaLabel(r);
    const o = porSemana.get(k) || { chave: semanaChave(r), d: 0, c: 0, r: 0 };
    if (r.doenca === "Dengue") o.d++; else if (r.doenca === "Chikungunya") o.c++; else o.r++;
    porSemana.set(k, o);
  });
  const semanas = [...porSemana].sort((x, y) => x[1].chave - y[1].chave).slice(-12);
  if (!semanas.length) gs.innerHTML = '<p class="vazio-g">Sem notificações com semana definida.</p>';
  const maxS = Math.max(1, ...semanas.map(([, o]) => o.d + o.c + o.r));
  semanas.forEach(([nome, o]) => {
    const total = o.d + o.c + o.r, ativo = $("semana").value === nome;
    const col = document.createElement("button");
    col.type = "button";
    col.className = "col" + (ativo ? " ativo" : "");
    col.setAttribute("aria-pressed", ativo);
    col.setAttribute("aria-label", `${nome}: ${total} ${total === 1 ? "caso" : "casos"}`);
    const pilha = document.createElement("span");
    pilha.className = "pilha";
    pilha.style.height = Math.max(8, total / maxS * 120) + "px";
    [["d", o.d], ["c", o.c], ["r", o.r]].forEach(([cls, n]) => {
      if (!n) return;
      const seg = document.createElement("span");
      seg.className = "seg " + cls;
      seg.style.height = (n / total * 100) + "%";
      pilha.append(seg);
    });
    col.innerHTML = '<span class="n"></span>';
    col.querySelector(".n").textContent = total;
    col.append(pilha);
    const e = document.createElement("span");
    e.className = "e";
    e.textContent = nome.replace("/", " / ").replace("SE ", "SE ");
    col.append(e);
    col.onclick = () => definirFiltro("semana", nome);
    gs.append(col);
  });

  // Faixa etária
  const gf = $("gFaixa"); gf.innerHTML = "";
  const pf = contar(filtrados(["faixa", "periodo"]), r => r.faixa_etaria);
  const faixas = ORDEM_FAIXAS.filter(f => pf.has(f));
  if (!faixas.length) gf.innerHTML = '<p class="vazio-g">Sem dados de idade.</p>';
  const maxF = Math.max(1, ...pf.values());
  faixas.forEach(f => gf.append(barraH(f, pf.get(f), maxF, $("faixa").value === f, () => definirFiltro("faixa", f))));

  // Unidade de saúde (as 6 com mais casos)
  const gu = $("gUnidade"); gu.innerHTML = "";
  const pu = contar(filtrados(["unidade", "periodo"]), r => r.unidade);
  const unidades = [...pu].sort((x, y) => y[1] - x[1]).slice(0, 6);
  if (!unidades.length) gu.innerHTML = '<p class="vazio-g">Sem dados de unidade.</p>';
  const maxU = Math.max(1, ...pu.values());
  unidades.forEach(([n, q]) => gu.append(barraH(n, q, maxU, $("unidade").value === n, () => definirFiltro("unidade", n))));

  // As barras sobem só na primeira vez; depois mudam sem repetir a animação.
  const sec = document.querySelector(".graficos");
  if (primeiraVez) {
    primeiraVez = false;
    sec.classList.add("animar");
    setTimeout(() => sec.classList.remove("animar"), 1400);
  }
}

async function iniciar() {
  montarCabecalho();
  try {
    const res = await fetch("notificacoes.json");
    if (!res.ok) throw new Error(res.status);
    dados = await res.json();
    // com mais de 30 dias a notificação vai para o arquivo: continua guardada e visível (Todas, Antigas, Por mês e Arquivo)
    dados.forEach(r => { r.arquivada = (diasDesde(r.data_notificacao) ?? 0) > DIAS_ARQUIVO; });
    // bairro que é só número (ex.: "88") quase sempre é o número da casa digitado no campo errado
    dados.forEach(r => {
      if (/^\d+$/.test((r.bairro || "").trim())) {
        r.bairro_original = r.bairro; r.bairro = "Verificar";   // mostra "Verificar" no lugar do número
        r.revisar = true; r.pendencias = [...(r.pendencias || []), "bairro (parece número)"];
      }
    });
    const fmtQuando = d => d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })
      + " às " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const lm = res.headers.get("last-modified");
    let verificado = null;
    try {   // a coleta grava a hora de cada verificação, mesmo quando não há notificação nova
      const er = await fetch("estado.json", { cache: "no-store" });
      if (er.ok) { const e = await er.json(); if (e.verificado_em && !isNaN(new Date(e.verificado_em))) verificado = new Date(e.verificado_em); }
    } catch (e) {}
    const mudou = lm && !isNaN(new Date(lm)) ? new Date(lm) : null;
    if (verificado || mudou) {
      $("atualizadoTxt").textContent = verificado ? "Atualizado em " + fmtQuando(verificado) : "Dados de " + fmtQuando(mudou);
      $("atualizado").title = mudou ? "Última notificação nova ou alteração: " + fmtQuando(mudou) : "";
      $("atualizado").hidden = false;
    }
    subtitulo();
    calcularAgrupamentos();
    atualizarAlertas();
    preencherFiltros();
    render();
    carregarBloqueios();
  } catch (e) {
    $("status").textContent = "Ainda não há notificações processadas. Adicione PDFs à pasta entrada e execute o processamento.";
  }
}

["semana", "doenca", "bairro", "zona", "faixa", "unidade", "bloqueio", "busca", "soRevisar"].forEach(id => $(id).addEventListener("input", render));

const NOMES_MES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const rotuloMes = ym => `${NOMES_MES[Number(ym.slice(5, 7)) - 1]} de ${ym.slice(0, 4)}`;
function descricaoPeriodo() {
  if (mesSel) return ` (${rotuloMes(mesSel)}).`;
  return { novas: " (novas: últimos 5 dias úteis).", recentes: ` (últimos ${DIAS_PRAZO} dias).`, trinta: " (últimos 30 dias).",
           antigas: ` (mais antigas que ${DIAS_PRAZO} dias).`, arquivo: " (arquivo: notificações com mais de 30 dias).", todas: "." }[periodo] || ".";
}
function marcarPeriodo() {
  const ativos = dados;   // o arquivo também entra em "Todas" e nos totais
  const ate = n => ativos.filter(r => (diasDesde(r.data_notificacao) ?? 999) <= n).length;
  const antigas = ativos.filter(r => (diasDesde(r.data_notificacao) ?? 999) > DIAS_PRAZO);
  const semBloq = antigas.filter(r => estadoBloq(r) !== "feito").length;
  const rot = { novas: `Novas 5 d.u. (${ativos.filter(ehNova).length})`,
                recentes: `${DIAS_PRAZO}d (${ate(DIAS_PRAZO)})`,
                trinta: `30d (${ate(30)})`,
                antigas: `Antigas (${antigas.length})`,
                todas: `Todas (${ativos.length})`,
                arquivo: `Arquivo (${dados.filter(r => r.arquivada).length})` };
  document.querySelectorAll("#periodoSeg button").forEach(b => {
    b.textContent = rot[b.dataset.p];
    if (b.dataset.p === "antigas") b.title = `Mais de ${DIAS_PRAZO} dias` + (semBloq ? ` · ${semBloq} ainda sem bloqueio feito` : "");
    const lig = !mesSel && b.dataset.p === periodo;
    b.classList.toggle("ligado", lig);
    b.setAttribute("aria-pressed", lig);
  });
  const sel = $("mesSel"), meses = [...new Set(dados.map(r => (r.data_notificacao || "").slice(0, 7)).filter(Boolean))].sort().reverse();
  sel.innerHTML = '<option value="">Por mês…</option>' + meses.map(m =>
    `<option value="${m}">${rotuloMes(m)} (${dados.filter(r => (r.data_notificacao || "").slice(0, 7) === m).length})</option>`).join("");
  sel.value = mesSel;
  sel.classList.toggle("ligado", !!mesSel);
}
document.querySelectorAll("#periodoSeg button").forEach(b => b.onclick = () => { periodo = b.dataset.p; mesSel = ""; render(); });
$("mesSel").onchange = ev => { mesSel = ev.target.value; render(); };
$("ruralToggle").onclick = () => { ruralAberta = !ruralAberta; render(); };

$("limpar").onclick = () => {
  periodo = "todas"; mesSel = "";
  ["semana", "doenca", "bairro", "zona", "faixa", "unidade", "bloqueio", "busca"].forEach(id => { $(id).value = ""; });
  $("soRevisar").checked = false;
  $("busca").dispatchEvent(new Event("input"));
};

$("copiar").onclick = async () => {
  const linhas = [
    COLUNAS.map(c => c.titulo).join("\t"),
    ...filtrados().map(r => COLUNAS.map(c => c.texto(r) || "").join("\t")),
  ].join("\n");
  try {
    await navigator.clipboard.writeText(linhas);
    $("status").textContent = "Tabela copiada.";
    aviso("Tabela copiada");
  } catch (e) {
    $("status").textContent = "Não foi possível copiar automaticamente. Use 'Baixar CSV'.";
  }
};

$("csv").onclick = () => {
  const campos = ["nome_exibicao", "bairro", "logradouro", "numero", "unidade", "faixa_etaria", "doenca", "data_notificacao", "ano_epi", "semana_epi"];
  const celulaCsv = v => `"${String(v ?? "").replaceAll('"', '""')}"`;
  const csv = [
    [...campos, "bloqueio"].join(";"),
    ...filtrados().map(r => [...campos.map(c => celulaCsv(r[c])), celulaCsv(textoBloq(r))].join(";")),
  ].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = "notificacoes.csv";
  a.click();
  aviso("CSV baixado");
  URL.revokeObjectURL(a.href);
};

// ---- Resumo da semana (texto para WhatsApp) ----
function semanaDoResumo() {
  // Semana escolhida no filtro; sem escolha, a mais recente entre os registros filtrados.
  const escolhida = $("semana").value;
  if (escolhida) return escolhida;
  const comSemana = filtrados().filter(r => r.semana_epi);
  if (!comSemana.length) return "";
  return semanaLabel(comSemana.reduce((a, b) => semanaChave(b) > semanaChave(a) ? b : a));
}

function agrupamentosDaLista(lista) {
  const ids = new Set(lista.map(r => r.id));
  return agrupamentos.filter(g => g.ids.some(id => ids.has(id)))
    .map(g => `${g.tipo === "rua" ? "" : "bairro "}${g.nome} (${g.ids.length} casos)`);
}

let zonaResumo = "Urbana";
let formatoResumo = "completo";   // "completo" ou "curto" (só nome, endereço e número, por bairro)
// Resumo para o WhatsApp: notificações dos últimos 14 dias (prazo do bloqueio), respeitando os demais filtros.
const baseResumo = () => filtrados(["semana", "periodo"]).filter(r => { const d = diasDesde(r.data_notificacao); return d !== null && d >= 0 && d <= DIAS_PRAZO; });
function somaDias(iso, n) { const d = new Date(Date.parse(iso) + n * 864e5); return d.toISOString().slice(0, 10); }
function faltaResumo(r) {
  const b = estadoBloq(r);
  if (b === "feito") return bloqResumo(r);
  const resta = DIAS_PRAZO - diasDesde(r.data_notificacao), venc = dataBR(somaDias(r.data_notificacao, DIAS_PRAZO)).slice(0, 5);
  const prazo = resta <= 0 ? "⚠️ prazo vence hoje" : resta <= 3 ? `⚠️ faltam ${resta} ${resta === 1 ? "dia" : "dias"} (vence ${venc})` : `faltam ${resta} dias (vence ${venc})`;
  return (b === "nao" ? bloqResumo(r) : "⏳ Pendente") + " · " + prazo;
}
function atualizarBotoesZona() {
  const base = baseResumo();
  const nu = base.filter(r => zonaDe(r) !== "Rural").length, nr = base.length - nu;
  $("zonaUrbanaBtn").textContent = `Zona urbana (${nu})`;
  $("zonaRuralBtn").textContent = `Zona rural (${nr})`;
  [["zonaUrbanaBtn", "Urbana"], ["zonaRuralBtn", "Rural"]].forEach(([id, z]) => {
    $(id).classList.toggle("ligado", zonaResumo === z);
    $(id).setAttribute("aria-pressed", zonaResumo === z);
  });
}
["completo", "curto"].forEach(f => $("fmt_" + f).onclick = () => {
  formatoResumo = f;
  ["completo", "curto"].forEach(x => { $("fmt_" + x).classList.toggle("ligado", x === f); $("fmt_" + x).setAttribute("aria-pressed", x === f); });
  atualizarResumo();
});
$("zonaUrbanaBtn").onclick = () => { zonaResumo = "Urbana"; atualizarResumo(); };
$("zonaRuralBtn").onclick = () => { zonaResumo = "Rural"; atualizarResumo(); };

// "Nova" = notificada nos últimos 5 dias úteis (segunda a sexta; feriados não são descontados)
const DIAS_UTEIS_NOVA = 5;
function inicioNovas() {
  const d = new Date(hojeISO() + "T12:00:00Z");
  for (let n = 0; ;) {
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6 && ++n === DIAS_UTEIS_NOVA) break;
    d.setUTCDate(d.getUTCDate() - 1);
  }
  return d.toISOString().slice(0, 10);
}
const ehNova = r => !!r.data_notificacao && r.data_notificacao >= inicioNovas() && r.data_notificacao <= hojeISO();
// cabeçalho do resumo (igual no completo e no "só endereços"): casos, bloqueios, novas, prazos e agrupamentos
function cabecalhoResumo(lista, rotuloZona) {
  const cont = d => lista.filter(r => r.doenca === d).length;
  const partes = [];
  if (cont("Dengue")) partes.push(`${cont("Dengue")} dengue`);
  if (cont("Chikungunya")) partes.push(`${cont("Chikungunya")} chikungunya`);
  if (cont("REVISAR")) partes.push(`${cont("REVISAR")} a conferir`);
  const feitos = lista.filter(r => estadoBloq(r) === "feito").length;
  const naoFeitos = lista.filter(r => estadoBloq(r) === "nao").length;
  const pendentes = lista.length - feitos - naoFeitos;
  const vencendo = lista.filter(r => estadoBloq(r) !== "feito" && DIAS_PRAZO - diasDesde(r.data_notificacao) <= 3).length;
  const novas = lista.filter(ehNova).length;
  return [
    "\u2800\u2003\u2003\u2003🤖 *MENSAGEM AUTOMÁTICA* 🤖",
    `*Notificações dos últimos ${DIAS_PRAZO} dias · ${rotuloZona}*`,
    `${lista.length} ${lista.length === 1 ? "caso" : "casos"} (${partes.join(", ")})`,
    `Bloqueios: ${feitos} feito${feitos === 1 ? "" : "s"}, ${naoFeitos} não feito${naoFeitos === 1 ? "" : "s"}, ${pendentes} pendente${pendentes === 1 ? "" : "s"}`,
    ...(novas ? [`🆕 ${novas} ${novas === 1 ? "nova" : "novas"} nos últimos ${DIAS_UTEIS_NOVA} dias úteis`] : []),
    ...(vencendo ? [`⚠️ ${vencendo} ${vencendo === 1 ? "prazo vence" : "prazos vencem"} em até 3 dias`] : []),
    ...agrupamentosDaLista(lista).map(t => `🔔 Agrupamento: ${t}`),
    ...(naoFeitos ? [`Motivos de não feito: ${[...contar(lista.filter(r => estadoBloq(r) === "nao"), motivoBloq)].map(([m, n]) => `${m} (${n})`).join(", ")}`] : []),
    "",
  ];
}
// bairros com mais notificações primeiro; "Verificar" e sem bairro por último; dentro do bairro, o desempate recebido
function ordenarPorBairro(lista, desempate) {
  const nb = r => r.bairro || "Sem bairro", cont = new Map();
  lista.forEach(r => cont.set(nb(r), (cont.get(nb(r)) || 0) + 1));
  const fim = r => (nb(r) === "Verificar" || nb(r) === "Sem bairro") ? 1 : 0;
  return [...lista].sort((a, b) => fim(a) - fim(b) || cont.get(nb(b)) - cont.get(nb(a)) || nb(a).localeCompare(nb(b), "pt-BR") || desempate(a, b));
}
function montarResumoCurto() {
  const rotuloZona = zonaResumo === "Rural" ? "zona rural" : "zona urbana";
  let lista = baseResumo()
    .filter(r => (zonaDe(r) === "Rural") === (zonaResumo === "Rural"));
  const titulo = `Endereços dos últimos ${DIAS_PRAZO} dias · ${rotuloZona}`;
  if (!lista.length) return { titulo, texto: "" };
  lista = ordenarPorBairro(lista, (a, b) => (a.nome_exibicao || "").localeCompare(b.nome_exibicao || "", "pt-BR"));
  const linhas = cabecalhoResumo(lista, rotuloZona);
  let bairro = null;
  lista.forEach(r => {
    const nomeB = r.bairro || "Sem bairro";
    if (nomeB !== bairro) {
      if (bairro !== null) linhas.push("");
      bairro = nomeB;
      const q = lista.filter(x => (x.bairro || "Sem bairro") === bairro).length;
      linhas.push(`📍 *${bairro}* (${q})`);
    }
    const endereco = [r.logradouro, r.numero].filter(Boolean).join(", ") || "Endereço não lido";
    linhas.push(`• ${r.nome_exibicao || "Nome não lido"} — ${endereco}`);
  });
  return { titulo, texto: linhas.join("\n") };
}
function montarResumo() {
  if (formatoResumo === "curto") return montarResumoCurto();
  const rotuloZona = zonaResumo === "Rural" ? "zona rural" : "zona urbana";
  let lista = baseResumo()
    .filter(r => (zonaDe(r) === "Rural") === (zonaResumo === "Rural"));
  const titulo = `Resumo dos últimos ${DIAS_PRAZO} dias · ${rotuloZona}`;
  if (!lista.length) return { titulo, texto: "" };
  lista = ordenarPorBairro(lista, (a, b) => (a.data_notificacao || "").localeCompare(b.data_notificacao || ""));
  const linhas = cabecalhoResumo(lista, rotuloZona);
  let bairro = null, n = 0;
  lista.forEach(r => {
    const nomeB = r.bairro || "Sem bairro";
    if (nomeB !== bairro) {
      bairro = nomeB;
      const q = lista.filter(x => (x.bairro || "Sem bairro") === bairro).length;
      linhas.push(`📍 *${bairro}* (${q} ${q === 1 ? "caso" : "casos"})`);
    }
    const endereco = [r.logradouro, r.numero].filter(Boolean).join(", ");
    linhas.push(
      `${++n}) ${ehNova(r) ? "🆕 *NOVA* · " : ""}${r.nome_exibicao || "Nome não lido"}${r.faixa_etaria ? ", " + r.faixa_etaria : ""}`,
      `${r.doenca === "REVISAR" ? "Doença a conferir" : r.doenca}${r.data_notificacao ? " • " + dataBR(r.data_notificacao) : ""}`,
      `${endereco || "Endereço não lido"}`,
      `Unidade: ${r.unidade || "não lida"}`,
      `Bloqueio: ${faltaResumo(r)}`,
      ""
    );
  });
  return { titulo, texto: linhas.join("\n").trim() };
}

function atualizarResumo() {
  atualizarBotoesZona();
  const { titulo, texto } = montarResumo();
  $("resumoTitulo").textContent = titulo;
  $("resumoTexto").value = texto || "Nenhuma notificação para resumir com os filtros atuais.";
}

$("resumoBtn").onclick = () => {
  const box = $("resumoBox");
  box.hidden = !box.hidden;
  if (!box.hidden) { atualizarResumo(); box.scrollIntoView({ behavior: "smooth" }); }
};
["semana", "doenca", "bairro", "zona", "faixa", "unidade", "bloqueio", "busca", "soRevisar"].forEach(id =>
  $(id).addEventListener("input", () => { if (!$("resumoBox").hidden) atualizarResumo(); }));

$("enviarWpp").onclick = async () => {
  const texto = $("resumoTexto").value.trim();
  if (!texto) return;
  const celular = /Android|iPhone|iPad|iPod|Mobi/i.test(navigator.userAgent);
  // No computador o link wa.me abre o app do WhatsApp, que perde os emojis; o WhatsApp Web mantém.
  const url = (celular ? "https://wa.me/?text=" : "https://web.whatsapp.com/send?text=") + encodeURIComponent(texto);
  if (url.length > 6000) {
    $("resumoDica").textContent = "Texto muito longo para o link do WhatsApp. Use 'Copiar texto' e cole na conversa.";
    return;
  }
  if (!celular) {   // cópia de segurança: se faltar algum emoji, é só colar (Ctrl+V) na conversa
    try { await navigator.clipboard.writeText(texto); $("resumoDica").textContent = "Texto copiado também. Se faltar algum emoji no WhatsApp, apague a mensagem e cole com Ctrl+V."; } catch (e) {}
  }
  window.open(url, "_blank", "noopener");
};

$("copiarResumo").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("resumoTexto").value);
    $("resumoDica").textContent = "Texto copiado. Cole na conversa do WhatsApp.";
    aviso("Texto copiado");
  } catch (e) {
    $("resumoTexto").select();
    $("resumoDica").textContent = "Selecione o texto e copie manualmente (Ctrl+C).";
  }
};

// ---- Agrupar por bairro e rota do dia ----
function marcarAgrupar() {
  $("agrupar").setAttribute("aria-pressed", agruparBairro);
  $("agrupar").classList.toggle("ligado", agruparBairro);
}
$("agrupar").onclick = () => { agruparBairro = !agruparBairro; marcarAgrupar(); render(); };
$("rota").onclick = () => {
  // pendentes agrupados por bairro, os mais antigos primeiro dentro de cada bairro
  $("bloqueio").value = "pendente";
  agruparBairro = true; marcarAgrupar();
  ordenacao = { col: "data", dir: 1 };
  montarCabecalho();
  $("bloqueio").dispatchEvent(new Event("input"));
  aviso("Rota do dia: pendentes agrupados por bairro");
};

// ---- Boletim semanal em PDF (impressão do navegador: escolha "Salvar como PDF") ----
function tabelaBoletim(titulo, lista, esc) {
  if (!lista.length) return `<h2>${titulo}</h2><p>Nenhum caso.</p>`;
  return `<h2>${titulo} (${lista.length})</h2>
    <table><thead><tr><th>Paciente</th><th>Idade</th><th>Doença</th><th>Endereço</th><th>Bairro</th><th>Unidade</th><th>Bloqueio</th></tr></thead><tbody>
    ${lista.map(r => `<tr><td>${esc(r.nome_exibicao)}</td><td>${esc(r.faixa_etaria)}</td><td>${esc(r.doenca)}</td>
      <td>${esc([r.logradouro, r.numero].filter(Boolean).join(", "))}</td><td>${esc(r.bairro)}</td><td>${esc(r.unidade)}</td><td>${esc(bloqResumo(r).replace(/^\S+\s/, ""))}</td></tr>`).join("")}
    </tbody></table>`;
}

function montarBoletim() {
  const semana = semanaDoResumo();
  const lista = filtrados().filter(r => semanaLabel(r) === semana)
    .sort((a, b) => (a.bairro || "").localeCompare(b.bairro || "", "pt-BR") || (a.data_notificacao || "").localeCompare(b.data_notificacao || ""));
  if (!semana || !lista.length) return false;
  const base = semanaChave(lista[0]), ant = semanaAnteriorChave(base);
  const antCount = dados.filter(r => semanaChave(r) === ant).length;
  const cont = d => lista.filter(r => r.doenca === d).length;
  const feitos = lista.filter(r => estadoBloq(r) === "feito").length;
  const naoF = lista.filter(r => estadoBloq(r) === "nao");
  const pend = lista.length - feitos - naoF.length;
  const el = document.createElement("div");
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const dif = lista.length - antCount;
  const motivos = [...contar(naoF, motivoBloq)].map(([m, n]) => `${esc(m)} (${n})`).join(", ");
  const alertas = agrupamentosDaLista(lista);
  const porBairro = [...contar(lista, r => r.bairro || "Sem bairro")].sort((a, b) => b[1] - a[1]);
  el.innerHTML = `
    <header class="bol-topo"><img src="logo.png" alt="" onerror="this.remove()"><div>
      <h1>Boletim semanal de arboviroses</h1>
      <p>Vigilância Epidemiológica · Ponta Porã, MS · ${esc(semana)}</p></div></header>
    <section class="bol-kpis">
      <div><b>${lista.length}</b><span>casos notificados</span></div>
      <div><b>${cont("Dengue")}</b><span>dengue</span></div>
      <div><b>${cont("Chikungunya")}</b><span>chikungunya</span></div>
      <div><b>${dif > 0 ? "+" : ""}${dif}</b><span>vs ${esc(chaveParaLabel(ant))} (${antCount})</span></div>
    </section>
    <h2>Bloqueios</h2>
    <p>${feitos} feito${feitos === 1 ? "" : "s"}, ${naoF.length} não feito${naoF.length === 1 ? "" : "s"}, ${pend} pendente${pend === 1 ? "" : "s"}.${motivos ? " Motivos de não feito: " + motivos + "." : ""}</p>
    ${alertas.length ? `<h2>Alertas de agrupamento</h2><ul>${alertas.map(a => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}
    <h2>Casos por bairro</h2>
    <p>${porBairro.map(([n, q]) => `${esc(n)}: ${q}`).join(" · ")}</p>
    ${tabelaBoletim("Casos na zona urbana", lista.filter(r => zonaDe(r) !== "Rural"), esc)}
    ${tabelaBoletim("Casos na zona rural", lista.filter(r => zonaDe(r) === "Rural"), esc)}
    <footer>Gerado em ${new Date().toLocaleDateString("pt-BR")}. Nomes abreviados. Fonte: SINAN.</footer>`;
  $("boletimDoc").replaceChildren(...el.childNodes);
  return true;
}
$("boletim").onclick = () => {
  if (!montarBoletim()) { aviso("Sem casos para o boletim com esses filtros", "erro"); return; }
  document.body.classList.add("imprimindo");
  aviso("Na janela de impressão, escolha Salvar como PDF");
  setTimeout(() => window.print(), 300);
};
addEventListener("afterprint", () => document.body.classList.remove("imprimindo"));

// ---- Efeitos de interface ----
const sutil = !matchMedia("(prefers-reduced-motion: reduce)").matches;

// Onda ao clicar nos botões principais.
document.addEventListener("pointerdown", e => {
  const b = e.target.closest(".prim, .sec, .wpp");
  if (!b || !sutil) return;
  const r = b.getBoundingClientRect(), t = Math.max(r.width, r.height) * 2;
  const o = document.createElement("span");
  o.className = "ripple";
  o.style.cssText = `width:${t}px;height:${t}px;left:${e.clientX - r.left - t / 2}px;top:${e.clientY - r.top - t / 2}px`;
  b.append(o);
  setTimeout(() => o.remove(), 650);
});

// Holofote que segue o mouse (cartões, painéis e cartões da lista) e leve movimento da arte do cabeçalho.
let quadro = 0, ultimoEv = null;
document.addEventListener("pointermove", e => {
  if (e.pointerType !== "mouse" || !sutil) return;
  ultimoEv = e;
  if (quadro) return;
  quadro = requestAnimationFrame(() => {
    quadro = 0;
    const ev = ultimoEv, el = ev.target.closest(".card, .painel, tbody tr");
    if (el) {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", (ev.clientX - r.left) + "px");
      el.style.setProperty("--my", (ev.clientY - r.top) + "px");
    }
  });
});

// Barra de busca ganha fundo de vidro quando gruda no topo; botão de voltar ao topo.
new IntersectionObserver(([en]) => $("barra").classList.toggle("fixa", !en.isIntersecting), { threshold: 0 })
  .observe($("sentinela"));
addEventListener("scroll", () => $("topo").classList.toggle("vis", scrollY > 700), { passive: true });
$("topo").onclick = () => scrollTo({ top: 0, behavior: sutil ? "smooth" : "auto" });

iniciar();


// ---- Cabeçalho: o que vence primeiro ----
function atualizarUrgente() {
  const el = $("urgente");
  const pend = dados.filter(r => estadoBloq(r) !== "feito");
  const vencendo = pend.filter(r => nivelPrazo(r) === "atencao").length;
  const atras = pend.filter(r => nivelPrazo(r) === "atrasado").length;
  const partes = [];
  if (vencendo) partes.push(`${vencendo} ${vencendo === 1 ? "bloqueio vence" : "bloqueios vencem"} em até 3 dias`);
  if (atras) partes.push(`${atras} ${atras === 1 ? "atrasado" : "atrasados"}`);
  el.hidden = !partes.length;
  el.textContent = partes.join(" · ");
  el.classList.toggle("grave", !vencendo && !!atras);
}

// ---- Mapa dos casos (posição aproximada da rua) ----
const COR_PONTO = { feito: "#1fa94b", nao: "#8a96ad", ok: "#1567aa", atencao: "#f5b800", atrasado: "#d9304f" };
const ROT_PONTO = { atrasado: "Atrasado", atencao: "Vence em até 3 dias", ok: "No prazo", feito: "Bloqueio feito", nao: "Não feito" };
const CENTRO_PP = [-22.536, -55.726];
let vistaMapa = "urbana", ultimaVistaMapa = "";
let mapa = null, camadaMapa = null, geocache = null, geoPedido = false;
const chaveGeo = r => `${semAcento(r.logradouro)}|${semAcento(r.bairro_original || r.bairro)}`;
const nivelPonto = r => estadoBloq(r) === "feito" ? "feito" : estadoBloq(r) === "nao" ? "nao" : (nivelPrazo(r) || "ok");

function atualizarMapa() {
  const box = $("mapaBox");
  if (typeof L === "undefined") { box.hidden = true; return; }
  if (geocache === null) {
    if (!geoPedido) {
      geoPedido = true;
      fetch("geocache.json").then(r => r.ok ? r.json() : {}).catch(() => ({})).then(j => { geocache = j || {}; atualizarMapa(); });
    }
    return;
  }
  const lista = filtrados();
  const com = lista.filter(r => geocache[chaveGeo(r)]);
  box.hidden = !Object.keys(geocache).length;
  if (box.hidden) return;
  $("mapaConta").textContent = `${com.length} de ${lista.length} no mapa`;
  if (!mapa) {
    mapa = L.map("mapa", { dragging: !L.Browser.mobile, scrollWheelZoom: false, zoomSnap: 0.5, zoomDelta: 1, wheelPxPerZoomLevel: 90, minZoom: 8, maxZoom: 19, attributionControl: true }).setView(CENTRO_PP, 14);
    // a roda do mouse só dá zoom depois de clicar no mapa (senão atrapalha a rolagem da página)
    mapa.on("click focus", () => mapa.scrollWheelZoom.enable());
    mapa.getContainer().addEventListener("mouseleave", () => mapa.scrollWheelZoom.disable());
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(mapa);
    camadaMapa = L.layerGroup().addTo(mapa);
  }
  camadaMapa.clearLayers();
  const contagem = {}, vistos = new Map();
  const ordem = ["feito", "nao", "ok", "atencao", "atrasado"];
  [...com].sort((a, b) => ordem.indexOf(nivelPonto(a)) - ordem.indexOf(nivelPonto(b))).forEach(r => {
    const g = geocache[chaveGeo(r)], k = chaveGeo(r), n = vistos.get(k) || 0;
    vistos.set(k, n + 1);
    // casos na mesma rua são espalhados em volta do ponto para não ficarem um sobre o outro
    const ang = n * 2.399963, raio = n ? 0.00018 * Math.sqrt(n) : 0;
    const pos = [g.lat + raio * Math.sin(ang), g.lng + raio * Math.cos(ang)];
    const nv = nivelPonto(r);
    contagem[nv] = (contagem[nv] || 0) + 1;
    const m = L.circleMarker(pos, { radius: 9, color: "#fff", weight: 2, fillColor: COR_PONTO[nv], fillOpacity: .95 });
    const pop = document.createElement("div");
    const t = document.createElement("b"); t.textContent = r.nome_exibicao; pop.append(t);
    [[r.doenca, ""], [[r.logradouro, r.numero, r.bairro].filter(Boolean).join(", "), ""], [`${dataBR(r.data_notificacao)} · ${(prazoInfo(r) || {}).texto || ROT_PONTO[nv]}`, ""]]
      .forEach(([x]) => { if (x) { const p = document.createElement("div"); p.textContent = x; pop.append(p); } });
    const a = document.createElement("a"); a.href = linkMapa(r); a.target = "_blank"; a.rel = "noopener"; a.textContent = "Abrir no Google Maps";
    pop.append(a);
    m.bindPopup(pop);
    m.addTo(camadaMapa);
  });
  $("mapaLeg").innerHTML = "";
  ordem.slice().reverse().forEach(nv => {
    if (!contagem[nv]) return;
    const s = document.createElement("span"); s.className = "leg";
    const i = document.createElement("i"); i.style.background = COR_PONTO[nv];
    s.append(i, `${ROT_PONTO[nv]} (${contagem[nv]})`);
    $("mapaLeg").append(s);
  });
  const assinatura = vistaMapa + "|" + com.map(r => r.id).join(",");
  setTimeout(() => {
    mapa.invalidateSize();
    if (assinatura === ultimaVistaMapa) return;   // não mexe no zoom do usuário se nada mudou
    ultimaVistaMapa = assinatura;
    const foco = vistaMapa === "todos" ? com : com.filter(r => (zonaDe(r) === "Rural") === (vistaMapa === "rural"));
    const alvo = foco.length ? foco : com;
    if (!alvo.length) { mapa.setView(CENTRO_PP, 14); return; }
    const pts = alvo.map(r => { const g = geocache[chaveGeo(r)]; return [g.lat, g.lng]; });
    if (vistaMapa === "urbana" && foco.length) {
      // zona urbana: enquadra os casos, mas sem se afastar demais por causa de um ponto solto
      mapa.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 17 });
      if (mapa.getZoom() < 13) mapa.setView(CENTRO_PP, 14);
    } else mapa.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 16 });
  }, 0);
}

// ---- Modo campo: só os pendentes, do mais urgente ao menos, em cartões grandes ----
let antesCampo = null;
function modoCampo(ligar) {
  const on = document.body.classList.contains("campo");
  if (ligar === on) return;
  if (ligar) {
    antesCampo = { rural: ruralAberta, periodo, mes: mesSel, bloqueio: $("bloqueio").value, ordenacao: { ...ordenacao }, agrupar: agruparBairro };
    periodo = "recentes"; mesSel = ""; agruparBairro = false; ruralAberta = true;
    $("bloqueio").value = "pendente";
    ordenacao = { col: "data", dir: 1 };   // a notificação mais antiga é a que vence primeiro
  } else if (antesCampo) {
    periodo = antesCampo.periodo; mesSel = antesCampo.mes || ""; agruparBairro = antesCampo.agrupar; ruralAberta = antesCampo.rural;
    $("bloqueio").value = antesCampo.bloqueio; ordenacao = antesCampo.ordenacao;
  }
  document.body.classList.toggle("campo", ligar);
  $("campoBtn").setAttribute("aria-pressed", ligar);
  $("campoBtn").textContent = ligar ? "Sair do modo campo" : "Modo campo";
  try { history.replaceState(null, "", ligar ? "#campo" : location.pathname + location.search); } catch (e) {}
  montarCabecalho(); sincronizarOrdenar(); render();
  if (ligar) scrollTo({ top: 0 });
}
$("campoBtn").onclick = () => modoCampo(!document.body.classList.contains("campo"));
$("urgente").onclick = () => modoCampo(true);
addEventListener("load", () => { if (location.hash === "#campo") { const t = setInterval(() => { if (dados.length) { clearInterval(t); modoCampo(true); } }, 100); setTimeout(() => clearInterval(t), 8000); } });

// Vistas do mapa: urbana (padrão), rural, todos; e ampliar
document.querySelectorAll("#mapaVistas [data-v]").forEach(b => b.onclick = () => {
  vistaMapa = b.dataset.v;
  document.querySelectorAll("#mapaVistas [data-v]").forEach(x => { x.classList.toggle("ligado", x === b); x.setAttribute("aria-pressed", x === b); });
  atualizarMapa();
});
$("mapaAmpliar").onclick = () => {
  const g = $("mapaBox").classList.toggle("grande");
  $("mapaAmpliar").textContent = g ? "Reduzir" : "Ampliar";
  $("mapaAmpliar").setAttribute("aria-pressed", g);
  if (mapa) {
    if (L.Browser.mobile) g ? mapa.dragging.enable() : mapa.dragging.disable();   // no celular: um dedo rola a página, salvo no mapa ampliado
    setTimeout(() => mapa.invalidateSize(), 50);
  }
};


// ---- Semana epidemiológica (domingo a sábado, mesma regra do processar.py) ----
function seDe(iso) {
  const [a, m, d] = iso.split("-").map(Number);
  const dia = Date.UTC(a, m - 1, d) / 864e5;                      // dias desde 1970
  const dow = new Date(dia * 864e5).getUTCDay();                  // 0 = domingo
  const domingo = dia - dow;
  const ano = new Date((domingo + 3) * 864e5).getUTCFullYear();
  const j4 = Date.UTC(ano, 0, 4) / 864e5;
  const inicio = j4 - new Date(j4 * 864e5).getUTCDay();
  return { ano, semana: Math.floor((domingo - inicio) / 7) + 1, inicio: domingo };
}
const rotuloSE = o => `SE ${o.semana}/${o.ano}`;
const diaCurto = n => { const d = new Date(n * 864e5); return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
const chaveRotuloSE = t => { const m = /SE\s*(\d+)\/(\d{4})/.exec(t || ""); return m ? Number(m[2]) * 100 + Number(m[1]) : 0; };
const seDoBloqueio = b => b.semana_feito || (b.data ? rotuloSE(seDe(b.data)) : "");

// ---- Pergunta ao marcar "Feito" ----
const dlg = $("feitoDlg");
let feitoAlvo = null;
function perguntarFeito(r) {
  garantirPin().then(ok => ok ? abrirFeito(r) : aviso("Sem o PIN não dá para lançar bloqueios", "erro"));
}
function abrirFeito(r) {
  feitoAlvo = r;
  const b = bloqueios[r.id] || {};
  const dia = $("feitoDia"); dia.max = hojeISO(); dia.min = r.data_notificacao || "";
  dia.value = b.status === "feito" && b.data ? b.data : hojeISO();
  mostrarSemanaFeito();
  $("feitoQuart").value = b.quarteiroes ?? "";
  $("feitoImoveis").value = b.imoveis ?? "";
  $("feitoMin").value = b.duracao ?? "";
  $("feitoLitros").value = b.litros !== undefined && b.litros !== "" ? String(b.litros).replace(".", ",") : "";
  $("feitoQuem").textContent = `${r.nome_exibicao || "Notificação"} · ${[r.logradouro, r.numero, r.bairro].filter(Boolean).join(", ")}`;
  $("feitoErro").hidden = true;
  dlg.showModal();
  $("feitoQuart").focus();
}
$("feitoCancelar").onclick = () => dlg.close();
// a semana é calculada sozinha a partir do dia informado
function mostrarSemanaFeito() {
  const v = $("feitoDia").value;
  $("feitoSemanaInfo").textContent = v ? `Conta na ${rotuloSE(seDe(v))}` : "";
}
$("feitoDia").addEventListener("input", mostrarSemanaFeito);
$("feitoForm").addEventListener("submit", ev => {
  ev.preventDefault();
  const q = $("feitoQuart").value.trim(), l = $("feitoLitros").value.trim().replace(",", ".");
  const erro = t => { $("feitoErro").textContent = t; $("feitoErro").hidden = false; };
  if (!/^\d+$/.test(q)) return erro("Informe a quantidade de quarteirões (número inteiro, pode ser 0).");
  const im = $("feitoImoveis").value.trim();
  if (!/^\d+$/.test(im)) return erro("Informe o número de imóveis tratados (número inteiro, pode ser 0).");
  const mi = $("feitoMin").value.trim();
  if (!/^\d+$/.test(mi) || Number(mi) < 1) return erro("Informe quantos minutos durou o bloqueio (número inteiro, pelo menos 1).");
  if (!/^\d+(\.\d+)?$/.test(l)) return erro("Informe o inseticida aplicado em litros (ex.: 1,5).");
  const diaF = $("feitoDia").value;
  if (!diaF) return erro("Informe o dia em que o bloqueio foi feito.");
  if (diaF > hojeISO()) return erro("O dia do bloqueio não pode ser no futuro.");
  if (feitoAlvo.data_notificacao && diaF < feitoAlvo.data_notificacao) return erro(`O bloqueio não pode ser antes da notificação (${dataBR(feitoAlvo.data_notificacao)}).`);
  gravarBloqueio(feitoAlvo, { status: "feito", data: diaF, semana_feito: rotuloSE(seDe(diaF)), quarteiroes: Number(q), imoveis: Number(im), duracao: Number(mi), litros: Number(l) });
  dlg.close();
});

// ---- Relatório semanal (semana em que o bloqueio foi feito) ----
function dadosRelatorio() {
  const porSemana = new Map();
  dados.forEach(r => {
    const b = bloqueios[r.id];
    if (!b || b.status !== "feito") return;
    const rot = seDoBloqueio(b); if (!rot) return;
    const k = chaveRotuloSE(rot) || rot;
    if (!porSemana.has(k)) porSemana.set(k, { rot, bloqueios: 0, bairros: new Set(), quart: 0, imov: 0, minutos: 0, litros: 0, semInfo: 0, semInfoI: 0, semInfoM: 0, itens: [] });
    const o = porSemana.get(k);
    o.bloqueios++; o.bairros.add(semAcento(r.bairro || "sem bairro")); o.itens.push(r);
    if (b.quarteiroes === undefined || b.quarteiroes === "") o.semInfo++; else o.quart += Number(b.quarteiroes) || 0;
    if (b.imoveis === undefined || b.imoveis === "") o.semInfoI++; else o.imov += Number(b.imoveis) || 0;
    if (b.duracao === undefined || b.duracao === "") o.semInfoM++; else o.minutos += Number(b.duracao) || 0;
    o.litros += Number(b.litros) || 0;
  });
  return [...porSemana.entries()].sort((a, b) => b[0] - a[0]).map(([, o]) => o);
}
const relAbertas = new Set();
const relSel = new Set();   // notificações marcadas para copiar o endereço
const ruaNum = r => `${r.logradouro || "—"}, ${r.numero || "S/N"}`;
const linhaEndereco = r => [ruaNum(r), r.bairro].filter(Boolean).join(" - ");   // "Rua X, 83 - Bairro Y"
// linha completa para colar em planilha (colunas separadas por tab), no formato do relatório de campo
const PROFISSIONAIS = 10;   // sempre 10
const CAB_COPIA = ["Endereço", "Nº de quarteirões trabalhados", "Nº de imóveis trabalhados", "Profissionais envolvidos",
  "Consumo de Inseticida (calda) litros/hect", "Data de realização da atividade"];
const valorOuVazio = (v, f = x => x) => (v === undefined || v === "" ? "" : f(v));
// dia em que foi feito; só registros antigos, sem dia, mostram a semana
const dataOuSemana = b => (b.data ? dataBR(b.data) : seDoBloqueio(b));
const linhaCompleta = r => { const b = bloqueios[r.id] || {};
  return [linhaEndereco(r), valorOuVazio(b.quarteiroes), valorOuVazio(b.imoveis), PROFISSIONAIS, valorOuVazio(b.litros, fmtNum), dataOuSemana(b)].join("\t"); };
const blocoCompleto = lista => [CAB_COPIA.join("\t"), ...lista.map(linhaCompleta)].join("\n");
async function copiarTexto(txt, ok) {
  try { await navigator.clipboard.writeText(txt); aviso(ok); }
  catch (e) { aviso("Não foi possível copiar", "erro"); }
}
function atualizarRelatorio() {
  const linhas = dadosRelatorio();
  $("relConta").textContent = linhas.length ? `${linhas.reduce((s, o) => s + o.bloqueios, 0)} bloqueios feitos` : "nenhum bloqueio feito";
  const t = $("relTabela"); t.innerHTML = "";
  const cab = ["Semana do bloqueio", "Quant. de bloqueio", "Quant. de bairros", "Quant. de quarteirão", "Imóveis tratados", "Inseticida aplicado (L)", "Tempo total (min)"];
  const thead = t.createTHead().insertRow();
  cab.forEach((c, i) => { const th = document.createElement("th"); th.textContent = c; if (i) th.className = "num"; thead.append(th); });
  const corpo = t.createTBody();
  if (!linhas.length) { const td = corpo.insertRow().insertCell(); td.colSpan = 7; td.className = "vazio"; td.textContent = "Quando um bloqueio for marcado como feito, ele entra aqui."; return; }
  const linha = (o, total) => {
    const tr = corpo.insertRow(); if (total) tr.className = "total";
    [o.rot, o.bloqueios, o.bairros, o.quart, o.imov, fmtNum(o.litros), o.minutos].forEach((v, i) => { const td = tr.insertCell(); td.textContent = i === 2 && total ? "—" : v instanceof Set ? v.size : v; if (i) td.className = "num"; });
    if (o.semInfo) tr.cells[3].title = `${o.semInfo} bloqueio(s) desta semana foram marcados antes da pergunta de quarteirão e inseticida`;
    if (o.semInfo) tr.cells[3].textContent += " *";
    if (o.semInfoI) { tr.cells[4].title = `${o.semInfoI} bloqueio(s) desta semana foram marcados antes da pergunta de imóveis tratados`; tr.cells[4].textContent += " *"; }
    if (o.semInfoM) { tr.cells[6].title = `${o.semInfoM} bloqueio(s) desta semana foram marcados antes da pergunta de duração`; tr.cells[6].textContent += " *"; }
    if (total) return;
    // clicar na semana mostra bairro, logradouro e nº de cada notificação bloqueada nela
    const aberta = relAbertas.has(o.rot);
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "rel-semana"; btn.setAttribute("aria-expanded", aberta);
    btn.textContent = o.rot;
    tr.cells[0].textContent = ""; tr.cells[0].append(btn);
    tr.classList.add("rel-linha");
    const det = corpo.insertRow(); det.className = "rel-det"; det.hidden = !aberta;
    const td = det.insertCell(); td.colSpan = 7;
    const ordenados = o.itens.slice().sort((a, b) => (a.bairro || "~").localeCompare(b.bairro || "~", "pt-BR") || (a.logradouro || "").localeCompare(b.logradouro || "", "pt-BR"));
    const sub = document.createElement("table"); sub.className = "rel-sub";
    sub.innerHTML = "<thead><tr><th class=\"ck\"><input type=\"checkbox\" class=\"rel-todos\" aria-label=\"Selecionar todos os endereços da semana\"></th><th>Endereço</th><th class=\"num\">Nº de quarteirões trabalhados</th><th class=\"num\">Nº de imóveis trabalhados</th><th class=\"num\">Profissionais envolvidos</th><th class=\"num\">Consumo de Inseticida (calda) litros/hect</th><th class=\"num\">Duração (min)</th><th>Data de realização da atividade</th><th></th></tr></thead>";
    const sb = sub.createTBody();
    const caixas = [];
    const barra = document.createElement("div"); barra.className = "rel-sel";
    const info = document.createElement("span");
    const bSel = document.createElement("button"); bSel.type = "button"; bSel.className = "rel-copiar prim";
    const bTodos = document.createElement("button"); bTodos.type = "button"; bTodos.className = "rel-copiar"; bTodos.textContent = "Copiar todos";
    const marcados = () => ordenados.filter(r => relSel.has(r.id));
    const atualizaSel = () => {
      const n = marcados().length;
      info.textContent = n ? `${n} de ${ordenados.length} selecionados` : "Marque os endereços que quer copiar";
      bSel.textContent = n ? `Copiar selecionados (${n})` : "Copiar selecionados"; bSel.disabled = !n;
      const t = sub.querySelector(".rel-todos"); t.checked = n === ordenados.length; t.indeterminate = n > 0 && n < ordenados.length;
    };
    ordenados.forEach(r => {
      const bq = bloqueios[r.id] || {}, x = sb.insertRow();
      const temQ = bq.quarteiroes !== undefined && bq.quarteiroes !== "", temI = bq.imoveis !== undefined && bq.imoveis !== "", temL = bq.litros !== undefined && bq.litros !== "", temM = bq.duracao !== undefined && bq.duracao !== "";
      const ck = x.insertCell(); ck.className = "ck";
      const cx = document.createElement("input"); cx.type = "checkbox"; cx.checked = relSel.has(r.id);
      cx.setAttribute("aria-label", "Selecionar " + linhaEndereco(r));
      cx.onchange = () => { cx.checked ? relSel.add(r.id) : relSel.delete(r.id); atualizaSel(); };
      ck.append(cx); caixas.push([r, cx]);
      [linhaEndereco(r), temQ ? bq.quarteiroes : "—", temI ? bq.imoveis : "—", PROFISSIONAIS, temL ? fmtNum(bq.litros) : "—", temM ? bq.duracao : "—", dataOuSemana(bq) || "—"]
        .forEach((v, i) => { const c = x.insertCell(); c.textContent = v; if (i && i < 6) c.className = "num"; });
      const cc = x.insertCell(); cc.className = "cp";
      const bt = document.createElement("button"); bt.type = "button"; bt.className = "rel-copiar";
      bt.textContent = "Copiar"; bt.title = "Copiar a linha: " + linhaEndereco(r);
      bt.onclick = () => copiarTexto(linhaCompleta(r), "Linha copiada");
      cc.append(bt);
    });
    const ft = sub.createTFoot().insertRow(); ft.className = "sub-total";
    const c0 = ft.insertCell(); c0.colSpan = 2; c0.textContent = `Total da ${o.rot} · ${o.bloqueios} ${o.bloqueios === 1 ? "bloqueio" : "bloqueios"} · ${o.bairros.size} ${o.bairros.size === 1 ? "bairro" : "bairros"}`;
    [o.quart, o.imov, "", fmtNum(o.litros), o.minutos].forEach(v => { const c = ft.insertCell(); c.textContent = v; c.className = "num"; });
    ft.insertCell(); ft.insertCell();
    sub.querySelector(".rel-todos").onchange = ev => {
      caixas.forEach(([r, cx]) => { cx.checked = ev.target.checked; ev.target.checked ? relSel.add(r.id) : relSel.delete(r.id); });
      atualizaSel();
    };
    bSel.onclick = () => { const m = marcados(); copiarTexto(blocoCompleto(m), `${m.length} ${m.length === 1 ? "linha copiada" : "linhas copiadas"}`); };
    bTodos.onclick = () => copiarTexto(blocoCompleto(ordenados), `${ordenados.length} ${ordenados.length === 1 ? "linha copiada" : "linhas copiadas"}`);
    barra.append(info, bSel, bTodos);
    atualizaSel();
    td.append(barra, sub);
    btn.onclick = () => {
      const abre = det.hidden; det.hidden = !abre;
      abre ? relAbertas.add(o.rot) : relAbertas.delete(o.rot);
      btn.setAttribute("aria-expanded", abre);
    };
  };
  linhas.forEach(o => linha(o, false));
  linha({ rot: "Total", bloqueios: linhas.reduce((s, o) => s + o.bloqueios, 0), bairros: 0, quart: linhas.reduce((s, o) => s + o.quart, 0), imov: linhas.reduce((s, o) => s + o.imov, 0), litros: linhas.reduce((s, o) => s + o.litros, 0), minutos: linhas.reduce((s, o) => s + o.minutos, 0), semInfo: 0, semInfoI: 0, semInfoM: 0 }, true);
  if (linhas.some(o => o.semInfo || o.semInfoI || o.semInfoM)) { const tr = corpo.insertRow(); const td = tr.insertCell(); td.colSpan = 7; td.className = "nota"; td.textContent = "* Inclui bloqueios marcados antes de existir a pergunta de quarteirão, imóveis, inseticida e duração (contam como zero). Clique em \"Feito em…\" na linha da notificação para completar."; }
}
$("relCopiar").onclick = async () => {
  const l = dadosRelatorio();
  if (!l.length) return aviso("Nenhum bloqueio feito ainda", "erro");
  const txt = ["*Relatório semanal de bloqueios*", "(pela semana em que o bloqueio foi feito)", "",
    ...l.flatMap(o => [`*${o.rot}*`, `Bloqueios: ${o.bloqueios} · Bairros: ${o.bairros.size} · Quarteirões: ${o.quart} · Imóveis tratados: ${o.imov} · Inseticida: ${fmtNum(o.litros)} L · Tempo: ${o.minutos} min`, ...o.itens.map(r => "• " + linhaEndereco(r)), ""])].join("\n").trim();
  try { await navigator.clipboard.writeText(txt); aviso("Relatório copiado"); } catch (e) { aviso("Não foi possível copiar", "erro"); }
};
$("relCsv").onclick = () => {
  const l = dadosRelatorio();
  const csv = [["semana do bloqueio", "quant. de bloqueio", "quant. de bairros", "quant. de quarteirao", "imoveis tratados", "inseticida aplicado (L)", "tempo total (min)"].join(";"),
    ...l.map(o => [o.rot, o.bloqueios, o.bairros.size, o.quart, o.imov, String(o.litros).replace(".", ","), o.minutos].join(";"))].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = "relatorio-bloqueios.csv"; a.click(); URL.revokeObjectURL(a.href); aviso("CSV baixado");
};

// ---- Relatório semanal em PDF (impressão: "Salvar como PDF") ----
function montarRelatorioPdf() {
  const sem = dadosRelatorio();
  if (!sem.length) return false;
  const esc = t => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const totB = sem.reduce((a, o) => a + o.bloqueios, 0), totQ = sem.reduce((a, o) => a + o.quart, 0), totI = sem.reduce((a, o) => a + o.imov, 0), totL = sem.reduce((a, o) => a + o.litros, 0), totM = sem.reduce((a, o) => a + o.minutos, 0);
  const resumo = `<table><thead><tr><th>Semana do bloqueio</th><th class="n">Quant. de bloqueio</th><th class="n">Quant. de bairros</th><th class="n">Quant. de quarteirão</th><th class="n">Imóveis tratados</th><th class="n">Inseticida aplicado (L)</th><th class="n">Tempo total (min)</th></tr></thead><tbody>
    ${sem.map(o => `<tr><td>${esc(o.rot)}</td><td class="n">${o.bloqueios}</td><td class="n">${o.bairros.size}</td><td class="n">${o.quart}</td><td class="n">${o.imov}</td><td class="n">${fmtNum(o.litros)}</td><td class="n">${o.minutos}</td></tr>`).join("")}
    <tr class="tot"><td>Total</td><td class="n">${totB}</td><td class="n">—</td><td class="n">${totQ}</td><td class="n">${totI}</td><td class="n">${fmtNum(totL)}</td><td class="n">${totM}</td></tr></tbody></table>`;
  const detalhe = sem.map(o => {
    const linhas = o.itens.slice().sort((a, b) => (a.bairro || "~").localeCompare(b.bairro || "~", "pt-BR") || (a.logradouro || "").localeCompare(b.logradouro || "", "pt-BR"))
      .map(r => { const b = bloqueios[r.id] || {};
        return `<tr><td>${esc(linhaEndereco(r))}</td><td class="n">${b.quarteiroes !== undefined && b.quarteiroes !== "" ? b.quarteiroes : "—"}</td><td class="n">${b.imoveis !== undefined && b.imoveis !== "" ? b.imoveis : "—"}</td><td class="n">${PROFISSIONAIS}</td><td class="n">${b.litros !== undefined && b.litros !== "" ? fmtNum(b.litros) : "—"}</td><td class="n">${b.duracao !== undefined && b.duracao !== "" ? b.duracao : "—"}</td><td>${esc(dataOuSemana(b) || "—")}</td></tr>`; }).join("");
    return `<section class="rel-sem"><h2>${esc(o.rot)} · ${o.bloqueios} ${o.bloqueios === 1 ? "bloqueio" : "bloqueios"} em ${o.bairros.size} ${o.bairros.size === 1 ? "bairro" : "bairros"}</h2>
      <table><thead><tr><th>Endereço</th><th class="n">Nº de quarteirões trabalhados</th><th class="n">Nº de imóveis trabalhados</th><th class="n">Profissionais envolvidos</th><th class="n">Consumo de Inseticida (calda) litros/hect</th><th class="n">Duração (min)</th><th>Data de realização da atividade</th></tr></thead><tbody>${linhas}
      <tr class="tot"><td>Total da ${esc(o.rot)}</td><td class="n">${o.quart}</td><td class="n">${o.imov}</td><td></td><td class="n">${fmtNum(o.litros)}</td><td class="n">${o.minutos}</td><td></td></tr></tbody></table></section>`;
  }).join("");
  const el = document.createElement("div");
  el.innerHTML = `
    <header class="bol-topo"><img src="logo.png" alt="" onerror="this.remove()"><div>
      <p class="bol-org">Prefeitura Municipal de Ponta Porã · Setor de endemias e vetores</p>
      <h1>Relatório semanal de bloqueios</h1>
      <p>Dengue e chikungunya · conta pela semana em que o bloqueio foi feito</p></div></header>
    <h2>Resumo por semana</h2>${resumo}
    <h2 class="sep">Bloqueios por semana</h2>${detalhe}
    <footer>Gerado em ${new Date().toLocaleDateString("pt-BR")} às ${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}. Fonte: painel SINAN de Ponta Porã.${sem.some(o => o.semInfo) ? " Bloqueios marcados antes da pergunta de quarteirão e inseticida contam como zero." : ""}</footer>`;
  $("boletimDoc").replaceChildren(...el.childNodes);
  return true;
}
$("relPdf").onclick = () => {
  if (!montarRelatorioPdf()) { aviso("Nenhum bloqueio feito ainda", "erro"); return; }
  document.body.classList.add("imprimindo");
  aviso("Na janela de impressão, escolha Salvar como PDF");
  setTimeout(() => window.print(), 300);
};
