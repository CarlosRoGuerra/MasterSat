'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileText, RefreshCw, CheckCircle2, AlertTriangle, Loader2, Receipt,
  ListChecks, ChevronLeft, ExternalLink, FileDown, FileCode2, Search, Printer,
  LayoutDashboard, Layers, Plus, SlidersHorizontal, ShieldCheck, Upload, Mail,
} from 'lucide-react';

import { PageShell } from '@/components/page-shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Table, TableHead, Th, TableBody, Tr, Td } from '@/components/ui/table';
import { EmptyState } from '@/components/ui/empty-state';
import { MetricCard } from '@/components/ui/metric-card';
import { Badge } from '@/components/ui/badge';
import { ErrorBanner } from '@/components/ui/error-banner';
import { DonutChart } from '@/components/ui/donut-chart';
import { Pagination } from '@/components/ui/pagination';
import { apiFetch, apiFetchResponse } from '@/lib/api';
import { mesReferenteNfse, textoDiscriminacaoNfse } from '@/lib/nfse-discriminacao';
import { entregarArquivo } from '@/lib/arquivo';
import { precisaConsultarNfse } from '@/lib/nfse';
import { useAuthGuard } from '@/lib/use-auth-guard';
import { ROUTE_ROLES } from '@/lib/route-roles';
import { useDebouncedValue } from '@/lib/use-debounced-value';

/* ── Tipos ─────────────────────────────────────────────────────────────── */
type Elegivel = {
  billing_id: number; client_id: number; tomador: string; cpf_cnpj: string | null;
  tipo: string | null; cidade: string | null; nosso_numero: string | null;
  valor: number; titulo: string | null; reprocessamento: boolean;
};
type Elegiveis = {
  period_label: string; total_elegiveis: number; ja_emitidas: number;
  closure_batch_id?: number | null;
  sem_configuracao: { client_id: number; nome: string }[]; itens: Elegivel[];
};

type LoteFechamento = { id: number; mes_servico: string; criado_em: string; total_titulos: number };

type LoteResumo = {
  id: number; period_label: string; competencia: string | null; codigo_servico: string | null;
  discriminacao: string | null; status: string; total_notas: number; total_autorizadas: number;
  total_erro: number; criado_em: string | null; concluido_em: string | null;
};
type LoteNota = {
  nota_id: number; billing_id: number; tomador: string; cpf_cnpj: string | null; valor: number;
  numero_nfse: string | null; status: string; chave_acesso: string | null;
  link_visualizacao: string | null; erro_codigo: string | null; erro_mensagem: string | null;
  erro_tipo?: string | null;
};
type LoteDetalhe = LoteResumo & { itens: LoteNota[] };

type Nota = {
  nota_id: number; billing_id: number; lote_id: number | null; tomador: string;
  cpf_cnpj: string | null; valor: number; nosso_numero: string | null; numero_nfse: string | null;
  status: string; chave_acesso: string | null; link_visualizacao: string | null;
  erro_codigo: string | null; erro_mensagem: string | null; tem_xml: boolean;
  erro_tipo?: string | null;
  data_ocorrencia: string | null;
};
type Notas = { total: number; limit: number; offset: number; itens: Nota[] };
type Resumo = {
  competencia: string; autorizadas: number; negadas: number; processando: number;
  total: number; total_geral: number;
  desconhecidas: number;
};

type Certificado = {
  id: number; titular: string; cnpj: string | null; emissor: string | null;
  nome_arquivo: string | null; valido_de: string | null; valido_ate: string | null;
  dias_para_vencer: number | null; vencido: boolean; ativo: boolean; enviado_em: string | null;
};

type Aba = 'painel' | 'notas' | 'lotes' | 'gerar' | 'certificado';

/* ── Códigos de tributação nacional usados pela MasterSat ──────────────── */
const CODIGOS_SERVICO = [
  { codigo: '110201', rotulo: '11.02.01 — Monitoramento / rastreamento (mensalidade)' },
  { codigo: '140101', rotulo: '14.01.01 — Manutenção / instalação em veículos' },
  { codigo: '150307', rotulo: '15.03.07 — Locação de equipamentos (aluguel do rastreador)' },
];

/* ── Helpers ───────────────────────────────────────────────────────────── */
const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBR = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');

/** input <month> (YYYY-MM) → period_label do faturamento (MM/YYYY). */
function monthToPeriod(month: string): string {
  const [y, m] = month.split('-');
  return y && m ? `${m}/${y}` : '';
}

function statusBadge(status: string) {
  switch (status) {
    case 'emitida':
      return <Badge variant="success">Autorizada</Badge>;
    case 'concluido':
      return <Badge variant="success">Concluído</Badge>;
    case 'erro':
      return <Badge variant="danger">Erro</Badge>;
    case 'desconhecido':
      return <Badge variant="warning">Desfecho desconhecido</Badge>;
    case 'com_erro':
      return <Badge variant="danger">Com erro</Badge>;
    case 'processing':
    case 'processando':
    case 'pending':
      return <Badge variant="warning">Processando</Badge>;
    default:
      return <Badge>{status}</Badge>;
  }
}

/** Texto amigável do tempo restante do certificado. */
function tempoParaExpirar(dias: number | null | undefined): string {
  if (dias === null || dias === undefined) return '—';
  if (dias < 0) {
    const d = Math.abs(dias);
    return `Vencido há ${d} ${d === 1 ? 'dia' : 'dias'}`;
  }
  if (dias === 0) return 'Expira hoje';
  if (dias === 1) return 'Expira amanhã';
  if (dias < 45) return `${dias} dias`;
  const meses = Math.floor(dias / 30);
  return `${meses} ${meses === 1 ? 'mês' : 'meses'} (${dias} dias)`;
}

/** Severidade do certificado: vencido → vermelho, ≤30 dias → amarelo. */
function severidadeCertificado(c: Certificado | null): 'ok' | 'alerta' | 'vencido' | null {
  if (!c) return null;
  if (c.vencido || (c.dias_para_vencer ?? 0) < 0) return 'vencido';
  if ((c.dias_para_vencer ?? 999) <= 30) return 'alerta';
  return 'ok';
}

/** Faixa de aviso do certificado — aparece em todas as abas, porque um
 *  certificado vencido impede QUALQUER emissão. */
function AvisoCertificado({ cert, onIr }: { cert: Certificado | null; onIr: () => void }) {
  const sev = severidadeCertificado(cert);
  if (!cert || sev === null || sev === 'ok') return null;

  const vencido = sev === 'vencido';
  const cls = vencido
    ? 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200'
    : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200';

  return (
    <div className={`flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm ${cls}`}>
      <AlertTriangle className="h-4 w-4 shrink-0" />
      <p className="flex-1">
        <strong>
          {vencido
            ? 'Certificado digital vencido — a emissão de NFS-e está bloqueada.'
            : `Certificado digital expira em ${cert.dias_para_vencer} ${cert.dias_para_vencer === 1 ? 'dia' : 'dias'}.`}
        </strong>{' '}
        {vencido
          ? `Venceu em ${dataBR(cert.valido_ate)}. Emita um novo na Autoridade Certificadora e cadastre aqui.`
          : `Vence em ${dataBR(cert.valido_ate)}. Providencie a renovação para não interromper o faturamento.`}
      </p>
      <button onClick={onIr} className="shrink-0 font-semibold underline underline-offset-2">
        Atualizar certificado
      </button>
    </div>
  );
}

const inputCls =
  'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900';

function Campo({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`text-sm ${className ?? ''}`}>
      <span className="mb-1 block font-medium text-slate-600 dark:text-slate-300">{label}</span>
      {children}
    </label>
  );
}

/** Botão de ação em ícone, no padrão da grid do sistema antigo. */
function AcaoIcone({
  title, onClick, href, children, tone = 'brand', disabled = false,
}: {
  title: string; onClick?: () => void; href?: string;
  children: React.ReactNode; tone?: 'brand' | 'slate'; disabled?: boolean;
}) {
  const cls =
    `inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors ${
      tone === 'brand'
        ? 'border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100 dark:border-brand-900 dark:bg-brand-950/40 dark:text-brand-400'
        : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
    }`;
  if (href) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" title={title} className={cls}>
        {children}
      </a>
    );
  }
  return (
    <button type="button" title={title} aria-label={title} onClick={onClick} disabled={disabled} className={cls}>
      {children}
    </button>
  );
}

/* ── Página ────────────────────────────────────────────────────────────── */
export default function NotasFiscaisPage() {
  const { token, loading: authLoading } = useAuthGuard(ROUTE_ROLES['/notas-fiscais'], '/login/admin');

  const [aba, setAba] = useState<Aba>('painel');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // Painel
  const [resumo, setResumo] = useState<Resumo | null>(null);

  // Notas
  const [notas, setNotas] = useState<Notas | null>(null);
  const [buscaNotas, setBuscaNotas] = useState('');
  const [situacaoFiltro, setSituacaoFiltro] = useState('');
  const [porPagina, setPorPagina] = useState(10);
  const [paginaNotas, setPaginaNotas] = useState(1);

  // Lotes
  const [lotes, setLotes] = useState<LoteResumo[]>([]);
  const [loteAberto, setLoteAberto] = useState<LoteDetalhe | null>(null);

  // Certificado digital
  const [certificado, setCertificado] = useState<Certificado | null>(null);
  const [arquivoCert, setArquivoCert] = useState<File | null>(null);
  const [senhaCert, setSenhaCert] = useState('');
  const [salvandoCert, setSalvandoCert] = useState(false);

  // Geração de lote
  const [month, setMonth] = useState('');
  const [lotesFechamento, setLotesFechamento] = useState<LoteFechamento[]>([]);
  const [loteFechamentoId, setLoteFechamentoId] = useState('');
  const [carregandoFechamentos, setCarregandoFechamentos] = useState(false);
  const consultaId = useRef(0);
  const emissaoEmAndamento = useRef(false);
  const [codigoServico, setCodigoServico] = useState(CODIGOS_SERVICO[0].codigo);
  const [discriminacao, setDiscriminacao] = useState('');
  // Texto salvo em Configurações; preenche o campo com o mês do fechamento
  // até o operador editar à mão.
  const [modeloDiscriminacao, setModeloDiscriminacao] = useState<string | null>(null);
  const [discriminacaoEditada, setDiscriminacaoEditada] = useState(false);
  const [filtroNome, setFiltroNome] = useState('');
  const [filtroTipo, setFiltroTipo] = useState('');
  const [mostrarFiltros, setMostrarFiltros] = useState(false);
  const [elegiveis, setElegiveis] = useState<Elegiveis | null>(null);
  const [selecionados, setSelecionados] = useState<Set<number>>(new Set());
  const [buscando, setBuscando] = useState(false);
  const [emitindo, setEmitindo] = useState(false);
  const [consultandoNota, setConsultandoNota] = useState<number | null>(null);
  const [enviandoNota, setEnviandoNota] = useState<number | null>(null);

  // Atalho do fechamento: abre a geração em lote sem iniciar uma emissão.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('aba') === 'gerar') {
      setAba('gerar');
      const mes = params.get('service_month');
      const lote = params.get('closure_batch_id');
      if (mes && /^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) setMonth(mes);
      if (lote && /^[1-9]\d*$/.test(lote)) setLoteFechamentoId(lote);
    }
  }, []);

  useEffect(() => {
    if (!token || aba !== 'gerar') return;
    let active = true;
    setCarregandoFechamentos(true);
    apiFetch<LoteFechamento[]>('/billing-closure/lotes', {}, token)
      .then(data => { if (active) setLotesFechamento(data); })
      .catch(err => { if (active) setError(parseErr(err)); })
      .finally(() => { if (active) setCarregandoFechamentos(false); });
    return () => { active = false; };
  }, [aba, token]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    apiFetch<{ nfse_discriminacao: string }>('/settings/nfse', {}, token)
      .then(data => { if (active) setModeloDiscriminacao(data.nfse_discriminacao); })
      .catch(() => { /* sem o texto salvo o campo fica vazio, como antes */ });
    return () => { active = false; };
  }, [token]);

  useEffect(() => {
    if (modeloDiscriminacao === null || discriminacaoEditada) return;
    setDiscriminacao(textoDiscriminacaoNfse(modeloDiscriminacao, mesReferenteNfse(month)));
  }, [modeloDiscriminacao, month, discriminacaoEditada]);

  useEffect(() => {
    consultaId.current += 1;
    setElegiveis(null);
    setSelecionados(new Set());
    setBuscando(false);
  }, [month, loteFechamentoId, filtroNome, filtroTipo]);

  /* ── Carregamentos ── */
  const carregarResumo = useCallback(() => {
    if (!token) return;
    apiFetch<Resumo>('/nfse/resumo', {}, token).then(setResumo).catch((e) => setError(parseErr(e)));
  }, [token]);

  const carregarLotes = useCallback(() => {
    if (!token) return;
    apiFetch<LoteResumo[]>('/nfse/lotes', {}, token).then(setLotes).catch((e) => setError(parseErr(e)));
  }, [token]);

  // Busca no servidor: espera parar de digitar para não disparar uma
  // requisição por tecla (e evitar resposta antiga sobrescrevendo a nova).
  const buscaNotasDebounced = useDebouncedValue(buscaNotas);

  const carregarNotas = useCallback(() => {
    if (!token) return;
    const p = new URLSearchParams({
      limit: String(porPagina),
      offset: String((paginaNotas - 1) * porPagina),
    });
    if (buscaNotasDebounced.trim()) p.set('busca', buscaNotasDebounced.trim());
    if (situacaoFiltro) p.set('situacao', situacaoFiltro);
    apiFetch<Notas>(`/nfse/notas?${p}`, {}, token).then(setNotas).catch((e) => setError(parseErr(e)));
  }, [token, porPagina, paginaNotas, buscaNotasDebounced, situacaoFiltro]);

  const carregarCertificado = useCallback(() => {
    if (!token) return;
    apiFetch<Certificado | null>('/nfse/certificado', {}, token)
      .then(setCertificado).catch((e) => setError(parseErr(e)));
  }, [token]);

  useEffect(() => { carregarResumo(); carregarLotes(); carregarCertificado(); },
            [carregarResumo, carregarLotes, carregarCertificado]);
  useEffect(() => { if (aba === 'notas') carregarNotas(); }, [aba, carregarNotas]);

  // Polling enquanto houver lote processando (na tela do lote ou na lista).
  useEffect(() => {
    const processando = loteAberto?.status === 'processando'
      || lotes.some((l) => l.status === 'processando');
    if (!processando) return;
    const id = setInterval(async () => {
      try {
        if (loteAberto) {
          const d = await apiFetch<LoteDetalhe>(`/nfse/lotes/${loteAberto.id}`, {}, token);
          setLoteAberto(d);
        }
        carregarLotes();
        carregarResumo();
      } catch { /* mantém */ }
    }, 3000);
    return () => clearInterval(id);
  }, [loteAberto, lotes, token, carregarLotes, carregarResumo]);

  /* ── Ações ── */
  async function buscarBoletos() {
    if (!token || emitindo || carregandoFechamentos) return;
    const period = monthToPeriod(month);
    if (!period) { setError('Informe o mês do fechamento.'); return; }
    const request = ++consultaId.current;
    setError(''); setFeedback(''); setBuscando(true); setElegiveis(null);
    try {
      const p = new URLSearchParams({ period_label: period });
      if (loteFechamentoId) p.set('closure_batch_id', loteFechamentoId);
      if (filtroNome.trim()) p.set('busca', filtroNome.trim());
      if (filtroTipo) p.set('tipo', filtroTipo);
      const data = await apiFetch<Elegiveis>(`/nfse/lotes/elegiveis?${p}`, {}, token);
      if (request !== consultaId.current) return;
      if (loteFechamentoId && data.closure_batch_id !== Number(loteFechamentoId)) {
        throw new Error('O servidor não confirmou o lote de fechamento selecionado. Atualize a tela e consulte novamente.');
      }
      setElegiveis(data);
      setSelecionados(new Set(data.itens.map((i) => i.billing_id)));
    } catch (err) {
      if (request === consultaId.current) setError(parseErr(err));
    } finally {
      if (request === consultaId.current) setBuscando(false);
    }
  }

  function toggle(id: number) {
    setSelecionados((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }
  function toggleTodos() {
    if (!elegiveis) return;
    setSelecionados((prev) =>
      prev.size === elegiveis.itens.length ? new Set() : new Set(elegiveis.itens.map((i) => i.billing_id)),
    );
  }

  async function emitir() {
    if (!token || !elegiveis || selecionados.size === 0 || emissaoEmAndamento.current) return;
    emissaoEmAndamento.current = true;
    setError(''); setFeedback(''); setEmitindo(true);
    try {
      const lote = await apiFetch<LoteResumo>('/nfse/lotes', {
        method: 'POST',
        body: JSON.stringify({
          period_label: elegiveis.period_label,
          closure_batch_id: elegiveis.closure_batch_id ?? null,
          billing_ids: [...selecionados],
          codigo_servico: codigoServico || null,
          discriminacao: discriminacao || null,
        }),
      }, token);
      setFeedback(`Lote #${lote.id} enviado para emissão (${lote.total_notas} nota(s)).`);
      setElegiveis(null); setSelecionados(new Set());
      carregarLotes(); carregarResumo();
      abrirLote(lote.id);
    } catch (err) { setError(parseErr(err)); } finally { emissaoEmAndamento.current = false; setEmitindo(false); }
  }

  async function abrirLote(id: number) {
    try {
      setLoteAberto(await apiFetch<LoteDetalhe>(`/nfse/lotes/${id}`, {}, token));
    } catch (err) { setError(parseErr(err)); }
  }

  async function consultarDesfecho(billingId: number) {
    setError('');
    setConsultandoNota(billingId);
    try {
      await apiFetch(`/nfse/consultar/${billingId}`, { method: 'POST' }, token);
      carregarNotas(); carregarResumo(); carregarLotes();
      if (loteAberto) await abrirLote(loteAberto.id);
    } catch (err) { setError(parseErr(err)); }
    finally { setConsultandoNota(null); }
  }

  async function salvarCertificado() {
    if (!arquivoCert || !senhaCert) {
      setError('Selecione o arquivo do certificado e informe a senha.');
      return;
    }
    setError(''); setFeedback(''); setSalvandoCert(true);
    try {
      const form = new FormData();
      form.append('arquivo', arquivoCert);
      form.append('senha', senhaCert);
      const novo = await apiFetch<Certificado>('/nfse/certificado',
                                               { method: 'POST', body: form }, token);
      setCertificado(novo);
      setArquivoCert(null); setSenhaCert('');
      setFeedback(`Certificado de ${novo.titular} cadastrado. Válido até ${dataBR(novo.valido_ate)}.`);
    } catch (err) { setError(parseErr(err)); } finally { setSalvandoCert(false); }
  }

  async function baixarArquivo(billingId: number, tipo: 'danfse' | 'danfse-local' | 'xml') {
    setError('');
    try {
      let resp: Response;
      try {
        resp = await apiFetchResponse(`/nfse/${billingId}/${tipo}`, {}, token);
      } catch (error) {
        // O DANFSE oficial depende de um serviço do governo que sai do ar; quem
        // vê o erro precisa saber que existe o PDF gerado aqui, ao lado.
        if (tipo === 'danfse' && (error as { status?: number }).status !== 401) {
          throw new Error(parseErr(error) + ' Você pode gerar o PDF pelo botão "Nota em PDF", que monta'
            + ' o documento a partir do XML e não depende do governo.');
        }
        throw error;
      }
      // PDF abre em aba (é o que serve para imprimir); XML desce como arquivo.
      const nomeArquivo = resp.headers.get('content-disposition')
        ?.match(/filename="?([^";]+)"?/i)?.[1];
      entregarArquivo(
        await resp.blob(),
        nomeArquivo || `Notafical_${billingId}.${tipo === 'xml' ? 'xml' : 'pdf'}`,
        { emNovaAba: tipo !== 'xml' },
      );
    } catch (err) { setError(parseErr(err)); }
  }

  async function enviarNotaEmail(billingId: number) {
    if (!window.confirm('Enviar esta NFS-e por e-mail ao responsável financeiro?')) return;
    setError(''); setFeedback(''); setEnviandoNota(billingId);
    try {
      await apiFetch(`/nfse/${billingId}/enviar-email`, { method: 'POST' }, token);
      setFeedback(`NFS-e da cobrança #${billingId} enviada por e-mail.`);
    } catch (err) { setError(parseErr(err)); }
    finally { setEnviandoNota(null); }
  }

  const totalSelecionado = elegiveis
    ? elegiveis.itens.filter((i) => selecionados.has(i.billing_id)).reduce((s, i) => s + i.valor, 0)
    : 0;
  const sevCert = severidadeCertificado(certificado);

  if (authLoading) {
    return (
      <PageShell title="Notas Fiscais">
        <div className="flex items-center gap-2 text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Carregando…
        </div>
      </PageShell>
    );
  }

  /* ── Drill-down de um lote ── */
  if (loteAberto) {
    return (
      <PageShell
        title={`Lote de NFS-e #${loteAberto.id}`}
        description={`Fechamento ${loteAberto.period_label}`}
        actions={
          <Button variant="secondary" onClick={() => { setLoteAberto(null); carregarLotes(); }}>
            <ChevronLeft className="h-4 w-4" /> Voltar
          </Button>
        }
      >
        {error && <ErrorBanner message={error} />}
        {feedback && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{feedback}</p>}
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-4">
          <MetricCard label="Situação" value={statusBadge(loteAberto.status)} />
          <MetricCard label="Notas" value={loteAberto.total_notas} icon={<Receipt className="h-4 w-4" />} />
          <MetricCard label="Autorizadas" value={loteAberto.total_autorizadas} icon={<CheckCircle2 className="h-4 w-4" />} />
          <MetricCard label="Negadas" value={loteAberto.total_erro} icon={<AlertTriangle className="h-4 w-4" />} />
        </div>

        <Card className="mt-4 p-0">
          <Table>
            <TableHead>
              <Th>Tomador</Th><Th>CPF/CNPJ</Th><Th className="text-right">Valor</Th>
              <Th>Número NF</Th><Th>Situação</Th><Th>Retorno</Th><Th>Ações</Th>
            </TableHead>
            <TableBody>
              {loteAberto.itens.map((n) => (
                <Tr key={n.nota_id}>
                  <Td className="font-medium">{n.tomador}</Td>
                  <Td className="text-slate-500">{n.cpf_cnpj ?? '—'}</Td>
                  <Td className="text-right tabular-nums">{brl(n.valor)}</Td>
                  <Td>{n.numero_nfse ?? '—'}</Td>
                  <Td>{statusBadge(n.status)}</Td>
                  <Td className="max-w-[280px] text-xs text-slate-500">
                    {n.status === 'erro' || n.status === 'desconhecido'
                      ? <span className="text-rose-600 dark:text-rose-400">
                          {n.erro_codigo ? `${n.erro_codigo}: ` : ''}{n.erro_mensagem}
                          {n.status === 'desconhecido' && ' Consulte o desfecho; não emita novamente.'}
                        </span>
                      : '—'}
                  </Td>
                  <Td>
                    {n.status === 'emitida' ? (
                      <div className="flex items-center gap-1.5">
                        <AcaoIcone title="DANFSE oficial (PDF do governo)" onClick={() => baixarArquivo(n.billing_id, 'danfse')}>
                          <FileDown className="h-3.5 w-3.5" />
                        </AcaoIcone>
                        <AcaoIcone title="Nota em PDF (gerada do XML)"
                                   onClick={() => baixarArquivo(n.billing_id, 'danfse-local')}>
                          <Printer className="h-3.5 w-3.5" />
                        </AcaoIcone>
                        <AcaoIcone title="XML da NFS-e" onClick={() => baixarArquivo(n.billing_id, 'xml')}>
                          <FileCode2 className="h-3.5 w-3.5" />
                        </AcaoIcone>
                        <AcaoIcone title="Enviar NFS-e por e-mail" disabled={enviandoNota !== null}
                                   onClick={() => enviarNotaEmail(n.billing_id)}>
                          <Mail className="h-3.5 w-3.5" />
                        </AcaoIcone>
                        {n.link_visualizacao && (
                          <AcaoIcone title="Consulta pública" href={n.link_visualizacao} tone="slate">
                            <ExternalLink className="h-3.5 w-3.5" />
                          </AcaoIcone>
                        )}
                      </div>
                    ) : precisaConsultarNfse(n) ? (
                      <Button variant="secondary" disabled={consultandoNota !== null}
                              onClick={() => consultarDesfecho(n.billing_id)}>
                        {consultandoNota === n.billing_id ? 'Consultando…' : 'Consultar desfecho'}
                      </Button>
                    ) : '—'}
                  </Td>
                </Tr>
              ))}
            </TableBody>
          </Table>
        </Card>
      </PageShell>
    );
  }

  /* ── Telas principais ── */
  const abas: { id: Aba; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'painel', label: 'Painel', icon: LayoutDashboard },
    { id: 'notas', label: 'Notas', icon: Receipt },
    { id: 'lotes', label: 'Lotes', icon: Layers },
    { id: 'gerar', label: 'Gerar lote', icon: Plus },
    { id: 'certificado', label: 'Certificado', icon: ShieldCheck },
  ];

  return (
    <PageShell
      title="Notas Fiscais"
      description="Emissão e acompanhamento de NFS-e pelo Emissor Nacional"
    >
      {/* Abas */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800">
        {abas.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => { setAba(id); setError(''); }}
            className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors ${
              aba === id
                ? 'border-brand-500 text-slate-900 dark:text-white'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>

      {/* Aviso de vencimento — visível em qualquer aba */}
      <AvisoCertificado cert={certificado} onIr={() => setAba('certificado')} />

      {error && <ErrorBanner message={error} />}
      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
          {feedback}
        </div>
      )}

      {/* ── PAINEL ── */}
      {aba === 'painel' && (
        <>
          <div className="grid grid-cols-2 gap-5 lg:grid-cols-4">
            <MetricCard label="Autorizadas no mês" value={resumo?.autorizadas ?? '—'}
                        icon={<CheckCircle2 className="h-4 w-4" />} />
            <MetricCard label="Negadas no mês" value={resumo?.negadas ?? '—'}
                        icon={<AlertTriangle className="h-4 w-4" />} />
            <MetricCard label="Processando" value={resumo?.processando ?? '—'}
                        icon={<Loader2 className="h-4 w-4" />} />
            <MetricCard label="Desfecho desconhecido" value={resumo?.desconhecidas ?? '—'}
                        icon={<AlertTriangle className="h-4 w-4" />} />
            <MetricCard label="Total emitido (geral)" value={resumo?.total_geral ?? '—'}
                        icon={<Receipt className="h-4 w-4" />} />
          </div>

          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              Balanço {resumo?.competencia ?? ''}
            </h2>
            <div className="mt-6 pb-2">
              <DonutChart
                slices={[
                  { label: 'Autorizadas', value: resumo?.autorizadas ?? 0, color: '#10b981' },
                  { label: 'Negadas', value: resumo?.negadas ?? 0, color: '#f43f5e' },
                  { label: 'Processando', value: resumo?.processando ?? 0, color: '#f59e0b' },
                  { label: 'Desfecho desconhecido', value: resumo?.desconhecidas ?? 0, color: '#8b5cf6' },
                ]}
              />
            </div>
          </Card>
        </>
      )}

      {/* ── NOTAS ── */}
      {aba === 'notas' && (
        <Card className="p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3 dark:border-slate-800">
            <div className="flex items-center gap-2 text-sm">
              <select value={porPagina}
                      onChange={(e) => { setPorPagina(Number(e.target.value)); setPaginaNotas(1); }}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900">
                {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              <span className="text-slate-500">resultados por página</span>
              <select value={situacaoFiltro}
                      onChange={(e) => { setSituacaoFiltro(e.target.value); setPaginaNotas(1); }}
                      className="ml-2 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900">
                <option value="">Todas as situações</option>
                <option value="emitida">Autorizada</option>
                <option value="erro">Erro</option>
                <option value="desconhecido">Desfecho desconhecido</option>
                <option value="pending">Processando</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm text-slate-500">Pesquisar</span>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  value={buscaNotas}
                  onChange={(e) => { setBuscaNotas(e.target.value); setPaginaNotas(1); }}
                  placeholder="Tomador, CNPJ ou nº da NF"
                  className="w-64 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-sm dark:border-slate-700 dark:bg-slate-900"
                />
              </div>
            </div>
          </div>

          {error ? (
            <div className="p-6">
              <EmptyState icon={AlertTriangle} tone="warning" title="Não foi possível carregar as notas" description="Veja o erro acima e tente novamente." />
            </div>
          ) : !notas || notas.itens.length === 0 ? (
            <div className="p-6">
              <EmptyState icon={Receipt} title="Nenhuma nota encontrada"
                          description="As NFS-e emitidas aparecerão aqui." />
            </div>
          ) : (
            <>
              <Table>
                <TableHead>
                  <Th>Id Nota</Th><Th>Tomador</Th><Th className="text-right">Valor</Th>
                  <Th>Nosso Número</Th><Th>Número NF</Th><Th>Situação</Th><Th>Retorno</Th>
                  <Th>Data de ocorrência</Th><Th>Ações</Th>
                </TableHead>
                <TableBody>
                  {notas.itens.map((n) => (
                    <Tr key={n.nota_id}>
                      <Td className="font-semibold tabular-nums">{n.nota_id}</Td>
                      <Td className="font-medium">
                        {n.tomador}
                        {n.cpf_cnpj && <span className="block text-xs text-slate-500">{n.cpf_cnpj}</span>}
                      </Td>
                      <Td className="text-right tabular-nums">{brl(n.valor)}</Td>
                      <Td className="tabular-nums text-slate-500">{n.nosso_numero ?? '—'}</Td>
                      <Td className="tabular-nums">{n.numero_nfse ?? '—'}</Td>
                      <Td>{statusBadge(n.status)}</Td>
                      <Td className="max-w-[240px] text-xs text-slate-500">
                        {n.status === 'erro' || n.status === 'desconhecido'
                          ? <span className="text-rose-600 dark:text-rose-400">
                              {n.erro_codigo ? `${n.erro_codigo}: ` : ''}{n.erro_mensagem}
                              {n.status === 'desconhecido' && ' Consulte o desfecho; não emita novamente.'}
                            </span>
                          : '—'}
                      </Td>
                      <Td className="text-slate-500">{dataBR(n.data_ocorrencia)}</Td>
                      <Td>
                        <div className="flex items-center gap-1.5">
                          {precisaConsultarNfse(n) && (
                            <Button variant="secondary" disabled={consultandoNota !== null}
                                    onClick={() => consultarDesfecho(n.billing_id)}>
                              {consultandoNota === n.billing_id ? 'Consultando…' : 'Consultar desfecho'}
                            </Button>
                          )}
                          {n.status === 'emitida' && (
                            <>
                              <AcaoIcone title="DANFSE oficial (PDF do governo)" onClick={() => baixarArquivo(n.billing_id, 'danfse')}>
                                <FileDown className="h-3.5 w-3.5" />
                              </AcaoIcone>
                              {n.tem_xml && (
                                <>
                                  <AcaoIcone title="Nota em PDF (gerada do XML)"
                                             onClick={() => baixarArquivo(n.billing_id, 'danfse-local')}>
                                    <Printer className="h-3.5 w-3.5" />
                                  </AcaoIcone>
                                  <AcaoIcone title="XML da NFS-e" onClick={() => baixarArquivo(n.billing_id, 'xml')}>
                                    <FileCode2 className="h-3.5 w-3.5" />
                                  </AcaoIcone>
                                </>
                              )}
                              {n.link_visualizacao && (
                                <AcaoIcone title="Consulta pública" href={n.link_visualizacao} tone="slate">
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </AcaoIcone>
                              )}
                              <AcaoIcone title="Enviar NFS-e por e-mail" disabled={enviandoNota !== null}
                                         onClick={() => enviarNotaEmail(n.billing_id)}>
                                <Mail className="h-3.5 w-3.5" />
                              </AcaoIcone>
                            </>
                          )}
                          {n.lote_id && (
                            <AcaoIcone title={`Ver lote #${n.lote_id}`} tone="slate"
                                       onClick={() => abrirLote(n.lote_id as number)}>
                              <Layers className="h-3.5 w-3.5" />
                            </AcaoIcone>
                          )}
                        </div>
                      </Td>
                    </Tr>
                  ))}
                </TableBody>
              </Table>
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <p className="text-xs text-slate-500">
                  Mostrando de {notas.offset + 1} até {Math.min(notas.offset + notas.limit, notas.total)} de{' '}
                  {notas.total} registros
                </p>
                <Pagination
                  page={paginaNotas}
                  totalPages={Math.max(1, Math.ceil(notas.total / porPagina))}
                  total={notas.total}
                  start={notas.offset + 1}
                  end={Math.min(notas.offset + notas.limit, notas.total)}
                  onPage={setPaginaNotas}
                  className="border-0 pt-0"
                />
              </div>
            </>
          )}
        </Card>
      )}

      {/* ── LOTES ── */}
      {aba === 'lotes' && (
        <Card className="p-0">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">Listagem de lotes</h2>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={carregarLotes}><RefreshCw className="h-4 w-4" /> Atualizar</Button>
              <Button onClick={() => setAba('gerar')}><Plus className="h-4 w-4" /> Gerar</Button>
            </div>
          </div>
          {error ? (
            <div className="p-6">
              <EmptyState icon={AlertTriangle} tone="warning" title="Não foi possível carregar os lotes" description="Veja o erro acima e tente novamente." />
            </div>
          ) : lotes.length === 0 ? (
            <div className="p-6">
              <EmptyState icon={Layers} title="Nenhum lote emitido"
                          description="Os lotes de NFS-e emitidos aparecerão aqui." />
            </div>
          ) : (
            <Table>
              <TableHead>
                <Th>Id Lote</Th><Th>Fechamento</Th><Th>Situação</Th>
                <Th className="text-center">Qtd. de notas</Th><Th className="text-center">Autorizadas</Th>
                <Th className="text-center">Negadas</Th><Th>Data de ocorrência</Th><Th>Ações</Th>
              </TableHead>
              <TableBody>
                {lotes.map((l) => (
                  <Tr key={l.id}>
                    <Td className="font-semibold tabular-nums">{l.id}</Td>
                    <Td>{l.period_label}</Td>
                    <Td>{statusBadge(l.status)}</Td>
                    <Td className="text-center tabular-nums">{l.total_notas}</Td>
                    <Td className="text-center tabular-nums text-emerald-600 dark:text-emerald-400">{l.total_autorizadas}</Td>
                    <Td className="text-center tabular-nums text-rose-600 dark:text-rose-400">{l.total_erro}</Td>
                    <Td className="text-slate-500">{dataBR(l.criado_em)}</Td>
                    <Td><Button variant="ghost" onClick={() => abrirLote(l.id)}>Visualizar</Button></Td>
                  </Tr>
                ))}
              </TableBody>
            </Table>
          )}
        </Card>
      )}

      {/* ── GERAR LOTE ── */}
      {aba === 'gerar' && (
        <>
          {/* Observações */}
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-5 py-4 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
            <p className="font-semibold">Observações</p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>O campo <strong>Emitir Nota Fiscal</strong> precisa estar marcado no cadastro do cliente.</li>
              <li>O <strong>endereço do tomador</strong> deve estar completo (logradouro, bairro, CEP e UF).</li>
              <li>A <strong>tributação</strong> selecionada deve corresponder ao serviço prestado.</li>
              <li>Cobranças que já têm nota autorizada não aparecem na listagem.</li>
            </ul>
          </div>

          {/* Emitente */}
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">Emitente</h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              MASTERSAT COMERCIO E SERVICO DE RASTREADORES LTDA
              <span className="ml-2 text-xs text-slate-500">CNPJ 14.228.344/0001-67</span>
            </p>
          </Card>

          {/* Identificação dos serviços */}
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">Identificação dos serviços</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Campo label="Fechamento (mês do serviço) *">
                <input type="month" value={month} disabled={emitindo} onChange={(e) => { setMonth(e.target.value); setLoteFechamentoId(''); }} className={inputCls} />
                <span className="mt-1 block text-xs text-slate-500">
                  Seleciona os boletos do fechamento. A competência da nota é sempre a data da emissão.
                </span>
              </Campo>
              <Campo label="Número do lote do fechamento">
                <select aria-label="Número do lote do fechamento" value={loteFechamentoId} disabled={!month || emitindo || carregandoFechamentos}
                        onChange={e => setLoteFechamentoId(e.target.value)} className={inputCls}>
                  <option value="">{carregandoFechamentos ? 'Carregando lotes…' : 'Todos os lotes do mês'}</option>
                  {lotesFechamento.filter(lote => lote.mes_servico === month).map(lote => (
                    <option key={lote.id} value={lote.id}>Lote #{lote.id} · {dataBR(lote.criado_em)} · {lote.total_titulos} títulos</option>
                  ))}
                </select>
                <span className="mt-1 block text-xs text-slate-500">Limita a listagem às cobranças criadas na execução escolhida.</span>
              </Campo>
              <Campo label="Serviço do município *">
                <select value={codigoServico} onChange={(e) => setCodigoServico(e.target.value)} className={inputCls}>
                  {CODIGOS_SERVICO.map((c) => <option key={c.codigo} value={c.codigo}>{c.rotulo}</option>)}
                </select>
              </Campo>
              <Campo label="Discriminação / observação" className="sm:col-span-2 lg:col-span-3">
                <textarea aria-label="Discriminação / observação" value={discriminacao}
                          onChange={(e) => { setDiscriminacao(e.target.value); setDiscriminacaoEditada(true); }} rows={2}
                          placeholder="Descrição do serviço no corpo da nota"
                          className={inputCls} />
                <span className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-slate-500">
                  {modeloDiscriminacao !== null
                    ? <>Texto salvo em Configurações; o mês do texto é o anterior ao fechamento ({mesReferenteNfse(month)}).</>
                    : <>Sem texto salvo, a nota usa o título da cobrança.</>}
                  {modeloDiscriminacao !== null && discriminacaoEditada && (
                    <button type="button" onClick={() => setDiscriminacaoEditada(false)}
                            className="font-semibold text-brand-700 hover:underline dark:text-brand-300">
                      Usar o texto salvo
                    </button>
                  )}
                </span>
              </Campo>
            </div>
          </Card>

          {/* Filtros */}
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">Filtros</h2>
              <Button variant="secondary" onClick={() => setMostrarFiltros((v) => !v)}>
                <SlidersHorizontal className="h-4 w-4" /> {mostrarFiltros ? 'Ocultar filtros' : 'Exibir filtros'}
              </Button>
            </div>
            {mostrarFiltros && (
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Campo label="Nome / Razão social">
                  <input value={filtroNome} onChange={(e) => setFiltroNome(e.target.value)}
                         placeholder="Filtrar por nome ou CPF/CNPJ" className={inputCls} />
                </Campo>
                <Campo label="Tipo de pessoa">
                  <select value={filtroTipo} onChange={(e) => setFiltroTipo(e.target.value)} className={inputCls}>
                    <option value="">Todos</option>
                    <option value="pf">Pessoa física</option>
                    <option value="pj">Pessoa jurídica</option>
                  </select>
                </Campo>
              </div>
            )}
            <div className="mt-4">
              <Button onClick={buscarBoletos} disabled={buscando || emitindo || carregandoFechamentos || !month}>
                {buscando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                Buscar boletos
              </Button>
            </div>
          </Card>

          {/* Listagem de boletos */}
          {elegiveis && elegiveis.sem_configuracao.length > 0 && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
              <strong>{elegiveis.sem_configuracao.length} cliente(s) sem definição de emissão de nota fiscal.</strong>{' '}
              Confirme “Emitir Nota Fiscal = Sim” no cadastro para incluí-los neste lote. Nenhuma nota será emitida para eles automaticamente.
              <div className="mt-2">{elegiveis.sem_configuracao.map((item) => item.nome).join(', ')}</div>
            </div>
          )}
          {elegiveis && (
            elegiveis.itens.length === 0 ? (
              <Card className="p-6">
                <EmptyState
                  icon={ListChecks}
                  title="Nenhum registro encontrado"
                  description={
                    elegiveis.ja_emitidas > 0
                      ? `Lote já processado — ${elegiveis.ja_emitidas} nota(s) já emitida(s) neste fechamento.`
                      : 'Nenhuma cobrança com "Emitir NF = Sim" pendente neste fechamento.'
                  }
                />
              </Card>
            ) : (
              <Card className="p-0">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3 dark:border-slate-800">
                  <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Listagem de boletos — {elegiveis.period_label}{elegiveis.closure_batch_id ? ` · Fechamento #${elegiveis.closure_batch_id}` : ''}
                  </h2>
                  <div className="flex items-center gap-4 text-sm">
                    <span className="text-slate-500">
                      <strong className="text-slate-900 dark:text-white">{selecionados.size}</strong> de{' '}
                      {elegiveis.itens.length} selecionada(s)
                    </span>
                    <span className="font-semibold tabular-nums text-slate-900 dark:text-white">
                      {brl(totalSelecionado)}
                    </span>
                    <Button onClick={emitir} disabled={emitindo || selecionados.size === 0}>
                      {emitindo ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
                      Emitir
                    </Button>
                  </div>
                </div>
                <Table>
                  <TableHead>
                    <Th className="w-10">
                      <input type="checkbox" aria-label="Selecionar todos"
                             checked={selecionados.size === elegiveis.itens.length && elegiveis.itens.length > 0}
                             onChange={toggleTodos} />
                    </Th>
                    <Th>Nosso número</Th><Th>Nome</Th><Th>CPF/CNPJ</Th><Th>Cidade</Th>
                    <Th className="text-right">Valor</Th>
                  </TableHead>
                  <TableBody>
                    {elegiveis.itens.map((i) => (
                      <Tr key={i.billing_id} selected={selecionados.has(i.billing_id)}>
                        <Td>
                          <input type="checkbox" aria-label={`Selecionar ${i.tomador}`}
                                 checked={selecionados.has(i.billing_id)} onChange={() => toggle(i.billing_id)} />
                        </Td>
                        <Td className="tabular-nums text-slate-500">{i.nosso_numero ?? '—'}</Td>
                        <Td className="font-medium">
                          {i.tomador}
                          {i.reprocessamento && <Badge variant="warning" className="ml-2">Reprocessar</Badge>}
                        </Td>
                        <Td className="text-slate-500">{i.cpf_cnpj ?? '—'}</Td>
                        <Td className="text-slate-500">{i.cidade ?? '—'}</Td>
                        <Td className="text-right tabular-nums">{brl(i.valor)}</Td>
                      </Tr>
                    ))}
                  </TableBody>
                </Table>
              </Card>
            )
          )}
        </>
      )}
      {/* ── CERTIFICADO DIGITAL ── */}
      {aba === 'certificado' && (
        <>
          {/* Situação atual */}
          {certificado ? (
            <Card className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Certificado em uso
                  </h2>
                  <p className="mt-2 font-medium text-slate-900 dark:text-white">{certificado.titular}</p>
                  <p className="text-xs text-slate-500">
                    {certificado.emissor ?? 'Emissor não identificado'}
                    {certificado.nome_arquivo ? ` · ${certificado.nome_arquivo}` : ''}
                  </p>
                </div>
                {sevCert === 'vencido' ? (
                  <Badge variant="danger">Vencido</Badge>
                ) : sevCert === 'alerta' ? (
                  <Badge variant="warning">Vence em {certificado.dias_para_vencer} dias</Badge>
                ) : (
                  <Badge variant="success">Ativo</Badge>
                )}
              </div>
              <div className="mt-4 grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 text-sm dark:border-slate-800 sm:grid-cols-4">
                <div>
                  <p className="text-xs text-slate-500">CNPJ</p>
                  <p className="tabular-nums text-slate-700 dark:text-slate-200">{certificado.cnpj ?? '—'}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Válido de</p>
                  <p className="text-slate-700 dark:text-slate-200">{dataBR(certificado.valido_de)}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Vencimento</p>
                  <p className="text-slate-700 dark:text-slate-200">{dataBR(certificado.valido_ate)}</p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Tempo para expirar</p>
                  <p className={`font-semibold ${
                    sevCert === 'vencido' ? 'text-rose-600 dark:text-rose-400'
                    : sevCert === 'alerta' ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                  }`}>
                    {tempoParaExpirar(certificado.dias_para_vencer)}
                  </p>
                </div>
              </div>
            </Card>
          ) : (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <p className="font-semibold">Nenhum certificado cadastrado</p>
              <p className="mt-1">
                Sem o certificado A1 não é possível emitir NFS-e — ele assina a nota e autentica a
                conexão com a Sefin Nacional. Se o sistema estiver usando o certificado do arquivo
                de configuração, cadastre-o aqui para poder trocá-lo sem acesso ao servidor.
              </p>
            </div>
          )}

          {/* Upload */}
          <Card className="p-5">
            <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-200">
              {certificado ? 'Substituir certificado' : 'Cadastrar certificado'}
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Campo label="Certificado digital (.pfx / .p12) *">
                <input
                  type="file" accept=".pfx,.p12"
                  onChange={(e) => setArquivoCert(e.target.files?.[0] ?? null)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-medium dark:border-slate-700 dark:bg-slate-900 dark:file:bg-slate-800 dark:file:text-slate-200"
                />
              </Campo>
              <Campo label="Senha do certificado *">
                <input type="password" value={senhaCert} autoComplete="new-password"
                       onChange={(e) => setSenhaCert(e.target.value)}
                       placeholder="Senha definida no download do certificado"
                       className={inputCls} />
              </Campo>
              <Campo label="Descrição do certificado">
                <input readOnly value={certificado?.titular ?? ''}
                       placeholder="Preenchido a partir do arquivo enviado"
                       className={`${inputCls} bg-slate-50 text-slate-500 dark:bg-slate-800`} />
              </Campo>
              <div className="grid grid-cols-2 gap-3">
                <Campo label="Data de vencimento">
                  <input readOnly value={certificado ? dataBR(certificado.valido_ate) : ''}
                         placeholder="Do arquivo"
                         className={`${inputCls} bg-slate-50 text-slate-500 dark:bg-slate-800`} />
                </Campo>
                <Campo label="Tempo para expirar">
                  <input readOnly value={certificado ? tempoParaExpirar(certificado.dias_para_vencer) : ''}
                         placeholder="Do arquivo"
                         className={`${inputCls} bg-slate-50 font-semibold dark:bg-slate-800 ${
                           sevCert === 'vencido' ? 'text-rose-600 dark:text-rose-400'
                           : sevCert === 'alerta' ? 'text-amber-600 dark:text-amber-400'
                           : 'text-slate-500'
                         }`} />
                </Campo>
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-500">
              Titular, CNPJ e validade são lidos do próprio arquivo — não precisam ser digitados.
              O arquivo e a senha ficam criptografados no banco.
            </p>
            <div className="mt-4 flex justify-end">
              <Button onClick={salvarCertificado} disabled={salvandoCert || !arquivoCert || !senhaCert}>
                {salvandoCert ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                Gravar
              </Button>
            </div>
          </Card>
        </>
      )}
    </PageShell>
  );
}

function parseErr(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message);
  return 'Erro ao processar a solicitação.';
}
