export type EstadoNfse = { status: string; erro_tipo?: string | null };

export function podeEmitirNfse(nota: EstadoNfse | null): boolean {
  return nota === null || (nota.status === 'erro' && ['local', 'rejeicao'].includes(nota.erro_tipo ?? ''));
}

export function precisaConsultarNfse(nota: EstadoNfse): boolean {
  return ['pending', 'processing', 'desconhecido'].includes(nota.status)
    || (nota.status === 'erro' && !podeEmitirNfse(nota));
}

/**
 * Estado da NFS-e depois de um erro na emissão. Uma recusa fiscal também chega
 * como erro HTTP, mas o backend já gravou o estado real (recusa → "Tentar
 * novamente"). Supor "desconhecido" levava a consultar a nota recusada e
 * travar a reemissão (30/11/2026). Sem nota gravada (404), a emissão segue livre.
 */
export async function estadoAposFalhaNaEmissao<T extends EstadoNfse>(
  ler: () => Promise<T>, desconhecido: T,
): Promise<T | null> {
  try {
    return await ler();
  } catch (err) {
    return (err as { status?: number }).status === 404 ? null : desconhecido;
  }
}
