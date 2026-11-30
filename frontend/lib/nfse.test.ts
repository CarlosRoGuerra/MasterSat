import { describe, expect, it } from 'vitest';
import { estadoAposFalhaNaEmissao, podeEmitirNfse, precisaConsultarNfse } from './nfse';

describe('ações fiscais após resposta incerta', () => {
  it.each(['pending', 'processing', 'desconhecido'])('orienta consulta e bloqueia nova emissão em %s', (status) => {
    expect(podeEmitirNfse({ status })).toBe(false);
    expect(precisaConsultarNfse({ status })).toBe(true);
  });

  it('mantém erro legado sem classificação na reconciliação', () => {
    expect(podeEmitirNfse({ status: 'erro' })).toBe(false);
    expect(precisaConsultarNfse({ status: 'erro' })).toBe(true);
  });

  it.each(['local', 'rejeicao'])('permite nova tentativa explícita após erro %s', (erro_tipo) => {
    expect(podeEmitirNfse({ status: 'erro', erro_tipo })).toBe(true);
  });

  it('preserva autorizada e permite primeira emissão sem nota', () => {
    expect(podeEmitirNfse({ status: 'emitida' })).toBe(false);
    expect(podeEmitirNfse(null)).toBe(true);
  });
});

describe('estado depois de um erro na emissão', () => {
  const desconhecido = { status: 'desconhecido' };

  it('usa o estado gravado: recusa fiscal permite tentar de novo, sem consultar', async () => {
    const recusa = { status: 'erro', erro_tipo: 'rejeicao' };
    const estado = await estadoAposFalhaNaEmissao(async () => recusa, desconhecido);
    expect(estado).toEqual(recusa);
    expect(podeEmitirNfse(estado)).toBe(true);
    expect(precisaConsultarNfse(estado!)).toBe(false);
  });

  it('sem nota gravada (404) a emissão continua livre', async () => {
    const naoExiste = Object.assign(new Error('não encontrada'), { status: 404 });
    expect(await estadoAposFalhaNaEmissao(async () => { throw naoExiste; }, desconhecido)).toBeNull();
  });

  it('se não der para ler o estado, assume desfecho desconhecido', async () => {
    const fora = Object.assign(new Error('rede'), { status: 502 });
    expect(await estadoAposFalhaNaEmissao(async () => { throw fora; }, desconhecido)).toBe(desconhecido);
  });
});
