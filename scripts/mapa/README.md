# Mapa de Oportunidades (NG Intelligence V2)

Gera o PDF "Mapa de Oportunidades Comerciais" (8 páginas, 16:9) para um lead do Cold Call e, depois da revisão do Yuri, guarda o PDF no lead. No CRM, o "Mandar e-mail" do lead já abre com o Mapa anexado.

Quem usa é o bot **Mapa** do Hermes (perfil `mapa`, @crmngnew_bot, só o ID do Yuri), no PC do Yuri. Os três agentes rodam no Claude Code da assinatura dele (`claude -p`), sem API paga.

## Fluxo do `mapa.py gerar "KRV" --enviar`

1. **Contexto.** A função `mapa` do CRM traz o lead e até 8 escritórios da mesma cidade com nota do Google (candidatos a concorrente).
2. **Agente 1, o pesquisador** (`prompts/pesquisador_v2.md`). Roda só com WebSearch e WebFetch e devolve o JSON do schema e as `evidencias` (URL, trecho e data de cada dado). Se a cidade já foi pesquisada há menos de 30 dias, recebe os dados de mercado do cache.
3. **Validação automática** (`validacao.py`, sem IA):
   - confere schema, limites de caracteres, cidade, datas e números coerentes;
   - exige fonte para todo número;
   - cobra que as URLs tenham sido abertas e que existam evidências;
   - procura vazamento da VEC ou de outros Mapas.
   - Corrige sozinha o travessão, a primeira letra maiúscula e as notas que não batem com o CRM.
4. **Agente 2, o auditor** (`prompts/auditor.md`, NG Quality Score). É um Claude independente, que pode abrir até 3 fontes. A nota final é a soma dos 7 critérios, calculada no código.
5. **Revisão direcionada** (`prompts/revisor.md`). Está **desligada** desde 30/11/2026 (`MAPA_MAX_REVISOES=0`). Nos testes, cada rodada subiu a nota só 1 ponto e custou quase metade do Mapa. Se for ligada:
   - entra só quando o problema é de texto ou de personalização;
   - não pesquisa nada e não usa ferramenta;
   - o código trava tudo o que não é texto;
   - uma revisão que sobe menos de 3 pontos encerra as revisões.
6. **Falha crítica** (da validação ou do auditor) bloqueia o PDF. Sem falha crítica, o PDF sai (`render.py`) e vai pro Telegram com a nota, as sugestões e as lacunas.
7. **`mapa.py anexar "KRV"`** só aceita Mapa aprovado (90 pontos ou mais, ou de 80 a 89 com sugestões). Fora disso, só com `--forcar`, e só quando o Yuri mandar.

`refazer` gera o PDF de novo a partir do `dados.json`, depois de uma correção, passando outra vez pela validação e pela auditoria.

## Registros (`E:\Projetos\Grupo NG\MAPAS`)

| Arquivo | O que guarda |
|---|---|
| `<empresa>_<lead>/<data>/` | `dados.json`, `pesquisa_original.json`, `pesquisa_meta.json` (buscas e páginas abertas), `validacao.json`, `auditoria.json` (todas as rodadas), `contexto.json`, o PDF e a prévia |
| `_execucoes.jsonl` | Uma linha por execução: tempo, tokens, preço de lista, buscas, páginas, revisões, auditoria e resultado. Em caso de erro, a etapa: `pesquisa`, `analise` ou `renderizacao` |
| `_indice.json` | Último Mapa de cada lead, com status, nota, bloqueio e anexo |
| `_cache_mercado/` | Mercado por cidade (mesma fonte e data-base), válido por 30 dias (`MAPA_CACHE_DIAS`) |

## Arquivos

| Arquivo | O que faz |
|---|---|
| `mapa.py` | Comandos do bot e orquestração |
| `pesquisa.py` | Agente 1. Nota, decisor, honorário e ano vêm do CRM e do código, nunca do modelo |
| `auditoria.py` | Agente 2, revisor e trava dos campos |
| `validacao.py` | Regras determinísticas |
| `claude_cli.py` | Chamada ao `claude -p`: sempre pela assinatura, instruções por arquivo, contagem de buscas e páginas |
| `render.py` | PDF a partir do JSON, com conferência (8 páginas, 960x540 pt, sem estouro de texto, link do WhatsApp) |
| `schema.py` | Contratos: `SCHEMA` (PDF), `SCHEMA_PESQUISA` (com evidências) e `SCHEMA_AUDITORIA` |
| `crm.py` | Cliente da função `supabase/functions/mapa` |
| `prompts/` | Os três prompts, editáveis |
| `testes/rodar.py` | 25 testes offline: validação, contas, NG Quality Score, trava do revisor e PDF da VEC e de um prospect fictício |

**Mudança de schema na V2:** entrou só o campo `evidencias`.
- É opcional no `SCHEMA`, então o PDF e os JSONs antigos, como o da VEC, continuam valendo.
- É obrigatório no `SCHEMA_PESQUISA`.
- O PDF não usa esse campo, e o layout não mudou.

## Configuração

- **`.env` nesta pasta (fora do git):** `MAPA_URL` e `MAPA_KEY`. No banco fica só o hash da chave, em `public.chaves_integracao`.
- **Variáveis:**
  - `MAPA_SAIDA`;
  - `MAPA_MODELO` e `MAPA_MODELO_AUDITOR` (padrão `sonnet` nos dois, decisão do Yuri em 30/11/2026);
  - `MAPA_ESFORCO`;
  - `MAPA_MAX_REVISOES` (0);
  - `MAPA_CACHE_DIAS` (30).

## Testar

```
py -I testes/rodar.py
py -I render.py exemplos/vec_historico.json "E:/Projetos/Grupo NG/MAPAS/teste/VEC.pdf" --previa
```
