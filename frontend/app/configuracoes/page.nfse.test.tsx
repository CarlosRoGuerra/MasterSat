import type { ReactNode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiFetch } from '@/lib/api';
import ConfiguracoesPage from './page';

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn(), API_URL: 'http://api.test/api/v1' }));
vi.mock('@/lib/use-auth-guard', () => ({ useAuthGuard: () => ({ token: 'test-token', loading: false, error: '' }) }));
vi.mock('@/components/page-shell', () => ({ PageShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

const PADRAO = 'MENSALIDADE REFERENTE AO MÊS {MES_REFERENTE} DETALHAMENTO CONSTA NA FATURA (BOLETO)';

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 1, 10, 0));
  vi.mocked(apiFetch).mockImplementation(async (path, options) => {
    if (path === '/settings/mensagens') return { msg_boleto: '', msg_boleto_assunto: '', msg_boleto_email: '' };
    if (path === '/settings/email') return { host: '', port: 587, username: '', from_email: '', from_name: '', security: 'tls', enabled: false, password_set: false };
    if (path === '/settings/contract-signature') return { configured: false };
    if (path === '/settings/nfse' && options?.method === 'PUT') {
      return { nfse_discriminacao: JSON.parse(String(options.body)).nfse_discriminacao, padrao: PADRAO };
    }
    if (path === '/settings/nfse') return { nfse_discriminacao: PADRAO, padrao: PADRAO };
    throw new Error(`Unexpected request: ${path}`);
  });
});

afterEach(() => { vi.useRealTimers(); });

it('edita e salva o texto da discriminação da NFS-e com o mês como variável', async () => {
  const user = userEvent.setup();
  render(<ConfiguracoesPage />);
  const campo = await screen.findByRole('textbox', { name: 'Texto da discriminação da NFS-e' });
  await waitFor(() => expect(campo).toHaveValue(PADRAO));
  expect(screen.getByText('MENSALIDADE REFERENTE AO MÊS 10/2026 DETALHAMENTO CONSTA NA FATURA (BOLETO)')).toBeInTheDocument();
  expect(screen.getByText(/Como sai na nota \(fechamento de 11\/2026\)/)).toBeInTheDocument();

  await user.clear(campo);
  await user.type(campo, 'RASTREAMENTO REF.');
  await user.click(screen.getByRole('button', { name: '{MES_REFERENTE}' }));
  expect(campo).toHaveValue('RASTREAMENTO REF. {MES_REFERENTE}');
  expect(screen.getByText('RASTREAMENTO REF. 10/2026')).toBeInTheDocument();

  await user.click(screen.getByRole('button', { name: 'Salvar texto da nota fiscal' }));
  await waitFor(() => expect(vi.mocked(apiFetch)).toHaveBeenCalledWith('/settings/nfse', expect.objectContaining({ method: 'PUT' }), 'test-token'));
  const put = vi.mocked(apiFetch).mock.calls.find(([p, o]) => p === '/settings/nfse' && o?.method === 'PUT')!;
  expect(JSON.parse(String(put[1]!.body))).toEqual({ nfse_discriminacao: 'RASTREAMENTO REF. {MES_REFERENTE}' });
  expect(await screen.findByText(/Texto da nota fiscal salvo/)).toBeInTheDocument();
});
