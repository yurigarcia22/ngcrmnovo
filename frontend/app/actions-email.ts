"use server";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { createClient } from "@supabase/supabase-js";
import { encrypt, decrypt } from "@/lib/encryption";
import { renderTemplate, extractVariables } from "@/lib/email-template-renderer";
import { nomeCurtoEmpresa, quandoConversamos, primeiroNome, textoParaHtml } from "@/lib/email-contato";
import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { getTenantId } from "./actions";
import { isModuleEnabled } from "@/lib/modules";

/**
 * Wrapper de getTenantId que tambem garante que o modulo "emails"
 * esta ligado para o tenant atual. Defesa em profundidade contra
 * chamadas diretas a server actions de email com modulo off.
 */
async function getEmailTenantId(): Promise<string> {
    const tenantId = await getTenantId({ area: "emails" });
    const enabled = await isModuleEnabled(tenantId, "emails");
    if (!enabled) {
        throw new Error('Modulo "E-mails" nao esta ativo para esta empresa.');
    }
    return tenantId;
}

// --- Helper: get admin Supabase client ---
function getAdminClient() {
    return createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!
    );
}

// --- Helper: get current user id ---
async function getCurrentUserId(): Promise<string | null> {
    const cookieStore = await cookies();
    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll() { return cookieStore.getAll() },
                setAll(cookiesToSet) {
                    try { cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options)) } catch { }
                },
            },
        }
    );
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id || null;
}

// ============================================================
// EMAIL ACCOUNTS
// ============================================================

export async function getEmailAccounts() {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();

        const { data, error } = await supabase
            .from("email_accounts")
            .select("id, tenant_id, name, provider, email, sender_name, auth_type, smtp_host, smtp_port, smtp_secure, imap_host, imap_port, imap_secure, username, signature_html, is_default, is_active, connection_status, last_connection_test_at, last_sync_at, created_by, created_at, updated_at")
            .eq("tenant_id", tenantId)
            .is("deleted_at", null)
            .order("is_default", { ascending: false })
            .order("created_at", { ascending: false });

        if (error) throw error;
        return { success: true, data };
    } catch (error: any) {
        console.error("getEmailAccounts Error:", error);
        return { success: false, error: error.message };
    }
}

export async function createEmailAccount(formData: {
    name: string;
    provider: string;
    email: string;
    sender_name: string;
    auth_type: string;
    smtp_host: string;
    smtp_port: number;
    smtp_secure: boolean;
    imap_host?: string;
    imap_port?: number;
    imap_secure?: boolean;
    username: string;
    password: string;
    signature_html?: string;
    is_default?: boolean;
}) {
    try {
        const tenantId = await getEmailTenantId();
        const userId = await getCurrentUserId();
        const supabase = getAdminClient();

        // Encrypt the password
        const encryptedPassword = encrypt(formData.password);

        // If setting as default, unset other defaults
        if (formData.is_default) {
            await supabase
                .from("email_accounts")
                .update({ is_default: false })
                .eq("tenant_id", tenantId);
        }

        const { data, error } = await supabase
            .from("email_accounts")
            .insert({
                tenant_id: tenantId,
                name: formData.name,
                provider: formData.provider,
                email: formData.email,
                sender_name: formData.sender_name,
                auth_type: formData.auth_type,
                smtp_host: formData.smtp_host,
                smtp_port: formData.smtp_port,
                smtp_secure: formData.smtp_secure,
                imap_host: formData.imap_host || null,
                imap_port: formData.imap_port || null,
                imap_secure: formData.imap_secure ?? null,
                username: formData.username,
                encrypted_password: encryptedPassword,
                signature_html: formData.signature_html || null,
                is_default: formData.is_default || false,
                created_by: userId,
            })
            .select()
            .single();

        if (error) throw error;

        // Log the creation
        await createEmailLog(tenantId, data.id, null, 'info', 'account_created', 'success', null, 'Conta de e-mail criada com sucesso.');

        return { success: true, data };
    } catch (error: any) {
        console.error("createEmailAccount Error:", error);
        return { success: false, error: error.message };
    }
}

export async function updateEmailAccount(id: string, formData: {
    name?: string;
    provider?: string;
    email?: string;
    sender_name?: string;
    smtp_host?: string;
    smtp_port?: number;
    smtp_secure?: boolean;
    imap_host?: string;
    imap_port?: number;
    imap_secure?: boolean;
    username?: string;
    password?: string;
    signature_html?: string;
    is_default?: boolean;
    is_active?: boolean;
}) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();

        const updateData: any = { ...formData, updated_at: new Date().toISOString() };

        // Re-encrypt if password changed
        if (formData.password) {
            updateData.encrypted_password = encrypt(formData.password);
            delete updateData.password;
        } else {
            delete updateData.password;
        }

        // If setting as default, unset others
        if (formData.is_default) {
            await supabase
                .from("email_accounts")
                .update({ is_default: false })
                .eq("tenant_id", tenantId)
                .neq("id", id);
        }

        const { data, error } = await supabase
            .from("email_accounts")
            .update(updateData)
            .eq("id", id)
            .eq("tenant_id", tenantId)
            .select()
            .single();

        if (error) throw error;
        return { success: true, data };
    } catch (error: any) {
        console.error("updateEmailAccount Error:", error);
        return { success: false, error: error.message };
    }
}

export async function deleteEmailAccount(id: string) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();

        const { error } = await supabase
            .from("email_accounts")
            .update({ deleted_at: new Date().toISOString(), is_active: false })
            .eq("id", id)
            .eq("tenant_id", tenantId);

        if (error) throw error;
        return { success: true };
    } catch (error: any) {
        console.error("deleteEmailAccount Error:", error);
        return { success: false, error: error.message };
    }
}

export async function testEmailConnection(id: string) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();

        // Fetch account with encrypted password
        const { data: account, error: fetchError } = await supabase
            .from("email_accounts")
            .select("*")
            .eq("id", id)
            .eq("tenant_id", tenantId)
            .single();

        if (fetchError || !account) throw new Error("Conta não encontrada.");

        // Decrypt password
        let password: string;
        try {
            password = decrypt(account.encrypted_password);
        } catch {
            await supabase.from("email_accounts").update({ connection_status: 'invalid_credentials', last_connection_test_at: new Date().toISOString() }).eq("id", id);
            await createEmailLog(tenantId, id, null, 'error', 'connection_test', 'failure', 'DECRYPT_FAIL', 'Falha ao descriptografar senha.');
            return { success: false, error: "Falha ao descriptografar credenciais." };
        }

        // Test SMTP connection
        const useSecure = account.smtp_port === 465;
        const transporter = nodemailer.createTransport({
            host: account.smtp_host,
            port: account.smtp_port,
            secure: useSecure,
            auth: {
                user: account.username,
                pass: password,
            },
            connectionTimeout: 10000,
            greetingTimeout: 10000,
            tls: {
                rejectUnauthorized: false,
            },
        });

        try {
            await transporter.verify();
        } catch (smtpError: any) {
            const errorCode = smtpError.code || 'SMTP_ERROR';
            const errorMsg = smtpError.message || 'Erro de conexão SMTP';
            await createEmailLog(tenantId, id, null, 'error', 'connection_test', 'failure', errorCode, `SMTP: ${errorMsg}`);
            return { success: false, error: `SMTP: ${errorMsg}` };
        } finally {
            transporter.close();
        }

        // Test IMAP connection
        if (account.imap_host && account.imap_port) {
            const imapClient = new ImapFlow({
                host: account.imap_host,
                port: account.imap_port,
                secure: account.imap_secure,
                auth: {
                    user: account.username,
                    pass: password,
                },
                logger: false,
                clientInfo: {
                    name: 'CRM-NG',
                    version: '1.0.0'
                },
                connectionTimeout: 15000,
                tls: { rejectUnauthorized: false },
            } as any);

            try {
                await imapClient.connect();
                await imapClient.logout();
            } catch (imapError: any) {
                const errorMsg = imapError.message || 'Erro de conexão IMAP';
                console.error("IMAP Test Error:", imapError);
                await createEmailLog(tenantId, id, null, 'error', 'connection_test', 'failure', imapError.code || 'IMAP_ERROR', `IMAP: ${errorMsg}`, {
                    stack: imapError.stack,
                    code: imapError.code,
                    response: imapError.response
                });
                return { success: false, error: `SMTP OK, mas IMAP falhou: ${errorMsg}` };
            }
        }

        await supabase.from("email_accounts").update({
            connection_status: 'active',
            last_connection_test_at: new Date().toISOString(),
        }).eq("id", id);

        await createEmailLog(tenantId, id, null, 'info', 'connection_test', 'success', null, 'Conexão SMTP e IMAP verificadas com sucesso.');

        return { success: true, message: "Conexão SMTP e IMAP verificadas com sucesso!" };
    } catch (error: any) {
        console.error("testEmailConnection Error:", error);
        return { success: false, error: error.message };
    }
}

export async function setDefaultEmailAccount(id: string) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();

        // Unset all defaults
        await supabase.from("email_accounts").update({ is_default: false }).eq("tenant_id", tenantId);

        // Set this one as default
        const { error } = await supabase
            .from("email_accounts")
            .update({ is_default: true })
            .eq("id", id)
            .eq("tenant_id", tenantId);

        if (error) throw error;
        return { success: true };
    } catch (error: any) {
        console.error("setDefaultEmailAccount Error:", error);
        return { success: false, error: error.message };
    }
}

// ============================================================
// EMAIL TEMPLATES
// ============================================================

export async function getEmailTemplates(filters?: { search?: string; category?: string }) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();

        let query = supabase
            .from("email_templates")
            .select("*")
            .eq("tenant_id", tenantId)
            .is("deleted_at", null)
            .eq("is_archived", false);

        if (filters?.category) query = query.eq("category", filters.category);
        if (filters?.search) query = query.or(`name.ilike.%${filters.search}%,subject.ilike.%${filters.search}%`);

        query = query.order("created_at", { ascending: false });

        const { data, error } = await query;
        if (error) throw error;
        return { success: true, data };
    } catch (error: any) {
        console.error("getEmailTemplates Error:", error);
        return { success: false, error: error.message };
    }
}

export async function createEmailTemplate(formData: {
    name: string;
    category?: string;
    subject: string;
    body_html: string;
    body_text?: string;
    visibility?: string;
}) {
    try {
        const tenantId = await getEmailTenantId();
        const userId = await getCurrentUserId();
        const supabase = getAdminClient();

        const variables = extractVariables(formData.body_html + ' ' + formData.subject);

        const { data, error } = await supabase
            .from("email_templates")
            .insert({
                tenant_id: tenantId,
                name: formData.name,
                slug: formData.name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, ''),
                category: formData.category || 'geral',
                subject: formData.subject,
                body_html: formData.body_html,
                body_text: formData.body_text || null,
                variables_json: variables,
                visibility: formData.visibility || 'organization',
                created_by: userId,
            })
            .select()
            .single();

        if (error) throw error;
        return { success: true, data };
    } catch (error: any) {
        console.error("createEmailTemplate Error:", error);
        return { success: false, error: error.message };
    }
}

export async function updateEmailTemplate(id: string, formData: {
    name?: string;
    category?: string;
    subject?: string;
    body_html?: string;
    body_text?: string;
    visibility?: string;
}) {
    try {
        const tenantId = await getEmailTenantId();
        const userId = await getCurrentUserId();
        const supabase = getAdminClient();

        const updateData: any = { ...formData, updated_by: userId, updated_at: new Date().toISOString() };

        if (formData.body_html || formData.subject) {
            const content = (formData.body_html || '') + ' ' + (formData.subject || '');
            updateData.variables_json = extractVariables(content);
        }

        if (formData.name) {
            updateData.slug = formData.name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
        }

        const { data, error } = await supabase
            .from("email_templates")
            .update(updateData)
            .eq("id", id)
            .eq("tenant_id", tenantId)
            .select()
            .single();

        if (error) throw error;
        return { success: true, data };
    } catch (error: any) {
        console.error("updateEmailTemplate Error:", error);
        return { success: false, error: error.message };
    }
}

export async function duplicateEmailTemplate(id: string) {
    try {
        const tenantId = await getEmailTenantId();
        const userId = await getCurrentUserId();
        const supabase = getAdminClient();

        const { data: original, error: fetchError } = await supabase
            .from("email_templates")
            .select("*")
            .eq("id", id)
            .eq("tenant_id", tenantId)
            .single();

        if (fetchError || !original) throw new Error("Template não encontrado.");

        const { data, error } = await supabase
            .from("email_templates")
            .insert({
                tenant_id: tenantId,
                name: `${original.name} (Cópia)`,
                slug: `${original.slug}-copia-${Date.now()}`,
                category: original.category,
                subject: original.subject,
                body_html: original.body_html,
                body_text: original.body_text,
                variables_json: original.variables_json,
                visibility: original.visibility,
                created_by: userId,
            })
            .select()
            .single();

        if (error) throw error;
        return { success: true, data };
    } catch (error: any) {
        console.error("duplicateEmailTemplate Error:", error);
        return { success: false, error: error.message };
    }
}

export async function archiveEmailTemplate(id: string) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();

        const { error } = await supabase
            .from("email_templates")
            .update({ is_archived: true, updated_at: new Date().toISOString() })
            .eq("id", id)
            .eq("tenant_id", tenantId);

        if (error) throw error;
        return { success: true };
    } catch (error: any) {
        return { success: false, error: error.message };
    }
}

export async function deleteEmailTemplate(id: string) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();

        const { error } = await supabase
            .from("email_templates")
            .update({ deleted_at: new Date().toISOString() })
            .eq("id", id)
            .eq("tenant_id", tenantId);

        if (error) throw error;
        return { success: true };
    } catch (error: any) {
        return { success: false, error: error.message };
    }
}

// ============================================================
// EMAIL SENDING
// ============================================================

export async function sendEmail(composerData: {
    account_id: string;
    to_emails: string[];
    cc_emails?: string[];
    bcc_emails?: string[];
    subject: string;
    body_html: string;
    body_text?: string;
    template_id?: string;
    lead_id?: string;
    contact_id?: string;
    opportunity_id?: string;
    in_reply_to?: string;
    thread_id?: string;
    attachments?: { filename: string; contentType?: string; base64: string }[];
    /** PDF do Mapa de Oportunidades guardado no lead (Storage crm-media, pasta mapas/<lead>/). */
    mapa_path?: string;
}) {
    try {
        const tenantId = await getEmailTenantId();
        const userId = await getCurrentUserId();
        const supabase = getAdminClient();

        // Anexos: ate 10 arquivos e 20 MB no total (o Zoho recusa acima de ~25 MB).
        const anexos = (composerData.attachments || []).filter((a) => a?.filename && a?.base64);
        if (anexos.length > 10) return { success: false, error: "No máximo 10 anexos por e-mail." };
        const anexosBuf = anexos.map((a) => ({
            filename: String(a.filename).slice(0, 180),
            contentType: a.contentType || "application/octet-stream",
            content: Buffer.from(a.base64, "base64"),
        }));
        if (composerData.mapa_path) {
            const m = /^mapas\/([0-9a-f-]{36})\/\d+-([\w.-]+\.pdf)$/i.exec(composerData.mapa_path);
            if (!m) return { success: false, error: "Mapa do lead inválido." };
            const { data: dono } = await supabase.from("cold_leads").select("id")
                .eq("id", m[1]).eq("tenant_id", tenantId).maybeSingle();
            if (!dono) return { success: false, error: "Mapa de outro lead." };
            const { data: arq, error: errArq } = await supabase.storage.from("crm-media").download(composerData.mapa_path);
            if (errArq || !arq) return { success: false, error: "Não consegui baixar o Mapa do lead." };
            anexosBuf.push({ filename: m[2], contentType: "application/pdf", content: Buffer.from(await arq.arrayBuffer()) });
        }
        if (anexosBuf.length > 10) return { success: false, error: "No máximo 10 anexos por e-mail." };
        const totalAnexos = anexosBuf.reduce((n, a) => n + a.content.length, 0);
        if (totalAnexos > 20 * 1024 * 1024) return { success: false, error: "Anexos passam de 20 MB." };

        // O corpo e digitado como texto: vira HTML com paragrafos e quebras de linha.
        const corpoDigitado = composerData.body_html || "";
        const corpoHtml = textoParaHtml(corpoDigitado);
        const corpoTexto = composerData.body_text
            || (corpoHtml === corpoDigitado ? corpoDigitado.replace(/<[^>]*>/g, "") : corpoDigitado);

        // Validate
        if (!composerData.to_emails || composerData.to_emails.length === 0) {
            return { success: false, error: "Destinatário obrigatório." };
        }
        if (!composerData.subject?.trim()) {
            return { success: false, error: "Assunto obrigatório." };
        }

        // Get account  
        const { data: account, error: accError } = await supabase
            .from("email_accounts")
            .select("*")
            .eq("id", composerData.account_id)
            .eq("tenant_id", tenantId)
            .single();

        if (accError || !account) return { success: false, error: "Conta de e-mail não encontrada." };
        if (!account.is_active) return { success: false, error: "Conta de e-mail desativada." };

        // Decrypt password
        const password = decrypt(account.encrypted_password);

        // Create transporter
        // Port 465 = direct SSL (secure: true)
        // Port 587 = STARTTLS (secure: false, TLS upgraded after connect)
        const useSecure = account.smtp_port === 465;
        const transporter = nodemailer.createTransport({
            host: account.smtp_host,
            port: account.smtp_port,
            secure: useSecure,
            auth: {
                user: account.username,
                pass: password,
            },
            tls: {
                rejectUnauthorized: false,
            },
        });

        // Build message
        // Pixel de abertura: vai so no e-mail que sai; a copia guardada no CRM fica sem ele,
        // senao abrir a caixa de Enviados contaria abertura.
        const rastreio = crypto.randomUUID();
        const baseCrm = (process.env.NEXT_PUBLIC_BASE_URL || "").replace(/\/$/, "");
        const pixel = baseCrm
            ? `<img src="${baseCrm}/api/e/a/${rastreio}.gif" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0" />`
            : "";

        const mailOptions: any = {
            from: `"${account.sender_name || account.name}" <${account.email}>`,
            to: composerData.to_emails.join(', '),
            subject: composerData.subject,
            html: corpoHtml + (account.signature_html ? `<br/>${account.signature_html}` : '') + pixel,
            text: corpoTexto || undefined,
        };
        if (anexosBuf.length) mailOptions.attachments = anexosBuf;

        if (composerData.cc_emails?.length) mailOptions.cc = composerData.cc_emails.join(', ');
        if (composerData.bcc_emails?.length) mailOptions.bcc = composerData.bcc_emails.join(', ');
        if (composerData.in_reply_to) mailOptions.inReplyTo = composerData.in_reply_to;

        // Create message record with status 'sending'
        const { data: message, error: msgError } = await supabase
            .from("email_messages")
            .insert({
                tenant_id: tenantId,
                account_id: composerData.account_id,
                lead_id: composerData.lead_id || null,
                contact_id: composerData.contact_id || null,
                opportunity_id: composerData.opportunity_id || null,
                thread_id: composerData.thread_id || null,
                direction: 'outbound',
                message_type: composerData.in_reply_to ? 'reply' : 'manual',
                from_email: account.email,
                from_name: account.sender_name || account.name,
                to_emails: composerData.to_emails,
                cc_emails: composerData.cc_emails || [],
                bcc_emails: composerData.bcc_emails || [],
                subject: composerData.subject,
                body_html: corpoHtml + (account.signature_html ? `<br/>${account.signature_html}` : ''),
                body_text: corpoTexto || null,
                preview_text: (corpoTexto || '').substring(0, 200),
                has_attachments: anexosBuf.length > 0,
                status: 'sending',
                in_reply_to: composerData.in_reply_to || null,
                rastreio: pixel ? rastreio : null,
                created_by: userId,
            })
            .select()
            .single();

        if (msgError) throw msgError;

        if (anexosBuf.length) {
            await supabase.from("email_attachments").insert(anexosBuf.map((a) => ({
                tenant_id: tenantId,
                message_id: message.id,
                file_name: a.filename,
                mime_type: a.contentType,
                file_size: a.content.length,
            })));
        }

        // Send via SMTP
        try {
            const info = await transporter.sendMail(mailOptions);

            // Update message as sent
            await supabase.from("email_messages").update({
                status: 'sent',
                sent_at: new Date().toISOString(),
                external_message_id: info.messageId,
                provider_payload_json: { response: info.response, messageId: info.messageId },
            }).eq("id", message.id);

            await createEmailLog(tenantId, composerData.account_id, message.id, 'info', 'send_email', 'success', null, `E-mail enviado para ${composerData.to_emails.join(', ')}`);

            // Track template usage
            if (composerData.template_id) {
                await supabase.from("email_template_usage").insert({
                    tenant_id: tenantId,
                    template_id: composerData.template_id,
                    message_id: message.id,
                    used_by: userId,
                });
            }

            return { success: true, data: { ...message, status: 'sent' } };
        } catch (sendError: any) {
            // Update message as failed
            await supabase.from("email_messages").update({
                status: 'failed',
                failed_at: new Date().toISOString(),
                provider_payload_json: { error: sendError.message },
            }).eq("id", message.id);

            await createEmailLog(tenantId, composerData.account_id, message.id, 'error', 'send_email', 'failure', sendError.code || 'SMTP_ERROR', sendError.message);

            return { success: false, error: `Falha no envio: ${sendError.message}` };
        } finally {
            transporter.close();
        }
    } catch (error: any) {
        console.error("sendEmail Error:", error);
        return { success: false, error: error.message };
    }
}

/**
 * Dados do lead pro e-mail de prospeccao: destinatario e variaveis
 * ({{decisor}}, {{intermediario}}, {{empresa}}, {{quando_conversamos}}...).
 * Cold Call guarda em custom_fields; lead normal em custom_values.
 */
export async function getEmailComposeContext(ref: { coldLeadId?: string; dealId?: string }) {
    try {
        const supabase = getAdminClient();
        let empresaCompleta = "", nomeCurto = "", decisor = "", decisorEmail = "", intermediario = "";
        let emailEmpresa = "", nomeContato = "", conversa: string | null = null;
        let leadId: string | undefined, opportunityId: string | undefined, contactId: string | undefined;
        let mapa: { path: string; arquivo: string; tamanho: number } | null = null;
        const lerMapa = (cf: any) => (cf?.mapa?.path ? { path: String(cf.mapa.path), arquivo: String(cf.mapa.arquivo || "Mapa.pdf"), tamanho: Number(cf.mapa.tamanho) || 0 } : null);

        if (ref.coldLeadId) {
            const tenantId = await getTenantId({ area: "cold_call" });
            await getEmailTenantId();
            const { data: lead } = await supabase
                .from("cold_leads")
                .select("id, nome, email, custom_fields, ultima_interacao")
                .eq("id", ref.coldLeadId)
                .eq("tenant_id", tenantId)
                .maybeSingle();
            if (!lead) return { success: false, error: "Lead não encontrado." };
            const cf: any = lead.custom_fields || {};
            empresaCompleta = lead.nome || "";
            nomeCurto = cf.nome_curto || "";
            decisor = cf.decisor_nome || "";
            decisorEmail = cf.decisor_email || "";
            intermediario = cf.intermediario_nome || "";
            emailEmpresa = lead.email || "";
            conversa = lead.ultima_interacao || null;
            leadId = lead.id;
            mapa = lerMapa(cf);
        } else if (ref.dealId) {
            const tenantId = await getTenantId({ area: "leads" });
            await getEmailTenantId();
            const { data: deal } = await supabase
                .from("deals")
                .select("id, title, custom_values, last_touch_at, contact_id, contacts(name, email)")
                .eq("id", ref.dealId)
                .eq("tenant_id", tenantId)
                .maybeSingle();
            if (!deal) return { success: false, error: "Lead não encontrado." };
            const cv: any = deal.custom_values || {};
            const ct: any = Array.isArray(deal.contacts) ? deal.contacts[0] : deal.contacts;
            empresaCompleta = deal.title || "";
            nomeCurto = cv.nome_curto || "";
            decisor = cv.responsible_name || "";
            decisorEmail = cv.responsible_email || "";
            intermediario = cv.intermediario_nome || "";
            emailEmpresa = ct?.email || "";
            nomeContato = ct?.name || "";
            // A conversa com o intermediario costuma ter sido no Cold Call de origem.
            const { data: origem } = await supabase
                .from("cold_leads").select("ultima_interacao, custom_fields")
                .eq("tenant_id", tenantId).eq("converted_deal_id", deal.id)
                .order("ultima_interacao", { ascending: false }).limit(1).maybeSingle();
            conversa = origem?.ultima_interacao || deal.last_touch_at || null;
            mapa = lerMapa(origem?.custom_fields);
            opportunityId = deal.id;
            contactId = deal.contact_id || undefined;
        } else {
            return { success: false, error: "Lead não informado." };
        }

        const empresa = nomeCurto.trim() || nomeCurtoEmpresa(empresaCompleta);
        const nome = decisor || nomeContato;
        // Saudacao com o primeiro nome ("Ola, Cristiane"); o nome inteiro fica em *_completo.
        const context: Record<string, string> = {
            empresa,
            empresa_completa: empresaCompleta,
            decisor: primeiroNome(decisor),
            decisor_completo: decisor,
            nome,
            primeiro_nome: primeiroNome(nome),
            intermediario: primeiroNome(intermediario),
            intermediario_completo: intermediario,
            quando_conversamos: quandoConversamos(conversa),
            email: decisorEmail || emailEmpresa,
            responsavel: decisor,
        };

        return {
            success: true,
            data: {
                to: decisorEmail || emailEmpresa,
                context,
                empresaCompleta,
                leadId,
                opportunityId,
                contactId,
                mapa,
            },
        };
    } catch (error: any) {
        console.error("getEmailComposeContext Error:", error);
        return { success: false, error: error.message };
    }
}

// ============================================================
// EMAIL MESSAGES — QUERY
// ============================================================

export async function syncEmailInbox(accountId?: string) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();

        // Get accounts to sync
        let query = supabase
            .from("email_accounts")
            .select("*")
            .eq("tenant_id", tenantId)
            .eq("is_active", true)
            .is("deleted_at", null);

        if (accountId) query = query.eq("id", accountId);

        const { data: accounts, error: accError } = await query;
        if (accError || !accounts || accounts.length === 0) {
            return { success: false, error: "Nenhuma conta ativa encontrada." };
        }

        let totalNew = 0;
        const errors: string[] = [];

        for (const account of accounts) {
            if (!account.imap_host || !account.imap_port) {
                errors.push(`${account.name}: IMAP não configurado.`);
                continue;
            }

            let password: string;
            try {
                password = decrypt(account.encrypted_password);
            } catch {
                errors.push(`${account.name}: Falha ao descriptografar credenciais.`);
                continue;
            }

            const client = new ImapFlow({
                host: account.imap_host,
                port: account.imap_port,
                secure: account.imap_secure,
                auth: {
                    user: account.username,
                    pass: password,
                },
                logger: false,
                clientInfo: {
                    name: 'CRM-NG',
                    version: '1.0.0'
                },
                connectionTimeout: 30000,
                tls: {
                    rejectUnauthorized: false,
                },
            } as any);

            try {
                await client.connect();

                const lock = await client.getMailboxLock('INBOX');
                try {
                    const mailbox = client.mailbox;
                    if (!mailbox || !mailbox.exists || mailbox.exists === 0) {
                        // lock.release() is handled by finally block
                        continue;
                    }

                    // Fetch last 30 messages using range to find recent messages
                    const totalMessages = mailbox.exists;
                    const startSeq = Math.max(1, totalMessages - 29);
                    const range = `${startSeq}:*`;

                    const messages: any[] = [];
                    // Using fetch to get envelopes and UIDs
                    for await (const msg of client.fetch(range, {
                        envelope: true,
                        uid: true,
                        flags: true,
                    })) {
                        messages.push(msg);
                    }

                    // Process messages in reverse (newest first)
                    messages.reverse();

                    for (const msg of messages) {
                        try {
                            const messageId = msg.envelope?.messageId || `imap-${account.id}-${msg.uid}`;
                            // Lido no Zoho (flag \Seen) vale como lido no CRM.
                            const seenNoZoho = msg.flags instanceof Set ? msg.flags.has('\\Seen') : false;

                            // Check if already exists before downloading source
                            const { data: existing } = await supabase
                                .from("email_messages")
                                .select("id, read_at")
                                .eq("tenant_id", tenantId)
                                .eq("external_message_id", messageId)
                                .maybeSingle();

                            if (existing) {
                                if (seenNoZoho && !existing.read_at) {
                                    await supabase.from("email_messages")
                                        .update({ read_at: new Date().toISOString() })
                                        .eq("id", existing.id)
                                        .eq("tenant_id", tenantId);
                                }
                                continue;
                            }

                            // Download full source using UID instead of sequence number
                            let source;
                            try {
                                const fullMsg: any = await client.fetchOne(`${msg.uid}`, { source: true }, { uid: true });
                                if (fullMsg && fullMsg.source) {
                                    source = fullMsg.source;
                                }
                            } catch (fetchErr: any) {
                                console.error(`Failed to fetch source for UID ${msg.uid}:`, fetchErr.message);
                                continue;
                            }

                            if (!source) continue;

                            const parsed: any = await simpleParser(source as Buffer);

                            const fromAddr = parsed.from?.value?.[0];
                            const toAddrs = parsed.to
                                ? (Array.isArray(parsed.to)
                                    ? parsed.to.flatMap((t: any) => t.value.map((v: any) => v.address || ''))
                                    : parsed.to.value.map((v: any) => v.address || ''))
                                : [];

                            const bodyHtml = parsed.html || undefined;
                            const bodyText = parsed.text || undefined;
                            const previewText = (bodyText || (typeof bodyHtml === 'string' ? bodyHtml.replace(/<[^>]*>/g, '') : '') || '').substring(0, 200);

                            await supabase.from("email_messages").insert({
                                tenant_id: tenantId,
                                account_id: account.id,
                                external_message_id: messageId,
                                direction: 'inbound',
                                message_type: parsed.inReplyTo ? 'reply' : 'manual',
                                from_email: fromAddr?.address || '',
                                from_name: fromAddr?.name || fromAddr?.address || '',
                                to_emails: toAddrs.filter(Boolean),
                                cc_emails: [],
                                bcc_emails: [],
                                subject: parsed.subject || '(Sem assunto)',
                                body_html: typeof bodyHtml === 'string' ? bodyHtml : null,
                                body_text: bodyText || null,
                                preview_text: previewText,
                                status: 'received',
                                has_attachments: (parsed.attachments?.length || 0) > 0,
                                received_at: parsed.date?.toISOString() || new Date().toISOString(),
                                in_reply_to: parsed.inReplyTo || null,
                                read_at: seenNoZoho ? new Date().toISOString() : null,
                            });

                            // E resposta de um e-mail nosso? Marca o enviado como respondido.
                            const refs = [parsed.inReplyTo, ...(Array.isArray(parsed.references)
                                ? parsed.references : parsed.references ? [parsed.references] : [])]
                                .filter((r: any): r is string => typeof r === "string" && r.length > 3);
                            if (refs.length) {
                                await supabase.from("email_messages")
                                    .update({ replied_at: parsed.date?.toISOString() || new Date().toISOString() })
                                    .eq("tenant_id", tenantId).eq("direction", "outbound")
                                    .in("external_message_id", refs).is("replied_at", null);
                            }

                            totalNew++;
                        } catch (parseErr: any) {
                            console.error(`Error processing message UID ${msg.uid}:`, parseErr.message);
                        }
                    }
                } finally {
                    lock.release();
                }

                // Update last sync time
                await supabase.from("email_accounts").update({
                    last_sync_at: new Date().toISOString(),
                    connection_status: 'active',
                }).eq("id", account.id);

                await createEmailLog(tenantId, account.id, null, 'info', 'imap_sync', 'success', null, `Sincronizados ${totalNew} novos e-mails.`);

            } catch (imapError: any) {
                const errorMsg = imapError.message || "Unknown IMAP error";
                console.error(`IMAP sync error for ${account.name}:`, errorMsg);
                errors.push(`${account.name}: ${errorMsg}`);
                await createEmailLog(tenantId, account.id, null, 'error', 'imap_sync', 'failure', 'IMAP_ERROR', errorMsg);
            } finally {
                try { await client.logout(); } catch { }
            }
        }

        return {
            success: true,
            data: { totalNew, errors },
            message: totalNew > 0 ? `${totalNew} novo(s) e-mail(s) sincronizado(s)!` : 'Nenhum e-mail novo encontrado.',
        };
    } catch (error: any) {
        console.error("syncEmailInbox Error:", error);
        return { success: false, error: error.message };
    }
}

// Lista sem o corpo: e-mail com foto embutida passa de 8 MB e travava a tela inteira.
const COLUNAS_LISTA = "id, tenant_id, account_id, lead_id, contact_id, opportunity_id, thread_id, external_message_id, direction, message_type, from_email, from_name, to_emails, cc_emails, bcc_emails, reply_to_email, subject, preview_text, status, has_attachments, sent_at, received_at, created_at, read_at, opened_at, replied_at, aberturas, email_accounts(name, email)";

/** Painel: enviados, abertos e respondidos no periodo, no geral e por template. */
export async function getEmailStats(dias: number = 30) {
    try {
        const tenantId = await getEmailTenantId();
        const db = getAdminClient();
        const desde = new Date(Date.now() - Math.max(1, Math.min(365, dias)) * 86_400_000).toISOString();
        const { data, error } = await db.from("email_messages")
            .select("id, status, opened_at, replied_at, rastreio")
            .eq("tenant_id", tenantId).eq("direction", "outbound").is("deleted_at", null)
            .gte("created_at", desde).limit(5000);
        if (error) throw error;
        const msgs = data || [];
        const enviados = msgs.filter((m) => m.status === "sent");
        const conta = (lista: any[]) => ({
            enviados: lista.length,
            rastreaveis: lista.filter((m) => m.rastreio).length,
            abertos: lista.filter((m) => m.opened_at).length,
            respondidos: lista.filter((m) => m.replied_at).length,
        });
        // por template (E-mail 01 · A/B/C...)
        const porTemplate: { nome: string; enviados: number; rastreaveis: number; abertos: number; respondidos: number }[] = [];
        if (enviados.length) {
            const ids = enviados.map((m) => m.id);
            const usos: any[] = [];
            for (let i = 0; i < ids.length; i += 300) {
                const { data: u } = await db.from("email_template_usage").select("template_id, message_id")
                    .eq("tenant_id", tenantId).in("message_id", ids.slice(i, i + 300));
                usos.push(...(u || []));
            }
            const tids = Array.from(new Set(usos.map((u) => u.template_id)));
            if (tids.length) {
                const { data: tpls } = await db.from("email_templates").select("id, name").in("id", tids);
                const nomes = new Map((tpls || []).map((t: any) => [t.id, t.name]));
                const porId = new Map(enviados.map((m) => [m.id, m]));
                for (const tid of tids) {
                    const lista = usos.filter((u) => u.template_id === tid).map((u) => porId.get(u.message_id)).filter(Boolean);
                    porTemplate.push({ nome: String(nomes.get(tid) || "Template apagado"), ...conta(lista) });
                }
                porTemplate.sort((a, b) => a.nome.localeCompare(b.nome));
            }
        }
        return {
            success: true,
            data: { dias, ...conta(enviados), falhas: msgs.filter((m) => m.status === "failed").length, porTemplate },
        };
    } catch (error: any) {
        console.error("getEmailStats Error:", error);
        return { success: false, error: error.message };
    }
}

/** Corpo de um e-mail, carregado so quando ele e aberto. */
export async function getEmailBody(id: string) {
    try {
        const tenantId = await getEmailTenantId();
        const { data, error } = await getAdminClient()
            .from("email_messages")
            .select("id, body_html, body_text")
            .eq("tenant_id", tenantId)
            .eq("id", id)
            .maybeSingle();
        if (error) throw error;
        if (!data) return { success: false, error: "E-mail não encontrado." };
        return { success: true, data };
    } catch (error: any) {
        console.error("getEmailBody Error:", error);
        return { success: false, error: error.message };
    }
}

export async function getEmailInbox(filters?: { account_id?: string; search?: string; page?: number; limit?: number; unread?: boolean }) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();
        const limit = filters?.limit || 50;
        const offset = ((filters?.page || 1) - 1) * limit;

        let query = supabase
            .from("email_messages")
            .select(COLUNAS_LISTA)
            .eq("tenant_id", tenantId)
            .eq("direction", "inbound")
            .is("deleted_at", null)
            // Data em que o e-mail chegou, nao a hora em que o CRM sincronizou.
            .order("received_at", { ascending: false, nullsFirst: false })
            .order("created_at", { ascending: false })
            .range(offset, offset + limit - 1);

        if (filters?.unread) query = query.is("read_at", null);
        if (filters?.account_id) query = query.eq("account_id", filters.account_id);
        if (filters?.search) query = query.or(`subject.ilike.%${filters.search}%,from_email.ilike.%${filters.search}%`);

        const { data, error } = await query;
        if (error) throw error;
        return { success: true, data };
    } catch (error: any) {
        console.error("getEmailInbox Error:", error);
        return { success: false, error: error.message };
    }
}

export async function getEmailSent(filters?: { account_id?: string; search?: string; page?: number; limit?: number }) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();
        const limit = filters?.limit || 50;
        const offset = ((filters?.page || 1) - 1) * limit;

        let query = supabase
            .from("email_messages")
            .select(COLUNAS_LISTA)
            .eq("tenant_id", tenantId)
            .eq("direction", "outbound")
            .is("deleted_at", null)
            .order("created_at", { ascending: false })
            .range(offset, offset + limit - 1);

        if (filters?.account_id) query = query.eq("account_id", filters.account_id);
        if (filters?.search) query = query.or(`subject.ilike.%${filters.search}%,to_emails.cs.{${filters.search}}`);

        const { data, error } = await query;
        if (error) throw error;
        return { success: true, data };
    } catch (error: any) {
        console.error("getEmailSent Error:", error);
        return { success: false, error: error.message };
    }
}

export async function deleteEmailMessage(id: string) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();

        const { error } = await supabase
            .from("email_messages")
            .update({ deleted_at: new Date().toISOString() })
            .eq("id", id)
            .eq("tenant_id", tenantId);

        if (error) throw error;
        return { success: true };
    } catch (error: any) {
        console.error("deleteEmailMessage Error:", error);
        return { success: false, error: error.message };
    }
}

/** Quantos e-mails recebidos ainda nao foram lidos (pra aba "Nao lidos"). */
export async function getEmailUnreadCount(accountId?: string) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();
        let query = supabase
            .from("email_messages")
            .select("id", { count: "exact", head: true })
            .eq("tenant_id", tenantId)
            .eq("direction", "inbound")
            .is("read_at", null)
            .is("deleted_at", null);
        if (accountId) query = query.eq("account_id", accountId);
        const { count, error } = await query;
        if (error) throw error;
        return { success: true, count: count || 0 };
    } catch (error: any) {
        console.error("getEmailUnreadCount Error:", error);
        return { success: false, count: 0, error: error.message };
    }
}

/**
 * Marca um e-mail recebido como lido (ou nao lido) no CRM e, em segundo plano,
 * no Zoho tambem (flag \Seen pelo IMAP), pra os dois lados baterem.
 */
export async function markEmailRead(id: string, read: boolean) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();

        const { data: msg, error } = await supabase
            .from("email_messages")
            .update({ read_at: read ? new Date().toISOString() : null })
            .eq("id", id)
            .eq("tenant_id", tenantId)
            .eq("direction", "inbound")
            .select("id, account_id, external_message_id")
            .maybeSingle();

        if (error) throw error;
        if (!msg) return { success: false, error: "E-mail não encontrado." };

        // Sem esperar: o IMAP leva 1-3 s e a tela nao precisa disso. A fila garante
        // que "lido" e "nao lido" clicados em seguida cheguem ao Zoho na mesma ordem.
        imapSeenQueue = imapSeenQueue
            .then(() => setImapSeen(tenantId, msg.account_id, msg.external_message_id, read))
            .catch((e) => console.error("setImapSeen Error:", e?.message || e));

        return { success: true };
    } catch (error: any) {
        console.error("markEmailRead Error:", error);
        return { success: false, error: error.message };
    }
}

let imapSeenQueue: Promise<void> = Promise.resolve();

async function setImapSeen(tenantId: string, accountId: string, externalId: string | null, seen: boolean) {
    if (!externalId) return;
    const supabase = getAdminClient();
    const { data: account } = await supabase
        .from("email_accounts")
        .select("id, imap_host, imap_port, imap_secure, username, encrypted_password")
        .eq("id", accountId)
        .eq("tenant_id", tenantId)
        .maybeSingle();
    if (!account?.imap_host || !account.imap_port || !account.encrypted_password) return;

    const client = new ImapFlow({
        host: account.imap_host,
        port: account.imap_port,
        secure: account.imap_secure,
        auth: { user: account.username, pass: decrypt(account.encrypted_password) },
        logger: false,
        clientInfo: { name: 'CRM-NG', version: '1.0.0' },
        connectionTimeout: 20000,
    } as any);

    try {
        await client.connect();
        const lock = await client.getMailboxLock('INBOX');
        try {
            // Mensagem sem Message-ID foi salva como imap-<conta>-<uid>.
            const prefix = `imap-${account.id}-`;
            let uids: number[] = [];
            if (externalId.startsWith(prefix)) {
                const uid = Number(externalId.slice(prefix.length));
                if (Number.isFinite(uid)) uids = [uid];
            } else {
                const found = await client.search({ header: { 'message-id': externalId } }, { uid: true });
                uids = Array.isArray(found) ? found : [];
            }
            if (!uids.length) return;
            if (seen) await client.messageFlagsAdd(uids, ['\\Seen'], { uid: true });
            else await client.messageFlagsRemove(uids, ['\\Seen'], { uid: true });
        } finally {
            lock.release();
        }
    } finally {
        try { await client.logout(); } catch { }
    }
}

export async function getEmailThread(threadId: string) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();

        const { data: thread, error: threadError } = await supabase
            .from("email_threads")
            .select("*")
            .eq("id", threadId)
            .eq("tenant_id", tenantId)
            .single();

        if (threadError) throw threadError;

        const { data: messages, error: messagesError } = await supabase
            .from("email_messages")
            .select("*, email_accounts(name, email)")
            .eq("thread_id", threadId)
            .eq("tenant_id", tenantId)
            .order("created_at", { ascending: true });

        if (messagesError) throw messagesError;

        return { success: true, data: { ...thread, email_messages: messages } };
    } catch (error: any) {
        console.error("getEmailThread Error:", error);
        return { success: false, error: error.message };
    }
}

export async function getEmailsByEntity(entityType: 'lead' | 'contact' | 'opportunity', entityId: string) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();

        const columnMap = {
            lead: 'lead_id',
            contact: 'contact_id',
            opportunity: 'opportunity_id',
        };

        const { data, error } = await supabase
            .from("email_messages")
            .select("*, email_accounts(name, email)")
            .eq("tenant_id", tenantId)
            .eq(columnMap[entityType], entityId)
            .is("deleted_at", null)
            .order("created_at", { ascending: false });

        if (error) throw error;
        return { success: true, data };
    } catch (error: any) {
        console.error("getEmailsByEntity Error:", error);
        return { success: false, error: error.message };
    }
}

// ============================================================
// EMAIL LOGS
// ============================================================

// Uso interno (nao exportada): exportada virava endereco publico sem login.
async function createEmailLog(
    tenantId: string,
    accountId: string | null,
    messageId: string | null,
    logType: 'info' | 'warning' | 'error' | 'debug',
    operation: string,
    status: 'success' | 'failure' | 'pending',
    code: string | null,
    message: string,
    detailsJson?: any
) {
    try {
        const supabase = getAdminClient();
        await supabase.from("email_logs").insert({
            tenant_id: tenantId,
            account_id: accountId,
            message_id: messageId,
            log_type: logType,
            operation,
            status,
            code,
            message,
            details_json: detailsJson || null,
        });
    } catch (error) {
        console.error("createEmailLog Error:", error);
    }
}

export async function getEmailLogs(filters?: { account_id?: string; log_type?: string; page?: number; limit?: number }) {
    try {
        const tenantId = await getEmailTenantId();
        const supabase = getAdminClient();
        const limit = filters?.limit || 100;
        const offset = ((filters?.page || 1) - 1) * limit;

        let query = supabase
            .from("email_logs")
            .select("*")
            .eq("tenant_id", tenantId)
            .order("created_at", { ascending: false })
            .range(offset, offset + limit - 1);

        if (filters?.account_id) query = query.eq("account_id", filters.account_id);
        if (filters?.log_type) query = query.eq("log_type", filters.log_type);

        const { data, error } = await query;
        if (error) throw error;
        return { success: true, data };
    } catch (error: any) {
        console.error("getEmailLogs Error:", error);
        return { success: false, error: error.message };
    }
}
