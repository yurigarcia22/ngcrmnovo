'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { restrictedPipelinesOf, allowedAreasOf, homeForAreas, RESTRICTED_HOME } from '@/lib/access-core'

export async function login(formData: FormData) {
    const supabase = await createClient()

    const email = formData.get('email') as string
    const password = formData.get('password') as string

    const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
    })

    if (error) {
        return { error: 'Credenciais inválidas. Verifique seu email e senha.' }
    }

    // Vai direto pra primeira pagina que a pessoa pode abrir (Configuracoes > Equipe >
    // Permissoes). Sem isso caia em "/" e cada acao da tela dava um desvio a mais.
    const pipes = restrictedPipelinesOf(data.user)
    const areas = allowedAreasOf(data.user)
    const home = pipes ? RESTRICTED_HOME : areas ? homeForAreas(areas) : '/'

    revalidatePath('/', 'layout')
    redirect(home)
}

export async function logout() {
    const supabase = await createClient()
    await supabase.auth.signOut()

    revalidatePath('/', 'layout')
    redirect('/login')
}

export async function signup(formData: FormData) {
    const supabase = await createClient()

    const email = formData.get('email') as string
    const password = formData.get('password') as string
    const fullName = formData.get('full_name') as string
    const companyName = formData.get('company_name') as string

    const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
            data: {
                full_name: fullName,
                company_name: companyName,
            },
        },
    })

    if (error) {
        return { error: error.message }
    }

    revalidatePath('/', 'layout')
    redirect('/')
}
