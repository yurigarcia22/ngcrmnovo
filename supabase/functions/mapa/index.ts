// Porta do CRM para o gerador do Mapa de Oportunidades (bot "mapa" do Hermes, no PC do Yuri).
// Faz so tres coisas: buscar lead do Cold Call, ler o contexto de um lead e anexar o PDF.
// Chave propria no header x-mapa-key, conferida pelo hash em public.chaves_integracao
// (a chave em si nao fica no servidor). Nao abre nenhuma outra tabela.
import { createClient } from 'npm:@supabase/supabase-js@2';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

const TENANT = '00000000-0000-0000-0000-000000000000'; // Grupo NG
const BUCKET = 'crm-media';
const MAX_PDF = 15 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

async function sha256(txt: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function iguais(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

let hashCache: { valor: string; ate: number } | null = null;
async function autorizado(req: Request) {
  const chave = req.headers.get('x-mapa-key') || '';
  if (chave.length < 32) return false;
  if (!hashCache || hashCache.ate < Date.now()) {
    const { data } = await supabase.from('chaves_integracao').select('chave_sha256').eq('nome', 'mapa').maybeSingle();
    if (!data?.chave_sha256) return false;
    hashCache = { valor: data.chave_sha256, ate: Date.now() + 60_000 };
  }
  return iguais(await sha256(chave), hashCache.valor);
}

const norm = (s: string) =>
  (s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

async function buscar(q: string) {
  const termo = q.trim().replace(/[%,()*\\]/g, ' ').slice(0, 60);
  if (termo.length < 2) throw new Error('busca curta demais');
  const { data, error } = await supabase
    .from('cold_leads')
    .select('id, nome, custom_fields, ultima_interacao')
    .eq('tenant_id', TENANT)
    .ilike('nome', `%${termo}%`)
    .order('ultima_interacao', { ascending: false, nullsFirst: false })
    .limit(10);
  if (error) throw error;
  return {
    leads: (data || []).map((l) => {
      const cf: any = l.custom_fields || {};
      return {
        id: l.id, nome: l.nome, cidade: cf.cidade || null, uf: cf.uf || null,
        decisor: cf.decisor_nome || null, intermediario: cf.intermediario_nome || null,
        ultima_interacao: l.ultima_interacao, tem_mapa: !!cf.mapa,
      };
    }),
  };
}

async function contexto(id: string) {
  if (!UUID.test(id)) throw new Error('id invalido');
  const { data: lead, error } = await supabase
    .from('cold_leads')
    .select('id, nome, site_url, google_meu_negocio_url, instagram_url, email, custom_fields, created_at, ultima_interacao')
    .eq('tenant_id', TENANT).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!lead) throw new Error('lead nao encontrado');
  const cf: any = lead.custom_fields || {};
  let candidatos: any[] = [];
  if (cf.cidade && cf.uf) {
    const { data: outros } = await supabase
      .from('cold_leads')
      .select('nome, custom_fields, site_url, google_meu_negocio_url')
      .eq('tenant_id', TENANT)
      .eq('custom_fields->>cidade', cf.cidade)
      .eq('custom_fields->>uf', cf.uf)
      .neq('id', id)
      .limit(300);
    const vistos = new Set([norm(lead.nome).slice(0, 18)]);
    candidatos = (outros || [])
      .filter((o: any) => o.custom_fields?.nota)
      .map((o: any) => ({
        nome: o.nome,
        nota: Number(o.custom_fields.nota) || null,
        avaliacoes: Number(o.custom_fields.avaliacoes) || null,
        site_url: o.site_url || null,
        google_meu_negocio_url: o.google_meu_negocio_url || null,
      }))
      .sort((a, b) => (b.avaliacoes || 0) - (a.avaliacoes || 0))
      .filter((c) => {
        const k = norm(c.nome).slice(0, 18);
        if (vistos.has(k)) return false;
        vistos.add(k);
        return true;
      })
      .slice(0, 8);
  }
  return { lead, candidatos };
}

async function anexar(corpo: any) {
  const id = String(corpo.id || '');
  if (!UUID.test(id)) throw new Error('id invalido');
  let arquivo = String(corpo.arquivo || 'Mapa_de_Oportunidades.pdf')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').slice(0, 90);
  if (!arquivo.toLowerCase().endsWith('.pdf')) arquivo += '.pdf';
  const b64 = String(corpo.pdf_base64 || '');
  const bin = atob(b64);
  if (bin.length > MAX_PDF) throw new Error('PDF passa de 15 MB');
  if (!bin.startsWith('%PDF')) throw new Error('arquivo nao e PDF');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  const { data: lead } = await supabase
    .from('cold_leads').select('id, custom_fields').eq('tenant_id', TENANT).eq('id', id).maybeSingle();
  if (!lead) throw new Error('lead nao encontrado');

  const path = `mapas/${id}/${Date.now()}-${arquivo}`;
  const up = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: 'application/pdf', upsert: false });
  if (up.error) throw up.error;

  const cf: any = lead.custom_fields || {};
  const mapa = {
    path, arquivo, tamanho: bytes.length, gerado_em: new Date().toISOString(),
    resumo: corpo.resumo ? String(corpo.resumo).slice(0, 300) : null,
  };
  const { error } = await supabase
    .from('cold_leads').update({ custom_fields: { ...cf, mapa } }).eq('tenant_id', TENANT).eq('id', id);
  if (error) throw error;
  return { ok: true, mapa };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ erro: 'use POST' }, 405);
  if (!(await autorizado(req))) return json({ erro: 'nao autorizado' }, 401);
  let corpo: any;
  try { corpo = await req.json(); } catch { return json({ erro: 'json invalido' }, 400); }
  try {
    switch (corpo?.acao) {
      case 'buscar': return json(await buscar(String(corpo.q || '')));
      case 'contexto': return json(await contexto(String(corpo.id || '')));
      case 'anexar': return json(await anexar(corpo));
      default: return json({ erro: 'acao desconhecida' }, 400);
    }
  } catch (e) {
    return json({ erro: String((e as Error)?.message || e) }, 500);
  }
});
