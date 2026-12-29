/**
 * Guarda no Google Sheets se o bloqueio de cada notificação foi feito.
 * Cole este código em Extensões > Apps Script de uma planilha e publique como aplicativo da web.
 */
const CHAVE = "YkVYCENzmQfAlUyo9GbeV0PI";
const ABA = "Bloqueios";
const ABA_USU = "Usuários"; // colunas: pin | nome | ativo (sim/não). Sem nenhum usuário ativo, o PIN não é exigido.
const COLUNAS = ["id", "paciente", "bairro", "logradouro", "nº", "semana", "unidade",
                 "situação", "motivo", "outro motivo", "data feito",
                 "semana do bloqueio", "quarteirões", "imóveis tratados", "inseticida (L)", "duração (min)", "lançado por", "atualizado em"];
const I = {}; COLUNAS.forEach((c, i) => { I[c] = i; });

// Reorganiza uma tabela antiga para as colunas atuais (colunas novas ficam em branco).
function migrar_(valores, colunas) {
  if (!valores.length) return [colunas];
  const antigo = valores[0].map(String);
  const pos = colunas.map(c => antigo.indexOf(c));
  const corpo = valores.slice(1)
    .filter(l => l[0] !== "")
    .map(l => pos.map(p => (p >= 0 ? l[p] : "")));
  return [colunas].concat(corpo);
}

function usuarios_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(ABA_USU);
  if (!sh) {
    sh = ss.insertSheet(ABA_USU);
    sh.getRange(1, 1, 200, 3).setNumberFormat("@"); // PIN como texto (mantém zero à esquerda)
    sh.getRange(1, 1, 1, 3).setValues([["pin", "nome", "ativo"]]).setFontWeight("bold");
    sh.setFrozenRows(1);
  }
  const v = sh.getDataRange().getValues(); v.shift();
  return v.filter(l => String(l[0]).trim() && String(l[2]).trim().toLowerCase() !== "não" && String(l[2]).trim().toLowerCase() !== "nao")
          .map(l => ({ pin: String(l[0]).trim(), nome: String(l[1]).trim() }));
}

function aba_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(ABA) || ss.insertSheet(ABA);
  const ult = sh.getLastRow(), larg = Math.max(sh.getLastColumn(), 1);
  const cab = ult ? sh.getRange(1, 1, 1, larg).getValues()[0].map(String) : [];
  if (cab.length !== COLUNAS.length || cab.join("|") !== COLUNAS.join("|")) {
    const nova = migrar_(ult ? sh.getRange(1, 1, ult, larg).getValues() : [], COLUNAS);
    sh.clearContents();
    sh.getRange(1, 1, Math.max(nova.length, 1000), COLUNAS.length).setNumberFormat("@"); // tudo como texto
    // quarteirões e litros ficam como número, para somar na planilha
    sh.getRange(2, I["quarteirões"] + 1, 999, 1).setNumberFormat("0");
    sh.getRange(2, I["imóveis tratados"] + 1, 999, 1).setNumberFormat("0");
    sh.getRange(2, I["duração (min)"] + 1, 999, 1).setNumberFormat("0");
    sh.getRange(2, I["inseticida (L)"] + 1, 999, 1).setNumberFormat("0.0#");
    sh.getRange(1, 1, nova.length, COLUNAS.length).setValues(nova);
    sh.getRange(1, 1, 1, COLUNAS.length).setFontWeight("bold");
    sh.setFrozenRows(1);
  }
  reparar_(sh);
  return sh;
}

// Linhas gravadas por uma versão antiga do script (9 colunas) ficam deslocadas sob o cabeçalho novo.
// Reconhece pelo padrão (coluna "nº" = Feito/Não feito e "situação" = data) e reorganiza.
function reparar_(sh) {
  const ult = sh.getLastRow();
  if (ult < 2) return;
  const r = sh.getRange(2, 1, ult - 1, COLUNAS.length);
  const v = r.getValues();
  let mudou = false;
  v.forEach((l, k) => {
    const sit = String(l[I["nº"]]);
    if ((sit === "Feito" || sit === "Não feito") && /^\d{4}-\d{2}-\d{2}/.test(texto_(l[I["situação"]]))) {
      // antigo: id, paciente, semana, unidade, situação, motivo, outro motivo, data feito, atualizado em
      const n = COLUNAS.map(() => "");
      n[I["id"]] = l[0]; n[I["paciente"]] = l[1]; n[I["semana"]] = l[2]; n[I["unidade"]] = l[3];
      n[I["situação"]] = l[4]; n[I["motivo"]] = l[5]; n[I["outro motivo"]] = l[6];
      n[I["data feito"]] = texto_(l[7]); n[I["atualizado em"]] = l[8];
      v[k] = n; mudou = true;
    }
  });
  if (mudou) r.setValues(v);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function texto_(v) {
  return v instanceof Date ? Utilities.formatDate(v, "UTC", "yyyy-MM-dd") : String(v || "");
}

// O painel lê só o estado dos bloqueios (sem nomes), indexado pelo id da notificação.
function doGet() {
  const linhas = aba_().getDataRange().getValues();
  linhas.shift();
  const saida = {};
  linhas.forEach(r => {
    if (!r[I["id"]]) return;
    saida[r[I["id"]]] = {
      status: r[I["situação"]] === "Feito" ? "feito" : "nao",
      motivo: texto_(r[I["motivo"]]),
      outro: texto_(r[I["outro motivo"]]),
      data: texto_(r[I["data feito"]]),
      semana_feito: texto_(r[I["semana do bloqueio"]]),
      quarteiroes: texto_(r[I["quarteirões"]]),
      imoveis: texto_(r[I["imóveis tratados"]]),
      duracao: texto_(r[I["duração (min)"]]),
      litros: texto_(r[I["inseticida (L)"]]),
    };
  });
  saida._pin = usuarios_().length > 0; // o painel só pede PIN se houver usuários cadastrados
  saida._v = 7; // versão do script: o painel usa isso para completar linhas antigas
  return json_(saida);
}

// O painel grava (ou apaga, se voltou a "pendente") uma linha por notificação.
function doPost(e) {
  const trava = LockService.getScriptLock();
  trava.waitLock(20000);
  try {
    const b = JSON.parse(e.postData.contents);
    if (b.chave !== CHAVE) return json_({ ok: false, erro: "chave inválida" });
    const us = usuarios_();
    let quem = "";
    if (us.length) {
      const cache = CacheService.getScriptCache();
      const falhas = Number(cache.get("falhas") || 0);
      if (falhas >= 10) return json_({ ok: false, erro: "bloqueado" });
      const u = us.find(x => x.pin === String(b.pin || "").trim());
      if (!u) { cache.put("falhas", String(falhas + 1), 600); return json_({ ok: false, erro: "pin" }); }
      quem = u.nome;
    }
    if (b.acao === "pin") return json_({ ok: true, nome: quem });
    const sh = aba_();
    const ids = sh.getRange(1, 1, Math.max(1, sh.getLastRow()), 1).getValues().map(r => r[0]);
    const i = ids.indexOf(b.id); // 0 = cabeçalho
    if (!b.status) {
      if (i > 0) sh.deleteRow(i + 1);
      return json_({ ok: true });
    }
    const linha = [];
    linha[I["id"]] = b.id;
    linha[I["paciente"]] = b.paciente || "";
    linha[I["bairro"]] = b.bairro || "";
    linha[I["logradouro"]] = b.logradouro || "";
    linha[I["nº"]] = b.numero || "";
    linha[I["semana"]] = b.semana || "";
    linha[I["unidade"]] = b.unidade || "";
    linha[I["situação"]] = b.status === "feito" ? "Feito" : "Não feito";
    linha[I["motivo"]] = b.motivo || "";
    linha[I["outro motivo"]] = b.outro || "";
    linha[I["data feito"]] = b.data || "";
    linha[I["semana do bloqueio"]] = b.semana_feito || "";
    linha[I["quarteirões"]] = b.quarteiroes === "" || b.quarteiroes === undefined ? "" : Number(b.quarteiroes);
    linha[I["imóveis tratados"]] = b.imoveis === "" || b.imoveis === undefined ? "" : Number(b.imoveis);
    linha[I["duração (min)"]] = b.duracao === "" || b.duracao === undefined ? "" : Number(b.duracao);
    linha[I["inseticida (L)"]] = b.litros === "" || b.litros === undefined ? "" : Number(b.litros);
    linha[I["lançado por"]] = quem;
    linha[I["atualizado em"]] = Utilities.formatDate(new Date(), "America/Campo_Grande", "dd/MM/yyyy HH:mm");
    if (i > 0) sh.getRange(i + 1, 1, 1, linha.length).setValues([linha]);
    else sh.appendRow(linha);
    return json_({ ok: true });
  } finally {
    trava.releaseLock();
  }
}
