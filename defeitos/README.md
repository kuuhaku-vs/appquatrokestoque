# Defeitos de Malha

Página: https://kuuhaku-vs.github.io/appquatrokestoque/defeitos/

- Digite a **OP** e a **partida** → o site consulta o Protheus (SZ5, mesma genericQuery do NOVA) e lista cada rolo:
  **RG**, **peso** (Z5_PESOATU), **código do produto** e **cor**.
- Na coluna **Defeitos** marque um ou vários defeitos de cada rolo (ou use "Indicar defeito em todos").
- Tudo é gravado na **Planilha Google** (aba Defeitos = situação atual de cada RG; aba Histórico = toda alteração).
  Sem internet, fica guardado no aparelho e é enviado sozinho depois.

- Aba **Rolos com defeito**: todos os rolos com defeito da planilha, com busca, filtro por defeito e data, e **Exportar Excel** (.xlsx com a lista e um resumo por defeito).

## Ligar a planilha (uma vez)
Siga o passo a passo no topo de `PLANILHA_DEFEITOS_Code.gs`. Já está configurada no `config.js` (`defeitosUrl` e `defeitosChave`), valendo para todos os aparelhos.
- **Exportar planilha** gera um CSV (abre no Excel) com tudo o que foi indicado.
- Usa o mesmo `config.js` e o mesmo login do NOVA (quem já entrou no NOVA neste aparelho entra direto).

## Ajustes no config.js (opcionais)
- `campoCor: 'B1_XXXX'` — campo do SB1 com a cor. Sem ele, a coluna Cor mostra a descrição do produto (B1_DESC).
- `defeitos: ['SEM DEFEITO', 'BARRAMENTO', ...]` — lista de defeitos da coluna.
