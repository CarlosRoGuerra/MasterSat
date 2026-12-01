import { describe, expect, it } from 'vitest';

import { mesReferenteNfse, textoDiscriminacaoNfse } from './nfse-discriminacao';

describe('texto da discriminação da NFS-e', () => {
  it('usa o mês do fechamento escolhido', () => {
    expect(mesReferenteNfse('2026-10', new Date(2026, 11, 1))).toBe('10/2026');
  });

  it('sem fechamento escolhido, usa o mês anterior ao atual', () => {
    expect(mesReferenteNfse('', new Date(2026, 11, 1))).toBe('11/2026');
    expect(mesReferenteNfse('', new Date(2027, 0, 31))).toBe('12/2026');
  });

  it('troca todas as ocorrências da variável e mantém o resto do texto', () => {
    const modelo = 'MENSALIDADE REFERENTE AO MÊS {MES_REFERENTE} DETALHAMENTO CONSTA NA FATURA (BOLETO) - {MES_REFERENTE}';
    expect(textoDiscriminacaoNfse(modelo, '11/2026')).toBe(
      'MENSALIDADE REFERENTE AO MÊS 11/2026 DETALHAMENTO CONSTA NA FATURA (BOLETO) - 11/2026',
    );
  });
});
