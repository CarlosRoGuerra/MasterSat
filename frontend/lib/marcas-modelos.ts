'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { fuzzyScore } from '@/lib/fuzzy-match';

export type MarcasModelos = {
  marcas: { nome: string; total: number }[];
  modelos: { marca: string | null; nome: string; total: number }[];
};

/**
 * Modelos a sugerir para a marca digitada. Marca já cadastrada: só os modelos
 * dela (e os cadastrados sem marca). Marca vazia ou nova: todos.
 */
export function modelosDaMarca(dados: MarcasModelos | null, marca: string): string[] {
  const modelos = dados?.modelos ?? [];
  const daMarca = marca.trim()
    ? modelos.filter((m) => m.marca && fuzzyScore(marca, [m.marca]) === 100)
    : [];
  const base = daMarca.length ? [...daMarca, ...modelos.filter((m) => !m.marca)] : modelos;
  return [...new Set(base.map((m) => m.nome))];
}

/**
 * Marcas e modelos já cadastrados, para sugerir no cadastro do veículo. Uma
 * falha na consulta só deixa o campo sem sugestões: ele continua livre.
 */
export function useMarcasModelos(token: string | null | undefined, ativo = true) {
  const [dados, setDados] = useState<MarcasModelos | null>(null);
  useEffect(() => {
    if (!token || !ativo) return;
    let atual = true;
    apiFetch<MarcasModelos>('/vehicles/brand-model-options', {}, token)
      .then((resposta) => {
        // Resposta fora do formato (ex.: backend antigo) não pode derrubar a tela.
        if (atual && Array.isArray(resposta?.marcas) && Array.isArray(resposta?.modelos)) setDados(resposta);
      })
      .catch(() => { /* sem sugestões; o campo segue livre */ });
    return () => { atual = false; };
  }, [token, ativo]);
  const marcas = useMemo(() => dados?.marcas.map((m) => m.nome) ?? [], [dados]);
  const modelosDa = useCallback((marca: string) => modelosDaMarca(dados, marca), [dados]);
  return { marcas, modelosDa };
}
