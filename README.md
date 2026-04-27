# 🎣 PhishHunter — Brand Protection Scanner

Extensão Chrome para identificação de sites falsos e phishing que se tornam ativos apenas com diretórios específicos acoplados à URL.

---

## 📦 Instalação

### Método: Carregar extensão descompactada (Developer Mode)

1. Abra o Chrome e acesse `chrome://extensions/`
2. Ative o **"Modo do desenvolvedor"** (toggle no canto superior direito)
3. Clique em **"Carregar sem compactação"**
4. Selecione a pasta `phishing-detector`
5. A extensão aparece na barra do Chrome — pronto! 🎉

---

## 🚀 Como usar

### Aba: Varredura

1. Cole as URLs suspeitas (uma por linha) no campo de texto
2. Configure as opções:
   - **Modo HEAD**: Mais rápido, não baixa o HTML completo
   - **Incluir redirecionamentos**: Marca URLs que redirecionam (301/302)
   - **Forçar HTTPS**: Testa sempre com HTTPS
3. Escolha a wordlist:
   - **Padrão phishing**: Lista curada de ~100 paths comuns em golpes
   - **Customizada**: Use sua própria lista (configurável na aba Wordlist)
   - **Só raiz**: Testa apenas o domínio sem subpaths
4. Clique em **Iniciar Varredura**

### Aba: Resultados

- Lista todas as URLs que retornaram **HTTP 200** (ativas)
- Mostra: URL completa, path encontrado, status, título da página
- **Exportar CSV**: Para documentação / processos de takedown
- **Exportar JSON**: Para integração com outras ferramentas
- **Copiar Evidência**: Gera texto formatado com todos os dados para relatório

### Aba: Wordlist

- Edite a wordlist padrão ou importe um arquivo `.txt`
- Uma entrada por linha
- Clique em **Salvar** para persistir entre sessões

### Aba: Histórico

- Registro automático de todas as varreduras realizadas
- Indica quantas URLs ativas foram encontradas por varredura

---

## 🧠 Lógica de detecção

```
Para cada URL fornecida:
  1. Testa a raiz: https://dominio.com → HTTP 200? ✅ Ativo na raiz
  2. Testa cada path da wordlist:
     https://dominio.com/login → HTTP 200? ⚠️ Ativo com path
     https://dominio.com/conta → HTTP 200? ⚠️ Ativo com path
  3. Registra todos os positivos com metadados
```

---

## 📋 Wordlist padrão

A wordlist padrão é focada em padrões comuns de phishing brasileiro:
- Paths financeiros: `login`, `conta`, `pix`, `boleto`, `transferencia`
- Paths de governo: `cpf`, `receita-federal`, `inss`, `fgts`
- Paths de e-commerce: `oferta`, `rastreamento`, `cupom`
- Paths de criptomoedas: `bitcoin`, `wallet`, `investimento`
- Marcas comuns falsificadas: `itau`, `nubank`, `correios`, etc.

---

## 📁 Estrutura dos arquivos

```
phishing-detector/
├── manifest.json          # Configuração da extensão
├── popup.html             # Interface principal
├── popup.js               # Lógica da UI
├── background.js          # Service worker (varreduras paralelas)
├── wordlists/
│   └── phishing.js        # Wordlist padrão
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

---

## ⚠️ Limitações conhecidas

- **CORS**: Alguns sites bloqueiam requisições de extensões. Nesses casos, a extensão usa o método GET inline. Resultados podem ser incompletos para sites com proteção anti-bot agressiva.
- **Rate limiting**: Sites podem bloquear IPs após muitas requisições. Use com moderação em alvos sensíveis.
- **HTTPS**: Sites com certificados inválidos ou self-signed podem gerar erros de rede.

---

## 🔧 Personalização avançada

Para adicionar paths específicos de marcas dos seus clientes, edite a aba **Wordlist** ou importe um arquivo `.txt` com um path por linha.

---

*Desenvolvido para uso em atividades legítimas de brand protection e prevenção de golpes.*
