'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

/** Resposta de GET /trackers/billing-day-suggestion (backend: services/dia_vencimento.py). */
export type DiaSugerido = {
  dia: number | null;
  origem: 'cliente' | 'contrato_ativo' | 'contrato_anterior' | null;
  contrato_id: number | null;
  alternativas: number[];
};

export function origemDia(s: DiaSugerido) {
  if (s.origem === 'cliente') return 'herdado do cadastro do cliente';
  if (s.origem === 'contrato_ativo') return `herdado do contrato #${s.contrato_id}`;
  return `herdado do contrato anterior #${s.contrato_id}`;
}

/**
 * Dia que o contrato do veículo herdaria: cadastro do cliente, senão os
 * contratos ativos do cliente, senão o contrato anterior. Consulta sempre o
 * servidor — a lista de clientes carregada na tela pode estar desatualizada, e
 * a maioria dos clientes migrados do SGR não tem dia no cadastro.
 */
export function useDiaVencimentoSugerido(token: string | null | undefined, vehicleId: number | null | undefined) {
  const [sugestao, setSugestao] = useState<DiaSugerido | null>(null);
  const [buscando, setBuscando] = useState(false);
  useEffect(() => {
    setSugestao(null);
    if (!token || !vehicleId) {
      setBuscando(false);
      return;
    }
    let atual = true;
    setBuscando(true);
    apiFetch<DiaSugerido>(`/trackers/billing-day-suggestion?vehicle_id=${vehicleId}`, {}, token)
      .then((resposta) => {
        if (!atual) return;
        const valida = resposta && (resposta.dia === null || typeof resposta.dia === 'number')
          && Array.isArray(resposta.alternativas);
        setSugestao(valida ? resposta : null);
      })
      .catch(() => { if (atual) setSugestao(null); })
      .finally(() => { if (atual) setBuscando(false); });
    return () => { atual = false; };
  }, [token, vehicleId]);
  return { sugestao, buscando };
}
