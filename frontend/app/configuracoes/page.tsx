'use client';

import { useEffect, useMemo, useState } from 'react';
import { FileSignature, FileText, Mail, MessageSquareText, Save, Send, Trash2, Upload } from 'lucide-react';

import { PageShell } from '@/components/page-shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SectionHeader } from '@/components/ui/section-header';
import { ErrorBanner } from '@/components/ui/error-banner';
import { API_URL, apiFetch } from '@/lib/api';
import { useAuthGuard } from '@/lib/use-auth-guard';
import { ROUTE_ROLES } from '@/lib/route-roles';
import { mesFechamentoNfse, mesReferenteNfse, textoDiscriminacaoNfse, VARIAVEL_MES_REFERENTE } from '@/lib/nfse-discriminacao';

type Mensagens = { msg_boleto: string; msg_boleto_assunto: string; msg_boleto_email: string };
type EmailConfig = {
  host: string; port: number; username: string; from_email: string;
  from_name: string; security: string; enabled: boolean; password_set: boolean;
};
const emailVazio: EmailConfig = { host: '', port: 587, username: '', from_email: '', from_name: '', security: 'tls', enabled: false, password_set: false };

// Variáveis substituídas na hora do envio
const VARIAVEIS: { tag: string; desc: string }[] = [
  { tag: '{NOME}', desc: 'Nome do cliente' },
  { tag: '{VALOR}', desc: 'Valor da cobrança (ex.: 129,98)' },
  { tag: '{VENCIMENTO}', desc: 'Data de vencimento (ex.: 15/07/2026)' },
  { tag: '{REFERENTE}', desc: 'Mês de referência (ex.: 06/2026)' },
  { tag: '{CODIGO_BARRAS}', desc: 'Linha digitável (só números)' },
  { tag: '{LINK_BOLETO}', desc: 'Link público do boleto em PDF' },
];

const EXEMPLO: Record<string, string> = {
  NOME: 'CARLOS ROBERTO GUERRA',
  VALOR: '129,98',
  VENCIMENTO: '15/07/2026',
  REFERENTE: '06/2026',
  CODIGO_BARRAS: '08591020064004547020600000030125148900000129980',
  LINK_BOLETO: 'https://api.mastersat.com.br/api/v1/public/boleto/3/a1b2c3…',
};

// Páginas Next só podem exportar default/metadata — helper fica interno
function renderTemplate(tpl: string, vars: Record<string, string>) {
  return tpl.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? `{${k}}`);
}

const fieldClass = 'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-500 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:placeholder:text-slate-400';

export default function ConfiguracoesPage() {
  const { token, loading: guardLoading, error: guardError } = useAuthGuard(ROUTE_ROLES['/configuracoes'], '/login/admin');

  const [form, setForm] = useState<Mensagens>({ msg_boleto: '', msg_boleto_assunto: '', msg_boleto_email: '' });
  const [canalMensagem, setCanalMensagem] = useState<'msg_boleto' | 'msg_boleto_email'>('msg_boleto_email');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const [email, setEmail] = useState<EmailConfig>(emailVazio);
  const [emailPassword, setEmailPassword] = useState('');
  const [savingEmail, setSavingEmail] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);
  const [signatureConfigured, setSignatureConfigured] = useState(false);
  const [signaturePreview, setSignaturePreview] = useState('');
  const [signatureFile, setSignatureFile] = useState<File | null>(null);
  const [savingSignature, setSavingSignature] = useState(false);
  const [nfseTexto, setNfseTexto] = useState('');
  const [nfsePadrao, setNfsePadrao] = useState('');
  const [savingNfse, setSavingNfse] = useState(false);

  async function loadSignature(authToken: string) {
    const status = await apiFetch<{ configured: boolean }>('/settings/contract-signature', {}, authToken);
    setSignatureConfigured(status.configured);
    if (!status.configured) { setSignaturePreview(''); return; }
    const response = await fetch(`${API_URL.replace(/\/+$/, '')}/settings/contract-signature/image`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('access_token') || authToken}` }, cache: 'no-store',
    });
    if (!response.ok) throw new Error('Não foi possível carregar a assinatura.');
    setSignaturePreview(URL.createObjectURL(await response.blob()));
  }

  useEffect(() => {
    if (!token) return;
    apiFetch<Mensagens>('/settings/mensagens', {}, token)
      .then(setForm)
      .catch((err) => setError(err instanceof Error ? err.message : 'Erro ao carregar'))
      .finally(() => setLoading(false));
    apiFetch<EmailConfig>('/settings/email', {}, token).then(setEmail).catch(() => { /* opcional */ });
    apiFetch<{ nfse_discriminacao: string; padrao: string }>('/settings/nfse', {}, token)
      .then((d) => { setNfseTexto(d.nfse_discriminacao); setNfsePadrao(d.padrao); })
      .catch(() => { /* opcional */ });
    loadSignature(token).catch((err) => setError(err instanceof Error ? err.message : 'Erro ao carregar assinatura'));
  }, [token]);

  useEffect(() => () => { if (signaturePreview) URL.revokeObjectURL(signaturePreview); }, [signaturePreview]);

  const preview = useMemo(() => renderTemplate(form[canalMensagem] || '', EXEMPLO), [form, canalMensagem]);

  async function save() {
    if (!token) return;
    setSaving(true);
    setFeedback('');
    setError('');
    try {
      const saved = await apiFetch<Mensagens>('/settings/mensagens', {
        method: 'PUT',
        body: JSON.stringify(form),
      }, token);
      setForm(saved);
      setFeedback('Mensagens salvas — os próximos envios já usam o novo texto.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar');
    } finally {
      setSaving(false);
    }
  }

  function inserirVariavel(tag: string) {
    setForm((p) => {
      const texto = p[canalMensagem] || '';
      return { ...p, [canalMensagem]: `${texto}${texto.endsWith('\n') || texto === '' ? '' : ' '}${tag}` };
    });
  }

  async function saveNfse() {
    if (!token) return;
    setSavingNfse(true); setFeedback(''); setError('');
    try {
      const saved = await apiFetch<{ nfse_discriminacao: string; padrao: string }>('/settings/nfse', {
        method: 'PUT', body: JSON.stringify({ nfse_discriminacao: nfseTexto }),
      }, token);
      setNfseTexto(saved.nfse_discriminacao); setNfsePadrao(saved.padrao);
      setFeedback('Texto da nota fiscal salvo — os próximos lotes de NFS-e já vêm preenchidos com ele.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar o texto da nota fiscal');
    } finally {
      setSavingNfse(false);
    }
  }

  async function saveEmail() {
    if (!token) return;
    setSavingEmail(true); setFeedback(''); setError('');
    try {
      // Só manda a senha quando o operador digitou uma nova; senão mantém a atual.
      const body = { ...email, password: emailPassword || null };
      const saved = await apiFetch<EmailConfig>('/settings/email', { method: 'PUT', body: JSON.stringify(body) }, token);
      setEmail(saved); setEmailPassword('');
      setFeedback('Configuração de e-mail salva.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar o e-mail');
    } finally {
      setSavingEmail(false);
    }
  }

  async function testEmail() {
    if (!token) return;
    const to = window.prompt('Enviar e-mail de teste para qual endereço?', email.from_email || '');
    if (!to) return;
    setTestingEmail(true); setFeedback(''); setError('');
    try {
      const r = await apiFetch<{ message: string }>('/settings/email/test', { method: 'POST', body: JSON.stringify({ to }) }, token);
      setFeedback(r.message || 'E-mail de teste enviado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar o teste');
    } finally {
      setTestingEmail(false);
    }
  }

  async function saveSignature() {
    if (!token || !signatureFile) return;
    setSavingSignature(true); setFeedback(''); setError('');
    try {
      const data = new FormData();
      data.append('file', signatureFile);
      await apiFetch('/settings/contract-signature', { method: 'POST', body: data }, token);
      await loadSignature(token);
      setSignatureFile(null);
      setFeedback('Assinatura salva. Os próximos contratos já sairão assinados pela MasterSat.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar a assinatura');
    } finally { setSavingSignature(false); }
  }

  async function removeSignature() {
    if (!token || !window.confirm('Remover a assinatura dos próximos contratos gerados?')) return;
    setSavingSignature(true); setFeedback(''); setError('');
    try {
      await apiFetch('/settings/contract-signature', { method: 'DELETE' }, token);
      setSignatureConfigured(false); setSignaturePreview(''); setSignatureFile(null);
      setFeedback('Assinatura removida dos próximos contratos.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover a assinatura');
    } finally { setSavingSignature(false); }
  }

  return (
    <PageShell title="Configurações" description="Textos e parâmetros do sistema editáveis sem mexer em código.">
      {(guardError || error) && <div className="mb-4"><ErrorBanner message={guardError || error} /></div>}
      {feedback && <p className="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{feedback}</p>}
      {guardLoading || loading ? (
        <p className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">Carregando…</p>
      ) : (
        <div className="space-y-6">
        <section className="grid gap-6 lg:grid-cols-2">
          <Card>
            <SectionHeader
              eyebrow="Mensagens ao cliente"
              title="Envio de boleto (WhatsApp e e-mail)"
              actions={
                <Button onClick={save} disabled={saving} className="gap-2">
                  <Save className="h-4 w-4" /> {saving ? 'Salvando…' : 'Salvar'}
                </Button>
              }
            />
            <div className="mt-4 space-y-4">
              <div>
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-widest text-slate-500">Assunto do e-mail</p>
                <input
                  className={fieldClass}
                  value={form.msg_boleto_assunto}
                  onChange={(e) => setForm((p) => ({ ...p, msg_boleto_assunto: e.target.value }))}
                />
              </div>
              <div>
                <label htmlFor="canal-mensagem" className="mb-1.5 block text-xs font-semibold uppercase tracking-widest text-slate-500">Mensagem de boleto</label>
                <select id="canal-mensagem" className={`${fieldClass} mb-3`} value={canalMensagem} onChange={e => setCanalMensagem(e.target.value as typeof canalMensagem)}>
                  <option value="msg_boleto_email">E-mail — PDF em anexo</option>
                  <option value="msg_boleto">WhatsApp — link do boleto</option>
                </select>
                <textarea
                  aria-label={canalMensagem === 'msg_boleto_email' ? 'Corpo do e-mail' : 'Mensagem do WhatsApp'}
                  className={`${fieldClass} min-h-[280px] font-mono text-body leading-relaxed`}
                  value={form[canalMensagem] || ''}
                  onChange={(e) => setForm((p) => ({ ...p, [canalMensagem]: e.target.value }))}
                />
              </div>
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-slate-500">Variáveis disponíveis (clique para inserir)</p>
                <div className="flex flex-wrap gap-2">
                  {VARIAVEIS.filter(v => canalMensagem === 'msg_boleto' || v.tag !== '{LINK_BOLETO}').map(({ tag, desc }) => (
                    <button
                      key={tag}
                      type="button"
                      title={desc}
                      onClick={() => inserirVariavel(tag)}
                      className="rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1 font-mono text-xs font-semibold text-brand-700 transition hover:bg-brand-100 dark:border-brand-900/40 dark:bg-brand-950/30 dark:text-brand-400"
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </Card>

          <Card>
            <SectionHeader eyebrow="Pré-visualização" title="Como o cliente vai receber" />
            <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 dark:border-emerald-900/40 dark:bg-emerald-950/20">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                {canalMensagem === 'msg_boleto_email' ? <Mail className="h-4 w-4" /> : <MessageSquareText className="h-4 w-4" />}
                {canalMensagem === 'msg_boleto_email' ? 'E-mail' : 'WhatsApp'} (dados de exemplo)
              </div>
              <pre className="whitespace-pre-wrap break-words font-sans text-sm text-slate-800 dark:text-slate-200">{preview}</pre>
              {canalMensagem === 'msg_boleto_email' && <p className="mt-4 border-t border-emerald-200 pt-3 text-xs text-emerald-800 dark:border-emerald-900 dark:text-emerald-300">Anexo: boleto.pdf · A NFS-e também será anexada quando exigida no envio.</p>}
            </div>
            <p className="mt-3 text-xs text-slate-500">
              Assunto do e-mail: <span className="font-medium text-slate-600 dark:text-slate-300">{renderTemplate(form.msg_boleto_assunto, EXEMPLO)}</span>
            </p>
          </Card>
        </section>

        {/* ── Nota fiscal (NFS-e): texto da discriminação ───────────────── */}
        <Card>
          <SectionHeader
            eyebrow="Nota fiscal (NFS-e)"
            title="Texto da discriminação dos serviços"
            actions={
              <Button onClick={saveNfse} disabled={savingNfse || nfseTexto.length > 2000} className="gap-2" aria-label="Salvar texto da nota fiscal">
                <Save className="h-4 w-4" /> {savingNfse ? 'Salvando…' : 'Salvar'}
              </Button>
            }
          />
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <textarea
                aria-label="Texto da discriminação da NFS-e"
                className={`${fieldClass} min-h-[110px]`}
                value={nfseTexto}
                maxLength={2000}
                onChange={(e) => setNfseTexto(e.target.value)}
              />
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <button
                  type="button"
                  title="Mês anterior ao fechamento escolhido na geração do lote"
                  onClick={() => setNfseTexto((t) => `${t}${t === '' || t.endsWith(' ') ? '' : ' '}${VARIAVEL_MES_REFERENTE}`)}
                  className="rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-1 font-mono font-semibold text-brand-700 transition hover:bg-brand-100 dark:border-brand-900/40 dark:bg-brand-950/30 dark:text-brand-400"
                >
                  {VARIAVEL_MES_REFERENTE}
                </button>
                <span>mês anterior ao fechamento escolhido na geração do lote (fechamento {mesFechamentoNfse('')} → {mesReferenteNfse('')}).</span>
                {nfsePadrao && nfseTexto !== nfsePadrao && (
                  <button type="button" onClick={() => setNfseTexto(nfsePadrao)} className="font-semibold text-brand-700 hover:underline dark:text-brand-300">
                    Restaurar o texto padrão
                  </button>
                )}
              </div>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 dark:border-emerald-900/40 dark:bg-emerald-950/20">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <FileText className="h-4 w-4" /> Como sai na nota (fechamento de {mesFechamentoNfse('')})
              </div>
              <p className="whitespace-pre-wrap break-words text-sm text-slate-800 dark:text-slate-200">
                {textoDiscriminacaoNfse(nfseTexto, mesReferenteNfse('')) || 'Campo vazio: ao salvar, volta ao texto padrão.'}
              </p>
            </div>
          </div>
        </Card>

        {/* ── Servidor de e-mail (SMTP) ─────────────────────────────────── */}
        <Card>
          <SectionHeader
            eyebrow="Envio de e-mail (SMTP)"
            title="Servidor de e-mail do sistema"
            actions={
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={testEmail} disabled={testingEmail || !email.host} className="gap-2">
                  <Send className="h-4 w-4" /> {testingEmail ? 'Enviando…' : 'Enviar teste'}
                </Button>
                <Button onClick={saveEmail} disabled={savingEmail} className="gap-2">
                  <Save className="h-4 w-4" /> {savingEmail ? 'Salvando…' : 'Salvar'}
                </Button>
              </div>
            }
          />
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <label className="flex items-center gap-2 rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm dark:border-slate-700 md:col-span-2">
              <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={email.enabled} onChange={(e) => setEmail((p) => ({ ...p, enabled: e.target.checked }))} />
              Ativar o envio de e-mail pelo sistema
            </label>

            <div className="md:col-span-2">
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-widest text-slate-500">Servidor SMTP</p>
              <input className={fieldClass} placeholder="smtp.seudominio.com.br" value={email.host} onChange={(e) => setEmail((p) => ({ ...p, host: e.target.value }))} />
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-widest text-slate-500">Porta</p>
              <input className={fieldClass} inputMode="numeric" value={email.port} onChange={(e) => setEmail((p) => ({ ...p, port: Number(e.target.value.replace(/\D/g, '')) || 0 }))} />
            </div>
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-widest text-slate-500">Segurança</p>
              <select className={fieldClass} value={email.security} onChange={(e) => setEmail((p) => ({ ...p, security: e.target.value }))}>
                <option value="tls">STARTTLS (porta 587)</option>
                <option value="ssl">SSL/TLS (porta 465)</option>
                <option value="none">Nenhuma (sem criptografia)</option>
              </select>
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-widest text-slate-500">Usuário</p>
              <input className={fieldClass} placeholder="contato@seudominio.com.br" value={email.username} onChange={(e) => setEmail((p) => ({ ...p, username: e.target.value }))} autoComplete="off" />
            </div>
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-widest text-slate-500">Senha</p>
              <input
                type="password"
                className={fieldClass}
                placeholder={email.password_set ? '•••••••• (mantém a atual)' : 'senha do e-mail'}
                value={emailPassword}
                onChange={(e) => setEmailPassword(e.target.value)}
                autoComplete="new-password"
              />
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-widest text-slate-500">E-mail remetente</p>
              <input className={fieldClass} placeholder="contato@seudominio.com.br" value={email.from_email} onChange={(e) => setEmail((p) => ({ ...p, from_email: e.target.value }))} />
            </div>
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-widest text-slate-500">Nome do remetente</p>
              <input className={fieldClass} placeholder="MasterSat Rastreamento" value={email.from_name} onChange={(e) => setEmail((p) => ({ ...p, from_name: e.target.value }))} />
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500">
            A senha é guardada criptografada e nunca é exibida. O teste usa a configuração <strong>salva</strong> — salve antes de enviar o teste.
          </p>
        </Card>

        <Card>
          <SectionHeader eyebrow="Contratos" title="Assinatura da MasterSat" />
          <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
            Anexe uma imagem PNG ou JPG da assinatura autorizada. Ela aparecerá automaticamente nos próximos contratos, nos espaços da contratada. A assinatura do cliente continua em branco.
          </p>
          {signaturePreview ? (
            <div className="mt-4 inline-flex max-w-full rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700">
              <img src={signaturePreview} alt="Assinatura configurada da MasterSat" className="max-h-32 max-w-full object-contain" />
            </div>
          ) : (
            <p className="mt-4 flex items-center gap-2 text-sm text-slate-500"><FileSignature className="h-4 w-4" /> {signatureConfigured ? 'Carregando assinatura…' : 'Nenhuma assinatura configurada.'}</p>
          )}
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="min-w-0 flex-1 text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-500">Imagem da assinatura (até 2 MB)</span>
              <input type="file" accept="image/png,image/jpeg" className={fieldClass} onChange={(event) => setSignatureFile(event.target.files?.[0] || null)} />
            </label>
            <Button onClick={saveSignature} disabled={!signatureFile || savingSignature} className="gap-2">
              <Upload className="h-4 w-4" /> {savingSignature ? 'Salvando…' : signatureConfigured ? 'Substituir assinatura' : 'Salvar assinatura'}
            </Button>
            {signatureConfigured && <Button variant="secondary" onClick={removeSignature} disabled={savingSignature} className="gap-2"><Trash2 className="h-4 w-4" /> Remover</Button>}
          </div>
        </Card>
        </div>
      )}
    </PageShell>
  );
}
