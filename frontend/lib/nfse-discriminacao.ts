/**
 * Texto da discriminação da NFS-e, salvo em Configurações (/settings/nfse).
 *
 * {MES_REFERENTE} é o mês ANTERIOR ao fechamento escolhido na geração do lote
 * (pedido de 01/12/2026: fechamento de novembro → "10/2026"). Sem fechamento
 * escolhido, o fechamento considerado é o do mês anterior ao atual.
 */
export const VARIAVEL_MES_REFERENTE = '{MES_REFERENTE}';

function primeiroDiaDoFechamento(mesServico: string, hoje: Date): Date {
  const escolhido = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(mesServico);
  if (escolhido) return new Date(Number(escolhido[1]), Number(escolhido[2]) - 1, 1);
  return new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
}

function mesAno(data: Date): string {
  return `${String(data.getMonth() + 1).padStart(2, '0')}/${data.getFullYear()}`;
}

/** Mês do fechamento (MM/AAAA): o escolhido ou, sem escolha, o mês anterior ao atual. */
export function mesFechamentoNfse(mesServico: string, hoje: Date = new Date()): string {
  return mesAno(primeiroDiaDoFechamento(mesServico, hoje));
}

/** Valor de {MES_REFERENTE}: o mês anterior ao fechamento. */
export function mesReferenteNfse(mesServico: string, hoje: Date = new Date()): string {
  const fechamento = primeiroDiaDoFechamento(mesServico, hoje);
  return mesAno(new Date(fechamento.getFullYear(), fechamento.getMonth() - 1, 1));
}

export function textoDiscriminacaoNfse(modelo: string, mesReferente: string): string {
  return modelo.split(VARIAVEL_MES_REFERENTE).join(mesReferente);
}
