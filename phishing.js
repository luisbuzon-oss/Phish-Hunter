// Wordlist focada em phishing, golpes e sites falsos de marcas
const PHISHING_WORDLIST = [
  // ── Financeiro / Bancos ──
  "login", "entrar", "acesso", "conta", "minha-conta", "meu-banco",
  "internet-banking", "banking", "bank", "pagamento", "pagar",
  "boleto", "transferencia", "pix", "saque", "extrato",
  "cartao", "cartao-de-credito", "credito", "debito",
  "emprestimo", "financiamento", "proposta", "simulacao",
  "atualizar-dados", "atualizar", "validar", "validacao",
  "confirmar", "confirmacao", "verificar", "verificacao",
  "seguranca", "autenticacao", "autenticar", "token",
  "senha", "nova-senha", "redefinir-senha", "recuperar-senha",
  "cadastro", "recadastro", "recadastrar",

  // ── E-commerce / Varejo ──
  "oferta", "ofertas", "promocao", "promocoes", "desconto",
  "black-friday", "liquidacao", "outlet", "cupom",
  "pedido", "rastrear", "rastreamento", "entrega",
  "resgate", "resgatar", "premio", "premios", "sorteio",
  "ganhou", "voce-ganhou", "parabens",

  // ── Ingressos / Eventos (padrão detectado) ──
  "ingresso", "ingressos", "comprar", "comprar-ingresso",
  "vendas", "vendas-abertas", "venda-ingressos",
  "evento", "eventos", "show", "festival", "concert",
  "pagamento", "finalizar", "checkout",
  "grupo", "grupo-vip", "vip", "area-vip",
  "lote", "primeiro-lote", "segundo-lote", "ultimo-lote",
  "meia-entrada", "inteira",
  "setor", "cadeira", "pista",

  // ── Governo / Documentos ──
  "gov", "governo", "federal", "receita", "receita-federal",
  "cpf", "cnpj", "rg", "documento", "documentos",
  "regularizar", "regularizacao", "divida",
  "inss", "fgts", "cnis", "beneficio", "auxilio",
  "restituicao", "declaracao", "imposto", "ir",
  "detran", "multa", "habilitacao", "cnh",

  // ── Criptomoedas / Investimentos ──
  "invest", "investimento", "investir", "rendimento",
  "bitcoin", "crypto", "cripto", "wallet", "carteira",
  "lucro", "retorno", "roi", "mining",

  // ── Paths técnicos comuns ──
  "index", "home", "main", "start", "begin",
  "portal", "area", "area-cliente", "cliente",
  "user", "usuario", "perfil", "profile",
  "app", "aplicativo", "mobile",
  "redirect", "go", "link", "r", "out",
  "secure", "seguro",
  "update", "upgrade", "renovar", "renovacao",

  // ── Marcas comuns falsificadas ──
  "itau", "bradesco", "bb", "banco-do-brasil", "caixa",
  "nubank", "inter", "c6", "santander", "sicoob",
  "mercadopago", "mercadolivre", "shopee", "amazon",
  "correios", "sedex", "jadlog", "total-express",
  "tim", "vivo", "claro", "oi",
  "serasa", "spc", "boa-vista",

  // ── Sufixos/variações ──
  "2024", "2025", "novo", "nova",
  "v2", "beta", "oficial", "original",
  "br", "brasil",

  // ══════════════════════════════════════════════
  // Variantes com extensão .html
  // ══════════════════════════════════════════════
  "index.html", "home.html", "main.html",
  "login.html", "entrar.html", "acesso.html",
  "conta.html", "minha-conta.html",
  "pagamento.html", "pagar.html", "checkout.html",
  "boleto.html", "pix.html", "transferencia.html",
  "cadastro.html", "confirmacao.html", "verificacao.html",
  "validacao.html", "confirmar.html",

  // Ingressos / Eventos .html
  "ingresso.html", "ingressos.html",
  "comprar.html", "comprar-ingresso.html",
  "vendas.html", "vendas-abertas.html",
  "evento.html", "eventos.html",
  "grupo.html", "grupo-vip.html", "vip.html",
  "lote.html", "primeiro-lote.html",
  "pista.html", "cadeira.html",

  // Outros .html
  "oferta.html", "ofertas.html", "promocao.html",
  "resgate.html", "premio.html", "sorteio.html",
  "beneficio.html", "auxilio.html",
  "seguranca.html", "atualizar.html",
  "portal.html", "area.html", "area-cliente.html",
  "invest.html", "investimento.html",

  // ── Variantes com extensão .php ──
  "index.php", "login.php", "home.php",
  "pagamento.php", "checkout.php", "confirmar.php",
  "cadastro.php", "validar.php", "verificar.php",
  "area.php", "conta.php", "portal.php",
];

// Exporta como módulo compatível com service worker e popup
if (typeof module !== 'undefined') {
  module.exports = PHISHING_WORDLIST;
}
