# Mapa de Oportunidades

Gera o PDF "Mapa de Oportunidades Comerciais" (8 páginas, 16:9) para um lead do Cold Call e, depois da revisão do Yuri, guarda o PDF no lead. No CRM, o "Mandar e-mail" do lead já abre com o Mapa anexado.

Quem usa é o bot **Mapa** do Hermes (perfil `mapa`, só o ID do Yuri), no PC do Yuri. A pesquisa roda no Claude Code da assinatura dele (`claude -p`), sem API paga.

## Fluxo

1. `mapa.py gerar "KRV" --enviar`
   - Busca o lead e os outros escritórios da mesma cidade (candidatos a concorrente) na função `mapa` do CRM.
   - Roda a pesquisa (`pesquisa.py`) num Claude Code isolado, só com WebSearch e WebFetch.
   - Monta o PDF (`render.py`) e manda o resumo e o PDF no Telegram.
2. O Yuri revisa e pede correção, se for o caso. O bot edita o `dados.json` e roda `refazer`.
3. `mapa.py anexar "KRV"` manda o PDF pra função `mapa`. Ela grava no Storage (`crm-media/mapas/<lead>/`) e em `custom_fields.mapa` do lead.

## Arquivos

| Arquivo | O que faz |
|---|---|
| `mapa.py` | Comandos do bot: buscar, gerar, refazer, anexar |
| `pesquisa.py` | Pesquisa com `claude -p`, sem terminal nem MCP. Nota, decisor, honorário e ano vêm do CRM e do código, nunca do modelo |
| `render.py` | Monta o PDF a partir do JSON e confere o resultado (8 páginas, 960x540 pt, sem estouro de texto, link do WhatsApp) |
| `schema.py` | Contrato do JSON, o mesmo usado no `--json-schema` |
| `crm.py` | Cliente da função `supabase/functions/mapa` |
| `assets/` | Fontes Lato e Montserrat (licença OFL, arquivos `OFL-*.txt`), logo, foto da capa e páginas fixas 2, 7 e 8 do modelo padrão |
| `exemplos/vec_historico.json` | Dados históricos do PDF da VEC, servem de fixture e de exemplo pra pesquisa |

## Configuração

- **`.env` nesta pasta (fora do git):** `MAPA_URL` e `MAPA_KEY`. No banco fica só o hash da chave, em `public.chaves_integracao` (nome `mapa`).
- **Saída:** `E:\Projetos\Grupo NG\MAPAS` (`MAPA_SAIDA`), com uma pasta por lead e por geração. O índice é `_indice.json`.
- **Modelo:** `MAPA_MODELO` (padrão `opus`) e `MAPA_ESFORCO` (vazio = padrão do modelo).

## Testar

```
py -I render.py exemplos/vec_historico.json "E:/Projetos/Grupo NG/MAPAS/teste/VEC.pdf" --previa
```

Medido em 30/11/2026 com a KRV (Contagem/MG):
- tempo: 173 s de pesquisa;
- tokens: ~290 mil lidos e ~35 mil escritos, pela assinatura;
- preço de lista equivalente: US$ 0,61 (não é cobrado).
