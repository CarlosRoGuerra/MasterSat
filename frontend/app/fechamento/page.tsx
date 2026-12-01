'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CalendarCheck, RefreshCw, Download, CheckCircle2, AlertTriangle,
  FileText, DollarSign, ChevronRight, Loader2, Wrench, ClipboardList, Package, Trash2, FileSpreadsheet, Pencil,
} from 'lucide-react';

import { PageShell } from '@/components/page-shell';
import { Card } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { FormField } from '@/components/ui/form-field';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { Table, TableHead, Th, TableBody, Tr, Td } from '@/components/ui/table';
import { EmptyState } from '@/components/ui/empty-state';
import { usePagination, Pagination } from '@/components/ui/pagination';
import { ClientAutocomplete } from '@/components/ui/client-autocomplete';
import { MetricCard } from '@/components/ui/metric-card';
import { ErrorBanner } from '@/components/ui/error-banner';
import { apiFetch, apiFetchList, API_URL } from '@/lib/api';
import { FILTROS_FORMA_COBRANCA } from '@/lib/forma-cobranca';
import { useAuthGuard } from '@/lib/use-auth-guard';
import { ROUTE_ROLES } from '@/lib/route-roles';
import type { ClientOption } from '@/lib/domain-types';
import { ClosureDeliveryModal } from '@/app/clientes/_components/closure-delivery-modal';
import Link from 'next/link';

/* ── Types ─────────────────────────────────────────────────────────────── */
type FilterType = 'all' | 'pf' | 'pj' | 'client';

type FirstMonthCharge = { item_id: number; title: string; amount: number };

type ClosureItem = {
  type: 'recorrente';
  contract_id: number;
  client_id: number;
  client_name: string;
  payer_client_id: number;
  payer_name?: string;
  client_type: string;
  vehicle_plate: string | null;
  tracker_id?: number | null;
  tracker_imei: string | null;
  plan_name: string;
  plan_price: number;
  billing_amount: number;
  is_prorata: boolean;
  is_final_prorata?: boolean;
  prorated_days: number;
  days_in_month: number;
  first_month_charges: FirstMonthCharge[];
  total_first_billing: number;
  period_label: string;
  due_date: string;
  already_generated: boolean;
  billing_day: number | null;
  installment_number?: number;
  installment_total?: number;
  carne_renewal_blocked?: boolean;
  carne_renewal_reason?: string | null;
};

type UninstallEventItem = {
  type: 'taxa_desinstalacao';
  event_id: number;
  client_id: number;
  client_name: string;
  payer_client_id: number;
  payer_name?: string;
  client_type: string;
  vehicle_plate: string | null;
  uninstall_date: string;
  fee_amount: number;
  deferred: boolean;
  aggregation_total: number;
  skipped: boolean;
  skip_reason: string | null;
};

type ChargeItem = {
  type: 'servico';
  item_id: number;
  client_id: number;
  client_name: string;
  payer_client_id: number;
  payer_name?: string;
  client_type: string;
  vehicle_plate: string | null;
  title: string;
  quantity: number;
  unit_price: number;
  installment_count: number;
  generated_count: number;
  remaining_installments: number;
  per_installment_amount: number;
  amount_to_generate: number;
  total_remaining: number;
  start_date: string;
  date_basis?: 'service_date' | 'due_date';
  carne_renewal_blocked?: boolean;
  carne_renewal_reason?: string | null;
};

type Simulation = {
  carne_installments?: number | null;
  reference_month: string;
  billing_month?: string;
  total_contracts: number;
  to_generate: number;
  already_generated: number;
  total_amount: number;
  items: ClosureItem[];
  uninstall_events: UninstallEventItem[];
  total_uninstall_fees: number;
  charge_items: ChargeItem[];
  total_services: number;
  grand_total: number;
  payer_boleto_formats: Record<number, string>;
  carne_renewal_blocks?: { payer_client_id: number; payer_name: string; contract_ids: number[]; reason: string }[];
  /** Contratos e taxas fora do fechamento porque um cadastro foi excluído. */
  pendencias_cadastro?: RegistryIssue[];
};

type RegistryIssue = {
  tipo: 'contrato' | 'taxa_desinstalacao';
  contract_id: number | null;
  event_id: number | null;
  client_id: number;
  client_name: string | null;
  vehicle_plate: string | null;
  motivo: string;
};

type GenerateResult = {
  carne_installments?: number | null;
  status: 'completed';
  closure_batch_id: number;
  /** Formato canônico da API (YYYY-MM) — o mesmo aceito nos parâmetros. */
  reference_month: string;
  /** Mesmo mês em formato de exibição (MM/YYYY). */
  reference_month_label: string;
  billing_month?: string;
  generated: number;
  payment_titles_generated: number;
  total_amount: number;
  uninstall_fees_generated: number;
  uninstall_events_processed: number;
  uninstall_fees_deferred: number;
  uninstall_fees_skipped: number;
  services_generated: number;
  total_services_amount: number;
  grand_total: number;
};

type WizardStep = 1 | 2 | 3;
type GenerateError = { message: string };

/* ── Helpers ───────────────────────────────────────────────────────────── */
function previousYearMonth() {
  const now = new Date();
  const previous = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}`;
}
function currentYearMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}
function fmt(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
function fmtDate(iso?: string | null) {
  if (!iso) return '—';
  return new Date(iso.slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR');
}
function preferredDueDate(dates: string[]) {
  const counts = new Map<string, number>();
  for (const date of dates) counts.set(date, (counts.get(date) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
}

const fieldClass =
  'rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200';

const typeBadge = (type: string) => (
  <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ${
    type === 'pj'
      ? 'bg-purple-100 text-purple-700 dark:bg-purple-950/40 dark:text-purple-400'
      : 'bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-400'
  }`}>
    {type === 'pj' ? 'PJ' : 'PF'}
  </span>
);

/* ── Step indicator ─────────────────────────────────────────────────────── */
function StepIndicator({ current }: { current: WizardStep }) {
  const steps = [
    { n: 1, label: 'Escopo' },
    { n: 2, label: 'Preview' },
    { n: 3, label: 'Confirmação' },
  ];
  return (
    <div className="mb-6 flex items-center gap-0">
      {steps.map((s, i) => (
        <div key={s.n} className="flex items-center">
          <div className="flex flex-col items-center">
            <div className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold transition-colors ${
              current > s.n
                ? 'bg-emerald-500 text-white'
                : current === s.n
                ? 'bg-brand-500 text-black'
                : 'bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-400'
            }`}>
              {current > s.n ? <CheckCircle2 className="h-4 w-4" /> : s.n}
            </div>
            <span className={`mt-1 text-2xs font-medium ${
              current === s.n
                ? 'text-brand-700 dark:text-brand-400'
                : current > s.n
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}>
              {s.label}
            </span>
          </div>
          {i < steps.length - 1 && (
            <div className={`mx-3 mb-5 h-0.5 w-16 transition-colors ${
              current > s.n ? 'bg-emerald-400' : 'bg-slate-200 dark:bg-slate-700'
            }`} />
          )}
        </div>
      ))}
    </div>
  );
}

/* ── Main page ─────────────────────────────────────────────────────────── */
export default function FechamentoPage() {
  const { token, loading: guardLoading, error: guardError } = useAuthGuard(
    ROUTE_ROLES['/fechamento'],
    '/login/admin',
  );

  const [step, setStep] = useState<WizardStep>(1);

  // Step 1
  const [referenceMonth, setReferenceMonth] = useState(previousYearMonth);
  const [referenceMonthTouched, setReferenceMonthTouched] = useState(false);
  const [filterType, setFilterType] = useState<FilterType>('all');
  const [formaCobranca, setFormaCobranca] = useState('');
  const [carneInstallments, setCarneInstallments] = useState('12');
  const carneSicredi = formaCobranca === 'carne_sicredi';
  useEffect(() => {
    if (!referenceMonthTouched) setReferenceMonth(carneSicredi ? currentYearMonth() : previousYearMonth());
  }, [carneSicredi, referenceMonthTouched]);
  const parcelasValidas = Number.isInteger(Number(carneInstallments)) && Number(carneInstallments) >= 2 && Number(carneInstallments) <= 60;
  const [selectedClientId, setSelectedClientId] = useState('');
  const [clients, setClients] = useState<ClientOption[]>([]);
  const searchClosureClients = useCallback(async (term: string) => {
    if (!token) return [];
    const results = await apiFetchList<ClientOption>(
      `/clients?search=${encodeURIComponent(term)}&limit=50&sort=name&direction=asc`, {}, token,
    );
    setClients(current => {
      const known = new Set(current.map(client => client.id));
      const missing = results.filter(client => !known.has(client.id));
      return missing.length ? [...current, ...missing] : current;
    });
    return results;
  }, [token]);

  // Step 2
  const [simulation, setSimulation] = useState<Simulation | null>(null);
  const [simLoading, setSimLoading] = useState(false);
  const [showAlready, setShowAlready] = useState(false);
  const [selectedContractIds, setSelectedContractIds] = useState<Set<number>>(new Set());
  const [refreshingPreview, setRefreshingPreview] = useState(false);
  const [previewNeedsRefresh, setPreviewNeedsRefresh] = useState(false);

  // Step 3
  const [generateResult, setGenerateResult] = useState<GenerateResult | null>(null);
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [deliveryForEmail, setDeliveryForEmail] = useState(false);
  const [generating, setGenerating] = useState(false);

  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [excludingFee, setExcludingFee] = useState<UninstallEventItem | null>(null);
  const [excludeReason, setExcludeReason] = useState('');
  const [excludeError, setExcludeError] = useState('');
  const [excludeSaving, setExcludeSaving] = useState(false);
  const excludeInFlight = useRef(false);

  // Edição de serviço/cobrança avulsa
  const [editingItem, setEditingItem] = useState<ChargeItem | null>(null);
  const [editForm, setEditForm] = useState({ title: '', quantity: '1', unit_price: '', installment_count: '1', start_date: '', date_basis: 'service_date' });
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState('');

  useEffect(() => {
    if (!token) return;
    apiFetchList<ClientOption>('/clients?limit=300', {}, token)
      .then(initial => setClients(current => {
        const known = new Set(initial.map(client => client.id));
        return [...initial, ...current.filter(client => !known.has(client.id))];
      }))
      .catch(() => null);
  }, [token]);


  // Derived lists
  const recorrentes = simulation?.items ?? [];
  const desinstalacoes = simulation?.uninstall_events ?? [];
  const chargeItems = simulation?.charge_items ?? [];
  const selectedCarnePayers = new Set(recorrentes.filter(item => !item.already_generated && !item.carne_renewal_blocked && selectedContractIds.has(item.contract_id)).map(item => item.payer_client_id));
  const pendingChargeItems = chargeItems.filter(item => !item.carne_renewal_blocked && (!simulation?.carne_installments || selectedCarnePayers.has(item.payer_client_id)));
  const pendingUninstallEvents = desinstalacoes.filter(item => !item.deferred && (!simulation?.carne_installments || selectedCarnePayers.has(item.payer_client_id)));
  const displayedRec = showAlready ? recorrentes : recorrentes.filter((i) => !i.already_generated);
  const pagRec = usePagination(displayedRec, 50);
  const pagDes = usePagination(desinstalacoes, 50);
  const pagSvc = usePagination(chargeItems, 50);
  useEffect(() => { pagRec.reset(); }, [displayedRec.length]);
  useEffect(() => { pagDes.reset(); }, [desinstalacoes.length]);
  useEffect(() => { pagSvc.reset(); }, [chargeItems.length]);

  // Mesmo escopo em simular, PDF, Excel e gerar: a geração precisa repetir
  // exatamente o recorte que o operador conferiu na prévia.
  function closureParams() {
    const params = new URLSearchParams({ service_month: referenceMonth, filter_type: filterType });
    if (filterType === 'client' && selectedClientId) params.set('client_id', selectedClientId);
    if (formaCobranca) params.set('forma_cobranca', formaCobranca);
    if (carneSicredi) params.set('carne_installments', carneInstallments);
    return params;
  }

  async function refreshSimulation() {
    if (!token || !referenceMonth) return;
    const carnePreview = !!simulation?.carne_installments;
    if (carnePreview) {
      setRefreshingPreview(true);
      setError('');
    }
    try {
      const params = closureParams();
      const data = await apiFetch<Simulation>(`/billing-closure/simulate?${params}`, {}, token);
      setSimulation(data);
      // Keep previously selected IDs that are still pending; add new ones
      setSelectedContractIds(prev => {
        const stillPending = new Set(data.items.filter(i => !i.already_generated && !i.carne_renewal_blocked).map(i => i.contract_id));
        return new Set([...prev].filter(id => stillPending.has(id)));
      });
      if (carnePreview) setPreviewNeedsRefresh(false);
    } catch (e) {
      if (carnePreview) {
        setPreviewNeedsRefresh(true);
        setError(e instanceof Error ? e.message : 'Não foi possível atualizar a prévia. Tente novamente antes de gerar os carnês.');
      }
    } finally {
      if (carnePreview) setRefreshingPreview(false);
    }
  }

  function openEditItem(item: ChargeItem) {
    setEditingItem(item);
    setEditError('');
    setEditForm({
      title: item.title,
      quantity: String(item.quantity),
      unit_price: String(item.unit_price).replace('.', ','),
      installment_count: String(item.installment_count),
      start_date: item.start_date.slice(0, 10),
      date_basis: item.date_basis || 'service_date',
    });
  }

  const editUnitPrice = Number(editForm.unit_price.replace(',', '.'));
  const editTotal = (Number(editForm.quantity) || 0) * (Number.isFinite(editUnitPrice) ? editUnitPrice : 0);
  const editParcelas = Number(editForm.installment_count) || 0;

  async function saveEditItem() {
    if (!token || !editingItem) return;
    setEditSaving(true);
    setEditError('');
    try {
      await apiFetch(`/client-charge-items/${editingItem.item_id}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: editForm.title.trim(),
          quantity: Number(editForm.quantity),
          unit_price: editUnitPrice,
          installment_count: Number(editForm.installment_count),
          start_date: editForm.start_date,
          date_basis: editForm.date_basis,
        }),
      }, token);
      setEditingItem(null);
      await refreshSimulation();
    } catch (e) {
      setEditError(e instanceof Error ? e.message : 'Erro ao salvar o lançamento.');
    } finally {
      setEditSaving(false);
    }
  }

  async function deleteChargeItem(item: ChargeItem) {
    if (!token) return;
    if (!window.confirm(`Excluir o lançamento "${item.title}"? Ele deixa de ser cobrado.`)) return;
    try {
      await apiFetch(`/client-charge-items/${item.item_id}`, { method: 'DELETE' }, token);
      await refreshSimulation();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao excluir o lançamento.');
    }
  }

  function openExcludeFee(item: UninstallEventItem) {
    setExcludingFee(item);
    setExcludeReason('');
    setExcludeError('');
  }

  function closeExcludeFee() {
    if (excludeInFlight.current) return;
    setExcludingFee(null);
    setExcludeReason('');
    setExcludeError('');
  }

  async function excludeUninstallFee() {
    if (!token || !excludingFee || excludeReason.trim().length < 3 || excludeInFlight.current) return;
    excludeInFlight.current = true;
    setExcludeSaving(true);
    setExcludeError('');
    try {
      const result = await apiFetch<{ event_id: number; status: string; message: string }>(
        `/billing-closure/uninstall-events/${excludingFee.event_id}/exclude`,
        { method: 'POST', body: JSON.stringify({ reason: excludeReason.trim() }) }, token,
      );
      if (result.event_id !== excludingFee.event_id || result.status !== 'canceled') {
        throw new Error('O servidor não confirmou a exclusão da taxa. Atualize a prévia antes de repetir.');
      }
      setNotice(result.message);
      // A exclusão pode mudar a acumulação de outras taxas do pagador. Recalcula
      // toda a prévia; se falhar, volta ao escopo para impedir geração desatualizada.
      try {
        const data = await apiFetch<Simulation>(`/billing-closure/simulate?${closureParams()}`, {}, token);
        setSimulation(data);
        setSelectedContractIds(previous => new Set([...previous].filter(id =>
          data.items.some(item => item.contract_id === id && !item.already_generated))));
        setError('');
      } catch {
        setSimulation(null);
        setStep(1);
        setError('A taxa foi excluída, mas não foi possível atualizar a prévia. Simule novamente antes de gerar o fechamento.');
      }
      setExcludingFee(null);
      setExcludeReason('');
    } catch (e) {
      setExcludeError(e instanceof Error ? e.message : 'Não foi possível excluir a taxa do fechamento.');
    } finally {
      excludeInFlight.current = false;
      setExcludeSaving(false);
    }
  }

  async function runSimulation() {
    if (!token || !referenceMonth) return;
    setSimLoading(true);
    setError('');
    setSimulation(null);
    try {
      const params = closureParams();
      const data = await apiFetch<Simulation>(`/billing-closure/simulate?${params}`, {}, token);
      setSimulation(data);
      // Pre-select all non-generated contracts
      setSelectedContractIds(new Set(data.items.filter(i => !i.already_generated && !i.carne_renewal_blocked).map(i => i.contract_id)));
      setPreviewNeedsRefresh(false);
      setStep(2);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao simular fechamento.');
    } finally {
      setSimLoading(false);
    }
  }

  async function downloadPdf() {
    if (!token) return;
    const params = closureParams();
    try {
      const resp = await fetch(`${API_URL}/billing-closure/simulate/pdf?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) throw new Error('Erro ao gerar PDF');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fechamento-${referenceMonth}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError('Não foi possível gerar o PDF. Tente novamente.');
    }
  }

  async function downloadXlsx() {
    if (!token) return;
    const params = closureParams();
    // O Excel segue a tela: já geradas só com "Mostrar já geradas" marcado.
    if (showAlready) params.set('incluir_ja_gerados', 'true');
    try {
      const resp = await fetch(`${API_URL}/billing-closure/simulate/xlsx?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) throw new Error('Erro ao gerar Excel');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fechamento-${referenceMonth}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError('Não foi possível gerar o Excel. Tente novamente.');
    }
  }

  async function confirmGenerate() {
    if (!token || !simulation || !hasWork || (simulation.carne_installments && (refreshingPreview || previewNeedsRefresh || carneHasPartialSelection))) return;
    setGenerating(true);
    setError('');
    setGenerateResult(null);
    setDeliveryForEmail(false);
    setStep(3);
    try {
      const params = closureParams();
      // Manda SEMPRE a seleção exata das mensalidades, mesmo quando todas estão
      // marcadas. Ausência de contract_ids significa "estado atual do banco";
      // um contrato criado entre Simular e Gerar entraria sem ter aparecido na
      // prévia. O sentinela -1 representa uma seleção intencionalmente vazia.
      selectedContractIds.forEach(id => params.append('contract_ids', String(id)));
      if (selectedContractIds.size === 0) params.append('contract_ids', '-1');
      // A prévia é um snapshot: envia também as seleções exatas de taxas e
      // serviços. Assim um lançamento criado por outra pessoa entre Simular e
      // Gerar não entra silenciosamente nesta execução.
      const eventIds = pendingUninstallEvents.map(e => e.event_id);
      eventIds.forEach(id => params.append('uninstall_event_ids', String(id)));
      if (eventIds.length === 0) params.append('uninstall_event_ids', '-1');
      pendingChargeItems.forEach(item => params.append('charge_item_ids', String(item.item_id)));
      if (pendingChargeItems.length === 0) params.append('charge_item_ids', '-1');
      const result = await apiFetch<GenerateResult>(`/billing-closure/generate?${params}`, { method: 'POST' }, token);
      setGenerateResult(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao executar fechamento.');
      setStep(2);
    } finally {
      setGenerating(false);
    }
  }

  function restart() {
    setStep(1);
    setSimulation(null);
    setGenerateResult(null);
    setSelectedContractIds(new Set());
    setPreviewNeedsRefresh(false);
    setError('');
    setGenerating(false);
  }

  // Selection helpers
  const pendingRec = recorrentes.filter(i => !i.already_generated && !i.carne_renewal_blocked);
  const allSelected = pendingRec.length > 0 && pendingRec.every(i => selectedContractIds.has(i.contract_id));
  const someSelected = pendingRec.some(i => selectedContractIds.has(i.contract_id));

  function toggleSelectAll() {
    if (allSelected) {
      setSelectedContractIds(new Set());
    } else {
      setSelectedContractIds(new Set(pendingRec.map(i => i.contract_id)));
    }
  }

  function toggleContract(id: number) {
    setSelectedContractIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  const hasWork =
    simulation &&
    (selectedContractIds.size > 0 ||
      pendingUninstallEvents.length > 0 ||
      pendingChargeItems.length > 0);

  // A prévia agrupa os itens selecionados com a mesma regra do fechamento.
  const titleGroups = new Map<string, { payerId: number; payerName: string; amountCents: number; itemCount: number; dueMonth?: string; dueDate?: string; recurringDueDates: string[] }>();
  const firstDueMonth = simulation?.billing_month?.split('/').reverse().join('-');
  function addPreviewItem(payerId: number, payerName: string, amount: number, individualKey: string, dueDate?: string) {
    const individual = !simulation?.carne_installments && simulation?.payer_boleto_formats?.[payerId] === 'individual';
    const dueMonth = simulation?.carne_installments ? (dueDate?.slice(0, 7) ?? firstDueMonth) : undefined;
    const key = `${individual ? `${payerId}:${individualKey}` : String(payerId)}:${dueMonth ?? ''}`;
    const group = titleGroups.get(key) ?? { payerId, payerName, amountCents: 0, itemCount: 0, dueMonth, dueDate, recurringDueDates: [] };
    group.amountCents += Math.round(amount * 100);
    group.itemCount += 1;
    if (simulation?.carne_installments && dueDate) group.recurringDueDates.push(dueDate);
    titleGroups.set(key, group);
  }
  for (const item of pendingRec) {
    if (selectedContractIds.has(item.contract_id)) {
      addPreviewItem(item.payer_client_id, item.payer_name || item.client_name,
        item.total_first_billing, `contrato:${item.contract_id}:${item.period_label}`, item.due_date);
    }
  }
  for (const event of pendingUninstallEvents) {
    addPreviewItem(event.payer_client_id, event.payer_name || event.client_name,
      event.fee_amount, 'taxa');
  }
  for (const item of pendingChargeItems) {
    addPreviewItem(item.payer_client_id, item.payer_name || item.client_name,
      item.amount_to_generate, `servico:${item.item_id}`);
  }
  const previewTitles = [...titleGroups.values()].map(group => simulation?.carne_installments
    ? { ...group, dueDate: preferredDueDate(group.recurringDueDates) } : group).sort((a, b) =>
    a.payerName.localeCompare(b.payerName, 'pt-BR') || (a.dueMonth ?? '').localeCompare(b.dueMonth ?? ''));

  // No carnê, a conferência e a seleção são por responsável, reunindo seus veículos.
  const carnePayers = new Map<number, { payerId: number; payerName: string; items: ClosureItem[]; reason?: string | null }>();
  if (simulation?.carne_installments) {
    for (const item of recorrentes) {
      const group = carnePayers.get(item.payer_client_id) ?? {
        payerId: item.payer_client_id, payerName: item.payer_name || item.client_name, items: [],
      };
      group.items.push(item);
      if (item.carne_renewal_reason) group.reason = item.carne_renewal_reason;
      carnePayers.set(group.payerId, group);
    }
    for (const block of simulation.carne_renewal_blocks ?? []) {
      const group = carnePayers.get(block.payer_client_id) ?? {
        payerId: block.payer_client_id, payerName: block.payer_name, items: [],
      };
      group.reason = block.reason;
      carnePayers.set(group.payerId, group);
    }
  }
  const carneGroups = [...carnePayers.values()].sort((a, b) => a.payerName.localeCompare(b.payerName, 'pt-BR'));
  const carneHasPartialSelection = carneGroups.some(group => {
    const pending = group.items.filter(item => !item.already_generated && !item.carne_renewal_blocked);
    return pending.some(item => selectedContractIds.has(item.contract_id)) && !pending.every(item => selectedContractIds.has(item.contract_id));
  });

  function toggleCarne(contractIds: number[]) {
    setSelectedContractIds(previous => {
      const next = new Set(previous);
      const selected = contractIds.every(id => next.has(id));
      contractIds.forEach(id => { if (selected) next.delete(id); else next.add(id); });
      return next;
    });
  }

  /* ── Confirm button label ── */
  function confirmLabel() {
    return previewTitles.length
      ? `Confirmar e gerar: ${previewTitles.length} título(s)`
      : 'Nada a gerar';
  }

  return (
    <PageShell
      title="Fechamento"
      description="Wizard de geração em lote das cobranças mensais, taxas de desinstalação e serviços."
    >
      <StepIndicator current={step} />

      {notice && <p role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">{notice}</p>}

      {(guardError || error) && (
        <div className="mb-4" role={simulation?.carne_installments ? 'alert' : undefined}>
          <ErrorBanner message={guardError || error} />
        </div>
      )}

      {/* ════════════════════════════════════════
          STEP 1 — Escopo
      ════════════════════════════════════════ */}
      {step === 1 && (
        <Card>
          <h2 className="mb-4 text-base font-semibold text-slate-800 dark:text-white">
            1. Defina o escopo do fechamento
          </h2>
          <div className="mb-5">
            <p className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">Tipo de fechamento</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipo de fechamento">
              {([
                ['mensal', 'Boletos mensais'],
                ['carne', 'Carnês Sicredi (12 meses)'],
              ] as const).map(([tipo, rotulo]) => {
                const ativo = tipo === 'carne' ? carneSicredi : !carneSicredi;
                return (
                  <button
                    key={tipo}
                    type="button"
                    aria-pressed={ativo}
                    onClick={() => {
                      if (tipo === 'carne') { setFormaCobranca('carne_sicredi'); setCarneInstallments('12'); }
                      else if (carneSicredi) setFormaCobranca('');
                    }}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      ativo
                        ? 'border-brand-500 bg-brand-500 text-black'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-brand-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {rotulo}
                  </button>
                );
              })}
            </div>
            {carneSicredi && (
              <p className="mt-1.5 max-w-3xl text-xs text-slate-500">
                Inclui somente cadastros com a forma Carnê Sicredi. O grupo Todos reúne Pessoa Física e Pessoa Jurídica dessa forma de cobrança.
                Cada responsável elegível recebe 12 parcelas mensais com todos os seus veículos. A prévia informa quem ainda tem carnê vigente ou renovação bloqueada.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-5">
            <div>
              <p className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">Mês do serviço</p>
              <input
                type="month"
                className={fieldClass}
                value={referenceMonth}
                onChange={(e) => { setReferenceMonth(e.target.value); setReferenceMonthTouched(true); }}
              />
              <p className="mt-1 text-xs text-slate-500">Vencimento no mês seguinte ao selecionado.</p>
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">Grupo de clientes</p>
              <div className="flex gap-1.5">
                {(['all', 'pf', 'pj', 'client'] as FilterType[]).map((ft) => (
                  <button
                    key={ft}
                    type="button"
                    aria-pressed={filterType === ft}
                    onClick={() => { setFilterType(ft); setSelectedClientId(''); }}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                      filterType === ft
                        ? 'border-brand-500 bg-brand-500 text-black'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-brand-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                    }`}
                  >
                    {ft === 'all' ? 'Todos' : ft === 'pf' ? 'Pessoa Física' : ft === 'pj' ? 'Pessoa Jurídica' : 'Individual'}
                  </button>
                ))}
              </div>
              {carneSicredi && <p className="mt-1 text-xs text-slate-500">Todos = PF e PJ com Carnê Sicredi. Os demais cadastros ficam fora deste fechamento.</p>}
            </div>

            <div>
              <p className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">Forma de cobrança</p>
              <select aria-label="Forma de cobrança" className={fieldClass} value={formaCobranca} onChange={(e) => setFormaCobranca(e.target.value)}>
                <option value="">Todas</option>
                {FILTROS_FORMA_COBRANCA.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
              </select>
            </div>

            {carneSicredi && (
              <div>
                <label htmlFor="closure-carne-installments" className="mb-1.5 block text-xs font-semibold text-slate-500 dark:text-slate-400">Parcelas do carnê</label>
                <input id="closure-carne-installments" type="number" min={2} max={60} step={1} className={`${fieldClass} w-28`}
                  value={carneInstallments} onChange={event => setCarneInstallments(event.target.value)} />
                <p className="mt-1 text-xs text-slate-500">Uma parcela por mês, a partir do mês seguinte e dentro da vigência do contrato. Meses já cobrados ficam preservados.</p>
              </div>
            )}

            {filterType === 'client' && (
              <div className="min-w-[240px]">
                <p className="mb-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400">Responsável financeiro</p>
                <ClientAutocomplete
                  clients={clients}
                  value={selectedClientId}
                  onChange={setSelectedClientId}
                  searchClients={searchClosureClients}
                  placeholder="Buscar responsável financeiro"
                />
                <p className="mt-1 text-xs text-slate-500">Inclui contratos de outros clientes pagos por ele.</p>
              </div>
            )}
          </div>

          <div className="mt-6 flex justify-end">
            <Button
              onClick={runSimulation}
              disabled={simLoading || guardLoading || (carneSicredi && !parcelasValidas) || (filterType === 'client' && !selectedClientId)}
              className="gap-2"
            >
              {simLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {simLoading ? 'Simulando...' : 'Simular fechamento'}
              {!simLoading && <ChevronRight className="h-4 w-4" />}
            </Button>
          </div>
        </Card>
      )}

      {/* ════════════════════════════════════════
          STEP 2 — Preview
      ════════════════════════════════════════ */}
      {step === 2 && simulation && (
        <>
          {simulation.billing_month && (
            <p className="mb-4 text-sm font-medium text-slate-700 dark:text-slate-200">
              Serviços de {simulation.reference_month} · {simulation.carne_installments ? `carnê com ${simulation.carne_installments} parcelas mensais · primeiro vencimento em` : 'vencimentos em'} {simulation.billing_month}
            </p>
          )}
          <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">
            {simulation.carne_installments
              ? 'Confira cada responsável, os veículos e as parcelas antes de gerar. O carnê reúne todos os veículos em um título por mês para cada responsável financeiro. Taxas e serviços deste fechamento entram somente na primeira parcela.'
              : 'Para clientes com boleto único, o fechamento reúne mensalidades, pró-rata, taxas e serviços em um título por responsável financeiro. O vencimento é o dia das mensalidades do responsável (taxas e serviços acompanham). O PDF do boleto traz todos os itens discriminados em anexo.'}
          </p>
          {!!simulation.pendencias_cadastro?.length && (
            <section aria-label="Itens fora do fechamento" className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <p className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                {simulation.pendencias_cadastro.length === 1
                  ? '1 item ficou fora deste fechamento por cadastro excluído'
                  : `${simulation.pendencias_cadastro.length} itens ficaram fora deste fechamento por cadastro excluído`}
              </p>
              <p className="mt-1">Nenhuma cobrança será gerada para eles até o cadastro ser corrigido. O restante do fechamento segue normalmente.</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {simulation.pendencias_cadastro.map(issue => (
                  <li key={`${issue.tipo}-${issue.contract_id ?? ''}-${issue.event_id ?? ''}`}>
                    {issue.tipo === 'taxa_desinstalacao' ? `Taxa de desinstalação #${issue.event_id}` : `Contrato #${issue.contract_id}`}
                    {issue.client_name && ` · ${issue.client_name}`}
                    {issue.vehicle_plate && ` · ${issue.vehicle_plate}`}
                    {` — ${issue.motivo}`}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {simulation.carne_installments && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/40">
              <div className="text-sm text-slate-600 dark:text-slate-300">
                <p>Confira o cadastro e use Ajustar mensalidade para revisar o plano do contrato em outra aba. Depois de salvar, volte e atualize esta prévia.</p>
                {previewNeedsRefresh && <p role="status" className="mt-1 font-medium text-amber-700 dark:text-amber-400">Atualize a prévia antes de gerar os carnês.</p>}
                {carneHasPartialSelection && <p role="status" className="mt-1 font-medium text-amber-700 dark:text-amber-400">A lista de veículos mudou. Confira e selecione novamente o responsável para incluir todos os seus veículos.</p>}
              </div>
              <Button type="button" variant="secondary" disabled={refreshingPreview} onClick={refreshSimulation}>
                {refreshingPreview ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                {refreshingPreview ? 'Atualizando prévia…' : 'Atualizar prévia'}
              </Button>
              {refreshingPreview && <p role="status" className="w-full text-sm text-slate-500">Recarregando mensalidades e elegibilidade dos carnês…</p>}
            </div>
          )}
          {/* KPIs */}
          <section className="mb-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-5">
            <MetricCard
              label="Contratos no período"
              value={simulation.total_contracts}
              sub={`período ${simulation.reference_month}`}
              icon={<FileText className="h-5 w-5" />}
            />
            <MetricCard
              label="Mensalidades a incluir"
              value={
                <span className={simulation.to_generate > 0 ? 'text-amber-600 dark:text-amber-400' : ''}>
                  {simulation.to_generate}
                </span>
              }
              sub={(() => {
                const hasProrata = simulation.items.some(i => i.is_prorata);
                const hasCombined = simulation.items.some(i => i.first_month_charges?.length > 0);
                const tags = [hasProrata && 'pró-ratas', hasCombined && 'serv. iniciais'].filter(Boolean);
                return `${fmt(simulation.total_amount)}${tags.length ? ` (incl. ${tags.join(' + ')})` : ''}`;
              })()}
              icon={<AlertTriangle className="h-5 w-5" />}
            />
            <MetricCard
              label="Taxas desinstalação"
              value={
                <span className={desinstalacoes.filter(e => !e.deferred).length > 0 ? 'text-orange-600 dark:text-orange-400' : ''}>
                  {desinstalacoes.filter(e => !e.deferred).length}
                </span>
              }
              sub={`${fmt(simulation.total_uninstall_fees)} a faturar`}
              icon={<Wrench className="h-5 w-5" />}
            />
            <MetricCard
              label="Serviços / cobranças"
              value={
                <span className={chargeItems.length > 0 ? 'text-blue-600 dark:text-blue-400' : ''}>
                  {simulation.carne_installments ? pendingChargeItems.length : chargeItems.length}
                </span>
              }
              sub={`${fmt(simulation.total_services)} a gerar`}
              icon={<Package className="h-5 w-5" />}
            />
            <MetricCard
              label="Total geral"
              value={fmt(simulation.grand_total)}
              sub="mensalidades + taxas + serviços"
              icon={<DollarSign className="h-5 w-5" />}
            />
          </section>

          {simulation.carne_installments ? (
            <Card className="mb-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">Carnês por responsável ({carneGroups.length})</h3>
                <span className="text-xs text-slate-500">Títulos previstos ({previewTitles.length})</span>
                {pendingRec.length > 0 && (
                  <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                    <input type="checkbox" checked={allSelected} disabled={refreshingPreview}
                      ref={el => { if (el) el.indeterminate = !allSelected && someSelected; }}
                      onChange={toggleSelectAll} className="rounded border-slate-300" />
                    {allSelected ? 'Desmarcar todos' : 'Selecionar todos'}
                  </label>
                )}
              </div>
              {carneGroups.length === 0 ? (
                <EmptyState icon={CalendarCheck} title="Nenhum carnê a gerar" description="Nenhum responsável com Carnê Sicredi está elegível neste escopo." />
              ) : (
                <div className="space-y-4" aria-label="Conferência dos carnês">
                  {carneGroups.map(group => {
                    const contracts = [...new Map(group.items.map(item => [item.contract_id, item])).values()];
                    const pendingIds = [...new Set(group.items.filter(item => !item.already_generated && !item.carne_renewal_blocked).map(item => item.contract_id))];
                    const selected = pendingIds.length > 0 && pendingIds.every(id => selectedContractIds.has(id));
                    const some = pendingIds.some(id => selectedContractIds.has(id));
                    const titles = previewTitles.filter(title => title.payerId === group.payerId);
                    const datesByMonth = new Map<string, string[]>();
                    for (const item of group.items) {
                      const month = item.due_date.slice(0, 7);
                      datesByMonth.set(month, [...(datesByMonth.get(month) ?? []), item.due_date]);
                    }
                    const dates = [...datesByMonth.values()].map(preferredDueDate).filter((date): date is string => !!date).sort();
                    const installments = new Set(group.items.map(item => item.due_date.slice(0, 7))).size;
                    return (
                      <section key={group.payerId} aria-label={`Carnê de ${group.payerName}`} className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <h4 className="font-semibold text-slate-900 dark:text-white">{group.payerName}</h4>
                            {pendingIds.length > 0 ? (
                              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{installments} parcelas mensais · {contracts.length} veículo(s) / contrato(s)</p>
                            ) : <p className="mt-1 text-sm font-medium text-amber-700 dark:text-amber-400">{group.reason ? 'Renovação indisponível' : 'Carnê já gerado'}</p>}
                            {dates.length > 0 && pendingIds.length > 0 && <p className="mt-1 text-xs text-slate-500">Primeiro vencimento: {fmtDate(dates[0])} · Último vencimento: {fmtDate(dates[dates.length - 1])}</p>}
                          </div>
                          <div className="flex flex-wrap items-center gap-3">
                            <Link href={`/clientes?focus=${group.payerId}`} target="_blank" rel="noopener noreferrer"
                              onClick={() => setPreviewNeedsRefresh(true)}
                              className="text-sm font-medium text-brand-800 underline underline-offset-4 dark:text-brand-300">Abrir cadastro de {group.payerName}</Link>
                            {pendingIds.length > 0 && (
                              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
                                <input type="checkbox" aria-label={`Selecionar carnê de ${group.payerName}`} checked={selected} disabled={refreshingPreview}
                                  ref={el => { if (el) el.indeterminate = some && !selected; }}
                                  onChange={() => toggleCarne(pendingIds)} className="rounded border-slate-300" />
                                Incluir carnê
                              </label>
                            )}
                          </div>
                        </div>
                        {group.reason && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">{group.reason}</p>}
                        <ul className="mt-3 space-y-2 text-sm text-slate-600 dark:text-slate-300">
                          {contracts.map(item => (
                            <li key={item.contract_id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              {typeBadge(item.client_type)}
                              <span>{item.vehicle_plate || 'Sem placa'} · {item.plan_name} · mensalidade {fmt(item.plan_price)}</span>
                              {item.tracker_id && <Link href={`/rastreadores?focus=${item.tracker_id}`} target="_blank" rel="noopener noreferrer"
                                onClick={() => setPreviewNeedsRefresh(true)} className="text-xs font-medium text-brand-800 underline underline-offset-4 dark:text-brand-300">Ajustar mensalidade de {item.vehicle_plate || item.tracker_imei || `contrato ${item.contract_id}`}</Link>}
                              {item.client_id !== group.payerId && <Link href={`/clientes?focus=${item.client_id}`} target="_blank" rel="noopener noreferrer"
                                onClick={() => setPreviewNeedsRefresh(true)} className="text-xs underline underline-offset-4">Abrir cadastro de {item.client_name}</Link>}
                            </li>
                          ))}
                        </ul>
                        {titles.length > 0 && (
                          <details className="mt-4" open>
                            <summary className="cursor-pointer text-sm font-medium text-slate-700 dark:text-slate-200">Conferir {titles.length} parcelas · total do carnê {fmt(titles.reduce((sum, title) => sum + title.amountCents, 0) / 100)}</summary>
                            <div className="mt-2 grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
                              {titles.map((title, index) => (
                                <div key={title.dueMonth} className="flex items-center justify-between gap-3 border-b border-slate-100 py-2 text-sm dark:border-slate-800">
                                  <span className="text-slate-600 dark:text-slate-300">Parcela {index + 1}/{titles.length} · {fmtDate(title.dueDate)}</span>
                                  <span className="font-semibold text-slate-900 dark:text-white">{fmt(title.amountCents / 100)}</span>
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
            </Card>
          ) : <Card className="mb-5">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                Títulos previstos ({previewTitles.length})
              </h3>
              <span className="text-xs text-slate-500">{simulation.carne_installments ? 'Um título por mês e responsável com boleto único.' : 'Um título por responsável com boleto único; os itens aparecem detalhados no PDF.'}</span>
            </div>
            {previewTitles.length > 0 ? (
              <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                {previewTitles.map((group, index) => (
                  <div key={`${group.payerName}-${index}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {group.payerName} <span className="font-normal text-slate-500">· {group.itemCount} lançamento(s)</span>
                      {group.dueMonth && <span className="ml-1 font-normal text-slate-500">· vencimento em {group.dueMonth.split('-').reverse().join('/')}</span>}
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-white">{fmt(group.amountCents / 100)}</span>
                  </div>
                ))}
              </div>
            ) : <p className="text-sm text-slate-500">Nenhum lançamento selecionado.</p>}
          </Card>}

          {/* Mensalidades */}
          {!simulation.carne_installments && <Card className="mb-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
                <ClipboardList className="h-4 w-4 text-brand-500" />
                Itens de mensalidade ({recorrentes.length})
              </h3>
              <div className="flex items-center gap-4">
                <label className="flex cursor-pointer select-none items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={showAlready}
                    onChange={(e) => setShowAlready(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Mostrar já geradas
                </label>
                {pendingRec.length > 0 && (
                  <label className="flex cursor-pointer select-none items-center gap-2 text-sm font-medium text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      ref={(el) => { if (el) el.indeterminate = !allSelected && someSelected; }}
                      onChange={toggleSelectAll}
                      className="rounded border-slate-300"
                    />
                    {allSelected ? 'Desmarcar todos' : 'Selecionar todos'}
                  </label>
                )}
              </div>
              <span className="text-xs text-slate-500">
                {pendingRec.filter(item => selectedContractIds.has(item.contract_id)).length} de {pendingRec.length} selecionados
              </span>
            </div>

              {displayedRec.length === 0 ? (
                <EmptyState
                  icon={CalendarCheck}
                  title="Nenhuma cobrança a gerar"
                  description="Todos os contratos deste período já foram faturados."
                />
              ) : (
                <>
                  <Table>
                    <TableHead>
                      <Th className="w-10" />
                      <Th>Cliente</Th>
                      <Th>Tipo</Th>
                      <Th>Veículo</Th>
                      <Th>Plano</Th>
                      <Th>Vencimento</Th>
                      <Th>Composição da cobrança</Th>
                      <Th>Valor a cobrar</Th>
                      <Th>Status</Th>
                      <Th className="w-10" />
                    </TableHead>
                    <TableBody>
                      {pagRec.slice.map((item) => {
                        const hasFirstCharges = item.first_month_charges?.length > 0;
                        return (
                        <Tr key={`${item.contract_id}:${item.period_label}`} className={!item.already_generated && !selectedContractIds.has(item.contract_id) ? 'opacity-40' : ''}>
                          <Td>
                            {!item.already_generated && (
                              <input
                                type="checkbox"
                                checked={selectedContractIds.has(item.contract_id)}
                                onChange={() => toggleContract(item.contract_id)}
                                className="rounded border-slate-300"
                              />
                            )}
                          </Td>
                          <Td>
                            <p className="font-medium text-slate-900 dark:text-white">{item.client_name}</p>
                            {item.payer_name && item.payer_name !== item.client_name && (
                              <p className="text-2xs text-slate-500 dark:text-slate-400">Interveniente: {item.payer_name}</p>
                            )}
                          </Td>
                          <Td>{typeBadge(item.client_type)}</Td>
                          <Td>
                            <p className="text-sm text-slate-700 dark:text-slate-300">{item.vehicle_plate ?? '—'}</p>
                            {item.tracker_imei && (
                              <p className="text-2xs text-slate-500">{item.tracker_imei}</p>
                            )}
                          </Td>
                          <Td className="text-sm text-slate-700 dark:text-slate-300">{item.plan_name}</Td>
                          <Td className="whitespace-nowrap text-sm tabular-nums text-slate-700 dark:text-slate-300">
                            {fmtDate(item.due_date)}
                          </Td>
                          <Td>
                            {item.installment_number && <span className="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-300">Parcela {item.installment_number}/{item.installment_total}</span>}
                            {hasFirstCharges ? (
                              <span className="inline-flex flex-col gap-0.5">
                                <span className="inline-flex items-center gap-1 rounded-md bg-violet-100 px-2 py-0.5 text-xs font-semibold text-violet-700 dark:bg-violet-950/40 dark:text-violet-400">
                                  1ª cobrança combinada
                                </span>
                                <span className="text-2xs text-slate-500 dark:text-slate-400">
                                  Mensalidade: {fmt(item.billing_amount)}
                                </span>
                                {item.first_month_charges.map((c) => (
                                  <span key={c.item_id} className="inline-flex items-center gap-1 text-2xs text-slate-500 dark:text-slate-400">
                                    + {c.title}: {fmt(c.amount)}
                                    <button
                                      type="button"
                                      title="Remover este lançamento"
                                      onClick={async () => {
                                        if (!token) return;
                                        try {
                                          await apiFetch(`/client-charge-items/${c.item_id}`, { method: 'DELETE' }, token);
                                          await refreshSimulation();
                                        } catch { /* silent */ }
                                      }}
                                      className="ml-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-rose-100 text-rose-500 hover:bg-rose-200 dark:bg-rose-950/40 dark:text-rose-400"
                                    >
                                      ×
                                    </button>
                                  </span>
                                ))}
                              </span>
                            ) : item.is_prorata ? (
                              <span className="inline-flex flex-col">
                                <span className="inline-flex items-center rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:bg-amber-950/40 dark:text-amber-400">
                                  {item.is_final_prorata ? 'Pró-rata final' : 'Pró-rata'} {item.prorated_days}/{item.days_in_month} dias
                                </span>
                                <span className="mt-0.5 text-3xs text-slate-500 line-through">
                                  {fmt(item.plan_price)}
                                </span>
                              </span>
                            ) : (
                              <span className="text-xs text-slate-500">Mensalidade integral</span>
                            )}
                          </Td>
                          <Td className="whitespace-nowrap text-sm font-semibold text-slate-900 dark:text-white">
                            {fmt(item.total_first_billing ?? item.billing_amount)}
                          </Td>
                          <Td>
                            {item.already_generated ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                                Gerado
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                                A gerar
                              </span>
                            )}
                          </Td>
                          <Td>
                            {!item.already_generated && (
                              <button
                                type="button"
                                title="Excluir contrato e lançamentos"
                                onClick={async () => {
                                  if (!token) return;
                                  if (!window.confirm('Excluir este contrato e todos os lançamentos associados? Esta ação não pode ser desfeita.')) return;
                                  try {
                                    // Delete all associated charge items first
                                    for (const c of item.first_month_charges ?? []) {
                                      await apiFetch(`/client-charge-items/${c.item_id}`, { method: 'DELETE' }, token);
                                    }
                                    // Cancel the contract
                                    await apiFetch(`/contracts/${item.contract_id}`, { method: 'DELETE' }, token);
                                    await refreshSimulation();
                                  } catch { /* silent */ }
                                }}
                                className="flex h-7 w-7 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-500 hover:bg-rose-100 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-400 dark:hover:bg-rose-950/50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </Td>
                        </Tr>
                        );
                      })}
                    </TableBody>
                  </Table>
                  {displayedRec.length > 0 && (
                    <Pagination
                      page={pagRec.page}
                      totalPages={pagRec.totalPages}
                      total={pagRec.total}
                      start={pagRec.start}
                      end={pagRec.end}
                      onPage={pagRec.setPage}
                      className="mt-4"
                    />
                  )}
                </>
              )}
          </Card>}

          {/* Desinstalações */}
          {desinstalacoes.length > 0 && (
            <Card className="mb-5">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
                <Wrench className="h-4 w-4 text-orange-500" />
                Taxas de desinstalação ({desinstalacoes.length})
              </h3>
              {(
                <>
                  <Table>
                    <TableHead>
                      <Th>Cliente</Th>
                      <Th>Tipo</Th>
                      <Th>Veículo</Th>
                      <Th>Data de retirada</Th>
                      <Th>Valor da taxa</Th>
                      <Th>Status</Th>
                      <Th>Ações</Th>
                    </TableHead>
                    <TableBody>
                      {pagDes.slice.map((item) => (
                        <Tr key={item.event_id}>
                          <Td>
                            <p className="font-medium text-slate-900 dark:text-white">{item.client_name}</p>
                            {item.payer_name && item.payer_name !== item.client_name && (
                              <p className="text-2xs text-slate-500 dark:text-slate-400">Interveniente: {item.payer_name}</p>
                            )}
                          </Td>
                          <Td>{typeBadge(item.client_type)}</Td>
                          <Td className="text-sm text-slate-700 dark:text-slate-300">{item.vehicle_plate ?? '—'}</Td>
                          <Td className="whitespace-nowrap text-sm tabular-nums text-slate-700 dark:text-slate-300">
                            {fmtDate(item.uninstall_date)}
                          </Td>
                          <Td className="whitespace-nowrap text-sm font-semibold text-slate-900 dark:text-white">
                            {fmt(item.fee_amount)}
                          </Td>
                          <Td>
                            {item.deferred ? (
                              <span
                                className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400"
                                title={item.skip_reason ?? ''}
                              >
                                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                                Aguardando acumulação
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-orange-700 dark:text-orange-400">
                                <span className="h-1.5 w-1.5 rounded-full bg-orange-500" />
                                A faturar
                              </span>
                            )}
                          </Td>
                          <Td>
                            <button type="button" aria-label={`Excluir taxa de desinstalação #${item.event_id}`}
                              title="Excluir taxa do fechamento" disabled={generating || excludeSaving}
                              onClick={() => openExcludeFee(item)}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40 disabled:opacity-50 dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950">
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </Td>
                        </Tr>
                      ))}
                    </TableBody>
                  </Table>
                  {desinstalacoes.length > 0 && (
                    <Pagination
                      page={pagDes.page}
                      totalPages={pagDes.totalPages}
                      total={pagDes.total}
                      start={pagDes.start}
                      end={pagDes.end}
                      onPage={pagDes.setPage}
                      className="mt-4"
                    />
                  )}
                </>
              )}
            </Card>
          )}

          {/* Serviços */}
          {chargeItems.length > 0 && (
            <Card className="mb-5">
              <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
                <Package className="h-4 w-4 text-blue-500" />
                Serviços e cobranças avulsas ({chargeItems.length})
              </h3>
              {(
                <>
                  <Table>
                    <TableHead>
                      <Th>Cliente</Th>
                      <Th>Tipo</Th>
                      <Th>Veículo</Th>
                      <Th>Serviço / título</Th>
                      <Th>Parcelas pendentes</Th>
                      <Th>Valor/parcela</Th>
                      <Th>A gerar agora</Th>
                      <Th>Total restante</Th>
                      <Th><span className="sr-only">Ações</span></Th>
                    </TableHead>
                    <TableBody>
                      {pagSvc.slice.map((item) => (
                        <Tr key={item.item_id}>
                          <Td>
                            <p className="font-medium text-slate-900 dark:text-white">{item.client_name}</p>
                            {item.payer_name && item.payer_name !== item.client_name && (
                              <p className="text-2xs text-slate-500 dark:text-slate-400">Interveniente: {item.payer_name}</p>
                            )}
                          </Td>
                          <Td>{typeBadge(item.client_type)}</Td>
                          <Td className="text-sm text-slate-700 dark:text-slate-300">{item.vehicle_plate ?? '—'}</Td>
                          <Td>
                            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">{item.title}</p>
                            {simulation.carne_installments && item.carne_renewal_blocked && <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">Fora deste carnê: {item.carne_renewal_reason || 'Renovação indisponível para o responsável.'}</p>}
                            <p className="text-2xs text-slate-500">
                              {item.date_basis === 'due_date' ? 'vencimento' : 'início'} {fmtDate(item.start_date)}
                            </p>
                          </Td>
                          <Td>
                            <span className="inline-flex items-center rounded-md bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-700 dark:bg-blue-950/40 dark:text-blue-400">
                              {item.remaining_installments} de {item.installment_count}
                            </span>
                          </Td>
                          <Td className="whitespace-nowrap text-sm tabular-nums text-slate-700 dark:text-slate-300">
                            {fmt(item.per_installment_amount)}
                          </Td>
                          <Td className="whitespace-nowrap text-sm font-semibold text-slate-900 dark:text-white">
                            {fmt(item.amount_to_generate)}
                          </Td>
                          <Td className="whitespace-nowrap text-sm tabular-nums text-slate-500 dark:text-slate-400">
                            {fmt(item.total_remaining)}
                          </Td>
                          <Td>
                            {item.generated_count === 0 && (
                              <span className="inline-flex gap-1.5">
                                <button
                                  type="button"
                                  title="Editar valor, parcelas e data"
                                  aria-label={`Editar ${item.title}`}
                                  onClick={() => openEditItem(item)}
                                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Excluir lançamento"
                                  aria-label={`Excluir ${item.title}`}
                                  onClick={() => deleteChargeItem(item)}
                                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-500 hover:bg-rose-100 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-400 dark:hover:bg-rose-950/50"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </span>
                            )}
                          </Td>
                        </Tr>
                      ))}
                    </TableBody>
                  </Table>
                  {chargeItems.length > 0 && (
                    <Pagination
                      page={pagSvc.page}
                      totalPages={pagSvc.totalPages}
                      total={pagSvc.total}
                      start={pagSvc.start}
                      end={pagSvc.end}
                      onPage={pagSvc.setPage}
                      className="mt-4"
                    />
                  )}
                </>
              )}
            </Card>
          )}

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <Button variant="secondary" onClick={() => setStep(1)} className="gap-2">
              Alterar escopo
            </Button>
            <div className="flex gap-3">
              <Button variant="secondary" onClick={downloadPdf} className="gap-2">
                <Download className="h-4 w-4" />
                PDF de conferência
              </Button>
              <Button variant="secondary" onClick={downloadXlsx} className="gap-2">
                <FileSpreadsheet className="h-4 w-4" />
                Excel
              </Button>
              <Button
                onClick={confirmGenerate}
                disabled={generating || !hasWork || (!!simulation.carne_installments && (refreshingPreview || previewNeedsRefresh || carneHasPartialSelection))}
                className="gap-2"
              >
                <CalendarCheck className="h-4 w-4" />
                {hasWork ? confirmLabel() : 'Nada a gerar'}
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </>
      )}

      {/* ════════════════════════════════════════
          STEP 3 — Resultado do fechamento
      ════════════════════════════════════════ */}
      {step === 3 && (
        <Card>
          <h2 className="mb-5 text-base font-semibold text-slate-800 dark:text-white">
            3. Resultado do fechamento
          </h2>

          {generating && (
            <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-5 dark:bg-slate-800/40">
              <Loader2 className="h-5 w-5 animate-spin text-brand-500" />
              <div>
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  Gerando cobranças, aguarde...
                </p>
                <p className="text-xs text-slate-500">Este processo pode levar alguns segundos</p>
              </div>
            </div>
          )}

          {generateResult && (
            <div className="space-y-5">
              <span className="inline-flex items-center gap-2 rounded-full bg-emerald-100 px-3 py-1.5 text-sm font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Fechamento concluído — {generateResult.reference_month_label || generateResult.reference_month}
              </span>
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 dark:border-brand-900 dark:bg-brand-950/30">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">Lote de fechamento #{generateResult.closure_batch_id}</p>
                <Button type="button" onClick={() => { setDeliveryForEmail(false); setDeliveryOpen(true); }}>{generateResult.carne_installments ? 'Conferir e baixar carnês' : 'Conferir e enviar lote'}</Button>
                {!!generateResult.carne_installments && <Button type="button" variant="secondary" onClick={() => { setDeliveryForEmail(true); setDeliveryOpen(true); }}>Enviar por e-mail</Button>}
                <Link href={`/financeiro?tab=overview&closure_batch_id=${generateResult.closure_batch_id}`} className="text-sm font-medium text-brand-800 underline underline-offset-4 dark:text-brand-300">Ver cobranças deste lote</Link>
                <Link href={`/notas-fiscais?aba=gerar&service_month=${generateResult.reference_month}&closure_batch_id=${generateResult.closure_batch_id}`} className="text-sm font-medium text-brand-800 underline underline-offset-4 dark:text-brand-300">Emitir notas deste lote</Link>
              </div>

              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                <MetricCard
                  label="Títulos para emitir"
                  value={generateResult.payment_titles_generated}
                  sub={generateResult.carne_installments ? 'um por mês e responsável, com todos os veículos' : 'um por responsável com boleto único'}
                  icon={<ClipboardList className="h-5 w-5" />}
                />
                <MetricCard
                  label="Eventos de desinstalação"
                  value={generateResult.uninstall_events_processed}
                  sub={`${generateResult.uninstall_fees_generated} taxa(s) incluída(s) · ${generateResult.uninstall_fees_deferred} aguardando acumulação`}
                  icon={<Wrench className="h-5 w-5" />}
                />
                <MetricCard
                  label="Serviços gerados"
                  value={generateResult.services_generated}
                  sub={fmt(generateResult.total_services_amount)}
                  icon={<Package className="h-5 w-5" />}
                />
                <MetricCard
                  label="Total faturado"
                  value={fmt(generateResult.grand_total)}
                  sub="mensalidades + taxas + serviços"
                  icon={<DollarSign className="h-5 w-5" />}
                />
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300">{generateResult.carne_installments
                ? 'Confira as parcelas de cada responsável. Na conferência, registre os boletos no Sicredi quando necessário e baixe o PDF individual do carnê para imprimir ou encaminhar manualmente pelo WhatsApp.'
                : 'Os títulos foram criados no Financeiro. Escolha Ailos ou Sicredi para emitir os boletos na conferência do fechamento.'}</p>
            </div>
          )}

          <div className="mt-6 flex gap-3">
            {!generating && (
              <Button onClick={restart} className="gap-2">
                <RefreshCw className="h-4 w-4" />
                Novo fechamento
              </Button>
            )}
          </div>
        </Card>
      )}

      <ClosureDeliveryModal open={deliveryOpen} token={token} onClose={() => setDeliveryOpen(false)} initialLoteId={generateResult?.closure_batch_id} initialBanco={generateResult?.carne_installments ? 'sicredi' : 'ailos'} carneDownloadOnly={!!generateResult?.carne_installments && !deliveryForEmail} />

      <Modal open={excludingFee !== null} onClose={closeExcludeFee} title="Excluir taxa do fechamento" size="sm"
        description={excludingFee ? `${excludingFee.client_name} · ${excludingFee.vehicle_plate ?? 'Sem placa'} · ${fmt(excludingFee.fee_amount)}` : undefined}>
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void excludeUninstallFee(); }}>
          <p className="text-sm text-slate-600 dark:text-slate-300">Use esta opção quando a taxa já foi recebida por boleto simples ou não deve ser cobrada. Ela sairá deste fechamento e dos próximos; o histórico da retirada e dos pagamentos será preservado.</p>
          {excludingFee?.payer_name && excludingFee.payer_name !== excludingFee.client_name && <p className="text-sm">Responsável financeiro: {excludingFee.payer_name}</p>}
          {excludeError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300">{excludeError}</p>}
          <FormField label="Motivo da exclusão" required hint="Informe como a taxa foi recebida ou por que não deve ser cobrada. O motivo fica registrado no histórico.">
            <Textarea value={excludeReason} maxLength={500} disabled={excludeSaving}
              placeholder="Ex.: taxa já paga pelo boleto simples…" onChange={event => setExcludeReason(event.target.value)} />
          </FormField>
          <div className="flex flex-wrap justify-end gap-3">
            <Button type="button" variant="secondary" disabled={excludeSaving} onClick={closeExcludeFee}>Voltar</Button>
            <Button type="submit" variant="danger" disabled={excludeSaving || excludeReason.trim().length < 3}>
              {excludeSaving ? 'Excluindo…' : 'Confirmar exclusão da taxa'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={editingItem !== null}
        onClose={() => setEditingItem(null)}
        title="Editar lançamento"
        description={editingItem ? `${editingItem.client_name}${editingItem.vehicle_plate ? ` • ${editingItem.vehicle_plate}` : ''}` : undefined}
        size="lg"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => { e.preventDefault(); void saveEditItem(); }}
        >
          {editError && (
            <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{editError}</p>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            <label className="text-sm md:col-span-2">
              <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Título</span>
              <Input value={editForm.title} onChange={(e) => setEditForm((p) => ({ ...p, title: e.target.value }))} required />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Quantidade</span>
              <Input inputMode="numeric" value={editForm.quantity} onChange={(e) => setEditForm((p) => ({ ...p, quantity: e.target.value.replace(/\D/g, '').slice(0, 3) }))} required />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Valor unitário (R$)</span>
              <Input inputMode="decimal" value={editForm.unit_price} onChange={(e) => setEditForm((p) => ({ ...p, unit_price: e.target.value }))} required />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Quantidade de parcelas</span>
              <Input inputMode="numeric" value={editForm.installment_count} onChange={(e) => setEditForm((p) => ({ ...p, installment_count: e.target.value.replace(/\D/g, '').slice(0, 2) }))} required />
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">Usar a data como</span>
              <select className={fieldClass} value={editForm.date_basis}
                onChange={(e) => setEditForm((p) => ({ ...p, date_basis: e.target.value }))}>
                <option value="service_date">Data do serviço</option>
                <option value="due_date">Vencimento da cobrança</option>
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">{editForm.date_basis === 'due_date' ? 'Vencimento' : 'Data do serviço'}</span>
              <Input type="date" value={editForm.start_date} onChange={(e) => setEditForm((p) => ({ ...p, start_date: e.target.value }))} required />
            </label>
          </div>
          <p className="rounded-2xl bg-slate-50 px-4 py-3 text-sm text-slate-600 dark:bg-slate-800/50 dark:text-slate-300">
            Total: <strong>{fmt(editTotal)}</strong>
            {editParcelas > 0 && <> em <strong>{editParcelas}</strong> parcela{editParcelas > 1 ? 's' : ''} de cerca de <strong>{fmt(editTotal / editParcelas)}</strong></>}
            <span className="mt-1 block text-xs text-slate-500">
              O valor unitário é o total do serviço; as parcelas dividem (quantidade × valor unitário). Para 3 parcelas de R$ 96,19, informe quantidade 1, valor unitário 288,57 e 3 parcelas.
            </span>
          </p>
          <div className="flex justify-end gap-3">
            <button type="button" className="rounded-2xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 dark:border-slate-700 dark:text-slate-200" onClick={() => setEditingItem(null)}>Cancelar</button>
            <Button type="submit" disabled={editSaving}>{editSaving ? 'Salvando…' : 'Salvar alterações'}</Button>
          </div>
        </form>
      </Modal>
    </PageShell>
  );
}
