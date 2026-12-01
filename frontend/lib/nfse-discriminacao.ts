/**
 * Texto da discriminação da NFS-e, salvo em Configurações (/settings/nfse).
 *
 * {MES_REFERENTE} vira o mês do serviço: o fechamento escolhido na tela de
 * geração de lote ou, sem fechamento escolhido, o mês anterior ao atual (o
 * fechamento de novembro é emitido em dezembro).
 */
export const VARIAVEL_MES_REFERENTE = '{MES_REFERENTE}';

export function mesReferenteNfse(mesServico: string, hoje: Date = new Date()): string {
  const escolhido = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(mesServico);
  if (escolhido) return `${escolhido[2]}/${escolhido[1]}`;
  const anterior = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
  return `${String(anterior.getMonth() + 1).padStart(2, '0')}/${anterior.getFullYear()}`;
}

export function textoDiscriminacaoNfse(modelo: string, mesReferente: string): string {
  return modelo.split(VARIAVEL_MES_REFERENTE).join(mesReferente);
}
