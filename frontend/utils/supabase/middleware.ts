import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { restrictedPipelinesOf, isPathAllowedForRestricted, RESTRICTED_HOME } from '@/lib/access-core'

export async function updateSession(request: NextRequest) {
    let supabaseResponse = NextResponse.next({
        request,
    })

    // Verifica variáveis para evitar crash
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
        // Se faltar variável, apenas segue sem auth para não derrubar o site
        return supabaseResponse;
    }

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        {
            cookies: {
                getAll() {
                    return request.cookies.getAll()
                },
                setAll(cookiesToSet) {
                    cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
                    supabaseResponse = NextResponse.next({
                        request,
                    })
                    cookiesToSet.forEach(({ name, value, options }) =>
                        supabaseResponse.cookies.set(name, value, options)
                    )
                },
            },
        }
    )

    // Atualiza a sessão
    const { data: { user } } = await supabase.auth.getUser()

    // Usuario restrito a funis (parceiro): so abre /leads e a pagina do card.
    // API fica toda fechada pra ele; qualquer outra pagina volta pra /leads.
    if (user && restrictedPipelinesOf(user)) {
        const path = request.nextUrl.pathname
        if (!isPathAllowedForRestricted(path)) {
            if (path.startsWith('/api/')) {
                return NextResponse.json({ error: 'Acesso restrito.' }, { status: 403 })
            }
            const url = request.nextUrl.clone()
            url.pathname = RESTRICTED_HOME
            url.search = ''
            const redirect = NextResponse.redirect(url)
            // Mantem os cookies de sessao renovados neste request.
            supabaseResponse.cookies.getAll().forEach((c) => redirect.cookies.set(c))
            return redirect
        }
    }

    return supabaseResponse
}
