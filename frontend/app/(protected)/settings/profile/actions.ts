"use server";

import { createClient } from "@/utils/supabase/server";
import { revalidatePath } from "next/cache";
import { restrictedPipelinesOf } from "@/lib/access-core";

export async function updateProfile(formData: FormData) {
    const supabase = await createClient();
    const fullName = formData.get("fullName") as string;

    const { data: { user } } = await supabase.auth.getUser();

    if (!user || restrictedPipelinesOf(user)) {
        return { success: false, error: user ? "Acesso restrito." : "Usuário não autenticado" };
    }

    try {
        const { error } = await supabase
            .from("profiles")
            .update({ full_name: fullName })
            .eq("id", user.id);

        if (error) throw error;

        revalidatePath("/settings/profile");
        return { success: true };
    } catch (error: any) {
        return { success: false, error: error.message };
    }
}
