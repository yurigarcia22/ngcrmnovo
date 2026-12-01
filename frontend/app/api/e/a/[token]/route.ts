import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

// Pixel de abertura dos e-mails enviados pelo CRM (/api/e/a/<rastreio>.gif).
// Publico, sem login. So marca abertura; nao revela nada. Termina em .gif, entao o
// middleware nem passa por aqui. O numero e aproximado: Gmail e Apple Mail podem
// carregar a imagem sozinhos, e quem bloqueia imagem nunca conta.
export const dynamic = "force-dynamic";

const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const rastreio = String(token || "").replace(/\.gif$/i, "");
    if (UUID.test(rastreio)) {
        try {
            const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
            const { data: msg } = await db.from("email_messages")
                .select("id, sent_at, opened_at, aberturas")
                .eq("rastreio", rastreio).eq("direction", "outbound").maybeSingle();
            // No primeiro minuto quem abre costuma ser o proprio servidor de e-mail conferindo a mensagem.
            if (msg && (!msg.sent_at || Date.now() - new Date(msg.sent_at).getTime() > 60_000)) {
                await db.from("email_messages")
                    .update({ aberturas: (msg.aberturas || 0) + 1, opened_at: msg.opened_at || new Date().toISOString() })
                    .eq("id", msg.id);
            }
        } catch {
            /* o pixel sempre responde, mesmo se o banco falhar */
        }
    }
    return new NextResponse(GIF, {
        headers: {
            "Content-Type": "image/gif",
            "Content-Length": String(GIF.length),
            "Cache-Control": "no-store, no-cache, must-revalidate, private",
        },
    });
}
