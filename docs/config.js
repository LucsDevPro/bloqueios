// Ligação com a planilha do Google (veja apps-script/Code.gs).
// Deixe "url" vazio para salvar os bloqueios só neste navegador.
window.BLOQUEIO_API = {
  url: "https://script.google.com/macros/s/AKfycbzhFo7dK9G5yhlCRwVqPSm5BUCcVYn7M1tTQFSGwdtHRcry1NKbclGL0sI9xV-poU05NA/exec",
  chave: "YkVYCENzmQfAlUyo9GbeV0PI",
};

// Só entram no painel as notificações a partir desta semana epidemiológica (as anteriores são ignoradas).
window.PAINEL = { semanaInicial: { ano: 2026, semana: 45 } };
