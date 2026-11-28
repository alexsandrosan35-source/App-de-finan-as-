# FinançaSQL — Versão Offline

## Estrutura da Pasta
```text
financasql/
├── index.html
├── styles.css
├── app.js
├── README.md
└── lib/
    ├── chart.umd.min.js   <-- baixar uma vez
    ├── sql-wasm.js        <-- baixar uma vez
    └── sql-wasm.wasm      <-- baixar uma vez
```

## Passo 1: Baixar as 3 bibliotecas para dentro de `lib/`
Salve os links abaixo dentro da pasta `lib/` com exatamente estes nomes:
1. `lib/chart.umd.min.js`: https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js
2. `lib/sql-wasm.js`: https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/sql-wasm.js
3. `lib/sql-wasm.wasm`: https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/sql-wasm.wasm

## Passo 2: Executar Offline
Como navegadores bloqueiam WebAssembly (`.wasm`) via protocolo `file://`, inicie um servidor local na pasta `financasql/`:
- **VS Code**: Clique com o botão direito em `index.html` → *Open with Live Server*
- **Python**: `python -m http.server 8080` e acesse `http://localhost:8080`
- **Node.js**: `npx serve .`
