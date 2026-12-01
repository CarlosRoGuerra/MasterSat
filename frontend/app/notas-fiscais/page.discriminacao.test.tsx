import type { ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api';
import NotasFiscaisPage from './page';

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn(), API_URL: 'http://api.test/api/v1' }));
vi.mock('@/lib/use-auth-guard', () => ({ useAuthGuard: () => ({ token: 'test-token', loading: false }) }));
vi.mock('@/components/page-shell', () => ({ PageShell: ({ children, title }: { children: ReactNode; title: string }) => <main><h1>{title}</h1>{children}</main> }));

const MODELO = 'MENSALIDADE REFERENTE AO MÊS {MES_REFERENTE} DETALHAMENTO CONSTA NA FATURA (BOLETO)';
const previa = { period_label: '11/2026', closure_batch_id: null, total_elegiveis: 1, ja_emitidas: 0, sem_configuracao: [],
  itens: [{ billing_id: 101, client_id: 1, tomador: 'Cliente', cpf_cnpj: '12345678901', valor: 64.99, titulo: 'Mensalidade', reprocessamento: false }] };

beforeEach(() => {
  vi.clearAllMocks();
  // 01/12/2026: sem fechamento escolhido, vale o fechamento 11/2026 e o texto sai com 10/2026.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 1, 10, 0));
  window.history.replaceState({}, '', '/notas-fiscais');
  vi.mocked(apiFetch).mockImplementation(async (path, options) => {
    if (path === '/settings/nfse') return { nfse_discriminacao: MODELO, padrao: MODELO };
    if (path === '/nfse/resumo') return { competencia: '12/2026', autorizadas: 0, negadas: 0, processando: 0, total: 0, total_geral: 0, desconhecidas: 0 };
    if (path === '/nfse/certificado') return null;
    if (path === '/billing-closure/lotes') return [];
    if (String(path).startsWith('/nfse/lotes/elegiveis?')) return previa;
    if (path === '/nfse/lotes' && options?.method === 'POST') return { id: 7, period_label: '11/2026', status: 'processando', total_notas: 1, total_autorizadas: 0, total_erro: 0, itens: [] };
    if (path === '/nfse/lotes') return [];
    if (path === '/nfse/lotes/7') return { id: 7, period_label: '11/2026', status: 'processando', total_notas: 1, total_autorizadas: 0, total_erro: 0, itens: [] };
    throw new Error(`Unexpected request: ${path}`);
  });
});

afterEach(() => { vi.useRealTimers(); });

async function abrir() {
  const user = userEvent.setup();
  render(<NotasFiscaisPage />);
  await user.click(screen.getByRole('button', { name: 'Gerar lote' }));
  return user;
}

it('preenche o texto salvo com o mês anterior ao fechamento escolhido', async () => {
  await abrir();
  const campo = screen.getByRole('textbox', { name: 'Discriminação / observação' });
  await waitFor(() => expect(campo).toHaveValue('MENSALIDADE REFERENTE AO MÊS 10/2026 DETALHAMENTO CONSTA NA FATURA (BOLETO)'));
  fireEvent.change(screen.getByLabelText(/Fechamento \(mês do serviço\)/), { target: { value: '2026-11' } });
  expect(campo).toHaveValue('MENSALIDADE REFERENTE AO MÊS 10/2026 DETALHAMENTO CONSTA NA FATURA (BOLETO)');
  fireEvent.change(screen.getByLabelText(/Fechamento \(mês do serviço\)/), { target: { value: '2026-10' } });
  expect(campo).toHaveValue('MENSALIDADE REFERENTE AO MÊS 09/2026 DETALHAMENTO CONSTA NA FATURA (BOLETO)');
});

it('mantém o texto editado à mão até o operador pedir o texto salvo', async () => {
  const user = await abrir();
  const campo = screen.getByRole('textbox', { name: 'Discriminação / observação' });
  await waitFor(() => expect((campo as HTMLTextAreaElement).value).toContain('10/2026'));
  await user.clear(campo);
  await user.type(campo, 'TEXTO ESPECIAL');
  fireEvent.change(screen.getByLabelText(/Fechamento \(mês do serviço\)/), { target: { value: '2026-11' } });
  expect(campo).toHaveValue('TEXTO ESPECIAL');
  await user.click(screen.getByRole('button', { name: 'Usar o texto salvo' }));
  expect(campo).toHaveValue('MENSALIDADE REFERENTE AO MÊS 10/2026 DETALHAMENTO CONSTA NA FATURA (BOLETO)');
});

it('envia o texto preenchido no lote de notas', async () => {
  const user = await abrir();
  fireEvent.change(screen.getByLabelText(/Fechamento \(mês do serviço\)/), { target: { value: '2026-11' } });
  await user.click(screen.getByRole('button', { name: 'Buscar boletos' }));
  await screen.findByText('Cliente');
  await user.click(screen.getByRole('button', { name: /^Emitir/ }));
  const confirmar = screen.queryByRole('button', { name: /Confirmar/ });
  if (confirmar) await user.click(confirmar);
  await waitFor(() => expect(vi.mocked(apiFetch).mock.calls.some(([p, o]) => p === '/nfse/lotes' && o?.method === 'POST')).toBe(true));
  const [, options] = vi.mocked(apiFetch).mock.calls.find(([p, o]) => p === '/nfse/lotes' && o?.method === 'POST')!;
  expect(JSON.parse(String(options!.body)).discriminacao).toBe('MENSALIDADE REFERENTE AO MÊS 10/2026 DETALHAMENTO CONSTA NA FATURA (BOLETO)');
});
