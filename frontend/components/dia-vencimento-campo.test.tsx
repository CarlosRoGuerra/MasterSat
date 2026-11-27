import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { DiaVencimentoCampo } from './dia-vencimento-campo';
import type { DiaSugerido } from '@/lib/dia-vencimento';

const sugestao = (s: Partial<DiaSugerido>): DiaSugerido => ({
  dia: 10, origem: 'contrato_ativo', contrato_id: 243, alternativas: [], ...s,
});

function campo(value: string, s: DiaSugerido | null, buscando = false) {
  return render(<DiaVencimentoCampo value={value} onChange={vi.fn()} sugestao={s} buscando={buscando} />);
}

describe('DiaVencimentoCampo', () => {
  it('cliente sem dia no cadastro: diz que veio dos outros contratos, não do cadastro', () => {
    campo('10', sugestao({}));
    expect(screen.getByText('10')).toBeInTheDocument();
    expect(screen.getByText(/Igual aos outros contratos do cliente \(#243\)/)).toBeInTheDocument();
    expect(screen.queryByText(/Não configurado/)).not.toBeInTheDocument();
  });

  it('dia do cadastro do cliente', () => {
    campo('5', sugestao({ dia: 5, origem: 'cliente', contrato_id: null }));
    expect(screen.getByText(/Do cadastro do cliente · unifica todos os veículos/)).toBeInTheDocument();
  });

  it('dia diferente do sugerido: avisa e diz que vale só para este contrato', () => {
    campo('20', sugestao({}));
    expect(screen.getByText(/Informado manualmente · vale para este contrato/)).toBeInTheDocument();
    expect(screen.getByText(/Os outros contratos do cliente vencem no dia 10/)).toBeInTheDocument();
  });

  it('contratos em dias diferentes: lista os outros dias', () => {
    campo('10', sugestao({ alternativas: [5, 20] }));
    expect(screen.getByText(/outros dias \(5, 20\)/)).toBeInTheDocument();
  });

  it('sem dia em lugar nenhum: pede para informar', () => {
    campo('', sugestao({ dia: null, origem: null, contrato_id: null }));
    expect(screen.getByText('Cliente sem dia no cadastro nem em outros contratos')).toBeInTheDocument();
    expect(screen.getByText(/Em branco, vale o dia de início do contrato/)).toBeInTheDocument();
  });

  it('enquanto busca, não mostra aviso de dia ausente', () => {
    campo('', null, true);
    expect(screen.getByText('Buscando o dia do cliente…')).toBeInTheDocument();
    expect(screen.queryByText(/Cliente sem dia/)).not.toBeInTheDocument();
  });

  it('dia inválido mostra o erro', () => {
    campo('40', null);
    expect(screen.getByText('Informe um dia entre 1 e 31.')).toBeInTheDocument();
  });
});
