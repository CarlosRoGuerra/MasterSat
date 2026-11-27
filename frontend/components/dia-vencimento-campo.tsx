'use client';

import { BillingDayInput, erroDiaVencimento } from '@/components/ui/billing-day-input';
import type { DiaSugerido } from '@/lib/dia-vencimento';

function descricao(value: string, sugestao: DiaSugerido | null, buscando: boolean): string {
  if (!value) {
    return buscando ? '' : 'Informe ao lado. Em branco, vale o dia de início do contrato.';
  }
  if (!sugestao?.dia || sugestao.dia !== Number(value)) return 'Informado manualmente · vale para este contrato';
  if (sugestao.origem === 'cliente') return 'Do cadastro do cliente · unifica todos os veículos';
  if (sugestao.origem === 'contrato_ativo') {
    return `Igual aos outros contratos do cliente (#${sugestao.contrato_id}) · o cadastro do cliente está sem dia`;
  }
  return `Do contrato anterior #${sugestao.contrato_id} · o cadastro do cliente está sem dia`;
}

/**
 * Dia de vencimento do contrato no cadastro do veículo. O valor digitado vale
 * só para este contrato — o cadastro do cliente não muda —, por isso o texto
 * diz de onde o dia veio em vez de afirmar que é o "do cadastro do cliente".
 */
export function DiaVencimentoCampo({
  value,
  onChange,
  sugestao,
  buscando,
}: {
  value: string;
  onChange: (valor: string) => void;
  sugestao: DiaSugerido | null;
  buscando: boolean;
}) {
  const dia = Number(value);
  const herdado = Boolean(value) && sugestao?.dia === dia;
  const diferente = Boolean(value) && Boolean(sugestao?.dia) && !herdado;
  const erro = erroDiaVencimento(value);
  const texto = descricao(value, sugestao, buscando);

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 dark:border-slate-700 dark:bg-slate-900/50">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">Dia do vencimento</p>
          {value ? (
            <p className="mt-1 text-base font-bold text-slate-900 dark:text-white">
              Todo dia <span className="text-brand-700 dark:text-brand-300">{value}</span>
            </p>
          ) : buscando ? (
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Buscando o dia do cliente…</p>
          ) : (
            <p className="mt-1 text-sm text-amber-600 dark:text-amber-400">
              Cliente sem dia no cadastro nem em outros contratos
            </p>
          )}
          {texto && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{texto}</p>}
        </div>
        {/* Sempre montado: ver o comentário em BillingDayInput. */}
        <div className="shrink-0">
          <BillingDayInput value={value} onChange={onChange} placeholder="Dia" className="w-24 text-center" />
        </div>
      </div>
      {diferente && sugestao && (
        <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
          {sugestao.origem === 'cliente'
            ? `O cadastro do cliente usa o dia ${sugestao.dia}.`
            : `Os outros contratos do cliente vencem no dia ${sugestao.dia}.`}{' '}
          Confira antes de salvar.
        </p>
      )}
      {herdado && sugestao && sugestao.alternativas.length > 0 && (
        <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
          O cliente tem contratos com outros dias ({sugestao.alternativas.join(', ')}). Confira antes de salvar.
        </p>
      )}
      {erro && <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{erro}</p>}
    </div>
  );
}
