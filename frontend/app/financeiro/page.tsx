'use client';

import { FormEvent, Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { TrendingUp, AlertTriangle, FileText, CheckCircle2, Clock, MoreHorizontal, ChevronDown, ChevronRight, Lock, PenSquare, ListChecks, Banknote, Layers, Mail, PieChart, Barcode, Wallet, Coins, FilePlus, Tags, BookText, Eye } from 'lucide-react';

import { PageShell } from '@/components/page-shell';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { BillingBatchModal } from '@/components/billing-batch-modal';
import { billingBatchSummary, canSelectBilling, toggleVisibleBillings, type BillingBatchAction, type BillingBatchResult } from '@/lib/billing-batch';
import { BoletoReleaseAction } from './_components/boleto-release-action';
import { StatCard } from '@/components/ui/stat-card';
import { SectionHeader } from '@/components/ui/section-header';
import { BarChart } from '@/components/ui/bar-chart';
import { Badge, statusVariant, statusLabel } from '@/components/ui/badge';
import { Table, TableHead, Th, TableBody, Tr, Td } from '@/components/ui/table';
import { EmptyState, TableSkeleton } from '@/components/ui/empty-state';
import { usePagination, Pagination } from '@/components/ui/pagination';
import { ErrorBanner } from '@/components/ui/error-banner';
import { ClientAutocomplete } from '@/components/ui/client-autocomplete';
import { CarneTrackingModal, useCarneTracking } from '@/components/carne-tracking-modal';
import { CarneCanalChoice, type CarneCanal } from '@/components/carne-canal-choice';
import { API_URL, apiFetch, apiFetchList, apiFetchResponse } from '@/lib/api';
import { loadChargeLinks, type ChargeLinks } from '@/lib/financeiro-charge-links';
import { entregarArquivo, nomeArquivoCliente } from '@/lib/arquivo';
import { estadoAposFalhaNaEmissao, podeEmitirNfse, precisaConsultarNfse } from '@/lib/nfse';
import { enviarBoletoEmail, enviarBoletoWhats } from '@/lib/boleto-mensagem';
import { cobrancaCompativelComBanco, chaveCarne, nomeBancoBoleto, type BancoBoleto } from '@/lib/banco-boleto';
import { processarBoletosSelecionados, separarBoletosPorRegistro, type AcaoLoteBoleto } from '@/lib/boleto-lote';
import { cancelarComConfirmacoes, corpoCancelamento } from '@/lib/cancelamento-cobranca';
import { excluirComConfirmacoes, mensagemConfirmacaoExclusao, motivoBloqueioExclusao } from '@/lib/exclusao-cobranca';
import { parcelarLiberandoCanceladas } from '@/lib/parcelar-carne';
import { CorrigirVencimentoAction } from './_components/corrigir-vencimento-action';
import { ClientPixAutomatico } from '../clientes/_components/client-pix-automatico';
import { PixAutomaticoPainel } from './_components/pix-automatico-painel';
import { camposDiferenca, diferencaRecebimento, pendenciaDoFormulario, ROTULO_TRATAMENTO, type TratamentoDiferenca } from '@/lib/recebimento';
import { descreverTitulo, ehSicredi, ehPixAutomatico, podeConsultarDesfecho, ROTULO_PENDENCIA, type TituloBancario } from '@/lib/titulo-bancario';
import { useAuthGuard } from '@/lib/use-auth-guard';
import { ROUTE_ROLES } from '@/lib/route-roles';
import { useDebouncedValue, useEffectSkipFirst } from '@/lib/use-debounced-value';
import { formatCurrency, formatDate } from '@/lib/format';
import { useAssistantContextActions } from '@/lib/assistant-context';
import type { BillingStatus, ClientOption, VehicleOption, TrackerOption } from '@/lib/domain-types';

/* ── Types ──────────────────────────────────────────────────────────── */
const TAB_ORDER = ['menu', 'overview', 'management', 'payables'] as const;
type FinanceiroTab = (typeof TAB_ORDER)[number];

type BillingInterval = 1 | 3 | 6 | 12;

type Payable = { id: number; description: string; supplier?: string | null; category?: string | null; amount: number; due_date: string; status: string; payment_date?: string | null; payment_method?: string | null; notes?: string | null; overdue_days: number };
type Plan = { id: number; name: string; price: number; description?: string | null; active: boolean; billing_interval_months: BillingInterval; default_installation_fee?: number | null; default_uninstall_fee?: number | null; default_billing_day?: number | null; default_duration_months?: number | null; active_contracts: number };
type ServiceProduct = { id: number; name: string; category: string; default_price: number; description?: string | null; active: boolean; allow_installments: boolean; remove_after_payment: boolean; auto_add_on_uninstall: boolean };
type Contract = { id: number; client_id: number; plan_id: number; vehicle_id?: number | null; tracker_id?: number | null; start_date: string; end_date?: string | null; status: string; billing_day?: number | null; payment_method?: string | null; notes?: string | null; installation_fee?: number | null; uninstall_fee?: number | null; signed?: boolean | null; signed_at?: string | null; client_name?: string | null; plan_name?: string | null; vehicle_plate?: string | null; tracker_identifier?: string | null; monthly_value?: number | null; open_billings: number; next_due_date?: string | null };
// Dados do boleto como o SGR devolvia. A cobrança migrada não tem boleto
// bancário para baixar: o SGR deixa de servir o documento depois de baixado,
// então estes campos são o registro que sobra dele.
/** Linha digitável/PIX só aparecem em boleto aberto, e servem para copiar. */
function CopiavelSgr({ rotulo, valor }: { rotulo: string; valor: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-700 dark:bg-slate-900">
      <p className="text-2xs font-semibold uppercase tracking-widest text-slate-500">{rotulo}</p>
      <div className="mt-1 flex items-start justify-between gap-2">
        <code className="break-all text-xs text-slate-800 dark:text-slate-200">{valor}</code>
        <button
          type="button"
          onClick={() => { navigator.clipboard.writeText(valor).then(() => { setCopiado(true); setTimeout(() => setCopiado(false), 2000); }).catch(() => {}); }}
          className="shrink-0 text-xs font-semibold text-brand-700 hover:underline dark:text-brand-400"
        >
          {copiado ? 'Copiado' : 'Copiar'}
        </button>
      </div>
    </div>
  );
}

type SgrPayload = {
  cod_boleto?: string | null; nosso_numero?: string | null; tipo_boleto?: string | null;
  parcela?: string | null; mes_referente?: string | null; valor?: string | null;
  valor_pagamento?: string | null; forma_pagamento?: string | null;
  data_emissao?: string | null; data_vencimento?: string | null;
  data_vencimento_original?: string | null; data_pagamento?: string | null;
  data_credito_banco?: string | null; formato_geracao_boleto?: string | null;
  numero_nf?: string | null; matriz_filial?: string | null; interveniente?: string | null;
  situacao?: string | null; codigo_banco?: string | null;
  linha_digitavel?: string | null; cod_barras?: string | null; pix_copia_cola?: string | null;
  placas?: string[] | null;
  discriminacao?: { valor?: string; produto?: string; placa?: string; mes_referente?: string }[] | null;
};

type Billing = { id: number; contract_id?: number | null; client_id: number; payer_client_id?: number | null; item_id?: number | null; vehicle_id?: number | null; tracker_id?: number | null; title?: string | null; billing_type: string; installment_number?: number | null; installment_total?: number | null; amount: number; due_date: string; status: BillingStatus; payment_date?: string | null; payment_method?: string | null; notes?: string | null; paid_amount?: number | null; receipt_number?: string | null; period_label?: string | null; competencia?: string | null; competencia_liberada?: boolean; somente_sistema?: boolean; substituted_by_id?: number | null; client_name?: string | null; payer_name?: string | null; vehicle_plate?: string | null; tracker_identifier?: string | null; plan_name?: string | null; contract_status?: string | null; overdue_days: number; boleto_ailos?: boolean; nfse_status?: string | null; sgr_payload?: SgrPayload | null; titulo_bancario?: TituloBancario | null; relacoes_removidas?: string[] };
type Summary = { active_plans: number; active_contracts: number; pending_billings: number; overdue_billings: number; pending_amount: number; overdue_amount: number; paid_this_month: number };
// Bases (PROD-01): total_billed/total_outstanding/total_received_by_due pelo
// VENCIMENTO; total_received é CAIXA (data do pagamento). Canceladas fora.
type RevenueItem = { label: string; total_received: number; total_billed: number; total_outstanding: number; total_received_by_due?: number };
type PendenciaBancaria = { billing_id: number; nosso_numero?: string | null; estado: TituloBancario['estado']; baixa_status?: string | null; pendencia?: string | null; billing_status: string; billing_removida: boolean; valor: number; vencimento: string; cliente?: string | null; ultima_consulta_erro?: string | null };
type Conciliacao = { carteira_monitorada: number; nunca_consultados: number; atraso_max_horas: number; janela_estimada_horas: number; desfecho_desconhecido: number; baixa_pendente: number; alerta_atraso: boolean };
type CanaisBancarios = Record<'ailos_api' | 'sicredi_api' | 'cnab240' | 'cnab400', { habilitado: boolean; motivo: string | null }>;
type DelinquentItem = { client_id: number; client_name: string; total_open: number; overdue_count: number };
type Nfse = { billing_id: number; status: string; numero_nfse?: string | null; serie_nfse?: string | null; codigo_verificacao?: string | null; chave_acesso?: string | null; link_visualizacao?: string | null; protocolo?: string | null; situacao?: string | null; erro_codigo?: string | null; erro_mensagem?: string | null; erro_tipo?: string | null };

type PlanFormState = { name: string; price: string; description: string; active: boolean; billing_interval_months: string; default_installation_fee: string; default_uninstall_fee: string; default_billing_day: string; default_duration_months: string };
type ServiceProductFormState = { name: string; category: string; default_price: string; description: string; active: boolean; allow_installments: boolean; remove_after_payment: boolean; auto_add_on_uninstall: boolean };
type ContractFormState = { client_id: string; vehicle_id: string; tracker_id: string; plan_id: string; start_date: string; end_date: string; billing_day: string; payment_method: string; notes: string; installation_fee: string; uninstall_fee: string; signed: boolean; signed_at: string };
type ChargeItemFormState = { client_id: string; contract_id: string; vehicle_id: string; tracker_id: string; service_product_id: string; title: string; description: string; quantity: string; unit_price: string; installment_count: string; start_date: string; remove_after_payment: boolean };
type ReceiveFormState = { paid_amount: string; payment_date: string; payment_method: string; notes: string; tratamento: TratamentoDiferenca | ''; justificativa: string; saldo_vencimento: string };
type AdjustFormState = { amount: string; due_date: string; justification: string };

/* ── Constants ──────────────────────────────────────────────────────── */
const fieldClass = 'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-500 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 disabled:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:placeholder:text-slate-400 dark:focus:border-brand-400';
const areaClass = `${fieldClass} min-h-[88px] resize-y`;
const initialPlanForm: PlanFormState = { name: '', price: '', description: '', active: true, billing_interval_months: '1', default_installation_fee: '', default_uninstall_fee: '', default_billing_day: '', default_duration_months: '' };
const initialProductForm: ServiceProductFormState = { name: '', category: 'servico', default_price: '', description: '', active: true, allow_installments: true, remove_after_payment: false, auto_add_on_uninstall: false };
const initialContractForm: ContractFormState = { client_id: '', vehicle_id: '', tracker_id: '', plan_id: '', start_date: new Date().toISOString().slice(0, 10), end_date: '', billing_day: '', payment_method: 'boleto', notes: '', installation_fee: '', uninstall_fee: '', signed: false, signed_at: '' };
const initialChargeItemForm: ChargeItemFormState = { client_id: '', contract_id: '', vehicle_id: '', tracker_id: '', service_product_id: '', title: '', description: '', quantity: '1', unit_price: '', installment_count: '1', start_date: new Date().toISOString().slice(0, 10), remove_after_payment: false };
const initialReceiveForm: ReceiveFormState = { paid_amount: '', payment_date: new Date().toISOString().slice(0, 10), payment_method: 'pix', notes: '', tratamento: '', justificativa: '', saldo_vencimento: '' };
const initialAdjustForm: AdjustFormState = { amount: '', due_date: '', justification: '' };

/* ── Helpers ────────────────────────────────────────────────────────── */
function parseError(error: unknown) { return error instanceof Error ? error.message : 'Ocorreu um erro inesperado.'; }
// Tipos que ocupam o mês do contrato (backend: RECURRING_BILLING_TYPES).
const TIPOS_MENSALIDADE = ['recorrente', 'prorata', 'primeira_mensalidade', 'carne'];
function intervalLabel(months: number) { return ({ 1: 'Mensal', 3: 'Trimestral', 6: 'Semestral', 12: 'Anual' } as Record<number, string>)[months] || `${months} meses`; }

/** Data (YYYY-MM-DD) somada de N meses — para a vigência do contrato a partir do início. */
function addMonthsISO(startISO: string, months: number): string {
  if (!startISO) return '';
  const d = new Date(startISO + 'T12:00:00');
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

async function downloadProtectedFile(path: string, token: string, filename: string): Promise<void> {
  const url = `${API_URL.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
  let response: Response;
  try {
    response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  } catch {
    throw new Error('Não foi possível conectar ao servidor. Verifique se o backend está em execução.');
  }
  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try { const data = await response.json(); detail = data?.detail || detail; } catch { try { detail = await response.text() || detail; } catch { /* noop */ } }
    throw new Error(detail);
  }
  const blob = await response.blob();
  const objectUrl = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.URL.revokeObjectURL(objectUrl);
}

/* ── RowMenu: three-dot dropdown for table actions ───────────────────
   Replaces inline red "Excluir" buttons — destructive action is hidden
   behind an explicit extra click, reducing accidental deletions.
─────────────────────────────────────────────────────────────────────── */
function RowMenu({
  onEdit,
  onDelete,
  onPdf,
  disabled,
}: {
  onEdit: () => void;
  onDelete: () => void;
  onPdf?: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-label="Opções"
        disabled={disabled}
        onClick={() => setOpen(v => !v)}
        className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-1 min-w-[120px] overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">
          <button
            type="button"
            onClick={() => { setOpen(false); onEdit(); }}
            className="flex w-full items-center px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Editar
          </button>
          {onPdf && (
            <button
              type="button"
              onClick={() => { setOpen(false); onPdf(); }}
              className="flex w-full items-center px-4 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Contrato (PDF)
            </button>
          )}
          <button
            type="button"
            onClick={() => { setOpen(false); onDelete(); }}
            className="flex w-full items-center px-4 py-2 text-left text-sm text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/30"
          >
            Excluir
          </button>
        </div>
      )}
    </div>
  );
}

/* ── GroupedContractsTable ──────────────────────────────────────────── */
function GroupedContractsTable({
  contracts,
  delinquents,
  canEdit,
  statusFilter,
  onEdit,
  onDelete,
  onPdf,
}: {
  contracts: Contract[];
  delinquents: DelinquentItem[];
  canEdit: boolean;
  statusFilter: string;
  onEdit: (c: Contract) => void;
  onDelete: (c: Contract) => void;
  onPdf: (c: Contract) => void;
}) {
  const delinquentIds = useMemo(() => new Set(delinquents.map(d => d.client_id)), [delinquents]);

  const groups = useMemo(() => {
    const map = new Map<number, { clientId: number; clientName: string; items: Contract[] }>();
    for (const c of contracts) {
      if (!map.has(c.client_id)) map.set(c.client_id, { clientId: c.client_id, clientName: c.client_name ?? '—', items: [] });
      map.get(c.client_id)!.items.push(c);
    }
    return Array.from(map.values()).sort((a, b) => a.clientName.localeCompare(b.clientName, 'pt-BR'));
  }, [contracts]);

  // Delinquent clients start expanded
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set(delinquents.map(d => d.client_id)));

  useEffect(() => {
    setExpanded(prev => {
      const next = new Set(prev);
      delinquents.forEach(d => next.add(d.client_id));
      return next;
    });
  }, [delinquents]);

  function toggle(id: number) {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  const visible = useMemo(() => {
    if (!statusFilter) return groups;
    return groups
      .map(g => ({ ...g, items: g.items.filter(c => c.status === statusFilter) }))
      .filter(g => g.items.length > 0);
  }, [groups, statusFilter]);

  if (visible.length === 0) {
    return <EmptyState title="Nenhum contrato" description="Nenhum contrato encontrado com os filtros selecionados." />;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 dark:border-slate-800">
            <th className="py-2.5 pl-4 pr-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">Cliente / Vínculo</th>
            <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">Plano</th>
            <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">Próx. venc.</th>
            <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">Status</th>
            <th className="w-12 py-2.5 pr-4" />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {visible.map(group => {
            const isDelinquent = delinquentIds.has(group.clientId);
            const isExpanded = expanded.has(group.clientId);
            return (
              <Fragment key={group.clientId}>
                {/* Group header row */}
                <tr
                  className={[
                    'cursor-pointer transition-colors',
                    isDelinquent
                      ? 'bg-rose-50/60 hover:bg-rose-50 dark:bg-rose-950/20 dark:hover:bg-rose-950/30'
                      : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-900/40 dark:hover:bg-slate-800/60',
                  ].join(' ')}
                  onClick={() => toggle(group.clientId)}
                >
                  <td className="py-3 pl-4 pr-3" colSpan={5}>
                    <div className="flex items-center gap-2">
                      {isExpanded
                        ? <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />
                        : <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" />}
                      <span className="max-w-[320px] truncate font-semibold text-slate-800 dark:text-slate-100">{group.clientName}</span>
                      <span className="shrink-0 text-xs text-slate-500">
                        ({group.items.length} contrato{group.items.length !== 1 ? 's' : ''})
                      </span>
                      {isDelinquent && (
                        <Badge variant="danger" className="ml-1 text-3xs">inadimplente</Badge>
                      )}
                    </div>
                  </td>
                </tr>

                {/* Contract sub-rows */}
                {isExpanded && group.items.map(c => (
                  <tr
                    key={c.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-900/40"
                  >
                    <td className="py-2.5 pl-10 pr-3">
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {c.vehicle_plate || c.tracker_identifier || 'Contrato geral'}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-sm text-slate-700 dark:text-slate-300">{c.plan_name ?? '—'}</td>
                    <td className="px-3 py-2.5 text-xs text-slate-500">{formatDate(c.next_due_date)}</td>
                    <td className="px-3 py-2.5">
                      <Badge variant={statusVariant(c.status)}>{statusLabel(c.status)}</Badge>
                    </td>
                    <td className="py-2.5 pr-4">
                      {canEdit && (
                        <div className="flex justify-end">
                          <RowMenu onEdit={() => onEdit(c)} onDelete={() => onDelete(c)} onPdf={() => onPdf(c)} />
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ── BillingTableSection ────────────────────────────────────────────── */
function aplicarMesVencimento(query: URLSearchParams, mes: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return;
  const [ano, numeroMes] = mes.split('-').map(Number);
  const ultimoDia = new Date(Date.UTC(ano, numeroMes, 0)).getUTCDate();
  query.set('due_from', `${mes}-01`);
  query.set('due_to', `${mes}-${String(ultimoDia).padStart(2, '0')}`);
}

function aplicarMesFechamento(query: URLSearchParams, mes: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return;
  query.set('closure_month', mes);
}

function BillingTableSection({
  billings,
  loading,
  error,
  billingView,
  billingSearch,
  billingStatusFilter,
  billingDueMonth,
  billingClosingMonth,
  billingClosureBatchId,
  billingBoletoFilter,
  billingNfseFilter,
  onViewToggle,
  onSearchChange,
  onStatusFilterChange,
  onDueMonthChange,
  onClosingMonthChange,
  onClosureBatchIdChange,
  onBoletoFilterChange,
  onNfseFilterChange,
  onRefresh,
  onSelect,
  selectedId,
  onNewBilling,
  batchIds,
  onBatchIdsChange,
  onBatchReceive,
  onBatchCancel,
  onBatchDelete,
  onBatchMaint,
  onBatchEmit,
  batchBusy,
  batchProgress,
  batchActions,
  rowActionLabel,
}: {
  billings: Billing[];
  loading: boolean;
  error?: string;
  billingView: 'alert' | 'all';
  billingSearch: string;
  billingStatusFilter: string;
  billingDueMonth: string;
  billingClosingMonth: string;
  billingClosureBatchId: string;
  billingBoletoFilter: string;
  billingNfseFilter: string;
  onViewToggle: () => void;
  onSearchChange: (v: string) => void;
  onStatusFilterChange: (v: string) => void;
  onDueMonthChange: (v: string) => void;
  onClosingMonthChange: (v: string) => void;
  onClosureBatchIdChange: (v: string) => void;
  onBoletoFilterChange: (v: string) => void;
  onNfseFilterChange: (v: string) => void;
  onRefresh: () => void;
  onSelect: (b: Billing) => void;
  selectedId?: number;
  onNewBilling?: () => void;
  batchIds?: number[];
  onBatchIdsChange?: (ids: number[]) => void;
  onBatchReceive?: () => void;
  onBatchCancel?: () => void;
  onBatchDelete?: () => void;
  onBatchMaint?: () => void;
  onBatchEmit?: () => void;
  batchBusy?: boolean;
  batchProgress?: string;
  batchActions?: Array<'receive' | 'cancel' | 'delete' | 'maint' | 'emit'>;
  rowActionLabel?: string;
}) {
  const router = useRouter();
  const acoesLote = batchActions ?? ['receive', 'cancel', 'delete', 'maint', 'emit'];
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const in7 = new Date(today); in7.setDate(in7.getDate() + 7);

  const list = billingView === 'alert'
    ? billings
        .filter(b => b.status === 'vencida' || (b.status === 'pendente' && new Date(b.due_date) <= in7))
        .sort((a, b) => b.overdue_days - a.overdue_days || new Date(a.due_date).getTime() - new Date(b.due_date).getTime())
    : billings;

  const pg = usePagination(list, 25);
  const batchHasClosed = billings.some((billing) => (batchIds ?? []).includes(billing.id) && !['pendente', 'vencida'].includes(billing.status));

  const fc = 'w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-white';

  return (
    <Card id="billing-section">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionHeader eyebrow="Cobranças" title={billingView === 'alert' ? 'Atenção imediata' : 'Carteira completa'} />
        <div className="flex flex-wrap gap-2">
          {onNewBilling && (
            <>
              <Button onClick={onNewBilling} className="text-xs px-3 py-1.5">
                Nova cobrança avulsa
              </Button>
              <Button variant="secondary" onClick={() => router.push('/notas-fiscais?aba=gerar')} disabled={batchBusy} className="text-xs px-3 py-1.5">
                <FileText aria-hidden="true" className="h-3.5 w-3.5" />
                Emitir NFS-e
              </Button>
            </>
          )}
          <Button variant="secondary" onClick={onViewToggle} className="text-xs px-3 py-1.5">
            {billingView === 'alert' ? `Ver todas (${billings.length})` : 'Ver urgentes'}
          </Button>
          <Button variant="secondary" onClick={onRefresh} disabled={loading} className="text-xs px-3 py-1.5">
            {loading ? 'Atualizando…' : 'Atualizar'}
          </Button>
        </div>
      </div>
      {billingView === 'all' && (
        <div className="mt-3 flex flex-wrap gap-3">
          <input className={fc} style={{ maxWidth: 260 }} placeholder="Buscar por número, cliente ou título" value={billingSearch} onChange={e => onSearchChange(e.target.value)} />
          <select className={fc} style={{ width: 160 }} value={billingStatusFilter} onChange={e => onStatusFilterChange(e.target.value)}>
            <option value="">Todos os status</option>
            <option value="pendente">Pendente</option>
            <option value="paga">Paga</option>
            <option value="vencida">Vencida</option>
            <option value="cancelada">Cancelada</option>
          </select>
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            Vencimento (mês/ano)
            <input type="month" className={fc} style={{ width: 165 }} value={billingDueMonth}
                   onChange={e => onDueMonthChange(e.target.value)} />
          </label>
          {billingDueMonth && <Button variant="secondary" onClick={() => onDueMonthChange('')} className="text-xs px-3 py-1.5">Limpar vencimento</Button>}
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            Fechamento (mês/ano)
            <input type="month" className={fc} style={{ width: 165 }} value={billingClosingMonth}
                   onChange={e => onClosingMonthChange(e.target.value)} />
          </label>
          {billingClosingMonth && <Button variant="secondary" onClick={() => onClosingMonthChange('')} className="text-xs px-3 py-1.5">Limpar fechamento</Button>}
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            Nº do lote
            <input type="number" min="1" step="1" placeholder="Todos" className={fc} style={{ width: 120 }} value={billingClosureBatchId} onChange={e => onClosureBatchIdChange(e.target.value)} />
          </label>
          {billingClosureBatchId && <Button variant="secondary" onClick={() => onClosureBatchIdChange('')} className="text-xs px-3 py-1.5">Limpar lote</Button>}
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            Boleto
            <select className={fc} style={{ width: 155 }} value={billingBoletoFilter} onChange={e => onBoletoFilterChange(e.target.value)}>
              <option value="">Todos</option>
              <option value="true">Emitido</option>
              <option value="false">Não emitido</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            Nota fiscal
            <select className={fc} style={{ width: 155 }} value={billingNfseFilter} onChange={e => onNfseFilterChange(e.target.value)}>
              <option value="">Todas</option>
              <option value="true">Emitida</option>
              <option value="false">Não emitida</option>
            </select>
          </label>
        </div>
      )}
      {/* Barra de ações em lote */}
      {batchIds && batchIds.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-brand-300 bg-brand-50 px-4 py-2.5 text-sm dark:border-brand-700 dark:bg-brand-950/30">
          <span className="font-bold text-brand-800 dark:text-brand-200">{batchIds.length} selecionada(s)</span>
          {onBatchEmit && acoesLote.includes('emit') && <Button disabled={batchBusy || batchHasClosed} onClick={onBatchEmit} className="!py-1.5 text-xs">Emitir boleto</Button>}
          {onBatchReceive && acoesLote.includes('receive') && <Button disabled={batchBusy || batchHasClosed} onClick={onBatchReceive} className="!py-1.5 text-xs">Receber em lote</Button>}
          {onBatchMaint && acoesLote.includes('maint') && <Button disabled={batchBusy || batchHasClosed} variant="secondary" onClick={onBatchMaint} className="!py-1.5 text-xs">Alterar venc./valor</Button>}
          {onBatchCancel && acoesLote.includes('cancel') && <Button disabled={batchBusy} variant="secondary" onClick={onBatchCancel} className="!py-1.5 text-xs">Cancelar em lote</Button>}
          {onBatchDelete && acoesLote.includes('delete') && <Button disabled={batchBusy} variant="danger" onClick={onBatchDelete} className="text-xs">Excluir em lote</Button>}
          {batchBusy && <span role="status" className="text-xs text-brand-800 dark:text-brand-200">{batchProgress}</span>}
          <button type="button" disabled={batchBusy} onClick={() => onBatchIdsChange?.([])} className="ml-auto text-xs text-slate-500 underline hover:text-slate-600 disabled:opacity-50 dark:hover:text-slate-200">
            Limpar seleção
          </button>
        </div>
      )}

      <div className="mt-4">
        {loading ? <TableSkeleton rows={8} cols={5} /> : error ? (
          // "Todas em dia" seria uma mentira tranquilizadora se a carga falhou.
          <EmptyState icon={AlertTriangle} tone="warning" title="Não foi possível carregar as cobranças" description="Veja o erro acima e tente novamente." />
        ) : list.length === 0 ? (
          <EmptyState icon={CheckCircle2} title={billingView === 'alert' ? 'Nenhuma cobrança urgente' : 'Nenhuma cobrança encontrada'} description={billingView === 'alert' ? 'Todas as cobranças estão em dia.' : 'Tente ajustar os filtros.'} />
        ) : (
          <>
            <Table>
              <TableHead>
                {onBatchIdsChange && (
                  <Th className="w-8">
                    <input
                      type="checkbox"
                      disabled={batchBusy}
                      className="h-4 w-4 rounded accent-brand-700"
                      title="Selecionar boletos desta página"
                      aria-label="Selecionar boletos desta página"
                      checked={
                        pg.slice.some(canSelectBilling) &&
                        pg.slice.filter(canSelectBilling).every(b => (batchIds ?? []).includes(b.id))
                      }
                      ref={(node) => { if (node) node.indeterminate = pg.slice.filter(canSelectBilling).some(b => (batchIds ?? []).includes(b.id))
                        && !pg.slice.filter(canSelectBilling).every(b => (batchIds ?? []).includes(b.id)); }}
                      onChange={e => onBatchIdsChange(toggleVisibleBillings(batchIds ?? [], pg.slice, e.target.checked))}
                    />
                  </Th>
                )}
                <Th>Responsável financeiro</Th>
                <Th>Título</Th>
                <Th>Vencimento</Th>
                <Th>Valor</Th>
                <Th>Status</Th>
                <Th>Boleto</Th>
                <Th>Nota fiscal</Th>
                <Th className="w-24" />
              </TableHead>
              <TableBody>
                {pg.slice.map(b => (
                  <Tr key={b.id} selected={b.id === selectedId}>
                    {onBatchIdsChange && (
                      <Td>
                        {canSelectBilling(b) ? (
                          <input
                            type="checkbox"
                            disabled={batchBusy}
                            className="h-4 w-4 rounded accent-brand-700"
                            aria-label={`Selecionar boleto #${b.id}`}
                            checked={(batchIds ?? []).includes(b.id)}
                            onChange={() => {
                              const cur = batchIds ?? [];
                              onBatchIdsChange(cur.includes(b.id) ? cur.filter(id => id !== b.id) : [...cur, b.id]);
                            }}
                          />
                        ) : null}
                      </Td>
                    )}
                    <Td>
                      <p className="font-medium">{b.payer_name ?? b.client_name ?? '—'}</p>
                      <p className="text-xs text-slate-500">
                        {b.payer_name && b.client_name && b.payer_name !== b.client_name
                          ? `Cliente atendido: ${b.client_name}${b.vehicle_plate ? ` • ${b.vehicle_plate}` : ''}`
                          : (b.vehicle_plate ?? '')}
                      </p>
                    </Td>
                    <Td className="text-xs text-slate-500">{b.title ?? b.plan_name ?? b.billing_type}</Td>
                    <Td>
                      <p className="text-sm">{formatDate(b.due_date)}</p>
                      {b.overdue_days > 0 && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{b.overdue_days}d atraso</p>}
                    </Td>
                    <Td className="font-mono font-semibold">{formatCurrency(b.amount)}</Td>
                    <Td><Badge variant={statusVariant(b.status)}>{statusLabel(b.status)}</Badge></Td>
                    <Td><Badge variant={b.boleto_ailos ? 'success' : 'default'}>{b.boleto_ailos ? 'Emitido' : 'Não emitido'}</Badge></Td>
                    <Td><Badge variant={b.nfse_status === 'emitida' ? 'success' : b.nfse_status === 'erro' || b.nfse_status === 'desconhecido' ? 'danger' : b.nfse_status ? 'warning' : 'default'}>{b.nfse_status === 'emitida' ? 'Emitida' : b.nfse_status === 'erro' ? 'Erro' : b.nfse_status === 'desconhecido' ? 'Verificar' : b.nfse_status ? 'Em emissão' : 'Não emitida'}</Badge></Td>
                    <Td>
                      <Button variant="secondary" onClick={() => onSelect(b)} className="px-3 py-1.5 text-xs">
                        {rowActionLabel && (b.status === 'pendente' || b.status === 'vencida') ? rowActionLabel : 'Detalhes'}
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </TableBody>
            </Table>
            <Pagination {...pg} onPage={pg.setPage} className="mt-2" />
          </>
        )}
      </div>
    </Card>
  );
}

/* ── Page ────────────────────────────────────────────────────────────── */
export default function FinanceiroPage() {
  const { token, user, loading: guardLoading, error: guardError } = useAuthGuard(ROUTE_ROLES['/financeiro'], '/login/admin');
  const canEdit = !!user && (user.role === 'admin' || user.role === 'financeiro');

  const [plans, setPlans] = useState<Plan[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const searchFinanceClients = useCallback(async (term: string) => {
    if (!token) return [];
    const results = await apiFetchList<ClientOption>(
      `/clients?search=${encodeURIComponent(term)}&limit=50&sort=name&direction=asc`, {}, token,
    );
    // Keep a selected result available after the search field is cleared.
    setClients(current => {
      const known = new Set(current.map(client => client.id));
      const missing = results.filter(client => !known.has(client.id));
      return missing.length ? [...current, ...missing] : current;
    });
    return results;
  }, [token]);
  const [vehicles, setVehicles] = useState<VehicleOption[]>([]);
  const [trackers, setTrackers] = useState<TrackerOption[]>([]);
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [serviceProducts, setServiceProducts] = useState<ServiceProduct[]>([]);
  const [billings, setBillings] = useState<Billing[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [revenue, setRevenue] = useState<RevenueItem[]>([]);
  const [delinquents, setDelinquents] = useState<DelinquentItem[]>([]);
  const [selectedBilling, setSelectedBilling] = useState<Billing | null>(null);
  const [nfse, setNfse] = useState<Nfse | null>(null);
  const [nfseLoading, setNfseLoading] = useState(false);
  const [boletoLoading, setBoletoLoading] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState<number | null>(null);
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [editingContractId, setEditingContractId] = useState<number | null>(null);
  const [planForm, setPlanForm] = useState<PlanFormState>(initialPlanForm);
  const [serviceProductForm, setServiceProductForm] = useState<ServiceProductFormState>(initialProductForm);
  const [contractForm, setContractForm] = useState<ContractFormState>(initialContractForm);
  const [chargeItemForm, setChargeItemForm] = useState<ChargeItemFormState>(initialChargeItemForm);
  const [receiveForm, setReceiveForm] = useState<ReceiveFormState>(initialReceiveForm);
  const [adjustForm, setAdjustForm] = useState<AdjustFormState>(initialAdjustForm);
  const [billingSearch, setBillingSearch] = useState('');
  const [billingStatusFilter, setBillingStatusFilter] = useState('');
  const [billingDueMonth, setBillingDueMonth] = useState('');
  const [billingClosingMonth, setBillingClosingMonth] = useState('');
  const [billingClosureBatchId, setBillingClosureBatchId] = useState('');
  const closureRecoveredMonths = useRef<Set<string>>(new Set());
  const [billingBoletoFilter, setBillingBoletoFilter] = useState('');
  const [billingNfseFilter, setBillingNfseFilter] = useState('');
  const [billingView, setBillingView] = useState<'alert' | 'all'>('alert');
  const [loading, setLoading] = useState(true);
  const [processing, setProcessing] = useState(false);

  // Nova cobrança avulsa (instalação, serviço pontual etc. — sem esperar o fechamento)
  const [newBillingModal, setNewBillingModal] = useState(false);
  const [newBillingForm, setNewBillingForm] = useState({ client_id: '', title: '', amount: '', due_date: '', notes: '' });

  // Saúde da sessão Ailos (emissão de boletos depende dela)
  const [ailosStatus, setAilosStatus] = useState<{ cooperado_status: string } | null>(null);
  // Canal Sicredi: os botões só aparecem com a integração configurada.
  const [sicrediHabilitado, setSicrediHabilitado] = useState(false);
  const [sicrediAmbiente, setSicrediAmbiente] = useState<string | null>(null);
  // Conciliação e pendências bancárias (Fase 03): desfecho desconhecido,
  // baixa pendente, pagamento divergente.
  const [pendenciasBancarias, setPendenciasBancarias] = useState<PendenciaBancaria[]>([]);
  const [pendenciasModal, setPendenciasModal] = useState(false);
  const [pendenciasLoading, setPendenciasLoading] = useState(false);
  const [pendenciasError, setPendenciasError] = useState('');
  const [conciliacao, setConciliacao] = useState<Conciliacao | null>(null);
  const [canais, setCanais] = useState<CanaisBancarios | null>(null);
  const [connectingAilos, setConnectingAilos] = useState(false);

  // Contas a Pagar
  const [payables, setPayables] = useState<Payable[]>([]);
  const [payableStatusFilter, setPayableStatusFilter] = useState('pendente');
  const [payableModal, setPayableModal] = useState(false);
  const [payableForm, setPayableForm] = useState({ description: '', supplier: '', category: '', amount: '', due_date: '', notes: '' });
  const [payingPayable, setPayingPayable] = useState<Payable | null>(null);
  const [payPayableForm, setPayPayableForm] = useState({ payment_date: new Date().toISOString().slice(0, 10), payment_method: 'pix' });

  // Modais do menu (tudo dentro do Financeiro, sem trocar de tela).
  // O modo define o comportamento da carteira: linha vai direto para a ação
  // do card clicado e o lote mostra só os botões correspondentes.
  type CarteiraMode = 'full' | 'situacao' | 'situacao-lote' | 'manutencao' | 'manutencao-lote';
  const [carteiraMode, setCarteiraMode] = useState<CarteiraMode | null>(null);
  const [envioModal, setEnvioModal] = useState(false);
  const [envioClientId, setEnvioClientId] = useState('');
  const [envioCliente, setEnvioCliente] = useState<{ id: number; name: string; phone?: string | null; email?: string | null } | null>(null);
  const [envioBillings, setEnvioBillings] = useState<Billing[]>([]);
  const [envioLoading, setEnvioLoading] = useState(false);

  // Operações em lote na carteira de cobranças
  const [selectedBillingIds, setSelectedBillingIds] = useState<number[]>([]);
  const [batchBillingAction, setBatchBillingAction] = useState<BillingBatchAction | null>(null);
  const [batchBillingIds, setBatchBillingIds] = useState<number[]>([]);
  const [batchBoletoAction, setBatchBoletoAction] = useState<AcaoLoteBoleto | null>(null);
  const [batchBoletoProgress, setBatchBoletoProgress] = useState('');
  const [emissaoLoteModal, setEmissaoLoteModal] = useState(false);
  const [batchBoletoBanco, setBatchBoletoBanco] = useState<BancoBoleto>('ailos');
  const [gerandoCarne, setGerandoCarne] = useState(false);
  // Modal "Gerar carnê" (por cliente)
  const [carneModal, setCarneModal] = useState(false);
  const [carneClientId, setCarneClientId] = useState('');
  const [carneBillings, setCarneBillings] = useState<Billing[]>([]);
  const [carneSelected, setCarneSelected] = useState<number[]>([]);
  const [carneLoading, setCarneLoading] = useState(false);
  const [carneMode, setCarneMode] = useState<'existentes' | 'plano'>('existentes');
  // Veículos (contratos) do carnê: com mais de um, cada parcela soma os planos.
  const [carneContractIds, setCarneContractIds] = useState<string[]>([]);
  const [carneNumParcelas, setCarneNumParcelas] = useState('12');
  const [carnePrimeiroVenc, setCarnePrimeiroVenc] = useState('');
  const [carneValor, setCarneValor] = useState('');
  const [carneCanal, setCarneCanal] = useState<CarneCanal>('ailos');
  // Contratos ativos DO cliente escolhido, buscados na API: a lista da página
  // traz só os 100 mais recentes e deixava o seletor vazio para os demais.
  const [carneContratos, setCarneContratos] = useState<Contract[]>([]);
  const carneContratosAtivos = carneContratos.filter(c => String(c.client_id) === carneClientId && c.status === 'ativo');
  const carneValorTotal = carneContratosAtivos
    .filter(c => carneContractIds.includes(String(c.id)))
    .reduce((soma, c) => soma + (c.monthly_value ?? 0), 0);
  type CarneGerado = {
    banco?: BancoBoleto;
    lote_id: number;
    ticket: string | null;
    criado_em: string | null;
    parcelas: number;
    parcelas_registradas: number;
    total: number;
    status: string;
  };
  const [carnesGerados, setCarnesGerados] = useState<CarneGerado[]>([]);
  const [batchReceiveModal, setBatchReceiveModal] = useState(false);
  const [batchReceiveForm, setBatchReceiveForm] = useState({ payment_date: new Date().toISOString().slice(0, 10), payment_method: 'pix' });
  const [batchMaintModal, setBatchMaintModal] = useState(false);
  const [batchMaintForm, setBatchMaintForm] = useState({ due_date: '', amount: '', justification: '' });
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [modalError, setModalError] = useState('');
  const [planModal, setPlanModal] = useState(false);
  const [productModal, setProductModal] = useState(false);
  const [contractModal, setContractModal] = useState(false);
  const [chargeModal, setChargeModal] = useState(false);
  const [receiveModal, setReceiveModal] = useState(false);
  const [adjustModal, setAdjustModal] = useState(false);

  // Tab navigation with URL sync
  const [activeTab, setActiveTab] = useState<FinanceiroTab>('menu');

  // Plans table sort
  const [planSort, setPlanSort] = useState<{ field: 'name' | 'price' | 'active_contracts'; dir: 'asc' | 'desc' }>({ field: 'name', dir: 'asc' });

  function switchTab(tab: FinanceiroTab) {
    setActiveTab(tab);
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tab);
    window.history.pushState({}, '', url.toString());
  }

  // Read tab from URL on mount
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab === 'overview' || tab === 'management' || tab === 'payables') setActiveTab(tab);
    const lote = params.get('closure_batch_id');
    if (lote && /^[1-9]\d*$/.test(lote)) { setBillingClosureBatchId(lote); setBillingView('all'); }
  }, []);

  // Clique na linha da carteira: vai direto para a ação do card que abriu o
  // modal (alterar situação → registrar pagamento; manutenção → ajustar).
  function carteiraRowSelect(b: Billing) {
    const aberta = b.status === 'pendente' || b.status === 'vencida';
    setSelectedBilling(b);
    if (carteiraMode === 'situacao' && aberta) setReceiveModal(true);
    if (carteiraMode === 'manutencao' && aberta) setAdjustModal(true);
  }

  // Seleção de cliente no modal "Enviar boletos" — carrega contato + abertas
  async function selecionarClienteEnvio(id: string) {
    setEnvioClientId(id);
    setEnvioCliente(null);
    setEnvioBillings([]);
    if (!token || !id) return;
    setEnvioLoading(true);
    try {
      const [cli, bills] = await Promise.all([
        apiFetch<{ id: number; name: string; phone?: string | null; email?: string | null }>(`/clients/${id}`, {}, token),
        apiFetch<Billing[]>(`/billings?payer_client_id=${id}&limit=100`, {}, token),
      ]);
      setEnvioCliente(cli);
      setEnvioBillings(bills.filter(b => b.status === 'pendente' || b.status === 'vencida'));
    } catch (err) { setError(parseError(err)); }
    finally { setEnvioLoading(false); }
  }

  function openCreatePlan() { setEditingPlanId(null); setPlanForm(initialPlanForm); setModalError(''); setPlanModal(true); }
  function openCreateProduct() { setEditingProductId(null); setServiceProductForm(initialProductForm); setModalError(''); setProductModal(true); }
  function openCreateContract() { setEditingContractId(null); setContractForm(initialContractForm); setModalError(''); setContractModal(true); }

  function openEditPlan(plan: Plan) {
    setEditingPlanId(plan.id);
    setPlanForm({ name: plan.name, price: String(plan.price), description: plan.description || '', active: plan.active, billing_interval_months: String(plan.billing_interval_months), default_installation_fee: plan.default_installation_fee != null ? String(plan.default_installation_fee) : '', default_uninstall_fee: plan.default_uninstall_fee != null ? String(plan.default_uninstall_fee) : '', default_billing_day: plan.default_billing_day != null ? String(plan.default_billing_day) : '', default_duration_months: plan.default_duration_months != null ? String(plan.default_duration_months) : '' });
    setModalError('');
    setPlanModal(true);
  }

  function openEditProduct(product: ServiceProduct) {
    setEditingProductId(product.id);
    setServiceProductForm({ name: product.name, category: product.category, default_price: String(product.default_price), description: product.description || '', active: product.active, allow_installments: product.allow_installments, remove_after_payment: product.remove_after_payment, auto_add_on_uninstall: product.auto_add_on_uninstall });
    setModalError('');
    setProductModal(true);
  }

  async function handleDeletePlan(plan: Plan) {
    if (!token || !canEdit) return;
    if (!window.confirm(`Deseja remover o plano "${plan.name}"? Esta ação não pode ser desfeita.`)) return;
    setProcessing(true);
    try {
      await apiFetch(`/plans/${plan.id}`, { method: 'DELETE' }, token);
      setFeedback('Plano removido com sucesso.');
      if (editingPlanId === plan.id) { setEditingPlanId(null); setPlanForm(initialPlanForm); setPlanModal(false); }
      await loadData(token);
    } catch (err) { setError(parseError(err)); } finally { setProcessing(false); }
  }

  async function handleDeleteProduct(product: ServiceProduct) {
    if (!token || !canEdit) return;
    if (!window.confirm(`Deseja remover o item "${product.name}"? Esta ação não pode ser desfeita.`)) return;
    setProcessing(true);
    try {
      await apiFetch(`/service-products/${product.id}`, { method: 'DELETE' }, token);
      setFeedback('Serviço/produto removido com sucesso.');
      if (editingProductId === product.id) { setEditingProductId(null); setServiceProductForm(initialProductForm); setProductModal(false); }
      await loadData(token);
    } catch (err) { setError(parseError(err)); } finally { setProcessing(false); }
  }

  async function ensureClosureMonth(currentToken: string) {
    if (!billingClosingMonth || closureRecoveredMonths.current.has(billingClosingMonth)) return;
    await apiFetch('/billing-closure/lotes/recuperar', { method: 'POST' }, currentToken);
    closureRecoveredMonths.current.add(billingClosingMonth);
  }

  async function loadData(currentToken: string) {
    setLoading(true);
    setError('');
    try {
      await ensureClosureMonth(currentToken);
      const query = new URLSearchParams();
      if (billingSearch) query.set('search', billingSearch);
      if (billingStatusFilter) query.set('status', billingStatusFilter);
      aplicarMesVencimento(query, billingDueMonth);
      aplicarMesFechamento(query, billingClosingMonth);
      if (/^[1-9]\d*$/.test(billingClosureBatchId)) query.set('closure_batch_id', billingClosureBatchId);
      if (billingBoletoFilter) query.set('boleto_emitido', billingBoletoFilter);
      if (billingNfseFilter) query.set('nfse_emitida', billingNfseFilter);
      query.set('limit', billingDueMonth || billingClosingMonth || billingClosureBatchId ? '1000' : '300');
      const [plansRes, clientsRes, vehiclesRes, trackersRes, contractsRes, productsRes, billingsRes, summaryRes, revenueRes, delinquentRes] = await Promise.all([
        apiFetch<Plan[]>('/plans', {}, currentToken),
        apiFetchList<ClientOption>('/clients?limit=300', {}, currentToken),
        apiFetchList<VehicleOption>('/vehicles?limit=300', {}, currentToken),
        apiFetchList<TrackerOption>('/trackers?limit=300', {}, currentToken),
        apiFetch<Contract[]>('/contracts', {}, currentToken),
        apiFetch<ServiceProduct[]>('/service-products', {}, currentToken),
        apiFetch<Billing[]>(`/billings?${query.toString()}`, {}, currentToken),
        apiFetch<Summary>('/billings/summary', {}, currentToken),
        apiFetch<RevenueItem[]>('/billings/reports/revenue?period=monthly', {}, currentToken),
        apiFetch<DelinquentItem[]>('/billings/reports/delinquent', {}, currentToken),
      ]);
      setPlans(plansRes);
      setClients(clientsRes);
      setVehicles(vehiclesRes);
      setTrackers(trackersRes);
      setContracts(contractsRes);
      setServiceProducts(productsRes);
      setBillings(billingsRes);
      setSummary(summaryRes);
      setRevenue(revenueRes);
      setDelinquents(delinquentRes);
      if (selectedBilling) setSelectedBilling(billingsRes.find(b => b.id === selectedBilling.id) || null);
    } catch (err) {
      setError(parseError(err));
    } finally {
      setLoading(false);
    }
  }

  /** Recarrega só a lista de cobranças. O loadData busca 10 endpoints — usar
   *  ele na busca dinâmica recarregaria planos, clientes, gráficos e KPIs a
   *  cada tecla. */
  async function loadBillingsOnly(currentToken: string) {
    setLoading(true);
    try {
      await ensureClosureMonth(currentToken);
      const query = new URLSearchParams();
      if (billingSearch) query.set('search', billingSearch);
      if (billingStatusFilter) query.set('status', billingStatusFilter);
      aplicarMesVencimento(query, billingDueMonth);
      aplicarMesFechamento(query, billingClosingMonth);
      if (/^[1-9]\d*$/.test(billingClosureBatchId)) query.set('closure_batch_id', billingClosureBatchId);
      if (billingBoletoFilter) query.set('boleto_emitido', billingBoletoFilter);
      if (billingNfseFilter) query.set('nfse_emitida', billingNfseFilter);
      query.set('limit', billingDueMonth || billingClosingMonth || billingClosureBatchId ? '1000' : '300');
      const billingsRes = await apiFetch<Billing[]>(`/billings?${query.toString()}`, {}, currentToken);
      setBillings(billingsRes);
      if (selectedBilling) setSelectedBilling(billingsRes.find(b => b.id === selectedBilling.id) || null);
    } catch (err) {
      setError(parseError(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!token) return;
    loadData(token);
    // Saúde da sessão Ailos — se caiu, o banner de reconexão aparece
    apiFetch<{ cooperado_status: string }>('/ailos/status', {}, token)
      .then(setAilosStatus)
      .catch(() => setAilosStatus(null));
    apiFetch<{ habilitado: boolean; ambiente: string; erro_configuracao?: string | null }>('/sicredi/status', {}, token)
      .then(s => { setSicrediHabilitado(!!s.habilitado && !s.erro_configuracao); setSicrediAmbiente(s.ambiente); })
      .catch(() => setSicrediHabilitado(false));
    loadPendenciasBancarias(token);
    apiFetch<CanaisBancarios>('/boletos/canais', {}, token).then(setCanais).catch(() => setCanais(null));
  }, [token]);

  // O banner de erro fica no topo da página; em listas longas (planos,
  // cobranças) a mensagem aparecia fora da tela e a ação parecia falhar em
  // silêncio. Ao surgir um erro, sobe até ele.
  useEffect(() => {
    if (error) window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [error]);

  // Busca/filtro dinâmicos das cobranças
  const billingSearchDebounced = useDebouncedValue(billingSearch);
  useEffectSkipFirst(() => {
    if (token) loadBillingsOnly(token);
  }, [billingSearchDebounced, billingStatusFilter, billingDueMonth, billingClosingMonth, billingClosureBatchId, billingBoletoFilter, billingNfseFilter]);

  useEffect(() => {
    if (token && activeTab === 'payables') loadPayables(token);
  }, [token, activeTab]);

  useEffect(() => {
    let ativa = true;
    if (selectedBilling) {
      setReceiveForm({ ...initialReceiveForm, paid_amount: String(selectedBilling.amount || ''), payment_date: new Date().toISOString().slice(0, 10), payment_method: selectedBilling.payment_method === 'pix_automatico' ? 'pix' : selectedBilling.payment_method || 'pix' });
      setAdjustForm({ amount: String(selectedBilling.amount || ''), due_date: selectedBilling.due_date || '', justification: '' });
      // Carrega o status da NFS-e desta cobrança (404 = ainda não emitida)
      setNfse(null);
      if (token) {
        setNfseLoading(true);
        apiFetch<Nfse>(`/nfse/${selectedBilling.id}`, {}, token)
          .then((nota) => { if (ativa) setNfse(nota); })
          .catch((err: Error & { status?: number }) => {
            if (ativa) setNfse(err.status === 404 ? null : {
              billing_id: selectedBilling.id, status: 'desconhecido',
              erro_mensagem: 'Não foi possível confirmar o estado fiscal. Consulte antes de emitir.',
            });
          }).finally(() => { if (ativa) setNfseLoading(false); });
      }
    }
    return () => { ativa = false; };
  }, [selectedBilling, token]);

  // Ações contextuais do Assistente de Ações (Ctrl+K) enquanto uma cobrança
  // está aberta no modal de detalhes — reaproveita as mesmas funções que os
  // botões desta tela já chamam. "Registrar pagamento"/"Ajustar" só abrem os
  // modais existentes (o formulário continua sendo o mesmo); "Gerar boleto"
  // não tem gate próprio hoje, então a paleta pode confirmar+acompanhar;
  // "Cancelar" já pede justificativa via window.prompt — não duplicamos isso.
  useAssistantContextActions(
    canEdit && selectedBilling
      ? [
          { id: 'registrar-pagamento-contexto', label: 'Registrar pagamento', run: () => setReceiveModal(true) },
          // Carnê simples não vai ao banco: sem atalho de emissão.
          ...(selectedBilling.somente_sistema || selectedBilling.payment_method === 'pix_automatico' || ehPixAutomatico(selectedBilling.titulo_bancario) || ehSicredi(selectedBilling.titulo_bancario) || processing || boletoLoading ? [] : [{
            id: 'gerar-boleto-contexto',
            label: 'Gerar boleto (Ailos)',
            run: handleGerarBoleto,
            confirm: {
              title: 'Gerar boleto?',
              description: `Registrar o boleto de ${formatCurrency(selectedBilling.amount)} de ${selectedBilling.payer_name ?? selectedBilling.client_name ?? 'cliente'} (venc. ${formatDate(selectedBilling.due_date)}) na Ailos?`,
              confirmLabel: 'Gerar boleto',
            },
          }]),
          ...(sicrediHabilitado && !processing && !boletoLoading && !selectedBilling.somente_sistema
            && selectedBilling.payment_method !== 'pix_automatico' && !ehPixAutomatico(selectedBilling.titulo_bancario)
            && ['pendente', 'vencida'].includes(selectedBilling.status)
            && (!selectedBilling.titulo_bancario || selectedBilling.titulo_bancario.estado === 'sem_titulo') ? [{
            id: 'gerar-boleto-sicredi-contexto',
            label: 'Gerar boleto (Sicredi)',
            run: handleGerarBoletoSicredi,
            confirm: {
              title: 'Gerar boleto no Sicredi?',
              description: `Registrar o boleto de ${formatCurrency(selectedBilling.amount)} de ${selectedBilling.payer_name ?? selectedBilling.client_name ?? 'cliente'} (venc. ${formatDate(selectedBilling.due_date)}) no Sicredi?`,
              confirmLabel: 'Gerar boleto (Sicredi)',
            },
          }] : []),
          { id: 'ajustar-cobranca-contexto', label: 'Ajustar cobrança', run: () => setAdjustModal(true) },
          { id: 'cancelar-cobranca-contexto', label: 'Cancelar cobrança', run: handleCancel, manualFeedback: true },
        ]
      : [],
  );

  /* ── Derived data ── */
  // A página carrega só as listas mais recentes (300 veículos/rastreadores, 100
  // contratos). Cliente cujos veículos ficaram fora delas aparecia "sem veículo"
  // no lançamento. Ao escolher o cliente, busca os DELE direto na API.
  const [doCliente, setDoCliente] = useState<ChargeLinks<Contract> | null>(null);
  const [loadingChargeLinks, setLoadingChargeLinks] = useState(false);
  const [chargeLinksReload, setChargeLinksReload] = useState(0);
  useEffect(() => {
    const clientId = chargeItemForm.client_id;
    if (!token || !clientId || !chargeModal) { setDoCliente(null); setLoadingChargeLinks(false); return; }
    let cancelado = false;
    setDoCliente(null);
    setLoadingChargeLinks(true);
    loadChargeLinks<Contract>(clientId, token).then((links) => {
      if (cancelado) return;
      setDoCliente(links);
      setLoadingChargeLinks(false);
    });
    return () => { cancelado = true; };
  }, [token, chargeItemForm.client_id, chargeModal, chargeLinksReload]);
  const doClienteAtual = doCliente && doCliente.clientId === chargeItemForm.client_id ? doCliente : null;
  const visibleContracts = useMemo(() => chargeItemForm.client_id ? (doClienteAtual?.contracts ?? contracts).filter(c => c.client_id === Number(chargeItemForm.client_id)) : contracts, [contracts, doClienteAtual, chargeItemForm.client_id]);
  const chargeVehicles = useMemo(() => chargeItemForm.client_id ? (doClienteAtual?.vehicles ?? vehicles).filter(v => v.client_id === Number(chargeItemForm.client_id)) : vehicles, [vehicles, doClienteAtual, chargeItemForm.client_id]);
  const chargeTrackers = useMemo(() => (doClienteAtual?.trackers ?? trackers).filter(t => (!chargeItemForm.client_id || t.client_id === Number(chargeItemForm.client_id)) && (!chargeItemForm.vehicle_id || t.vehicle_id === Number(chargeItemForm.vehicle_id) || t.vehicle_id == null)), [trackers, doClienteAtual, chargeItemForm.client_id, chargeItemForm.vehicle_id]);

  // Revenue variation: compare last two months
  const monthlyVariation = useMemo(() => {
    if (revenue.length < 2) return null;
    const last = revenue[revenue.length - 1]?.total_received ?? 0;
    const prev = revenue[revenue.length - 2]?.total_received ?? 0;
    if (prev === 0) return null;
    return ((last - prev) / prev) * 100;
  }, [revenue]);

  // Sorted plans
  const sortedPlans = useMemo(() => {
    return [...plans].sort((a, b) => {
      const dir = planSort.dir === 'asc' ? 1 : -1;
      if (planSort.field === 'name') return a.name.localeCompare(b.name, 'pt-BR') * dir;
      if (planSort.field === 'price') return (a.price - b.price) * dir;
      if (planSort.field === 'active_contracts') return (a.active_contracts - b.active_contracts) * dir;
      return 0;
    });
  }, [plans, planSort]);

  function togglePlanSort(field: typeof planSort.field) {
    setPlanSort(prev => prev.field === field ? { field, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { field, dir: 'asc' });
  }

  function SortIndicator({ field }: { field: typeof planSort.field }) {
    if (planSort.field !== field) return <span className="ml-0.5 text-slate-300">↕</span>;
    return <span className="ml-0.5">{planSort.dir === 'asc' ? '↑' : '↓'}</span>;
  }

  /* ── Form submit handlers (unchanged) ── */
  async function submitPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !canEdit) return;
    setProcessing(true);
    try {
      const num = (v: string) => v.trim() ? Number(v.replace(',', '.')) : null;
      const payload = { name: planForm.name.trim(), price: Number(planForm.price.replace(',', '.')), description: planForm.description.trim() || null, active: planForm.active, billing_interval_months: Number(planForm.billing_interval_months), default_installation_fee: num(planForm.default_installation_fee), default_uninstall_fee: num(planForm.default_uninstall_fee), default_billing_day: planForm.default_billing_day ? Number(planForm.default_billing_day) : null, default_duration_months: planForm.default_duration_months ? Number(planForm.default_duration_months) : null };
      if (editingPlanId) {
        await apiFetch(`/plans/${editingPlanId}`, { method: 'PUT', body: JSON.stringify(payload) }, token);
        setFeedback('Plano atualizado com sucesso.');
      } else {
        await apiFetch('/plans', { method: 'POST', body: JSON.stringify(payload) }, token);
        setFeedback('Plano cadastrado com sucesso.');
      }
      setPlanForm(initialPlanForm); setEditingPlanId(null); setPlanModal(false);
      await loadData(token);
    } catch (err) { setModalError(parseError(err)); } finally { setProcessing(false); }
  }

  async function submitProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !canEdit) return;
    setProcessing(true);
    try {
      const payload = { name: serviceProductForm.name.trim(), category: serviceProductForm.category, default_price: Number(serviceProductForm.default_price.replace(',', '.')), description: serviceProductForm.description.trim() || null, active: serviceProductForm.active, allow_installments: serviceProductForm.allow_installments, remove_after_payment: serviceProductForm.remove_after_payment, auto_add_on_uninstall: serviceProductForm.auto_add_on_uninstall };
      if (editingProductId) {
        await apiFetch(`/service-products/${editingProductId}`, { method: 'PUT', body: JSON.stringify(payload) }, token);
        setFeedback('Serviço/produto atualizado com sucesso.');
      } else {
        await apiFetch('/service-products', { method: 'POST', body: JSON.stringify(payload) }, token);
        setFeedback('Serviço/produto cadastrado com sucesso.');
      }
      setServiceProductForm(initialProductForm); setEditingProductId(null); setProductModal(false);
      await loadData(token);
    } catch (err) { setModalError(parseError(err)); } finally { setProcessing(false); }
  }

  async function submitContract(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !canEdit) return;
    setProcessing(true);
    try {
      // Gera um PDF com campos preenchíveis. Não salva contrato nem preenche
      // dados do cliente — o cliente completa os campos e assina sua parte.
      const payload = {
        plan_id: Number(contractForm.plan_id),
        start_date: contractForm.start_date || null,
        end_date: contractForm.end_date || null,
        installation_fee: contractForm.installation_fee ? Number(contractForm.installation_fee.replace(',', '.')) : null,
        uninstall_fee: contractForm.uninstall_fee ? Number(contractForm.uninstall_fee.replace(',', '.')) : null,
      };
      const resp = await fetch(`${API_URL.replace(/\/+$/, '')}/contracts/generate-pdf`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) {
        let detalhe = `Erro ${resp.status}`;
        try { detalhe = (await resp.json())?.detail || detalhe; } catch { /* noop */ }
        throw new Error(detalhe);
      }
      const url = URL.createObjectURL(await resp.blob());
      const a = document.createElement('a');
      a.href = url; a.download = 'contrato-modelo.pdf';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setContractForm(initialContractForm); setContractModal(false);
      setFeedback('PDF editável gerado. O cliente pode preencher os campos e assinar sua parte.');
    } catch (err) { setModalError(parseError(err)); } finally { setProcessing(false); }
  }

  async function submitChargeItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !canEdit) return;
    setProcessing(true);
    try {
      await apiFetch('/client-charge-items', { method: 'POST', body: JSON.stringify({ client_id: Number(chargeItemForm.client_id), contract_id: chargeItemForm.contract_id ? Number(chargeItemForm.contract_id) : null, vehicle_id: chargeItemForm.vehicle_id ? Number(chargeItemForm.vehicle_id) : null, tracker_id: chargeItemForm.tracker_id ? Number(chargeItemForm.tracker_id) : null, service_product_id: chargeItemForm.service_product_id ? Number(chargeItemForm.service_product_id) : null, title: chargeItemForm.title.trim(), description: chargeItemForm.description.trim() || null, quantity: Number(chargeItemForm.quantity || '1'), unit_price: Number(chargeItemForm.unit_price.replace(',', '.')), installment_count: Number(chargeItemForm.installment_count || '1'), start_date: chargeItemForm.start_date, remove_after_payment: chargeItemForm.remove_after_payment }) }, token);
      setFeedback('Lançamento criado com sucesso.');
      setChargeItemForm(initialChargeItemForm); setChargeModal(false);
      await loadData(token);
    } catch (err) { setModalError(parseError(err)); } finally { setProcessing(false); }
  }

  async function handleReceive() {
    if (!token || !selectedBilling || !canEdit) return;
    // Diferença entre título e recebido precisa ser classificada (FIN-06):
    // o backend recusa sem isso; aqui a tela avisa antes de enviar.
    const falta = pendenciaDoFormulario(selectedBilling.amount, receiveForm);
    if (falta) { setModalError(falta); return; }
    setProcessing(true);
    try {
      await apiFetch(`/billings/${selectedBilling.id}/receive`, { method: 'POST', body: JSON.stringify({ paid_amount: Number(receiveForm.paid_amount.replace(',', '.')), payment_date: receiveForm.payment_date, payment_method: receiveForm.payment_method, notes: receiveForm.notes || null, ...camposDiferenca(selectedBilling.amount, receiveForm) }) }, token);
      setFeedback(receiveForm.tratamento === 'parcial'
        ? 'Pagamento parcial registrado; o saldo virou uma nova cobrança avulsa.'
        : 'Pagamento registrado com sucesso.');
      setReceiveModal(false);
      await loadData(token);
      loadPendenciasBancarias(token);
    } catch (err) { setModalError(parseError(err)); } finally { setProcessing(false); }
  }

  // Desfaz um recebimento manual: a cobrança volta a ficar em aberto e o
  // pagamento desfeito fica registrado como ajuste "estorno".
  async function handleEstornar() {
    if (!token || !selectedBilling || !canEdit) return;
    const justificativa = window.prompt('Estornar o recebimento desta cobrança? Ela volta a ficar em aberto. Informe o motivo:', '');
    if (!justificativa || justificativa.trim().length < 3) return;
    setProcessing(true);
    try {
      const atualizada = await apiFetch<Billing>(`/billings/${selectedBilling.id}/estornar`, { method: 'POST', body: JSON.stringify({ justificativa: justificativa.trim() }) }, token);
      setSelectedBilling(atualizada);
      setFeedback('Recebimento estornado; a cobrança voltou a ficar em aberto.');
      await loadData(token);
    } catch (err) { setError(parseError(err)); } finally { setProcessing(false); }
  }

  async function loadPendenciasBancarias(t: string) {
    setPendenciasLoading(true);
    setPendenciasError('');
    try {
      const [pend, conc] = await Promise.all([
        apiFetch<PendenciaBancaria[]>('/ailos/pendencias', {}, t),
        apiFetch<Conciliacao>('/ailos/conciliacao', {}, t),
      ]);
      setPendenciasBancarias(pend);
      setConciliacao(conc);
    } catch (err) {
      setPendenciasError(parseError(err));
    } finally {
      setPendenciasLoading(false);
    }
  }

  // Registro com desfecho desconhecido: consulta a Ailos pelo número do
  // documento. Não reenvia nada — só descobre se o boleto existe no banco.
  async function handleConsultarDesfecho(billingId: number) {
    if (!token || !canEdit) return;
    setProcessing(true);
    try {
      const r = await apiFetch<{ resultado: string; mensagem: string }>(`/ailos/boletos/${billingId}/consultar-desfecho`, { method: 'POST' }, token);
      setFeedback(r.mensagem);
      await loadData(token);
      loadPendenciasBancarias(token);
    } catch (err) { setError(parseError(err)); } finally { setProcessing(false); }
  }

  async function handleLiberarEmissao(justificativa: string) {
    if (!token || user?.role !== 'admin' || !selectedBilling
      || selectedBilling.titulo_bancario?.estado !== 'desfecho_desconhecido') {
      throw new Error('A liberação está disponível apenas para administradores em cobranças com desfecho desconhecido.');
    }
    setProcessing(true);
    try {
      await apiFetch(`/ailos/boletos/${selectedBilling.id}/declarar-nao-registrado`, {
        method: 'POST', body: JSON.stringify({ justificativa }),
      }, token);
      setSelectedBilling(current => current?.id === selectedBilling.id
        ? { ...current, titulo_bancario: { ...current.titulo_bancario, estado: 'sem_titulo' } }
        : current);
      setFeedback('Nova tentativa liberada. Clique em “Gerar boleto (Ailos)” para emitir.');
      await loadData(token);
      await loadPendenciasBancarias(token);
    } finally {
      setProcessing(false);
    }
  }

  // Baixa manual (administrador): o caminho normal é a conciliação confirmar
  // pela situação "baixado" na consulta.
  async function handleConfirmarBaixa(billingId: number) {
    if (!token || user?.role !== 'admin') return;
    const justificativa = window.prompt('Confirmar que o título foi BAIXADO no internet banking da Ailos? Informe quando/como:', '');
    if (!justificativa || justificativa.trim().length < 3) return;
    setProcessing(true);
    try {
      await apiFetch(`/ailos/boletos/${billingId}/confirmar-baixa`, { method: 'POST', body: JSON.stringify({ justificativa: justificativa.trim() }) }, token);
      setFeedback('Baixa confirmada. A competência já pode ser liberada, se for o caso.');
      await loadData(token);
      loadPendenciasBancarias(token);
    } catch (err) { setError(parseError(err)); } finally { setProcessing(false); }
  }

  async function handleResolverPendencia(billingId: number, sicredi = false) {
    if (!token || !canEdit) return;
    const justificativa = window.prompt('Como a pendência foi tratada? (fica no histórico da cobrança)', '');
    if (!justificativa || justificativa.trim().length < 3) return;
    setProcessing(true);
    try {
      if (sicredi) {
        await apiFetch(`/sicredi/boletos/${billingId}/resolver-pendencia`, { method: 'POST', body: JSON.stringify({ motivo: justificativa.trim() }) }, token);
      } else {
        await apiFetch(`/ailos/boletos/${billingId}/resolver-pendencia`, { method: 'POST', body: JSON.stringify({ justificativa: justificativa.trim() }) }, token);
      }
      setFeedback('Pendência encerrada.');
      await loadPendenciasBancarias(token);
      if (sicredi) await loadData(token);
    } catch (err) { setError(parseError(err)); } finally { setProcessing(false); }
  }

  async function handleAdjust() {
    if (!token || !selectedBilling || !canEdit) return;
    setProcessing(true);
    try {
      await apiFetch(`/billings/${selectedBilling.id}`, { method: 'PUT', body: JSON.stringify({ amount: Number(adjustForm.amount.replace(',', '.')), due_date: adjustForm.due_date, justification: adjustForm.justification.trim() }) }, token);
      setFeedback('Cobrança ajustada com sucesso.'); setAdjustModal(false);
      await loadData(token);
    } catch (err) { setModalError(parseError(err)); } finally { setProcessing(false); }
  }

  async function loadPayables(t: string) {
    try {
      setPayables(await apiFetch<Payable[]>('/payables?limit=500', {}, t));
    } catch (err) { setError(parseError(err)); }
  }

  async function handleCreatePayable() {
    if (!token || !canEdit) return;
    setModalError('');
    if (!payableForm.description.trim() || !payableForm.amount || !payableForm.due_date) {
      setModalError('Descrição, valor e vencimento são obrigatórios.');
      return;
    }
    setProcessing(true);
    try {
      await apiFetch('/payables/', {
        method: 'POST',
        body: JSON.stringify({
          description: payableForm.description.trim(),
          supplier: payableForm.supplier.trim() || null,
          category: payableForm.category.trim() || null,
          amount: Number(payableForm.amount.replace(',', '.')),
          due_date: payableForm.due_date,
          notes: payableForm.notes.trim() || null,
        }),
      }, token);
      setPayableModal(false);
      setPayableForm({ description: '', supplier: '', category: '', amount: '', due_date: '', notes: '' });
      setFeedback('Conta cadastrada.');
      await loadPayables(token);
    } catch (err) { setModalError(parseError(err)); } finally { setProcessing(false); }
  }

  async function handlePayPayable() {
    if (!token || !payingPayable) return;
    setProcessing(true);
    try {
      await apiFetch(`/payables/${payingPayable.id}/pay`, {
        method: 'POST', body: JSON.stringify(payPayableForm),
      }, token);
      setPayingPayable(null);
      setFeedback('Conta marcada como paga.');
      await loadPayables(token);
    } catch (err) { setError(parseError(err)); } finally { setProcessing(false); }
  }

  async function handleCancelPayable(p: Payable) {
    if (!token || !window.confirm(`Cancelar a conta "${p.description}"?`)) return;
    try {
      await apiFetch(`/payables/${p.id}/cancel`, { method: 'POST' }, token);
      await loadPayables(token);
    } catch (err) { setError(parseError(err)); }
  }

  async function handleRefundPayable(p: Payable) {
    if (!token) return;
    const justificativa = window.prompt(`Estornar o pagamento da conta "${p.description}"? Ela volta a pendente. Motivo:`, '');
    if (!justificativa || justificativa.trim().length < 3) return;
    try {
      await apiFetch(`/payables/${p.id}/estornar`, { method: 'POST', body: JSON.stringify({ justificativa: justificativa.trim() }) }, token);
      setFeedback('Pagamento estornado; a conta voltou a pendente.');
      await loadPayables(token);
    } catch (err) { setError(parseError(err)); }
  }

  async function handleDeletePayable(p: Payable) {
    if (!token || !window.confirm(`Excluir a conta "${p.description}"?`)) return;
    try {
      await apiFetch(`/payables/${p.id}`, { method: 'DELETE' }, token);
      await loadPayables(token);
    } catch (err) { setError(parseError(err)); }
  }

  async function handleBatchReceive() {
    if (!token || selectedBillingIds.length === 0) return;
    setProcessing(true);
    try {
      const r = await apiFetch<{ processados: number[]; ignorados: number[] }>('/billings/lote/situacao', {
        method: 'POST',
        body: JSON.stringify({ billing_ids: selectedBillingIds, action: 'receber', ...batchReceiveForm }),
      }, token);
      setBatchReceiveModal(false);
      setSelectedBillingIds([]);
      setFeedback(`${r.processados.length} cobrança(s) recebida(s)${r.ignorados.length ? ` · ${r.ignorados.length} ignorada(s) (não estavam em aberto)` : ''}.`);
      await loadData(token);
    } catch (err) { setError(parseError(err)); } finally { setProcessing(false); }
  }

  function openBillingBatch(action: BillingBatchAction) {
    if (!token || !canEdit || !selectedBillingIds.length || processing || batchBoletoAction) return;
    setBatchBillingIds([...selectedBillingIds]);
    setBatchBillingAction(action);
  }

  async function completeBillingBatch(result: BillingBatchResult) {
    const applied = new Set(result.itens.filter(item => item.situacao === 'aplicado').map(item => item.billing_id));
    setBillings(items => result.action === 'excluir'
      ? items.filter(item => !applied.has(item.id))
      : items.map(item => applied.has(item.id) ? { ...item, status: 'cancelada' } : item));
    setSelectedBillingIds(ids => ids.filter(id => !applied.has(id)));
    if (selectedBilling && applied.has(selectedBilling.id)) setSelectedBilling(null);
    setFeedback(billingBatchSummary(result));
    if (token) {
      await loadData(token);
      await loadPendenciasBancarias(token);
    }
  }

  async function handleBatchMaint() {
    if (!token || selectedBillingIds.length === 0) return;
    if (!batchMaintForm.justification.trim()) { setModalError('Justificativa é obrigatória.'); return; }
    if (!batchMaintForm.due_date && !batchMaintForm.amount) { setModalError('Informe novo vencimento e/ou valor.'); return; }
    setProcessing(true);
    try {
      const r = await apiFetch<{ processados: number[]; ignorados: number[] }>('/billings/lote/manutencao', {
        method: 'POST',
        body: JSON.stringify({
          billing_ids: selectedBillingIds,
          due_date: batchMaintForm.due_date || null,
          amount: batchMaintForm.amount ? Number(batchMaintForm.amount.replace(',', '.')) : null,
          justification: batchMaintForm.justification.trim(),
        }),
      }, token);
      setBatchMaintModal(false);
      setBatchMaintForm({ due_date: '', amount: '', justification: '' });
      setSelectedBillingIds([]);
      setFeedback(`${r.processados.length} título(s) atualizado(s)${r.ignorados.length ? ` · ${r.ignorados.length} ignorado(s)` : ''}.`);
      await loadData(token);
    } catch (err) { setError(parseError(err)); } finally { setProcessing(false); }
  }

  function abrirEmissaoLote() {
    setBatchBoletoBanco('ailos');
    if (sicrediHabilitado) setEmissaoLoteModal(true);
    else void handleBatchBoletos('emitir', 'ailos');
  }

  async function handleBatchBoletos(acao: AcaoLoteBoleto, banco: BancoBoleto = 'ailos') {
    if (!token || !canEdit || batchBoletoAction || selectedBillingIds.length === 0) return;
    if (banco === 'sicredi' && !sicrediHabilitado) return;
    const nomeBanco = nomeBancoBoleto(banco);
    const selecionados = [...new Set(selectedBillingIds)];
    const separados = acao === 'emitir' ? separarBoletosPorRegistro(selecionados, billings) : null;
    const ids = separados ? separados.ausentes : selecionados;
    // Carnê simples fica de fora da emissão: vive só no sistema.
    const ignoradosSistema = separados?.somenteSistema.length
      ? `; ${separados.somenteSistema.length} carnê(s) simples (somente no sistema) ignorado(s)` : '';
    if (ids.length === 0) {
      setFeedback(separados?.somenteSistema.length
        ? `Nenhum boleto gerado: as cobranças selecionadas já estão emitidas no banco ou são carnê simples (somente no sistema)${ignoradosSistema}.`
        : 'Todos os boletos selecionados já estão emitidos no banco. Nenhum novo boleto foi gerado.');
      return;
    }
    const mensagem = {
      emitir: `Emitir/confirmar ${ids.length} boleto(s) selecionado(s) — ${nomeBanco}? O envio por e-mail será feito somente no outro botão.`,
      email: `Enviar ${ids.length} boleto(s) por e-mail, um por cobrança, ao respectivo responsável financeiro?`,
      email_com_nfse: `Enviar ${ids.length} cobrança(s) por e-mail com boleto e NFS-e juntos? Cada cobrança precisa ter boleto registrado e NFS-e emitida.`,
      nfse_email: `Enviar somente a NFS-e das ${ids.length} cobrança(s) selecionada(s)? Cada nota precisa estar emitida.`,
    }[acao];
    if (!window.confirm(mensagem)) return;

    setEmissaoLoteModal(false);
    setBatchBoletoAction(acao);
    setBatchBoletoProgress(`0/${ids.length}`);
    setError('');
    setFeedback('');
    try {
      const resultado = await processarBoletosSelecionados(
        ids, acao, token,
        (concluidos, total) => setBatchBoletoProgress(`${concluidos}/${total}`), banco,
      );
      await loadData(token);
      const rotulo = acao === 'emitir' ? `boleto(s) registrado(s) — ${nomeBanco}`
        : acao === 'nfse_email' ? 'NFS-e enviada(s) por e-mail'
        : 'envio(s) por e-mail realizado(s)';
      setFeedback(`${resultado.processados.length} ${rotulo}${separados ? `; ${separados.existentes.length} já emitido(s) ignorado(s)${ignoradosSistema}` : ''}.`);
      if (resultado.falhas.length) {
        const detalhes = resultado.falhas.slice(0, 8).map(f => `#${f.id}: ${f.mensagem}`).join(' · ');
        setError(`${resultado.falhas.length} boleto(s) não processado(s): ${detalhes}${resultado.falhas.length > 8 ? ` · e mais ${resultado.falhas.length - 8} falha(s).` : ''}`);
      }
      // Depois da emissão, a seleção fica pronta para o botão de envio.
      // Depois do envio, só os IDs com falha permanecem selecionados para revisão.
      if (acao !== 'emitir') {
        setSelectedBillingIds(current => current.filter(id => !resultado.processados.includes(id)));
      }
    } catch (err) {
      setError(parseError(err));
    } finally {
      setBatchBoletoAction(null);
      setBatchBoletoProgress('');
    }
  }

  function openCarneModal() {
    setCarneMode('existentes');
    setCarneClientId('');
    setCarneBillings([]);
    setCarneSelected([]);
    setCarneContractIds([]);
    setCarneNumParcelas('12');
    setCarnePrimeiroVenc('');
    setCarneValor('');
    setCarneCanal('ailos');
    setCarneContratos([]);
    setCarnesGerados([]);
    setModalError('');
    setCarneModal(true);
  }

  // Ao escolher o cliente, lista os boletos dele que cabem num carnê: pendentes
  // e vencidos (os já pagos/cancelados ficam de fora). Pré-seleciona todos.
  // Também lista os carnês já gerados dele, para reabrir o acompanhamento.
  async function carregarBoletosCarne(clientId: string) {
    setCarneClientId(clientId);
    setCarneBillings([]);
    setCarneSelected([]);
    setCarneContractIds([]);
    setCarneValor('');
    setCarnePrimeiroVenc('');
    setCarnesGerados([]);
    setCarneContratos([]);
    if (!token || !clientId) return;
    setCarneLoading(true);
    try {
      const [data, gerados, contratos] = await Promise.all([
        apiFetch<Billing[]>(`/billings?payer_client_id=${clientId}&limit=200`, {}, token),
        apiFetch<CarneGerado[]>(`/boletos/carne?payer_client_id=${clientId}`, {}, token).catch(() => []),
        apiFetch<Contract[]>(`/contracts?client_id=${clientId}&status=ativo&limit=300`, {}, token),
      ]);
      // Viram carnê na Ailos: carnê simples (somente no sistema) fica de fora.
      const abertos = data.filter(b => (b.status === 'pendente' || b.status === 'vencida') && !b.somente_sistema);
      setCarneBillings(abertos);
      setCarneSelected(abertos.filter(b => cobrancaCompativelComBanco(b, carneCanal === 'sistema' ? 'ailos' : carneCanal)).map(b => b.id));
      setCarnesGerados(gerados);
      setCarneContratos(contratos);
    } catch (err) { setModalError(parseError(err)); } finally { setCarneLoading(false); }
  }

  // Tela de acompanhamento do registro do carnê na Ailos (progresso ao vivo,
  // tabela por parcela, retry individual/em massa) — lógica compartilhada em
  // components/carne-tracking-modal.tsx (também usada no cadastro de veículo).
  const carne = useCarneTracking(token, ({ total }) => {
    setFeedback(`Carnê gerado com ${total} parcela(s).`);
    loadData(token!);
  });

  // Modo "boletos existentes": carnê a partir dos boletos em aberto selecionados.
  async function gerarCarne(ids: number[]) {
    if (!token || carneCanal === 'sistema') return;
    if (carneCanal === 'sicredi' && !sicrediHabilitado) return;
    const banco = carneCanal;
    const incompatível = carneBillings.some(b => ids.includes(b.id) && !cobrancaCompativelComBanco(b, banco));
    if (incompatível) { setModalError('A seleção contém boletos de outro banco. Escolha cobranças sem boleto ou já registradas no banco selecionado.'); return; }
    if (ids.length < 2) { alert('Selecione ao menos 2 boletos para gerar o carnê.'); return; }
    if (!confirm(`Gerar o carnê registra ${ids.length} boletos reais — ${nomeBancoBoleto(banco)} (um por parcela). Continuar?`)) return;
    setCarneModal(false);
    await carne.iniciar(ids, banco);
  }

  // Modo "a partir do plano": cria N parcelas do contrato (valor do plano) e as
  // transforma em carnê. Vincula ao plano do veículo + a quantidade de parcelas.
  async function gerarCarneDoPlano() {
    if (!token || !carneContractIds.length) { alert('Selecione o veículo (contrato) do carnê.'); return; }
    const n = Number(carneNumParcelas);
    if (!n || n < 2) { alert('Informe ao menos 2 parcelas.'); return; }
    const soSistema = carneCanal === 'sistema';
    if (carneCanal === 'sicredi' && !sicrediHabilitado) return;
    const veiculos = carneContractIds.length > 1
      ? ` com ${carneContractIds.length} veículos, cada parcela de ${formatCurrency(carneValorTotal)} (um boleto por mês com todas as placas)`
      : '';
    if (!confirm(soSistema
      ? `Serão criadas ${n} parcelas do plano${veiculos} somente no sistema (carnê simples, sem boleto no banco). Continuar?`
      : `Serão criadas ${n} parcelas do plano${veiculos} e registradas — ${nomeBancoBoleto(carneCanal as BancoBoleto)} — como carnê. Continuar?`)) return;
    setGerandoCarne(true); setModalError('');
    try {
      const parcelar = (liberar_canceladas: boolean) => apiFetch<{ id: number }[]>('/billings/parcelar', {
        method: 'POST',
        body: JSON.stringify({
          contract_ids: carneContractIds.map(Number),
          num_parcelas: n,
          // Com vários veículos, cada parcela é a soma dos planos (sem valor manual).
          valor_parcela: carneContractIds.length === 1 && carneValor ? Number(carneValor.replace(',', '.')) : null,
          primeiro_vencimento: carnePrimeiroVenc || null,
          somente_sistema: soSistema,
          banco: carneCanal === 'sicredi' ? 'sicredi' : 'ailos',
          liberar_canceladas,
        }),
      }, token);
      const criados = await parcelarLiberandoCanceladas(parcelar, (mensagem) => confirm(mensagem));
      if (!criados) return;
      setCarneModal(false);
      if (soSistema) {
        setFeedback(`Carnê simples criado com ${criados.length} parcela(s), somente no sistema (sem boleto no banco).`);
        await loadData(token);
        return;
      }
      await carne.iniciar(criados.map(b => b.id), carneCanal as BancoBoleto);
    } catch (err) {
      setModalError(parseError(err));
    } finally {
      setGerandoCarne(false);
    }
  }

  async function refreshAilosStatus() {
    if (!token) return;
    try {
      const st = await apiFetch<{ cooperado_status: string }>('/ailos/status', {}, token);
      setAilosStatus(st);
      if (st.cooperado_status === 'authorized') setFeedback('Sessão Ailos conectada — emissão de boletos normalizada.');
    } catch { setAilosStatus(null); }
  }

  async function handleReconnectAilos() {
    if (!token) return;
    setConnectingAilos(true);
    try {
      const resp = await apiFetch<{ login_url: string }>('/ailos/connect', { method: 'POST' }, token);
      window.open(resp.login_url, '_blank');
    } catch (err) {
      setError(parseError(err));
    } finally {
      setConnectingAilos(false);
    }
  }

  async function handleCreateAvulsa() {
    if (!token || !canEdit) return;
    setModalError('');
    if (!newBillingForm.client_id || !newBillingForm.amount || !newBillingForm.due_date) {
      setModalError('Cliente, valor e vencimento são obrigatórios.');
      return;
    }
    setProcessing(true);
    try {
      const nova = await apiFetch<Billing>('/billings/', {
        method: 'POST',
        body: JSON.stringify({
          client_id: Number(newBillingForm.client_id),
          title: newBillingForm.title.trim() || 'COBRANÇA AVULSA',
          billing_type: 'avulsa',
          amount: Number(newBillingForm.amount.replace(',', '.')),
          due_date: newBillingForm.due_date,
          notes: newBillingForm.notes.trim() || null,
        }),
      }, token);
      setNewBillingModal(false);
      setNewBillingForm({ client_id: '', title: '', amount: '', due_date: '', notes: '' });
      setFeedback(`Cobrança avulsa #${nova.id} criada. Escolha Ailos ou Sicredi para emitir o boleto pelo detalhe.`);
      await loadData(token);
      setSelectedBilling(nova);
    } catch (err) { setModalError(parseError(err)); } finally { setProcessing(false); }
  }

  // Boleto registrado com a data errada: substitui por cobrança nova, sem
  // boleto, na data certa; o antigo vai para a baixa pendente.
  async function handleCorrigirVencimento(dueDate: string, justificativa: string) {
    if (!token || !selectedBilling || !canEdit) return;
    setProcessing(true);
    try {
      const nova = await apiFetch<Billing>(`/billings/${selectedBilling.id}/corrigir-vencimento`, {
        method: 'POST',
        body: JSON.stringify({ due_date: dueDate, reason: justificativa, confirmar_boleto_ailos: true }),
      }, token);
      setFeedback(`Cobrança #${nova.id} criada com vencimento ${formatDate(nova.due_date)}. Escolha Ailos ou Sicredi para emitir. O boleto antigo está na lista de baixa pendente.`);
      await loadData(token);
      loadPendenciasBancarias(token);
      setSelectedBilling(nova);
    } catch (err) {
      throw new Error(parseError(err));
    } finally {
      setProcessing(false);
    }
  }

  async function handleCancel() {
    if (!token || !selectedBilling || !canEdit) return;
    const reason = window.prompt('Informe a justificativa para cancelamento:', '');
    if (!reason) return;
    // Cancelar libera o mês localmente; o aviso bancário continua obrigatório.
    const liberar_competencia = TIPOS_MENSALIDADE.includes(selectedBilling.billing_type)
      && !!selectedBilling.contract_id;
    setProcessing(true);
    try {
      // Boleto registrado ou título que substitui outros: o backend pede
      // confirmação (409) e a chamada é repetida só se o operador aceitar.
      const { cancelada, flags } = await cancelarComConfirmacoes(
        (confirmacoes) => apiFetch(
          `/billings/${selectedBilling.id}/cancel`,
          { method: 'POST', body: JSON.stringify(corpoCancelamento(reason, liberar_competencia, confirmacoes)) },
          token,
        ),
        (mensagem) => window.confirm(mensagem),
      );
      if (!cancelada) return;
      setFeedback((flags.reverter_substituicao
        ? 'Cobrança cancelada; as cobranças que ela substituía foram reabertas.'
        : 'Cobrança cancelada no MasterSat.')
        + (liberar_competencia ? ' O mês ficou livre para um novo carnê ou fechamento.' : '')
        + (flags.confirmar_boleto_ailos
          ? ' Providencie a baixa do boleto no site do Sicredi ou da Ailos, conforme o banco do boleto: o cancelamento no MasterSat não cancela o título no banco.'
          : ''));
      loadPendenciasBancarias(token);
      await loadData(token);
    } catch (err) { setError(parseError(err)); } finally { setProcessing(false); }
  }

  async function handleLiberarCompetencia() {
    if (!token || !selectedBilling || !canEdit) return;
    // Boleto ainda ativo no banco: o mês é liberado mesmo assim, com o aviso.
    const avisoBanco = selectedBilling.titulo_bancario?.estado === 'registrado'
      ? `Providencie a baixa do boleto no ${selectedBilling.titulo_bancario.canal === 'sicredi_api' ? 'site do Sicredi' : 'site da Ailos'}. A liberação no MasterSat não cancela o título no banco.`
      : '';
    const justificativa = window.prompt(
      `Liberar a competência ${selectedBilling.period_label ?? ''} desta cobrança cancelada para nova cobrança?\n\n`
      + (avisoBanco ? `${avisoBanco}\n\n` : '') + 'Informe o motivo:',
      '',
    );
    if (!justificativa || justificativa.trim().length < 3) return;
    setProcessing(true);
    try {
      const atualizada = await apiFetch<Billing>(
        `/billings/${selectedBilling.id}/liberar-competencia`,
        { method: 'POST', body: JSON.stringify({ justificativa: justificativa.trim(), confirmar_baixa_origem: true }) },
        token,
      );
      setSelectedBilling(atualizada);
      setFeedback(`Competência ${atualizada.period_label ?? ''} liberada: o mês pode ser cobrado de novo.${avisoBanco ? ` ${avisoBanco}` : ''}`);
      await loadData(token);
    } catch (err) { setError(parseError(err)); } finally { setProcessing(false); }
  }

  // Exclusão lógica de cobrança cancelada (regras em lib/exclusao-cobranca).
  async function handleExcluirCancelada() {
    if (!token || !selectedBilling || !canEdit || motivoBloqueioExclusao(selectedBilling)) return;
    if (!window.confirm(mensagemConfirmacaoExclusao(selectedBilling))) return;
    const billingId = selectedBilling.id;
    setProcessing(true);
    try {
      const { excluida, reabertas } = await excluirComConfirmacoes(
        (reverter) => apiFetch<{ reabertas?: number[] }>(
          `/billings/${billingId}${reverter ? '?reverter_substituicao=true' : ''}`,
          { method: 'DELETE' },
          token,
        ),
        (mensagem) => window.confirm(mensagem),
      );
      if (!excluida) return;
      setSelectedBilling(null);
      setFeedback(reabertas.length
        ? `Cobrança #${billingId} excluída; ${reabertas.length} cobrança(s) original(is) reaberta(s).`
        : `Cobrança #${billingId} excluída.`);
      await loadData(token);
    } catch (err) { setError(parseError(err)); } finally { setProcessing(false); }
  }

  async function handleEmitirNfse() {
    if (!token || !selectedBilling || !canEdit || nfseLoading || !podeEmitirNfse(nfse)) return;
    setNfseLoading(true);
    setError('');
    try {
      const result = await apiFetch<Nfse>(`/nfse/emitir/${selectedBilling.id}`, { method: 'POST' }, token);
      setNfse(result);
      setFeedback(
        result.status === 'emitida'
          ? `NFS-e ${result.numero_nfse} emitida com sucesso.`
          : result.status === 'desconhecido'
            ? 'Desfecho fiscal desconhecido. Consulte o resultado antes de qualquer nova tentativa.'
          : result.status === 'erro'
            ? `Falha ao emitir NFS-e: ${result.erro_mensagem ?? 'erro desconhecido'}`
            : `NFS-e em processamento (protocolo ${result.protocolo}).`,
      );
    } catch (err) {
      setError(parseError(err));
      // A recusa fiscal também vem como erro HTTP: vale o estado gravado.
      setNfse(await estadoAposFalhaNaEmissao(
        () => apiFetch<Nfse>(`/nfse/${selectedBilling.id}`, {}, token),
        { billing_id: selectedBilling.id, status: 'desconhecido',
          erro_mensagem: 'A resposta da emissão não foi confirmada. Consulte o resultado.' },
      ));
    } finally { setNfseLoading(false); }
  }

  // Abre o PDF da nota (DANFSe gerado por nós a partir do XML) em nova aba, em
  // vez de mandar o operador para a consulta pública do governo.
  async function abrirNotaPdf(billingId: number) {
    if (!token) return;
    try {
      const resp = await apiFetchResponse(`/nfse/${billingId}/danfse-local`, {}, token);
      entregarArquivo(await resp.blob(), `nfse-${billingId}.pdf`, { emNovaAba: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao abrir a nota fiscal');
    }
  }

  async function handleConsultarNfse() {
    if (!token || !selectedBilling) return;
    setNfseLoading(true);
    try {
      const result = await apiFetch<Nfse>(`/nfse/consultar/${selectedBilling.id}`, { method: 'POST' }, token);
      setNfse(result);
    } catch (err) { setError(parseError(err)); } finally { setNfseLoading(false); }
  }

  // Registra o boleto na Ailos (linha digitável/QR oficiais) e baixa o PDF já
  // com os dados registrados. Idempotente no backend: re-clicar não duplica.
  async function handleGerarBoleto() {
    if (!token || !selectedBilling || !canEdit) return;
    setBoletoLoading(true);
    setError('');
    try {
      const boleto = await apiFetch<{ linha_digitavel?: string | null; status_ailos?: string | null }>(
        '/ailos/boletos',
        { method: 'POST', body: JSON.stringify({ billing_id: selectedBilling.id }) },
        token,
      );
      await downloadProtectedFile(`/boletos/${selectedBilling.id}/pdf`, token, `${nomeArquivoCliente(selectedBilling.payer_name ?? selectedBilling.client_name, selectedBilling.due_date)}.pdf`);
      setFeedback(
        boleto.linha_digitavel
          ? `Boleto registrado na Ailos. Linha digitável: ${boleto.linha_digitavel}`
          : 'Boleto registrado na Ailos.',
      );
    } catch (err) { setError(parseError(err)); } finally { setBoletoLoading(false); }
  }

  // Consulta a Ailos e, se o boleto estiver pago, dá baixa na cobrança.
  async function handleVerificarPagamento() {
    if (!token || !selectedBilling || !canEdit) return;
    setBoletoLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ pago: boolean; mensagem: string }>(
        `/ailos/boletos/${selectedBilling.id}/verificar-pagamento`,
        { method: 'POST' },
        token,
      );
      setFeedback(res.mensagem);
      if (res.pago) {
        setSelectedBilling(null);
        await loadData(token);
      }
    } catch (err) { setError(parseError(err)); } finally { setBoletoLoading(false); }
  }

  // Sicredi: registra pela API e imprime no mesmo layout MasterSat da Ailos.
  // Idempotente no backend: re-clicar não duplica o título.
  async function handleGerarBoletoSicredi() {
    if (!token || !selectedBilling || !canEdit) return;
    setBoletoLoading(true);
    setError('');
    try {
      const boleto = await apiFetch<{ linha_digitavel?: string | null; nosso_numero: string }>(
        '/sicredi/boletos',
        { method: 'POST', body: JSON.stringify({ billing_id: selectedBilling.id }) },
        token,
      );
      setFeedback(
        boleto.linha_digitavel
          ? `Boleto registrado no Sicredi (nosso número ${boleto.nosso_numero}). Linha digitável: ${boleto.linha_digitavel}`
          : 'Boleto registrado no Sicredi.',
      );
      try {
        await downloadProtectedFile(`/boletos/${selectedBilling.id}/pdf`, token, `${nomeArquivoCliente(selectedBilling.payer_name ?? selectedBilling.client_name, selectedBilling.due_date)}.pdf`);
      } catch {
        setFeedback(`Boleto registrado no Sicredi (nosso número ${boleto.nosso_numero}). O PDF ainda não está disponível. Use “PDF do boleto (Sicredi)” para tentar baixar novamente.`);
      }
    } catch (err) { setError(parseError(err)); } finally {
      setBoletoLoading(false);
      await loadData(token).catch(() => undefined);
    }
  }

  // Consulta o título no Sicredi: quita se pago, confirma a baixa ou resolve
  // um registro com desfecho desconhecido.
  async function handleConsultarSicredi(billingId: number) {
    if (!token || !canEdit) return;
    setBoletoLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ mensagem: string; quitada?: boolean }>(`/sicredi/boletos/${billingId}/consultar`, { method: 'POST' }, token);
      setFeedback(res.mensagem);
      if (res.quitada) setSelectedBilling(null);
      await loadData(token);
    } catch (err) { setError(parseError(err)); } finally { setBoletoLoading(false); }
  }

  // Instrução de baixa pela API do Sicredi; a confirmação chega pela consulta.
  async function handleBaixaSicredi(billingId: number) {
    if (!token || !canEdit) return;
    const motivo = window.prompt('Dar baixa no boleto do Sicredi? O título deixa de ser pagável. Informe o motivo:', '');
    if (!motivo || motivo.trim().length < 3) return;
    setProcessing(true);
    setError('');
    try {
      const res = await apiFetch<{ mensagem: string }>(`/sicredi/boletos/${billingId}/baixa`, { method: 'POST', body: JSON.stringify({ motivo: motivo.trim() }) }, token);
      setFeedback(res.mensagem);
      await loadData(token);
    } catch (err) { setError(parseError(err)); } finally { setProcessing(false); }
  }

  /* ─────────────────────────────────────────────────────────────── */
  return (
    <PageShell title="Financeiro" description="Gestão financeira com KPIs, cobranças, inadimplência e cadastro de planos e contratos.">

      <Modal open={pendenciasModal} onClose={() => { if (!processing) setPendenciasModal(false); }}
        title="Pendências bancárias" subtitle="Conferência com a Ailos" size="xl"
        description="Acompanhe registros sem confirmação, baixas pendentes no banco e divergências de pagamento."
        footer={<div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={!token || pendenciasLoading || processing} onClick={() => token && loadPendenciasBancarias(token)}>
            {pendenciasLoading ? 'Atualizando…' : 'Atualizar pendências'}
          </Button>
          <Button disabled={processing} onClick={() => setPendenciasModal(false)}>Fechar</Button>
        </div>}>
        <div className="space-y-4">
          {(pendenciasError || error) && <ErrorBanner message={pendenciasError || error} />}
          {feedback && <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{feedback}</p>}
          {pendenciasLoading && <p role="status" className="text-sm text-slate-500">Atualizando pendências bancárias…</p>}
          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-widest text-slate-500">
                Pendências bancárias ({pendenciasBancarias.length})
              </p>
              {conciliacao && (
                <p className="text-xs text-slate-500">
                  Conciliação: {conciliacao.carteira_monitorada} título(s) acompanhados · consulta mais antiga há {conciliacao.atraso_max_horas}h · carteira inteira em ~{conciliacao.janela_estimada_horas}h
                  {conciliacao.alerta_atraso && <span className="ml-1 font-semibold text-rose-600"> — ATRASADA</span>}
                </p>
              )}
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {pendenciasBancarias.map(p => {
                const t = descreverTitulo({ estado: p.estado, nosso_numero: p.nosso_numero, baixa_status: (p.baixa_status as TituloBancario['baixa_status']) ?? null, pendencia: p.pendencia });
                return (
                  <div key={p.billing_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium">#{p.billing_id} · {p.cliente ?? '—'} · {formatCurrency(p.valor)} · venc. {formatDate(p.vencimento)}</p>
                      <p className="text-xs text-slate-500">
                        {p.pendencia ? (ROTULO_PENDENCIA[p.pendencia] ?? p.pendencia) : t.rotulo}
                        {p.baixa_status === 'pendente' && ' · baixa pendente no banco'}
                        {p.billing_removida ? ' · cobrança removida' : ` · cobrança ${p.billing_status}`}
                        {p.ultima_consulta_erro && ` · última consulta falhou`}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      {podeConsultarDesfecho({ estado: p.estado }) && (
                        <Button variant="secondary" className="px-3 py-1.5 text-xs" disabled={!canEdit || processing} onClick={() => handleConsultarDesfecho(p.billing_id)}>Consultar</Button>
                      )}
                      {user?.role === 'admin' && p.baixa_status === 'pendente' && !['pendente', 'vencida'].includes(p.billing_status) && (
                        <Button variant="secondary" className="px-3 py-1.5 text-xs" disabled={processing} onClick={() => handleConfirmarBaixa(p.billing_id)}>Confirmar baixa</Button>
                      )}
                      {p.pendencia && (
                        <Button variant="secondary" className="px-3 py-1.5 text-xs" disabled={!canEdit || processing} onClick={() => handleResolverPendencia(p.billing_id)}>Encerrar</Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          {!pendenciasLoading && !pendenciasError && !pendenciasBancarias.length && (
            <EmptyState icon={CheckCircle2} title="Nenhuma pendência bancária" description="Não há títulos que precisem de conferência manual neste momento." />
          )}
        </div>
      </Modal>

      {/* Feedback / error toasts */}
      {(guardError || error || feedback) && (
        <div className="mb-4 space-y-3">
          {(guardError || error) && <ErrorBanner message={guardError || error} />}
          {feedback && <p className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{feedback}</p>}
        </div>
      )}

      {/* Sessão Ailos caída = emissão de boletos parada — reconexão em 2 cliques */}
      {ailosStatus && ailosStatus.cooperado_status !== 'authorized' && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-300">
          <span className="font-semibold">⚠ Sessão Ailos desconectada — a emissão de boletos está parada.</span>
          {user?.role === 'admin' ? (
            <>
              <Button
                onClick={handleReconnectAilos}
                disabled={connectingAilos}
                className="!py-1.5 text-xs"
              >
                {connectingAilos ? 'Gerando link…' : 'Reconectar Ailos'}
              </Button>
              <span className="text-xs">
                Abre o login do cooperado em nova aba — após autorizar, clique em
              </span>
              <button
                type="button"
                onClick={refreshAilosStatus}
                className="text-xs font-semibold underline hover:text-amber-900 dark:hover:text-amber-200"
              >
                Verificar conexão
              </button>
            </>
          ) : (
            <span className="text-xs">Peça a um administrador para reconectar (botão disponível no perfil admin).</span>
          )}
        </div>
      )}
      {guardLoading && <p className="mb-4 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">Validando sessão...</p>}

      {/* ── 1. Inadimplência alert — aparece APENAS quando há cobranças vencidas ── */}
      {(summary?.overdue_billings ?? 0) > 0 && (
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-rose-200 bg-rose-50 px-5 py-4 dark:border-rose-900/40 dark:bg-rose-950/30">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
            <div>
              <p className="font-semibold text-rose-700 dark:text-rose-300">
                {delinquents.length} cliente{delinquents.length !== 1 ? 's' : ''} com cobranças vencidas
              </p>
              <p className="mt-0.5 text-sm text-rose-600 dark:text-rose-400">
                {summary?.overdue_billings ?? 0} cobrança{(summary?.overdue_billings ?? 0) !== 1 ? 's' : ''} em atraso
                {' · '}Total: <strong>{formatCurrency(summary?.overdue_amount ?? 0)}</strong>
              </p>
            </div>
          </div>
          <Button
            variant="danger"
            className="shrink-0"
            onClick={() => {
              setBillingView('alert');
              if (activeTab !== 'overview') switchTab('overview');
              setTimeout(() => document.getElementById('billing-section')?.scrollIntoView({ behavior: 'smooth' }), 100);
            }}
          >
            Ver cobranças
          </Button>
        </div>
      )}

      {/* ── 2. Tab navigation ── */}
      <div className="mb-4 flex flex-wrap items-center justify-end gap-2">
        {conciliacao?.alerta_atraso && <span className="text-xs font-medium text-rose-600 dark:text-rose-400">Conciliação bancária atrasada</span>}
        {pendenciasError && <span className="text-xs text-amber-700 dark:text-amber-300">Não foi possível atualizar as pendências</span>}
        <PixAutomaticoPainel token={token} />
        <Button type="button" variant="secondary" aria-haspopup="dialog" onClick={() => setPendenciasModal(true)}>
          <Banknote aria-hidden="true" className="h-4 w-4" />
          Pendências bancárias
          <span className="ml-1 rounded-md bg-amber-50 px-2 py-0.5 text-xs font-semibold tabular-nums text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            {pendenciasLoading || pendenciasError ? '—' : pendenciasBancarias.length}
          </span>
        </Button>
      </div>
      <div
        role="tablist"
        aria-label="Seções do Financeiro"
        className="mb-6 flex gap-1 rounded-2xl border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-900/60"
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
          e.preventDefault();
          const idx = TAB_ORDER.indexOf(activeTab);
          const next =
            e.key === 'Home' ? 0
            : e.key === 'End' ? TAB_ORDER.length - 1
            : e.key === 'ArrowLeft' ? (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length
            : (idx + 1) % TAB_ORDER.length;
          const nextTab = TAB_ORDER[next];
          switchTab(nextTab);
          document.getElementById(`financeiro-tab-${nextTab}`)?.focus();
        }}
      >
        {TAB_ORDER.map((tab) => (
          <button
            key={tab}
            type="button"
            id={`financeiro-tab-${tab}`}
            role="tab"
            aria-selected={activeTab === tab}
            aria-controls={`financeiro-panel-${tab}`}
            tabIndex={activeTab === tab ? 0 : -1}
            onClick={() => switchTab(tab)}
            className={[
              'flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all',
              activeTab === tab
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200',
            ].join(' ')}
          >
            {tab === 'menu' ? 'Menu' : tab === 'overview' ? 'Visão Geral' : tab === 'management' ? 'Planos e Contratos' : 'Contas a Pagar'}
          </button>
        ))}
      </div>

      {/* ══════════════════════════════════════════════════════════════
          TAB: Menu (grade de atalhos no padrão do sistema de referência)
      ══════════════════════════════════════════════════════════════ */}
      {activeTab === 'menu' && (
        <section id="financeiro-panel-menu" role="tabpanel" aria-labelledby="financeiro-tab-menu" tabIndex={0} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {([
            { label: 'Fechamento', Icon: Lock, run: () => { window.location.href = '/fechamento'; } },
            { label: 'Alterar situação boleto', Icon: PenSquare, run: () => setCarteiraMode('situacao') },
            { label: 'Alterar situação boleto em lote', Icon: ListChecks, run: () => setCarteiraMode('situacao-lote') },
            { label: 'Manutenção de título', Icon: Banknote, run: () => setCarteiraMode('manutencao') },
            { label: 'Manutenção de título em lote', Icon: Layers, run: () => setCarteiraMode('manutencao-lote') },
            { label: 'Enviar boletos via e-mail / WhatsApp', Icon: Mail, run: () => setEnvioModal(true) },
            { label: 'Módulo de Gestor Financeiro (MGF)', Icon: PieChart, run: () => switchTab('overview') },
            { label: 'Emitir boleto avulso', Icon: Barcode, run: () => { setModalError(''); setNewBillingModal(true); } },
            { label: 'Gerar carnê', Icon: BookText, run: openCarneModal },
            { label: 'Planos e Serviços (tabela de preços)', Icon: Tags, run: () => switchTab('management') },
            { label: 'Contas a Pagar', Icon: Wallet, run: () => switchTab('payables') },
            { label: 'Contas a Receber', Icon: Coins, run: () => setCarteiraMode('full') },
            { label: 'Cadastrar Contas', Icon: FilePlus, run: () => { setModalError(''); setPayableModal(true); } },
          ] as { label: string; Icon: React.ElementType; run: () => void }[]).map(({ label, Icon, run }) => (
            <button
              key={label}
              type="button"
              onClick={run}
              className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-8 text-center text-sm font-semibold text-slate-700 shadow-sm transition hover:border-brand-400 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-brand-500"
            >
              <Icon className="h-6 w-6 text-slate-500 dark:text-slate-400" />
              {label}
            </button>
          ))}
        </section>
      )}

      {/* ══════════════════════════════════════════════════════════════
          TAB: Visão Geral
      ══════════════════════════════════════════════════════════════ */}
      {activeTab === 'overview' && (
        <div id="financeiro-panel-overview" role="tabpanel" aria-labelledby="financeiro-tab-overview" tabIndex={0}>
          <section className="space-y-6">
            {/* CNAB export buttons */}
            {token && canEdit && (
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="text-2xs font-semibold uppercase tracking-widest text-slate-500">Exportar remessa:</span>
                {(['cnab400', 'cnab240'] as const).map(fmt => (
                  <button
                    key={fmt}
                    type="button"
                    // Canal sem homologação fica desligado no backend (FIN-07):
                    // a tela mostra o motivo em vez de oferecer um arquivo que
                    // o sistema não concilia.
                    disabled={canais ? !canais[fmt].habilitado : false}
                    title={canais && !canais[fmt].habilitado ? `Indisponível: ${canais[fmt].motivo ?? ''}` : undefined}
                    onClick={async () => {
                      try {
                        const resp = await fetch(
                          `${API_URL.replace(/\/+$/, '')}/boletos/${fmt}`,
                          { method: 'POST', headers: { Authorization: `Bearer ${token}` } }
                        );
                        if (!resp.ok) {
                          const corpo = await resp.json().catch(() => null);
                          const detalhe = corpo?.detail;
                          throw new Error(typeof detalhe === 'string' ? detalhe : detalhe?.message ?? `Erro ${resp.status}`);
                        }
                        const blob = await resp.blob();
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `remessa_${fmt}_${new Date().toISOString().slice(0, 10)}.rem`;
                        a.click();
                        URL.revokeObjectURL(url);
                      } catch (e) {
                        setError(e instanceof Error ? e.message : `Erro ao gerar ${fmt}`);
                      }
                    }}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  >
                    ⬇ {fmt.toUpperCase()}
                  </button>
                ))}
                {canais && !canais.cnab240.habilitado && (
                  <span className="text-2xs text-slate-500">CNAB indisponível até homologação — emita pela Ailos.</span>
                )}
              </div>
            )}

            {/* Billing table */}
            <BillingTableSection
              billings={billings}
              loading={loading}
              error={error}
              billingView={billingView}
              billingSearch={billingSearch}
              billingStatusFilter={billingStatusFilter}
              billingDueMonth={billingDueMonth}
              billingClosingMonth={billingClosingMonth}
              billingClosureBatchId={billingClosureBatchId}
              billingBoletoFilter={billingBoletoFilter}
              billingNfseFilter={billingNfseFilter}
              onViewToggle={() => setBillingView(billingView === 'alert' ? 'all' : 'alert')}
              onSearchChange={setBillingSearch}
              onStatusFilterChange={setBillingStatusFilter}
              onDueMonthChange={mes => { setBillingDueMonth(mes); setSelectedBillingIds([]); }}
              onClosingMonthChange={mes => { setBillingClosingMonth(mes); setSelectedBillingIds([]); }}
              onClosureBatchIdChange={lote => { setBillingClosureBatchId(lote); setBillingView('all'); setSelectedBillingIds([]); }}
              onBoletoFilterChange={valor => { setBillingBoletoFilter(valor); setSelectedBillingIds([]); }}
              onNfseFilterChange={valor => { setBillingNfseFilter(valor); setSelectedBillingIds([]); }}
              onRefresh={() => token && loadData(token)}
              onSelect={b => setSelectedBilling(b)}
              selectedId={selectedBilling?.id}
              onNewBilling={canEdit ? () => { setModalError(''); setNewBillingModal(true); } : undefined}
              batchIds={selectedBillingIds}
              onBatchIdsChange={canEdit ? setSelectedBillingIds : undefined}
              onBatchReceive={() => setBatchReceiveModal(true)}
              onBatchCancel={() => openBillingBatch('cancelar')}
              onBatchDelete={() => openBillingBatch('excluir')}
              onBatchMaint={() => { setModalError(''); setBatchMaintModal(true); }}
              onBatchEmit={abrirEmissaoLote}
              batchBusy={!!batchBoletoAction || processing}
              batchProgress={batchBoletoProgress}
            />

            {/* ── Indicadores + gráficos no rodapé ── */}
            <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
              <div>
                <StatCard label="Recebido no mês" value={formatCurrency(summary?.paid_this_month ?? 0)} hint="Receita consolidada" tone="success" icon={<TrendingUp className="h-5 w-5" />} />
                {monthlyVariation !== null ? (
                  <p className={`mt-1.5 text-xs font-semibold ${monthlyVariation >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    {monthlyVariation >= 0 ? '↑' : '↓'} {Math.abs(monthlyVariation).toFixed(1)}% vs mês anterior
                  </p>
                ) : (
                  <p className="mt-1.5 text-xs text-slate-500">— vs mês anterior</p>
                )}
              </div>
              <div>
                <StatCard label="Pendentes" value={summary?.pending_billings ?? 0} hint={formatCurrency(summary?.pending_amount ?? 0)} tone="brand" icon={<Clock className="h-5 w-5" />} />
                <p className="mt-1.5 text-xs text-slate-500">— vs mês anterior</p>
              </div>
              <div>
                <StatCard label="Vencidas" value={summary?.overdue_billings ?? 0} hint={formatCurrency(summary?.overdue_amount ?? 0)} tone="danger" icon={<AlertTriangle className="h-5 w-5" />} />
                <p className="mt-1.5 text-xs text-slate-500">— vs mês anterior</p>
              </div>
              <div>
                <StatCard label="Contratos ativos" value={summary?.active_contracts ?? 0} hint={`${summary?.active_plans ?? 0} plano(s) em uso`} icon={<FileText className="h-5 w-5" />} />
                <p className="mt-1.5 text-xs text-slate-500">— vs mês anterior</p>
              </div>
            </div>

            <Card>
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-5 dark:border-slate-800 dark:bg-slate-950/60">
                  <p className="mb-1 text-xs font-bold uppercase tracking-widest text-slate-500">Faturamento mensal</p>
                  <p className="mb-3 text-xs text-slate-500">Recebido por mês de pagamento (caixa) · comparado ao emitido por vencimento, sem canceladas</p>
                  <BarChart
                    items={revenue.slice(-8).map(r => ({ label: r.label, value: r.total_received, secondaryValue: r.total_billed }))}
                    formatValue={formatCurrency}
                    height={220}
                    emptyMessage="Sem dados de faturamento."
                  />
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-5 dark:border-slate-800 dark:bg-slate-950/60">
                  <p className="mb-3 text-xs font-bold uppercase tracking-widest text-slate-500">
                    Clientes inadimplentes{delinquents.length > 0 ? ` (${delinquents.length})` : ''}
                  </p>
                  <div className="space-y-2">
                    {error ? (
                      <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                        <AlertTriangle className="h-4 w-4 text-amber-500" />
                        Não foi possível carregar — veja o erro acima.
                      </div>
                    ) : delinquents.length === 0 ? (
                      <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                        <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                        Nenhum cliente inadimplente no momento.
                      </div>
                    ) : delinquents.slice(0, 5).map(item => (
                      <div key={item.client_id} className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm dark:border-slate-800 dark:bg-slate-900">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-slate-900 dark:text-white">{item.client_name}</p>
                          <p className="text-xs text-slate-500">{item.overdue_count} cobrança(s) vencida(s)</p>
                        </div>
                        <span className="ml-3 shrink-0 font-bold text-rose-600 dark:text-rose-400">{formatCurrency(item.total_open)}</span>
                      </div>
                    ))}
                    {delinquents.length > 5 && (
                      <p className="text-xs text-slate-500">+ {delinquents.length - 5} outros clientes</p>
                    )}
                  </div>
                </div>
              </div>
            </Card>
          </section>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════
          TAB: Planos e Contratos
      ══════════════════════════════════════════════════════════════ */}
      {activeTab === 'management' && (
        <section id="financeiro-panel-management" role="tabpanel" aria-labelledby="financeiro-tab-management" tabIndex={0} className="space-y-6">
          {/* Quick actions */}
          <Card>
            <SectionHeader
              eyebrow="Ações rápidas"
              title="Cadastros e lançamentos"
              actions={
                <div className="flex flex-wrap gap-2">
                  <Button onClick={openCreatePlan} variant="secondary">Novo plano</Button>
                  <Button onClick={openCreateProduct} variant="secondary">Novo serviço</Button>
                  <Button onClick={() => setChargeModal(true)}>Novo lançamento</Button>
                </div>
              }
            />
          </Card>

          {/* ── 2. Plans table with RowMenu + sort ── */}
          <Card>
            <div className="mb-3 flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-500">
                Planos ({plans.length})
              </p>
              <Button variant="secondary" onClick={openCreatePlan} className="text-xs px-3 py-1.5">
                Adicionar plano
              </Button>
            </div>
            {error ? (
              <EmptyState icon={AlertTriangle} tone="warning" title="Não foi possível carregar os planos" description="Veja o erro acima e tente novamente." />
            ) : plans.length === 0 ? (
              <EmptyState title="Nenhum plano" description="Crie o primeiro plano de serviço." />
            ) : (
              <Table>
                <TableHead>
                  <th
                    className="cursor-pointer select-none py-3 pl-4 pr-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-500 hover:text-slate-700"
                    onClick={() => togglePlanSort('name')}
                  >
                    Nome <SortIndicator field="name" />
                  </th>
                  <Th>Periodicidade</Th>
                  <th
                    className="cursor-pointer select-none px-3 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-500 hover:text-slate-700"
                    onClick={() => togglePlanSort('price')}
                  >
                    Valor <SortIndicator field="price" />
                  </th>
                  <th
                    className="cursor-pointer select-none px-3 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-500 hover:text-slate-700"
                    onClick={() => togglePlanSort('active_contracts')}
                  >
                    Contratos <SortIndicator field="active_contracts" />
                  </th>
                  <Th className="w-12" />
                </TableHead>
                <TableBody>
                  {sortedPlans.map(p => (
                    <Tr key={p.id}>
                      <Td><p className="font-medium">{p.name}</p></Td>
                      <Td>{intervalLabel(p.billing_interval_months)}</Td>
                      <Td className="font-mono">{formatCurrency(p.price)}</Td>
                      <Td>
                        <Badge variant={p.active ? 'success' : 'default'}>
                          {p.active ? 'Ativo' : 'Inativo'} · {p.active_contracts}
                        </Badge>
                      </Td>
                      <Td>
                        <div className="flex justify-end">
                          {canEdit && <RowMenu onEdit={() => openEditPlan(p)} onDelete={() => handleDeletePlan(p)} disabled={processing} />}
                        </div>
                      </Td>
                    </Tr>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>

          {/* ── Serviços / produtos: catálogo com preço-base editável ── */}
          <Card>
            <div className="mb-3 flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-slate-500">
                  Serviços e produtos ({serviceProducts.length})
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Preço-base de cada serviço (instalação, desinstalação, visita técnica…). O valor pode ser ajustado no lançamento.
                </p>
              </div>
              <Button variant="secondary" onClick={openCreateProduct} className="text-xs px-3 py-1.5">
                Adicionar serviço
              </Button>
            </div>
            {error ? (
              <EmptyState icon={AlertTriangle} tone="warning" title="Não foi possível carregar os serviços" description="Veja o erro acima e tente novamente." />
            ) : serviceProducts.length === 0 ? (
              <EmptyState title="Nenhum serviço" description="Cadastre os serviços cobrados (instalação, desinstalação, visita técnica…)." />
            ) : (
              <Table>
                <TableHead>
                  <Th>Nome</Th>
                  <Th>Categoria</Th>
                  <Th>Preço base</Th>
                  <Th>Parcelamento</Th>
                  <Th>Automático</Th>
                  <Th>Situação</Th>
                  <Th className="w-12" />
                </TableHead>
                <TableBody>
                  {[...serviceProducts]
                    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
                    .map(sp => (
                      <Tr key={sp.id}>
                        <Td>
                          <p className="font-medium">{sp.name}</p>
                          {sp.description && <p className="text-xs text-slate-500">{sp.description}</p>}
                        </Td>
                        <Td className="text-xs capitalize">{sp.category || '—'}</Td>
                        <Td className="font-mono font-semibold">{formatCurrency(sp.default_price)}</Td>
                        <Td className="text-xs">{sp.allow_installments ? 'Permite' : 'À vista'}</Td>
                        <Td className="text-xs">{sp.auto_add_on_uninstall ? 'Na desinstalação' : '—'}</Td>
                        <Td>
                          <Badge variant={sp.active ? 'success' : 'default'}>{sp.active ? 'Ativo' : 'Inativo'}</Badge>
                        </Td>
                        <Td>
                          <div className="flex justify-end">
                            {canEdit && <RowMenu onEdit={() => openEditProduct(sp)} onDelete={() => handleDeleteProduct(sp)} disabled={processing} />}
                          </div>
                        </Td>
                      </Tr>
                    ))}
                </TableBody>
              </Table>
            )}
          </Card>

          {/* ── 3. Contratos: gerar o termo de adesão para o cliente assinar ── */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-slate-500">Contratos</p>
                <p className="mt-1 max-w-xl text-sm text-slate-500 dark:text-slate-400">
                  Gere o termo de adesão com campos editáveis no PDF. O <strong>plano</strong>, a <strong>vigência</strong> e as
                  <strong> taxas</strong> vêm preenchidos. A assinatura da MasterSat configurada no painel já aparece;
                  o cliente preenche e assina sua parte. Depois, guarde o assinado em <strong>Clientes → contrato</strong>.
                </p>
              </div>
              <Button variant="secondary" onClick={openCreateContract} className="shrink-0">
                Gerar contrato
              </Button>
            </div>
          </Card>
        </section>
      )}

      {/* ══════════════════════════════════════════════════════════════
          TAB: Contas a Pagar
      ══════════════════════════════════════════════════════════════ */}
      {activeTab === 'payables' && (
        <section id="financeiro-panel-payables" role="tabpanel" aria-labelledby="financeiro-tab-payables" tabIndex={0} className="space-y-6">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SectionHeader eyebrow="Contas a Pagar" title="Despesas da empresa" />
              <div className="flex gap-2">
                {canEdit && (
                  <Button onClick={() => { setModalError(''); setPayableModal(true); }} className="text-xs px-3 py-1.5">
                    Cadastrar conta
                  </Button>
                )}
                <select className={fieldClass} style={{ width: 160 }} value={payableStatusFilter} onChange={e => setPayableStatusFilter(e.target.value)}>
                  <option value="">Todas</option>
                  <option value="pendente">Pendentes</option>
                  <option value="paga">Pagas</option>
                  <option value="cancelada">Canceladas</option>
                </select>
              </div>
            </div>

            {(() => {
              const list = payableStatusFilter ? payables.filter(p => p.status === payableStatusFilter) : payables;
              const pendentes = payables.filter(p => p.status === 'pendente');
              const totalPendente = pendentes.reduce((s, p) => s + p.amount, 0);
              const vencidas = pendentes.filter(p => p.overdue_days > 0);
              return (
                <>
                  <div className="mt-3 flex flex-wrap gap-4 text-sm text-slate-500 dark:text-slate-400">
                    <span>A pagar: <strong className="font-mono text-slate-900 dark:text-white">{formatCurrency(totalPendente)}</strong> ({pendentes.length} conta(s))</span>
                    {vencidas.length > 0 && (
                      <span className="text-rose-600 dark:text-rose-400">
                        {vencidas.length} vencida(s): <strong className="font-mono">{formatCurrency(vencidas.reduce((s, p) => s + p.amount, 0))}</strong>
                      </span>
                    )}
                  </div>
                  <div className="mt-4">
                    {list.length === 0 ? (
                      <EmptyState icon={FileText} title="Nenhuma conta" description="Cadastre as despesas da empresa (fornecedores, aluguel, chips…)." />
                    ) : (
                      <Table>
                        <TableHead>
                          <Th>Descrição</Th>
                          <Th>Fornecedor</Th>
                          <Th>Categoria</Th>
                          <Th>Vencimento</Th>
                          <Th>Valor</Th>
                          <Th>Status</Th>
                          <Th className="w-52" />
                        </TableHead>
                        <TableBody>
                          {list.map(p => (
                            <Tr key={p.id}>
                              <Td><p className="font-medium">{p.description}</p></Td>
                              <Td className="text-sm">{p.supplier ?? '—'}</Td>
                              <Td className="text-xs capitalize">{p.category ?? '—'}</Td>
                              <Td>
                                <p className="text-sm">{formatDate(p.due_date)}</p>
                                {p.overdue_days > 0 && <p className="text-xs font-medium text-rose-600 dark:text-rose-400">{p.overdue_days}d atraso</p>}
                              </Td>
                              <Td className="font-mono font-semibold">{formatCurrency(p.amount)}</Td>
                              <Td><Badge variant={p.status === 'paga' ? 'success' : p.status === 'cancelada' ? 'default' : p.overdue_days > 0 ? 'danger' : 'warning'}>{p.status === 'paga' ? 'Paga' : p.status === 'cancelada' ? 'Cancelada' : p.overdue_days > 0 ? 'Vencida' : 'Pendente'}</Badge></Td>
                              <Td>
                                {canEdit && p.status === 'pendente' && (
                                  <div className="flex justify-end gap-2">
                                    <Button onClick={() => { setPayingPayable(p); setPayPayableForm({ payment_date: new Date().toISOString().slice(0, 10), payment_method: 'pix' }); }} className="px-3 py-1.5 text-xs">Pagar</Button>
                                    <Button variant="secondary" onClick={() => handleCancelPayable(p)} className="px-3 py-1.5 text-xs">Cancelar</Button>
                                    <Button variant="secondary" onClick={() => handleDeletePayable(p)} className="px-3 py-1.5 text-xs">Excluir</Button>
                                  </div>
                                )}
                                {/* Paga não é editada nem removida (FIN-08): desfaz por estorno. */}
                                {canEdit && p.status === 'paga' && (
                                  <div className="flex justify-end gap-2">
                                    <Button variant="secondary" onClick={() => handleRefundPayable(p)} className="px-3 py-1.5 text-xs">Estornar</Button>
                                  </div>
                                )}
                              </Td>
                            </Tr>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </div>
                </>
              );
            })()}
          </Card>
        </section>
      )}

      {/* ── Modal: Carteira de cobranças (cards do Menu) ─────────────────────
          IMPORTANTE: renderizado ANTES dos modais de detalhe/receber/ajustar
          para que eles empilhem POR CIMA desta carteira (ordem do DOM). */}
      {(() => {
        const titulos: Record<CarteiraMode, { t: string; s: string; rotulo?: string; lote?: Array<'receive' | 'cancel' | 'delete' | 'maint'> }> = {
          'full':            { t: 'Contas a Receber',                s: 'Carteira completa de cobranças' },
          'situacao':        { t: 'Alterar situação boleto',        s: 'Clique em "Alterar situação" para registrar o pagamento (ou cancelar pelo detalhe)', rotulo: 'Alterar situação' },
          'situacao-lote':   { t: 'Alterar situação em lote',       s: 'Selecione os boletos para receber, cancelar ou excluir em lote', lote: ['receive', 'cancel', 'delete'] },
          'manutencao':      { t: 'Manutenção de título',           s: 'Clique em "Manutenção" para alterar valor/vencimento com justificativa', rotulo: 'Manutenção' },
          'manutencao-lote': { t: 'Manutenção de título em lote',   s: 'Marque os títulos e use "Alterar venc./valor"', lote: ['maint'] },
        };
        const cfg = carteiraMode ? titulos[carteiraMode] : null;
        return (
          <Modal
            open={!!carteiraMode && !batchBillingAction}
            onClose={() => { setCarteiraMode(null); setSelectedBillingIds([]); }}
            title={cfg?.t ?? 'Carteira de cobranças'}
            subtitle={cfg?.s}
            size="2xl"
          >
            <BillingTableSection
              billings={billings}
              loading={loading}
              error={error}
              billingView="all"
              billingSearch={billingSearch}
              billingStatusFilter={billingStatusFilter}
              billingDueMonth={billingDueMonth}
              billingClosingMonth={billingClosingMonth}
              billingClosureBatchId={billingClosureBatchId}
              billingBoletoFilter={billingBoletoFilter}
              billingNfseFilter={billingNfseFilter}
              onViewToggle={() => {}}
              onSearchChange={setBillingSearch}
              onStatusFilterChange={setBillingStatusFilter}
              onDueMonthChange={mes => { setBillingDueMonth(mes); setSelectedBillingIds([]); }}
              onClosingMonthChange={mes => { setBillingClosingMonth(mes); setSelectedBillingIds([]); }}
              onClosureBatchIdChange={lote => { setBillingClosureBatchId(lote); setBillingView('all'); setSelectedBillingIds([]); }}
              onBoletoFilterChange={valor => { setBillingBoletoFilter(valor); setSelectedBillingIds([]); }}
              onNfseFilterChange={valor => { setBillingNfseFilter(valor); setSelectedBillingIds([]); }}
              onRefresh={() => token && loadData(token)}
              onSelect={carteiraRowSelect}
              selectedId={selectedBilling?.id}
              onNewBilling={canEdit ? () => { setModalError(''); setNewBillingModal(true); } : undefined}
              batchIds={selectedBillingIds}
              onBatchIdsChange={canEdit && (carteiraMode === 'full' || carteiraMode?.endsWith('-lote')) ? setSelectedBillingIds : undefined}
              onBatchReceive={() => setBatchReceiveModal(true)}
              onBatchCancel={() => openBillingBatch('cancelar')}
              onBatchDelete={() => openBillingBatch('excluir')}
              onBatchMaint={() => { setModalError(''); setBatchMaintModal(true); }}
              onBatchEmit={abrirEmissaoLote}
              batchBusy={!!batchBoletoAction || processing}
              batchProgress={batchBoletoProgress}
              batchActions={cfg?.lote}
              rowActionLabel={cfg?.rotulo}
            />
          </Modal>
        );
      })()}

      <BillingBatchModal action={batchBillingAction} ids={batchBillingIds} token={token}
        onClose={() => setBatchBillingAction(null)} onCompleted={completeBillingBatch} />

      {/* ── Modals (unchanged) ── */}

      <Modal open={!!selectedBilling} onClose={() => { if (!processing) setSelectedBilling(null); }} title={selectedBilling?.title ?? selectedBilling?.payer_name ?? selectedBilling?.client_name ?? 'Cobrança'} subtitle="Detalhes da cobrança" size="md">
        {selectedBilling && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              {([
                ['Cliente atendido', selectedBilling.client_name ?? '—'],
                ['Responsável financeiro', selectedBilling.payer_name ?? selectedBilling.client_name ?? '—'],
                ['Status', <Badge key="s" variant={statusVariant(selectedBilling.status)}>{statusLabel(selectedBilling.status)}</Badge>],
                ['Valor', formatCurrency(selectedBilling.amount)],
                ['Vencimento', selectedBilling.due_date],
                ['Veículo', selectedBilling.vehicle_plate ?? '—'],
                ['Período', selectedBilling.period_label ?? '—'],
                ...(selectedBilling.substituted_by_id ? [['Substituída por', `Cobrança #${selectedBilling.substituted_by_id}`] as [string, string]] : []),
                ...(selectedBilling.competencia_liberada ? [['Competência', 'Liberada para nova cobrança'] as [string, string]] : []),
                ...(selectedBilling.installment_number ? [['Parcela', `${selectedBilling.installment_number}/${selectedBilling.installment_total}`] as [string, string]] : []),
                ...(selectedBilling.somente_sistema ? [['Emissão', 'Somente no sistema (carnê simples) — sem boleto no banco'] as [string, string]] : []),
                ...(selectedBilling.paid_amount != null ? [['Valor pago', formatCurrency(selectedBilling.paid_amount)] as [string, string]] : []),
                ...(selectedBilling.titulo_bancario ? [['Título no banco', (() => {
                  const t = descreverTitulo(selectedBilling.titulo_bancario);
                  return (
                    <span key="tb" className="flex flex-col gap-1">
                      <Badge variant={t.tom}>{t.rotulo}</Badge>
                      {t.detalhe && <span className="text-xs text-slate-500">{t.detalhe}</span>}
                    </span>
                  );
                })()] as [string, React.ReactNode]] : []),
                // Histórico de cadastro removido continua visível (FIN-10).
                ...(selectedBilling.relacoes_removidas?.length ? [['Cadastros removidos', selectedBilling.relacoes_removidas.join(', ').replace(/_/g, ' ')] as [string, string]] : []),
              ] as [string, React.ReactNode][]).map(([label, value]) => (
                <div key={String(label)} className="rounded-xl border border-slate-100 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-900/50">
                  <p className="text-2xs font-semibold uppercase tracking-widest text-slate-500">{label}</p>
                  <div className="mt-1 text-sm text-slate-800 dark:text-slate-200">{value}</div>
                </div>
              ))}
            </div>
            {selectedBilling.overdue_days > 0 && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-400">
                {selectedBilling.overdue_days} dia(s) em atraso
              </div>
            )}
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
              <Button disabled={!canEdit || processing || selectedBilling.status === 'paga' || selectedBilling.status === 'cancelada'} onClick={() => setReceiveModal(true)}>Registrar pagamento</Button>
              <Button variant="secondary" disabled={!canEdit || processing || selectedBilling.status === 'cancelada'} onClick={() => setAdjustModal(true)}>Ajustar cobrança</Button>
              <Button variant="danger" disabled={!canEdit || processing || selectedBilling.status === 'cancelada'} onClick={handleCancel}>Cancelar</Button>
              {/* Original substituída também mostra: se o substituto ainda vale, o
                  backend recusa explicando; se foi removido (legado), libera. */}
              {selectedBilling.status === 'cancelada' && !selectedBilling.competencia_liberada
                && !!selectedBilling.contract_id && TIPOS_MENSALIDADE.includes(selectedBilling.billing_type) && (
                <Button variant="secondary" disabled={!canEdit || processing} onClick={handleLiberarCompetencia}>Liberar competência</Button>
              )}
              {selectedBilling.status === 'cancelada' && (
                <Button
                  variant="danger"
                  disabled={!canEdit || processing || !!motivoBloqueioExclusao(selectedBilling)}
                  title={motivoBloqueioExclusao(selectedBilling) ?? 'Remove a cobrança cancelada da carteira (o histórico fica registrado)'}
                  onClick={handleExcluirCancelada}
                >
                  Excluir
                </Button>
              )}
              {user?.role === 'admin' && selectedBilling.status === 'cancelada'
                && selectedBilling.titulo_bancario?.canal === 'ailos_api'
                && selectedBilling.titulo_bancario.estado === 'registrado' && (
                <Button variant="secondary" disabled={processing} onClick={() => handleConfirmarBaixa(selectedBilling.id)}>
                  Confirmar baixa já feita na Ailos
                </Button>
              )}
              {selectedBilling.status === 'cancelada' && motivoBloqueioExclusao(selectedBilling) && (
                <p className="w-full text-sm text-slate-500">{motivoBloqueioExclusao(selectedBilling)}</p>
              )}
              {selectedBilling.status === 'cancelada' && (
                <p className="w-full text-sm text-amber-700 dark:text-amber-300">
                  Excluir no MasterSat não dá baixa no banco ou sistema de pagamento de origem. Providencie ou confirme a baixa também na origem.
                </p>
              )}
              {/* Carnê simples vive só no sistema: sem emissão nem consulta na Ailos. */}
              {(selectedBilling.status === 'pendente' || selectedBilling.status === 'vencida') && token && !selectedBilling.somente_sistema
                && selectedBilling.payment_method !== 'pix_automatico' && !ehPixAutomatico(selectedBilling.titulo_bancario)
                && !ehSicredi(selectedBilling.titulo_bancario) && (
                <Button variant="secondary" disabled={!canEdit || boletoLoading || processing} onClick={handleGerarBoleto}>
                  {boletoLoading ? 'Gerando…' : '🔑 Gerar boleto (Ailos)'}
                </Button>
              )}
              {(selectedBilling.status === 'pendente' || selectedBilling.status === 'vencida') && token && !selectedBilling.somente_sistema
                && selectedBilling.payment_method !== 'pix_automatico' && !ehPixAutomatico(selectedBilling.titulo_bancario)
                && !ehSicredi(selectedBilling.titulo_bancario) && (
                <Button variant="secondary" disabled={!canEdit || boletoLoading || processing} onClick={handleVerificarPagamento}>
                  {boletoLoading ? 'Verificando…' : '🔄 Verificar pagamento'}
                </Button>
              )}
              {/* Sicredi: o banco é escolhido a cada emissão. Sem título no banco,
                  os dois botões aparecem; com título, só as ações do banco dele. */}
              {sicrediHabilitado && sicrediAmbiente === 'sandbox' && (
                <p className="w-full text-sm text-amber-700">Sicredi em ambiente de testes: os boletos deste canal não têm validade financeira.</p>
              )}
              {sicrediHabilitado && (selectedBilling.status === 'pendente' || selectedBilling.status === 'vencida') && token
                && !selectedBilling.somente_sistema
                && selectedBilling.payment_method !== 'pix_automatico' && !ehPixAutomatico(selectedBilling.titulo_bancario)
                && (!selectedBilling.titulo_bancario || selectedBilling.titulo_bancario.estado === 'sem_titulo') && (
                <Button variant="secondary" disabled={!canEdit || boletoLoading || processing} onClick={handleGerarBoletoSicredi}>
                  {boletoLoading ? 'Gerando…' : '🏦 Gerar boleto (Sicredi)'}
                </Button>
              )}
              {ehSicredi(selectedBilling.titulo_bancario) && selectedBilling.titulo_bancario?.estado === 'registrado'
                && !selectedBilling.titulo_bancario.baixa_status && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    if (!token) return;
                    downloadProtectedFile(`/boletos/${selectedBilling.id}/pdf`, token, `${nomeArquivoCliente(selectedBilling.payer_name ?? selectedBilling.client_name, selectedBilling.due_date)}.pdf`)
                      .catch(e => setError(parseError(e)));
                  }}
                >
                  📄 PDF do boleto (Sicredi)
                </Button>
              )}
              {ehSicredi(selectedBilling.titulo_bancario) && (
                <Button variant="secondary" disabled={!canEdit || boletoLoading || processing} onClick={() => handleConsultarSicredi(selectedBilling.id)}>
                  {boletoLoading ? 'Consultando…' : '🔄 Consultar no Sicredi'}
                </Button>
              )}
              {ehSicredi(selectedBilling.titulo_bancario) && selectedBilling.titulo_bancario?.estado === 'registrado'
                && (!selectedBilling.titulo_bancario.baixa_status || selectedBilling.titulo_bancario.baixa_status === 'pendente') && (
                <Button
                  variant={selectedBilling.titulo_bancario.baixa_status === 'pendente' ? 'danger' : 'secondary'}
                  disabled={!canEdit || processing}
                  onClick={() => handleBaixaSicredi(selectedBilling.id)}
                >
                  Dar baixa no Sicredi
                </Button>
              )}
              {podeConsultarDesfecho(selectedBilling.titulo_bancario) && !ehSicredi(selectedBilling.titulo_bancario) && !ehPixAutomatico(selectedBilling.titulo_bancario) && (
                <Button variant="secondary" disabled={!canEdit || processing} onClick={() => handleConsultarDesfecho(selectedBilling.id)}>
                  🔎 Consultar desfecho na Ailos
                </Button>
              )}
              {selectedBilling.status === 'paga' && (
                <Button variant="secondary" disabled={!canEdit || processing} onClick={handleEstornar}>Estornar recebimento</Button>
              )}
              {user?.role === 'admin' && selectedBilling.titulo_bancario?.baixa_status === 'pendente'
                && !ehSicredi(selectedBilling.titulo_bancario)
                && (selectedBilling.status === 'cancelada' || selectedBilling.status === 'paga') && (
                <Button variant="secondary" disabled={processing} onClick={() => handleConfirmarBaixa(selectedBilling.id)}>Confirmar baixa no banco</Button>
              )}
              {selectedBilling.titulo_bancario?.pendencia && !ehPixAutomatico(selectedBilling.titulo_bancario) && (
                <Button variant="secondary" disabled={!canEdit || processing} onClick={() => handleResolverPendencia(selectedBilling.id, ehSicredi(selectedBilling.titulo_bancario))}>Encerrar pendência</Button>
              )}
              <CorrigirVencimentoAction
                key={`corrigir-${selectedBilling.id}`}
                billingId={selectedBilling.id}
                billingStatus={selectedBilling.status}
                dueDate={selectedBilling.due_date}
                titulo={selectedBilling.titulo_bancario}
                canEdit={canEdit}
                disabled={!token || processing || boletoLoading}
                onCorrigir={handleCorrigirVencimento}
              />
              {/* Pago é a única condição: exigir receipt_number escondia o
                  recibo de cobranças pagas antes de o campo existir. */}
              {selectedBilling.status === 'paga' && (
                <Button variant="secondary" onClick={() => { if (!token) return; downloadProtectedFile(`/billings/${selectedBilling.id}/receipt`, token, `recibo-${selectedBilling.receipt_number ?? selectedBilling.id}.pdf`).catch(e => setError(parseError(e))); }}>Baixar recibo</Button>
              )}
              {!ehSicredi(selectedBilling.titulo_bancario) && !ehPixAutomatico(selectedBilling.titulo_bancario) && <BoletoReleaseAction
                key={selectedBilling.id}
                billingId={selectedBilling.id}
                billingStatus={selectedBilling.status}
                titulo={selectedBilling.titulo_bancario}
                isAdmin={user?.role === 'admin'}
                disabled={!token || processing || boletoLoading}
                onRelease={handleLiberarEmissao}
              />}
            </div>

            {token && (selectedBilling.payment_method === 'pix_automatico' || ehPixAutomatico(selectedBilling.titulo_bancario)) && (
              <ClientPixAutomatico key={`pix-${selectedBilling.payer_client_id ?? selectedBilling.client_id}`}
                client={{ id: selectedBilling.payer_client_id ?? selectedBilling.client_id,
                  name: selectedBilling.payer_name ?? selectedBilling.client_name ?? 'Responsável financeiro' }} token={token}
                vencimentoCobranca={selectedBilling.due_date}
                onUpdated={() => {
                  void loadBillingsOnly(token);
                  void apiFetch<Billing>(`/billings/${selectedBilling.id}`, {}, token)
                    .then(setSelectedBilling).catch((err) => setError(parseError(err)));
                }} />
            )}

            {/* ── Boleto de origem (SGR) ──
                Cobrança migrada não tem boleto bancário para baixar: o SGR só
                serve o PDF enquanto o boleto está aberto. O que resta é este
                registro, que é o que o cliente pede quando quer "o boleto". */}
            {selectedBilling.sgr_payload && (
              <div className="rounded-xl border border-slate-100 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/50">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-2xs font-semibold uppercase tracking-widest text-slate-500">Boleto de origem (SGR)</p>
                  {selectedBilling.sgr_payload.situacao && (
                    <Badge variant="default">{selectedBilling.sgr_payload.situacao}</Badge>
                  )}
                </div>

                <div className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
                  {([
                    ['Nº do boleto', selectedBilling.sgr_payload.cod_boleto],
                    ['Nosso número', selectedBilling.sgr_payload.nosso_numero],
                    ['Tipo', selectedBilling.sgr_payload.tipo_boleto],
                    ['Parcela', selectedBilling.sgr_payload.parcela],
                    ['Competência', selectedBilling.sgr_payload.mes_referente],
                    ['Valor', selectedBilling.sgr_payload.valor && `R$ ${selectedBilling.sgr_payload.valor}`],
                    ['Valor pago', selectedBilling.sgr_payload.valor_pagamento && `R$ ${selectedBilling.sgr_payload.valor_pagamento}`],
                    ['Forma de pagamento', selectedBilling.sgr_payload.forma_pagamento],
                    ['Emissão', selectedBilling.sgr_payload.data_emissao],
                    ['Vencimento', selectedBilling.sgr_payload.data_vencimento],
                    ['Vencimento original', selectedBilling.sgr_payload.data_vencimento_original],
                    ['Pagamento', selectedBilling.sgr_payload.data_pagamento],
                    ['Crédito no banco', selectedBilling.sgr_payload.data_credito_banco],
                    ['Nota fiscal', selectedBilling.sgr_payload.numero_nf],
                    ['Responsável financeiro', selectedBilling.sgr_payload.interveniente],
                    ['Filial', selectedBilling.sgr_payload.matriz_filial],
                  ] as [string, string | null | undefined][])
                    .filter(([, valor]) => valor)
                    .map(([rotulo, valor]) => (
                      <div key={rotulo} className="flex justify-between gap-3 border-b border-slate-100 py-1 last:border-0 dark:border-slate-800">
                        <span className="text-slate-500">{rotulo}</span>
                        <span className="text-right font-medium text-slate-800 dark:text-slate-200">{valor}</span>
                      </div>
                    ))}
                </div>

                {!!selectedBilling.sgr_payload.discriminacao?.length && (
                  <div className="mt-3">
                    <p className="text-2xs font-semibold uppercase tracking-widest text-slate-500">Discriminação do boleto</p>
                    <div className="mt-1 space-y-1 text-sm">
                      {selectedBilling.sgr_payload.discriminacao.map((item, i) => (
                        <div key={`${item.placa}-${i}`} className="flex justify-between gap-3 text-slate-700 dark:text-slate-300">
                          <span>{item.placa ?? '—'}{item.produto ? ` · ${item.produto}` : ''}</span>
                          <span className="font-medium">R$ {item.valor}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(selectedBilling.sgr_payload.linha_digitavel || selectedBilling.sgr_payload.pix_copia_cola) && (
                  <div className="mt-3 space-y-2">
                    {selectedBilling.sgr_payload.linha_digitavel && (
                      <CopiavelSgr rotulo="Linha digitável" valor={selectedBilling.sgr_payload.linha_digitavel} />
                    )}
                    {selectedBilling.sgr_payload.pix_copia_cola && (
                      <CopiavelSgr rotulo="PIX copia e cola" valor={selectedBilling.sgr_payload.pix_copia_cola} />
                    )}
                    <p className="text-xs text-amber-700 dark:text-amber-500">
                      Boleto ainda em aberto no SGR — confirme que a cobrança não foi reemitida aqui antes de reenviar ao cliente.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* ── NFS-e (Joinville) ── */}
            <div className="rounded-xl border border-slate-100 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-900/50">
              <div className="flex items-center justify-between gap-3">
                <p className="text-2xs font-semibold uppercase tracking-widest text-slate-500">Nota Fiscal (NFS-e)</p>
                {nfse?.status === 'emitida' && <Badge variant="success">Emitida</Badge>}
                {nfse?.status === 'processing' && <Badge variant="warning">Processando</Badge>}
                {nfse?.status === 'erro' && <Badge variant="danger">Erro</Badge>}
                {nfse?.status === 'desconhecido' && <Badge variant="warning">Desfecho desconhecido</Badge>}
              </div>

              {nfse?.status === 'emitida' ? (
                <div className="mt-2 space-y-1 text-sm text-slate-700 dark:text-slate-200">
                  <p>Número <strong>{nfse.numero_nfse}</strong>{nfse.serie_nfse ? ` · Série ${nfse.serie_nfse}` : ''}</p>
                  {nfse.codigo_verificacao && <p className="text-xs text-slate-500">Cód. verificação: {nfse.codigo_verificacao}</p>}
                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => abrirNotaPdf(selectedBilling.id)}
                      className="text-sm font-semibold text-brand-700 hover:underline dark:text-brand-400"
                    >
                      Visualizar NFS-e (PDF)
                    </button>
                    {nfse.link_visualizacao && (
                      <a href={nfse.link_visualizacao} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-slate-500 hover:underline dark:text-slate-400">Consulta pública ↗</a>
                    )}
                  </div>
                </div>
              ) : nfse?.status === 'erro' && podeEmitirNfse(nfse) ? (
                <div className="mt-2 space-y-2">
                  <p className="text-sm text-rose-600 dark:text-rose-400">{nfse.erro_mensagem || 'Falha ao emitir a NFS-e.'}</p>
                  <Button variant="secondary" disabled={!canEdit || nfseLoading} onClick={handleEmitirNfse}>{nfseLoading ? 'Emitindo…' : 'Tentar novamente'}</Button>
                </div>
              ) : nfse && precisaConsultarNfse(nfse) ? (
                <div className="mt-2 space-y-2">
                  <p className="text-sm text-slate-500">{nfse.erro_mensagem || 'Aguardando confirmação fiscal.'} Consulte o desfecho; não emita novamente.</p>
                  <Button variant="secondary" disabled={nfseLoading} onClick={handleConsultarNfse}>{nfseLoading ? 'Consultando…' : 'Consultar desfecho'}</Button>
                </div>
              ) : (
                <div className="mt-2">
                  <p className="mb-2 text-sm text-slate-500">Nenhuma NFS-e emitida para esta cobrança.</p>
                  <Button disabled={!canEdit || nfseLoading || selectedBilling.status === 'cancelada'} onClick={handleEmitirNfse}>{nfseLoading ? 'Emitindo…' : 'Emitir NFS-e'}</Button>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal open={planModal} onClose={() => { setPlanModal(false); setEditingPlanId(null); setPlanForm(initialPlanForm); setModalError(''); }} title={editingPlanId ? 'Editar plano' : 'Novo plano'} description="Cadastre planos com periodicidade mensal, trimestral, semestral ou anual." size="lg">
        <form className="space-y-5" onSubmit={submitPlan}>
          {modalError && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{modalError}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            <input className={fieldClass} placeholder="Nome do plano" value={planForm.name} onChange={e => setPlanForm(p => ({ ...p, name: e.target.value }))} required />
            <input className={fieldClass} placeholder="Valor base" value={planForm.price} onChange={e => setPlanForm(p => ({ ...p, price: e.target.value }))} required />
            <select className={fieldClass} value={planForm.billing_interval_months} onChange={e => setPlanForm(p => ({ ...p, billing_interval_months: e.target.value }))}><option value="1">Mensal</option><option value="3">Trimestral</option><option value="6">Semestral</option><option value="12">Anual</option></select>
            <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-sm dark:border-slate-700"><input type="checkbox" checked={planForm.active} onChange={e => setPlanForm(p => ({ ...p, active: e.target.checked }))} /> Plano ativo</label>
            <div className="md:col-span-2 rounded-2xl border border-slate-200 px-4 py-3 dark:border-slate-700">
              <p className="mb-2 text-xs font-semibold text-slate-500 dark:text-slate-400">Padrões para o contrato (pré-preenchem ao escolher este plano; opcionais)</p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input className={fieldClass} placeholder="Taxa de instalação (R$)" value={planForm.default_installation_fee} onChange={e => setPlanForm(p => ({ ...p, default_installation_fee: e.target.value }))} />
                <input className={fieldClass} placeholder="Taxa de desinstalação (R$)" value={planForm.default_uninstall_fee} onChange={e => setPlanForm(p => ({ ...p, default_uninstall_fee: e.target.value }))} />
                <input className={fieldClass} placeholder="Dia de vencimento" value={planForm.default_billing_day} onChange={e => setPlanForm(p => ({ ...p, default_billing_day: e.target.value.replace(/\D/g, "").slice(0, 2) }))} />
                <input className={fieldClass} placeholder="Vigência (meses)" value={planForm.default_duration_months} onChange={e => setPlanForm(p => ({ ...p, default_duration_months: e.target.value.replace(/\D/g, "").slice(0, 3) }))} />
              </div>
            </div>
            <textarea className={`${areaClass} md:col-span-2`} placeholder="Descrição do plano" value={planForm.description} onChange={e => setPlanForm(p => ({ ...p, description: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200" onClick={() => setPlanModal(false)}>Cancelar</button>
            <Button type="submit" disabled={!canEdit || processing}>{processing ? 'Salvando...' : editingPlanId ? 'Salvar alterações' : 'Cadastrar plano'}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={productModal} onClose={() => { setProductModal(false); setEditingProductId(null); setServiceProductForm(initialProductForm); setModalError(''); }} title={editingProductId ? 'Editar serviço / produto' : 'Novo serviço / produto'} description="Cadastre taxas, acessórios, sensores e outros itens cobrados do cliente." size="lg">
        <form className="space-y-5" onSubmit={submitProduct}>
          {modalError && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{modalError}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            <input className={fieldClass} placeholder="Nome do item" value={serviceProductForm.name} onChange={e => setServiceProductForm(p => ({ ...p, name: e.target.value }))} required />
            <select className={fieldClass} value={serviceProductForm.category} onChange={e => setServiceProductForm(p => ({ ...p, category: e.target.value }))}><option value="servico">Serviço</option><option value="produto">Produto</option><option value="taxa">Taxa</option></select>
            <input className={fieldClass} placeholder="Valor padrão" value={serviceProductForm.default_price} onChange={e => setServiceProductForm(p => ({ ...p, default_price: e.target.value }))} required />
            <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-sm dark:border-slate-700"><input type="checkbox" checked={serviceProductForm.active} onChange={e => setServiceProductForm(p => ({ ...p, active: e.target.checked }))} /> Item ativo</label>
            <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-sm dark:border-slate-700"><input type="checkbox" checked={serviceProductForm.allow_installments} onChange={e => setServiceProductForm(p => ({ ...p, allow_installments: e.target.checked }))} /> Permitir parcelamento</label>
            <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-sm dark:border-slate-700"><input type="checkbox" checked={serviceProductForm.remove_after_payment} onChange={e => setServiceProductForm(p => ({ ...p, remove_after_payment: e.target.checked }))} /> Remover após pagamento</label>
            <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-sm dark:border-slate-700 md:col-span-2"><input type="checkbox" checked={serviceProductForm.auto_add_on_uninstall} onChange={e => setServiceProductForm(p => ({ ...p, auto_add_on_uninstall: e.target.checked }))} /> Utilizar como taxa de desinstalação</label>
            <textarea className={`${areaClass} md:col-span-2`} placeholder="Descrição do item" value={serviceProductForm.description} onChange={e => setServiceProductForm(p => ({ ...p, description: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200" onClick={() => setProductModal(false)}>Cancelar</button>
            <Button type="submit" disabled={!canEdit || processing}>{processing ? 'Salvando...' : editingProductId ? 'Salvar alterações' : 'Cadastrar item'}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={contractModal} onClose={() => { setContractModal(false); setEditingContractId(null); setContractForm(initialContractForm); setModalError(''); }} title="Gerar contrato" description="PDF com campos editáveis para o cliente completar e assinar. Escolha plano e vigência; nada é salvo nesta etapa." size="lg">
        <form className="space-y-5" onSubmit={submitContract}>
          {modalError && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{modalError}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            <label className="md:col-span-2 text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Plano contratado</span>
              <select className={fieldClass} value={contractForm.plan_id} onChange={e => {
                const id = e.target.value;
                const plano = plans.find(pl => String(pl.id) === id);
                setContractForm(p => {
                  // Ao escolher o plano, puxa os padrões: taxas e vigência (fim).
                  const next = { ...p, plan_id: id };
                  if (plano) {
                    if (plano.default_installation_fee != null) next.installation_fee = String(plano.default_installation_fee);
                    if (plano.default_uninstall_fee != null) next.uninstall_fee = String(plano.default_uninstall_fee);
                    if (plano.default_duration_months != null && p.start_date) next.end_date = addMonthsISO(p.start_date, plano.default_duration_months);
                  }
                  return next;
                });
              }} required><option value="">Selecione o plano</option>{plans.filter(p => p.active || String(p.id) === contractForm.plan_id).map(p => <option key={p.id} value={p.id}>{p.name} • {intervalLabel(p.billing_interval_months)}</option>)}</select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Início da vigência</span>
              <input type="date" className={fieldClass} value={contractForm.start_date} onChange={e => setContractForm(p => ({ ...p, start_date: e.target.value }))} />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Fim da vigência <span className="font-normal text-slate-500">(se necessário)</span></span>
              <input type="date" className={fieldClass} value={contractForm.end_date} onChange={e => setContractForm(p => ({ ...p, end_date: e.target.value }))} />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Taxa de instalação por veículo (R$)</span>
              <input className={fieldClass} placeholder="0,00" value={contractForm.installation_fee} onChange={e => setContractForm(p => ({ ...p, installation_fee: e.target.value }))} />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Taxa de desinstalação por veículo (R$)</span>
              <input className={fieldClass} placeholder="0,00" value={contractForm.uninstall_fee} onChange={e => setContractForm(p => ({ ...p, uninstall_fee: e.target.value }))} />
            </label>

            <div className="rounded-2xl border border-slate-200 px-4 py-3 text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400 md:col-span-2">
              Baixe o PDF editável e envie ao cliente para preencher os dados e assinar. Configure antes a assinatura da MasterSat em <strong>Configurações → Assinatura da MasterSat</strong>. Quando o cliente devolver, guarde em <strong>Clientes → botão de contrato → “Enviar contrato assinado”</strong>.
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200" onClick={() => setContractModal(false)}>Cancelar</button>
            <Button type="submit" disabled={!canEdit || processing}>{processing ? 'Gerando...' : 'Gerar e baixar contrato'}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={carneModal} onClose={() => setCarneModal(false)} title="Gerar carnê" description="Gere o carnê a partir dos boletos em aberto do cliente, ou criando parcelas do plano do veículo. Um carnê é sempre de um único cliente." size="xl">
        {modalError && <p className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{modalError}</p>}
        <div className="space-y-4">
          <div>
            <p className="mb-1 text-xs font-medium text-slate-500 dark:text-slate-400">Cliente</p>
            <ClientAutocomplete clients={clients} value={carneClientId} onChange={carregarBoletosCarne} searchClients={searchFinanceClients} placeholder="Busque o cliente pelo nome ou CPF/CNPJ" />
          </div>

          {carneClientId && carnesGerados.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700">
              <p className="border-b border-slate-100 px-3 py-2 text-xs font-semibold uppercase tracking-widest text-slate-500 dark:border-slate-800">Carnês já gerados deste cliente</p>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {carnesGerados.map(cg => (
                  <div key={chaveCarne(cg.lote_id, cg.banco)} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <span className="font-medium text-slate-700 dark:text-slate-200">{nomeBancoBoleto(cg.banco)} · {cg.parcelas_registradas} de {cg.parcelas} parcela(s)</span>
                      <span className="ml-2 text-xs text-slate-500">{cg.criado_em ? formatDate(cg.criado_em) : ''} · {formatCurrency(cg.total)}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge variant={cg.status === 'completed' ? 'success' : 'warning'}>{cg.status === 'completed' ? 'Completo' : cg.status === 'partial' ? 'Parcial' : 'Processando'}</Badge>
                      {cg.ticket && (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                          onClick={() => carne.abrirExistente(cg.lote_id, cg.ticket!, cg.banco)}
                        ><Eye className="h-3.5 w-3.5" />Acompanhar</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Modo: a partir de boletos já existentes ou criando parcelas do plano */}
          <div className="flex gap-1">
            {(['existentes', 'plano'] as const).map(m => (
              <button
                key={m}
                type="button"
                onClick={() => { setCarneMode(m); if (m === 'existentes' && carneCanal === 'sistema') setCarneCanal('ailos'); }}
                className={['rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors',
                  carneMode === m ? 'bg-brand-700 text-white' : 'border border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'].join(' ')}
              >
                {m === 'existentes' ? 'Boletos existentes' : 'A partir do plano'}
              </button>
            ))}
          </div>

          <CarneCanalChoice value={carneCanal} onChange={canal => { setCarneCanal(canal); setModalError(''); if (canal !== 'sistema') setCarneSelected(ids => ids.filter(id => carneBillings.some(b => b.id === id && cobrancaCompativelComBanco(b, canal)))); }} sicrediHabilitado={sicrediHabilitado} permitirSistema={carneMode === 'plano'} />
          {carneCanal === 'sicredi' && sicrediAmbiente === 'sandbox' && <p className="text-sm text-amber-700">Sicredi em sandbox: os boletos são de teste e não têm validade financeira.</p>}

          {carneMode === 'existentes' ? (carneLoading ? (
            <p className="text-sm text-slate-500">Carregando boletos do cliente…</p>
          ) : carneClientId && carneBillings.length === 0 ? (
            <p className="rounded-2xl border border-slate-200 px-4 py-3 text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">Este cliente não tem boletos pendentes ou vencidos para gerar carnê.</p>
          ) : carneBillings.length > 0 ? (
            <>
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-widest text-slate-500">Boletos em aberto ({carneBillings.length})</p>
                <div className="flex items-center gap-3 text-xs">
                  <button type="button" onClick={() => setCarneSelected(carneBillings.filter(b => cobrancaCompativelComBanco(b, carneCanal as BancoBoleto)).map(b => b.id))} className="font-semibold text-brand-700 hover:underline dark:text-brand-400">Selecionar todos</button>
                  <button type="button" onClick={() => setCarneSelected([])} className="text-slate-500 hover:underline">Limpar</button>
                </div>
              </div>
              <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700">
                {carneBillings.map(b => (
                  <label key={b.id} className="flex cursor-pointer items-center gap-3 border-b border-slate-100 px-3 py-2 text-sm last:border-0 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50">
                    <input type="checkbox" className="rounded border-slate-300" disabled={!cobrancaCompativelComBanco(b, carneCanal as BancoBoleto)} checked={carneSelected.includes(b.id)} onChange={() => setCarneSelected(prev => prev.includes(b.id) ? prev.filter(id => id !== b.id) : [...prev, b.id])} />
                    <span className="flex-1 truncate">{b.title || 'Cobrança'}{b.boleto_ailos ? ` · ${b.titulo_bancario?.canal === 'sicredi_api' ? 'Sicredi' : 'Ailos'}` : ''}{b.vehicle_plate ? ` · ${b.vehicle_plate}` : ''}{b.period_label ? ` · ${b.period_label}` : ''}</span>
                    <span className="whitespace-nowrap text-xs text-slate-500">venc. {formatDate(b.due_date)}</span>
                    <Badge variant={statusVariant(b.status)}>{statusLabel(b.status)}</Badge>
                    <span className="w-24 text-right font-mono font-semibold text-slate-900 dark:text-white">{formatCurrency(b.amount)}</span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-slate-500">{carneSelected.length} de {carneBillings.length} selecionado(s). O carnê registra <strong>1 boleto por parcela</strong> — {nomeBancoBoleto(carneCanal as BancoBoleto)}. Boletos já registrados permanecem no seu banco.</p>
            </>
          ) : (
            <p className="text-sm text-slate-500">Selecione um cliente para listar os boletos.</p>
          )) : !carneClientId ? (
            <p className="text-sm text-slate-500">Selecione um cliente para escolher o contrato.</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <fieldset className="sm:col-span-2 text-sm">
                <legend className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Veículos do carnê (plano de cada contrato)</legend>
                {carneLoading ? (
                  <p className="text-sm text-slate-500">Carregando contratos…</p>
                ) : !carneContratosAtivos.length ? (
                  <p className="text-sm text-slate-500">Nenhum contrato ativo deste cliente.</p>
                ) : (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-700">
                    {carneContratosAtivos.length > 1 && (
                      <label className="flex items-center gap-2 border-b border-slate-100 px-3 py-2 font-medium dark:border-slate-800">
                        <input type="checkbox" className="h-4 w-4 accent-brand-500"
                          checked={carneContractIds.length === carneContratosAtivos.length}
                          onChange={e => {
                            setCarneContractIds(e.target.checked ? carneContratosAtivos.map(c => String(c.id)) : []);
                            setCarneValor('');
                          }} />
                        Selecionar todos os veículos ativos ({carneContratosAtivos.length})
                      </label>
                    )}
                    {carneContratosAtivos.map(c => (
                      <label key={c.id} className="flex items-center gap-2 px-3 py-1.5">
                        <input type="checkbox" className="h-4 w-4 accent-brand-500"
                          checked={carneContractIds.includes(String(c.id))}
                          onChange={e => {
                            const id = String(c.id);
                            const proximos = e.target.checked
                              ? [...carneContractIds, id]
                              : carneContractIds.filter(x => x !== id);
                            setCarneContractIds(proximos);
                            const unico = proximos.length === 1 ? carneContratosAtivos.find(ct => String(ct.id) === proximos[0]) : null;
                            setCarneValor(unico?.monthly_value != null ? String(unico.monthly_value) : '');
                          }} />
                        #{c.id} • {c.plan_name || 'Plano'}{c.vehicle_plate ? ` • ${c.vehicle_plate}` : ''}{c.monthly_value != null ? ` • ${formatCurrency(c.monthly_value)}` : ''}
                      </label>
                    ))}
                  </div>
                )}
              </fieldset>
              <label className="text-sm">
                <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Quantidade de parcelas</span>
                <input className={fieldClass} inputMode="numeric" value={carneNumParcelas} onChange={e => setCarneNumParcelas(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="12" />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Valor de cada parcela (R$)</span>
                {carneContractIds.length > 1 ? (
                  <input className={fieldClass} value={`${formatCurrency(carneValorTotal)} (soma dos planos)`} readOnly aria-readonly="true" />
                ) : (
                  <input className={fieldClass} value={carneValor} onChange={e => setCarneValor(e.target.value)} placeholder="valor do plano" />
                )}
              </label>
              <label className="sm:col-span-2 text-sm">
                <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Primeiro vencimento <span className="font-normal text-slate-500">(opcional — padrão: próximo vencimento do contrato)</span></span>
                <input type="date" className={fieldClass} value={carnePrimeiroVenc} onChange={e => setCarnePrimeiroVenc(e.target.value)} />
              </label>
              <p className="sm:col-span-2 text-xs text-slate-500">
                {carneCanal === 'sistema'
                  ? `Serão criadas ${Number(carneNumParcelas) || 0} parcelas mensais do plano somente no sistema. Elas não podem ser emitidas no banco; o pagamento é registrado manualmente.`
                  : `Serão criadas ${Number(carneNumParcelas) || 0} parcelas mensais do plano e registradas — ${nomeBancoBoleto(carneCanal)} — como carnê (1 boleto por parcela${carneContractIds.length > 1 ? `, com as ${carneContractIds.length} placas, de ${formatCurrency(carneValorTotal)}` : ''}).`}
              </p>
            </div>
          )}
        </div>
        <div className="mt-5 flex justify-end gap-3">
          <button type="button" className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200" onClick={() => setCarneModal(false)}>Cancelar</button>
          <Button onClick={carneMode === 'existentes' ? () => gerarCarne(carneSelected) : gerarCarneDoPlano} disabled={gerandoCarne || (carneCanal === 'sicredi' && !sicrediHabilitado) || (carneMode === 'existentes' ? carneSelected.length < 2 : (!carneContractIds.length || Number(carneNumParcelas) < 2))}>{gerandoCarne ? 'Gerando carnê…' : carneMode === 'existentes' ? `Gerar carnê (${carneSelected.length})` : `Gerar carnê (${Number(carneNumParcelas) || 0} parcelas)`}</Button>
        </div>
      </Modal>

      <Modal open={emissaoLoteModal} onClose={() => setEmissaoLoteModal(false)} title="Emitir boletos selecionados" size="md">
        <div className="space-y-4 py-2">
          <label className="block text-sm">Banco para emissão
            <select aria-label="Banco para emissão em lote" className={fieldClass} value={batchBoletoBanco} onChange={event => setBatchBoletoBanco(event.target.value as BancoBoleto)}>
              <option value="ailos">Ailos</option>
              {sicrediHabilitado && <option value="sicredi">Sicredi</option>}
            </select>
          </label>
          <p className="text-sm text-slate-500">Boletos já registrados serão preservados. Cada cobrança sem boleto será emitida uma única vez no banco escolhido.</p>
          {batchBoletoBanco === 'sicredi' && sicrediAmbiente === 'sandbox' && <p className="text-sm text-amber-700">Sicredi em sandbox: emissão de teste, sem validade financeira.</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEmissaoLoteModal(false)}>Cancelar</Button>
            <Button disabled={!!batchBoletoAction || (batchBoletoBanco === 'sicredi' && !sicrediHabilitado)} onClick={() => handleBatchBoletos('emitir', batchBoletoBanco)}>Emitir com {nomeBancoBoleto(batchBoletoBanco)}</Button>
          </div>
        </div>
      </Modal>
      <CarneTrackingModal carne={carne} />

      <Modal open={chargeModal} onClose={() => { setChargeModal(false); setModalError(''); }} title="Novo lançamento financeiro" description="Lance serviços, produtos e taxas com opção de parcelamento e remoção após pagamento." size="xl">
        <form className="space-y-5" onSubmit={submitChargeItem}>
          {modalError && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{modalError}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            <ClientAutocomplete
              clients={clients}
              value={chargeItemForm.client_id}
              searchClients={searchFinanceClients}
              onChange={(id) => setChargeItemForm(p => ({ ...p, client_id: id, contract_id: '', vehicle_id: '', tracker_id: '' }))}
              placeholder="Selecione o cliente"
              required
            />
            <select className={fieldClass} aria-label="Contrato" disabled={loadingChargeLinks} value={chargeItemForm.contract_id} onChange={e => { const sel = visibleContracts.find(c => c.id === Number(e.target.value)); setChargeItemForm(p => ({ ...p, contract_id: e.target.value, vehicle_id: sel?.vehicle_id ? String(sel.vehicle_id) : p.vehicle_id, tracker_id: sel?.tracker_id ? String(sel.tracker_id) : p.tracker_id })); }}><option value="">Sem contrato</option>{visibleContracts.map(c => <option key={c.id} value={c.id}>{c.client_name} • {c.plan_name || 'Contrato'}{c.vehicle_plate ? ` • ${c.vehicle_plate}` : ''}</option>)}</select>
            <select className={fieldClass} aria-label="Veículo" disabled={loadingChargeLinks} value={chargeItemForm.vehicle_id} onChange={e => setChargeItemForm(p => ({ ...p, vehicle_id: e.target.value, tracker_id: '' }))}><option value="">Sem veículo</option>{chargeVehicles.map(v => <option key={v.id} value={v.id}>{v.plate}{v.model ? ` • ${v.model}` : ''}</option>)}</select>
            <select className={fieldClass} aria-label="Rastreador" disabled={loadingChargeLinks} value={chargeItemForm.tracker_id} onChange={e => setChargeItemForm(p => ({ ...p, tracker_id: e.target.value }))}><option value="">Sem rastreador</option>{chargeTrackers.map(t => <option key={t.id} value={t.id}>{t.imei}{t.model ? ` • ${t.model}` : ''}</option>)}</select>
            {chargeItemForm.client_id && loadingChargeLinks && <p className="text-sm text-slate-500 md:col-span-2" role="status">Carregando veículos, contratos e rastreadores do cliente...</p>}
            {doClienteAtual && doClienteAtual.errors.length > 0 && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 md:col-span-2" role="alert">
                <span>Falha ao carregar {doClienteAtual.errors.join(', ')}. A lista disponível pode estar incompleta.</span>
                <button type="button" className="shrink-0 font-semibold underline" onClick={() => setChargeLinksReload(value => value + 1)}>Tentar novamente</button>
              </div>
            )}
            <select className={fieldClass} value={chargeItemForm.service_product_id} onChange={e => { const sel = serviceProducts.find(sp => sp.id === Number(e.target.value)); setChargeItemForm(p => ({ ...p, service_product_id: e.target.value, title: sel?.name || p.title, unit_price: sel ? String(sel.default_price) : p.unit_price, remove_after_payment: sel?.remove_after_payment || false })); }}><option value="">Selecione um serviço/produto</option>{serviceProducts.filter(sp => sp.active).map(sp => <option key={sp.id} value={sp.id}>{sp.name}</option>)}</select>
            <input className={fieldClass} placeholder="Título da cobrança" value={chargeItemForm.title} onChange={e => setChargeItemForm(p => ({ ...p, title: e.target.value }))} required />
            <input className={fieldClass} placeholder="Quantidade" value={chargeItemForm.quantity} onChange={e => setChargeItemForm(p => ({ ...p, quantity: e.target.value.replace(/\D/g, '').slice(0, 3) }))} />
            <input className={fieldClass} placeholder="Valor unitário" value={chargeItemForm.unit_price} onChange={e => setChargeItemForm(p => ({ ...p, unit_price: e.target.value }))} required />
            <input className={fieldClass} placeholder="Quantidade de parcelas" value={chargeItemForm.installment_count} onChange={e => setChargeItemForm(p => ({ ...p, installment_count: e.target.value.replace(/\D/g, '').slice(0, 3) }))} />
            <input type="date" className={fieldClass} value={chargeItemForm.start_date} onChange={e => setChargeItemForm(p => ({ ...p, start_date: e.target.value }))} />
            <label className="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-sm dark:border-slate-700 md:col-span-2"><input type="checkbox" checked={chargeItemForm.remove_after_payment} onChange={e => setChargeItemForm(p => ({ ...p, remove_after_payment: e.target.checked }))} /> Remover item após pagamento total das parcelas</label>
            <textarea className={`${areaClass} md:col-span-2`} placeholder="Descrição" value={chargeItemForm.description} onChange={e => setChargeItemForm(p => ({ ...p, description: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200" onClick={() => setChargeModal(false)}>Cancelar</button>
            <Button type="submit" disabled={!canEdit || processing}>{processing ? 'Salvando...' : 'Criar lançamento'}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={receiveModal} onClose={() => { setReceiveModal(false); setModalError(''); }} title="Registrar pagamento" description="Confirme o recebimento da cobrança selecionada e gere o recibo em PDF após a baixa." size="lg">
        <div className="space-y-5">
          {modalError && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{modalError}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            <input className={fieldClass} placeholder="Valor pago" value={receiveForm.paid_amount} onChange={e => setReceiveForm(p => ({ ...p, paid_amount: e.target.value }))} />
            <input type="date" className={fieldClass} value={receiveForm.payment_date} onChange={e => setReceiveForm(p => ({ ...p, payment_date: e.target.value }))} />
            <select className={fieldClass} value={receiveForm.payment_method} onChange={e => setReceiveForm(p => ({ ...p, payment_method: e.target.value }))}><option value="pix">Pix</option><option value="boleto">Boleto</option><option value="cartao">Cartão</option><option value="dinheiro">Dinheiro</option></select>
            <textarea className={areaClass} placeholder="Observações" value={receiveForm.notes} onChange={e => setReceiveForm(p => ({ ...p, notes: e.target.value }))} />
          </div>
          {/* Diferença entre título e recebido (FIN-06): nenhum centavo some
              sem classificação — desconto, saldo, encargos ou crédito. */}
          {selectedBilling && (() => {
            const dif = diferencaRecebimento(selectedBilling.amount, receiveForm.paid_amount);
            if (!dif || dif.tipo === 'igual') return null;
            return (
              <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm dark:border-amber-900/40 dark:bg-amber-950/30">
                <p className="font-semibold text-amber-800 dark:text-amber-300">
                  {dif.tipo === 'menor' ? 'Faltam' : 'Sobram'} {formatCurrency(Math.abs(dif.centavos) / 100)} em relação ao título de {formatCurrency(selectedBilling.amount)}. O que é a diferença?
                </p>
                <div className="grid gap-3 md:grid-cols-2">
                  <select className={fieldClass} value={receiveForm.tratamento} onChange={e => setReceiveForm(p => ({ ...p, tratamento: e.target.value as TratamentoDiferenca | '' }))}>
                    <option value="">Escolha…</option>
                    {dif.tratamentos.map(t => <option key={t} value={t}>{ROTULO_TRATAMENTO[t]}</option>)}
                  </select>
                  <input className={fieldClass} placeholder={receiveForm.tratamento === 'encargos' ? 'Justificativa (opcional)' : 'Justificativa'} value={receiveForm.justificativa} onChange={e => setReceiveForm(p => ({ ...p, justificativa: e.target.value }))} />
                  {receiveForm.tratamento === 'parcial' && (
                    <label className="flex flex-col gap-1 text-xs text-slate-600 dark:text-slate-300 md:col-span-2">
                      Vencimento da cobrança do saldo
                      <input type="date" className={fieldClass} value={receiveForm.saldo_vencimento} onChange={e => setReceiveForm(p => ({ ...p, saldo_vencimento: e.target.value }))} />
                    </label>
                  )}
                </div>
              </div>
            );
          })()}
          <div className="flex justify-end gap-3">
            <button type="button" className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200" onClick={() => setReceiveModal(false)}>Cancelar</button>
            <Button type="button" disabled={!canEdit || processing} onClick={handleReceive}>{processing ? 'Processando...' : 'Confirmar pagamento'}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={adjustModal} onClose={() => { setAdjustModal(false); setModalError(''); }} title="Ajustar cobrança" description="Atualize valor ou vencimento com justificativa obrigatória para manter rastreabilidade." size="lg">
        <div className="space-y-5">
          {modalError && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{modalError}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            <input className={fieldClass} placeholder="Novo valor" value={adjustForm.amount} onChange={e => setAdjustForm(p => ({ ...p, amount: e.target.value }))} />
            <input type="date" className={fieldClass} value={adjustForm.due_date} onChange={e => setAdjustForm(p => ({ ...p, due_date: e.target.value }))} />
            <textarea className={`${areaClass} md:col-span-2`} placeholder="Justificativa" value={adjustForm.justification} onChange={e => setAdjustForm(p => ({ ...p, justification: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200" onClick={() => setAdjustModal(false)}>Cancelar</button>
            <Button type="button" disabled={!canEdit || processing} onClick={handleAdjust}>{processing ? 'Salvando...' : 'Salvar ajuste'}</Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={newBillingModal}
        onClose={() => { setNewBillingModal(false); setModalError(''); }}
        title="Nova cobrança avulsa"
        description="Instalação, serviço pontual ou negociação — sem esperar o fechamento mensal. Depois de criar, gere o boleto (Ailos) e a NFS-e pelo detalhe da cobrança."
        size="lg"
      >
        <div className="space-y-5">
          {modalError && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{modalError}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <ClientAutocomplete
                clients={clients}
                value={newBillingForm.client_id}
                searchClients={searchFinanceClients}
                onChange={(id) => setNewBillingForm(p => ({ ...p, client_id: id }))}
                placeholder="Buscar cliente por nome ou CPF/CNPJ…"
                required
              />
            </div>
            <input className={`${fieldClass} md:col-span-2`} placeholder="Descrição (ex.: INSTALAÇÃO DO RASTREADOR)" value={newBillingForm.title} onChange={e => setNewBillingForm(p => ({ ...p, title: e.target.value }))} />
            <input className={fieldClass} placeholder="Valor (ex.: 120,00)" value={newBillingForm.amount} onChange={e => setNewBillingForm(p => ({ ...p, amount: e.target.value }))} />
            <input type="date" className={fieldClass} value={newBillingForm.due_date} onChange={e => setNewBillingForm(p => ({ ...p, due_date: e.target.value }))} />
            <textarea className={`${areaClass} md:col-span-2`} placeholder="Observações (opcional)" value={newBillingForm.notes} onChange={e => setNewBillingForm(p => ({ ...p, notes: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200" onClick={() => setNewBillingModal(false)}>Cancelar</button>
            <Button type="button" disabled={!canEdit || processing} onClick={handleCreateAvulsa}>{processing ? 'Criando...' : 'Criar cobrança'}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={payableModal} onClose={() => { setPayableModal(false); setModalError(''); }} title="Cadastrar conta a pagar" description="Despesas da empresa: fornecedores, aluguel, chips, impostos…" size="lg">
        <div className="space-y-5">
          {modalError && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{modalError}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            <input className={`${fieldClass} md:col-span-2`} placeholder="Descrição (ex.: Aluguel do galpão)" value={payableForm.description} onChange={e => setPayableForm(p => ({ ...p, description: e.target.value }))} />
            <input className={fieldClass} placeholder="Fornecedor (opcional)" value={payableForm.supplier} onChange={e => setPayableForm(p => ({ ...p, supplier: e.target.value }))} />
            <input className={fieldClass} placeholder="Categoria (ex.: aluguel, chips…)" value={payableForm.category} onChange={e => setPayableForm(p => ({ ...p, category: e.target.value }))} />
            <input className={fieldClass} placeholder="Valor (ex.: 1500,00)" value={payableForm.amount} onChange={e => setPayableForm(p => ({ ...p, amount: e.target.value }))} />
            <input type="date" className={fieldClass} value={payableForm.due_date} onChange={e => setPayableForm(p => ({ ...p, due_date: e.target.value }))} />
            <textarea className={`${areaClass} md:col-span-2`} placeholder="Observações (opcional)" value={payableForm.notes} onChange={e => setPayableForm(p => ({ ...p, notes: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200" onClick={() => setPayableModal(false)}>Cancelar</button>
            <Button type="button" disabled={!canEdit || processing} onClick={handleCreatePayable}>{processing ? 'Salvando...' : 'Cadastrar'}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={!!payingPayable} onClose={() => setPayingPayable(null)} title={payingPayable ? `Pagar — ${payingPayable.description}` : 'Pagar conta'} size="md">
        <div className="space-y-5">
          <div className="grid gap-4 md:grid-cols-2">
            <input type="date" className={fieldClass} value={payPayableForm.payment_date} onChange={e => setPayPayableForm(p => ({ ...p, payment_date: e.target.value }))} />
            <select className={fieldClass} value={payPayableForm.payment_method} onChange={e => setPayPayableForm(p => ({ ...p, payment_method: e.target.value }))}>
              <option value="pix">Pix</option>
              <option value="boleto">Boleto</option>
              <option value="transferencia">Transferência</option>
              <option value="cartao">Cartão</option>
              <option value="dinheiro">Dinheiro</option>
            </select>
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200" onClick={() => setPayingPayable(null)}>Cancelar</button>
            <Button type="button" disabled={processing} onClick={handlePayPayable}>{processing ? 'Salvando...' : 'Confirmar pagamento'}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={batchReceiveModal} onClose={() => setBatchReceiveModal(false)} title={`Receber ${selectedBillingIds.length} cobrança(s) em lote`} description="Todas as selecionadas serão marcadas como pagas com a mesma data e forma." size="md">
        <div className="space-y-5">
          <div className="grid gap-4 md:grid-cols-2">
            <input type="date" className={fieldClass} value={batchReceiveForm.payment_date} onChange={e => setBatchReceiveForm(p => ({ ...p, payment_date: e.target.value }))} />
            <select className={fieldClass} value={batchReceiveForm.payment_method} onChange={e => setBatchReceiveForm(p => ({ ...p, payment_method: e.target.value }))}>
              <option value="pix">Pix</option>
              <option value="boleto">Boleto</option>
              <option value="dinheiro">Dinheiro</option>
              <option value="cartao">Cartão</option>
            </select>
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200" onClick={() => setBatchReceiveModal(false)}>Cancelar</button>
            <Button type="button" disabled={!canEdit || processing} onClick={handleBatchReceive}>{processing ? 'Processando...' : 'Receber todas'}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={batchMaintModal} onClose={() => { setBatchMaintModal(false); setModalError(''); }} title={`Manutenção de ${selectedBillingIds.length} título(s) em lote`} description="Aplica novo vencimento e/ou valor a todas as cobranças selecionadas, com justificativa no histórico de cada uma." size="lg">
        <div className="space-y-5">
          {modalError && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{modalError}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            <input type="date" className={fieldClass} value={batchMaintForm.due_date} onChange={e => setBatchMaintForm(p => ({ ...p, due_date: e.target.value }))} />
            <input className={fieldClass} placeholder="Novo valor (opcional)" value={batchMaintForm.amount} onChange={e => setBatchMaintForm(p => ({ ...p, amount: e.target.value }))} />
            <textarea className={`${areaClass} md:col-span-2`} placeholder="Justificativa (obrigatória)" value={batchMaintForm.justification} onChange={e => setBatchMaintForm(p => ({ ...p, justification: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200" onClick={() => setBatchMaintModal(false)}>Cancelar</button>
            <Button type="button" disabled={!canEdit || processing} onClick={handleBatchMaint}>{processing ? 'Aplicando...' : 'Aplicar em lote'}</Button>
          </div>
        </div>
      </Modal>

      {/* ── Modal: Enviar boletos via e-mail / WhatsApp ── */}
      <Modal
        open={envioModal}
        onClose={() => { setEnvioModal(false); setEnvioClientId(''); setEnvioCliente(null); setEnvioBillings([]); }}
        title="Enviar boletos via e-mail / WhatsApp"
        description="Escolha o cliente e envie cada boleto em aberto com a mensagem padrão das Configurações."
        size="xl"
      >
        <div className="space-y-4">
          <ClientAutocomplete
            clients={clients}
            value={envioClientId}
            searchClients={searchFinanceClients}
            onChange={selecionarClienteEnvio}
            placeholder="Buscar cliente por nome ou CPF/CNPJ…"
          />
          {envioLoading ? (
            <TableSkeleton rows={3} cols={4} />
          ) : envioClientId && envioCliente && envioBillings.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="Nenhum boleto em aberto" description="Este cliente não possui cobranças pendentes ou vencidas." />
          ) : envioBillings.length > 0 ? (
            <Table>
              <TableHead>
                <Th>Nº</Th>
                <Th>Vencimento</Th>
                <Th>Valor</Th>
                <Th>Status</Th>
                <Th className="w-44" />
              </TableHead>
              <TableBody>
                {envioBillings.map(b => (
                  <Tr key={b.id}>
                    <Td className="text-xs text-slate-500">{b.id}</Td>
                    <Td className="text-sm">{formatDate(b.due_date)}</Td>
                    <Td className="font-mono font-semibold">{formatCurrency(b.amount)}</Td>
                    <Td><Badge variant={statusVariant(b.status)}>{statusLabel(b.status)}</Badge></Td>
                    <Td>
                      <div className="flex justify-end gap-2">
                        <Button
                          className="px-3 py-1.5 text-xs"
                          onClick={async () => { try { await enviarBoletoWhats(b, envioCliente!, token!); } catch (e) { alert(e instanceof Error ? e.message : 'Erro ao enviar'); } }}
                        >
                          WhatsApp
                        </Button>
                        <Button
                          variant="secondary"
                          className="px-3 py-1.5 text-xs"
                          onClick={async () => { try { const resultado = await enviarBoletoEmail(b, envioCliente!, token!); alert(resultado.message); } catch (e) { alert(e instanceof Error ? e.message : 'Erro ao enviar'); } }}
                        >
                          E-mail
                        </Button>
                      </div>
                    </Td>
                  </Tr>
                ))}
              </TableBody>
            </Table>
          ) : null}
        </div>
      </Modal>
    </PageShell>
  );
}
