import { NextResponse } from "next/server";
import { syncEmailInbox } from "@/app/actions-email";

// A sincronizacao com o IMAP demora. Como server action, ela segurava a fila de acoes
// da tela (abrir e-mail, marcar lido) ate terminar. Por rota, roda em paralelo.
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: Request) {
    let accountId: string | undefined;
    try {
        const corpo = await req.json();
        accountId = typeof corpo?.accountId === "string" && corpo.accountId ? corpo.accountId : undefined;
    } catch { /* sem corpo: todas as contas */ }
    const res = await syncEmailInbox(accountId);
    return NextResponse.json(res, { status: res.success ? 200 : 400 });
}
