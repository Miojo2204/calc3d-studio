# Calc3D Studio App (PWA + Servidor Local & API REST)

Aplicativo web instalável (PWA) com servidor local em **Python 3** (ou Node.js, ambos **zero dependências**) para acessar, editar e sincronizar todos os parâmetros da calculadora 3D no **PC e no celular**.

## Como iniciar

1. Dê um duplo clique em **`iniciar-app.bat`** (ou rode `python server.py` no terminal dentro desta pasta).
2. O terminal exibirá dois endereços:
   - **No PC:** `http://localhost:3030`
   - **No Celular (mesmo Wi-Fi):** `http://SEU_IP_LOCAL:3030`
3. Para instalar como aplicativo:
   - **PC (Chrome/Edge):** clique no botão **Instalar App** no topo ou no ícone de instalação na barra de endereços.
   - **Android (Chrome):** menu `⋮` -> **Instalar aplicativo** / **Adicionar à tela inicial**.
   - **iPhone (Safari):** botão Compartilhar -> **Adicionar à Tela de Início**.

## Onde ficam os parâmetros

Todos os parâmetros ficam salvos em `data/params.json` e sincronizam automaticamente quando você edita pelo app ou pela API.

## Endpoints da API REST

| Método | Rota | Descrição |
|---|---|---|
| `GET` | `/api/params` | Retorna `settings`, `printers`, `inventory` e `channels` |
| `GET` / `PUT` | `/api/state` | Lê ou salva o estado completo (`data/params.json`) |
| `PATCH` | `/api/settings` | Atualiza apenas campos específicos (ex: `defaultKwh`, `defaultLaborRate`) |
| `GET/POST/PUT/DELETE` | `/api/printers` | Gerencia perfis de impressoras |
| `GET/POST/PUT/DELETE` | `/api/inventory` | Gerencia estoque de filamentos/resinas |
| `GET/POST/PUT/DELETE` | `/api/channels` | Gerencia marketplaces e taxas |
| `POST` | `/api/calculate` | Calcula preço direto e marketplaces via JSON |

### Exemplo de cálculo via API (`POST /api/calculate`)

```json
{
  "printerId": "p1",
  "weightGrams": 80,
  "printHours": 4.5,
  "qty": 2,
  "profitPct": 120,
  "pricingMode": "markup"
}
```
