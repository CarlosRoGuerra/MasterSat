import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import RelatoriosPage from './page';
import { apiFetch, apiFetchList } from '@/lib/api';

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, apiFetch: vi.fn(), apiFetchList: vi.fn() };
});
vi.mock('@/lib/use-auth-guard', () => ({
  useAuthGuard: () => ({ token: 'test-token', loading: false, error: '' }),
}));
vi.mock('@/components/page-shell', () => ({
  PageShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const fetchMock = vi.fn();

function ultimoPedido() {
  const url = new URL(String(fetchMock.mock.calls.at(-1)?.[0]), 'http://x');
  return { caminho: url.pathname, q: url.searchParams };
}

async function escolherMarcos() {
  const campo = screen.getByPlaceholderText(/Todos — busque por nome/);
  fireEvent.focus(campo);
  fireEvent.change(campo, { target: { value: 'marcos' } });
  fireEvent.mouseDown(await screen.findByRole('button', { name: /marcos vinicius/i }));
}

beforeEach(() => {
  vi.mocked(apiFetch).mockReset().mockImplementation(async (path: string) => {
    if (path.startsWith('/reports/revenue')) return { meses: [], totais: null } as never;
    if (path.startsWith('/reports/delinquents')) return { clientes: [] } as never;
    return { clientes_inadimplentes: 0, cobrancas_vencidas: 0, valor_total_vencido: 0 } as never;
  });
  vi.mocked(apiFetchList).mockReset().mockResolvedValue([{ id: 76, name: 'Marcos Vinicius', cpf_cnpj: '12345678901' }] as never);
  fetchMock.mockReset().mockResolvedValue({ ok: true, blob: async () => new Blob(['x']) });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('open', vi.fn());
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});

describe('Relatório de cobranças por cliente', () => {
  it('gera o PDF de tudo em aberto do cliente, sem recorte de período', async () => {
    render(<RelatoriosPage />);
    await escolherMarcos();
    fireEvent.change(screen.getByLabelText('Situação'), { target: { value: 'aberta' } });
    fireEvent.click(screen.getByRole('button', { name: /Gerar PDF/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const { caminho, q } = ultimoPedido();
    expect(caminho).toContain('exports/billings-report');
    expect(Object.fromEntries(q)).toEqual({
      fmt: 'pdf', situacao: 'aberta', periodo_por: 'vencimento', client_id: '76',
    });
  });

  it('desmarcar "Todo o período" volta a filtrar pelas datas da tela', async () => {
    render(<RelatoriosPage />);
    await escolherMarcos();
    fireEvent.click(screen.getByLabelText('Todo o período'));
    fireEvent.click(screen.getByRole('button', { name: /Gerar PDF/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const { q } = ultimoPedido();
    expect(q.get('client_id')).toBe('76');
    expect(q.get('date_from')).toBeTruthy();
    expect(q.get('date_to')).toBeTruthy();
  });

  it('sem cliente, mantém o relatório geral do período', async () => {
    render(<RelatoriosPage />);
    fireEvent.click(screen.getByRole('button', { name: /Gerar PDF/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const { q } = ultimoPedido();
    expect(q.has('client_id')).toBe(false);
    expect(q.get('situacao')).toBe('paga');
    expect(q.get('periodo_por')).toBe('pagamento');
    expect(q.get('date_from')).toBeTruthy();
  });
});
