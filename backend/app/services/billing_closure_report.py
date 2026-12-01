"""
Relatório de simulação de fechamento (formato do sistema antigo).

Extraído de billing_closure.py (BE-03): esta metade do arquivo original não
tocava em banco — recebe só o ``dict`` de simulação já pronto (produzido por
``simulate_closure``) e o transforma em texto monoespaçado, XLSX ou PDF. Same
comportamento de antes, só em módulo próprio por não compartilhar
responsabilidade nenhuma com o cálculo/persistência do fechamento.

Texto monoespaçado, agrupado por INTERVENIENTE (quem paga o boleto), com um
bloco por veículo e uma linha por rastreador — um veículo pode ter mais de um
equipamento, e cada um tem a própria mensalidade.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime
from io import BytesIO

_LARGURA = 96          # colunas do relatório
_SEP = '=' * _LARGURA
_EMPRESA = 'MASTERSAT COMERCIO E SERVIÇOS DE RASTREAMENTO LTDA'


def _v(valor: float) -> str:
    """Valor no padrão brasileiro, sem símbolo (o relatório é monoespaçado)."""
    return f'{valor:,.2f}'.replace(',', 'X').replace('.', ',').replace('X', '.')


def _d(valor: date | None) -> str:
    return valor.strftime('%d/%m/%Y') if valor else '//'


def _par(esquerda: str, direita: str, largura: int = _LARGURA) -> str:
    """Duas colunas na mesma linha: uma à esquerda, outra à direita."""
    espaco = max(1, largura - len(esquerda) - len(direita))
    return f'{esquerda}{" " * espaco}{direita}'


def _total(rotulo: str, valor: float, recuo: int = 40) -> str:
    """
    Linha de total: rótulo recuado e valor à direita.

    Os 12 caracteres finais alinham na MESMA coluna do valor das linhas de
    rastreador (8 + 74 + 12 = 94), senão a coluna de valores fica em degrau.
    """
    corpo = f'{rotulo:<42}{_v(valor):>12}'
    return ' ' * recuo + corpo


def _chave_veiculo(item: dict) -> object:
    """Sem veículo, cada contrato é seu próprio grupo."""
    return item.get('vehicle_id') or f'c{item["contract_id"]}'


def _plural(n: int, singular: str, plural: str) -> str:
    return f'{n} {singular if n == 1 else plural}'


def _no_mes(valor: date | None, mes_ref: str) -> bool:
    """A data cai no mês de referência ('MM/AAAA')?"""
    if not valor or '/' not in (mes_ref or ''):
        return False
    mes, _, ano = mes_ref.partition('/')
    return valor.month == int(mes) and valor.year == int(ano)


def _contagens(itens: list[dict], desinstalacoes: list[dict], mes_ref: str) -> dict[str, int]:
    """Veículos, equipamentos, instalações e desinstalações de um conjunto."""
    return {
        'veiculos': len({_chave_veiculo(i) for i in itens}),
        # Um veículo pode ter mais de um rastreador — por isso a contagem é
        # separada da de veículos (ex.: ACQUE, 1 veículo com 2 equipamentos).
        'equipamentos': len({i['tracker_imei'] for i in itens if i.get('tracker_imei')}),
        'instalacoes': sum(1 for i in itens if _no_mes(i.get('tracker_install_date'), mes_ref)),
        'desinstalacoes': len(desinstalacoes),
    }


_MESES_EXT = ['', 'JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO',
              'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO']


def _mes_extenso(mes_ref: str) -> str:
    """'08/2026' → 'AGOSTO/2026'; devolve o original se não bater o formato."""
    mm, _, aaaa = (mes_ref or '').partition('/')
    if aaaa and mm.isdigit() and 1 <= int(mm) <= 12:
        return f'{_MESES_EXT[int(mm)]}/{aaaa}'
    return mes_ref or ''


def _totais_financeiros(itens: list[dict], simulation: dict) -> dict[str, float]:
    """Somatórios do fechamento, por natureza — a mesma conta no topo e no rodapé."""
    mensalidades = sum(float(i.get('billing_amount') or 0) for i in itens)
    produtos = sum(
        float(p.get('amount') or 0)
        for i in itens for p in (i.get('first_month_charges') or [])
    )
    taxas = float(simulation.get('total_uninstall_fees') or 0)
    servicos = float(simulation.get('total_services') or 0)
    return {
        'mensalidades': mensalidades, 'produtos': produtos,
        'taxas': taxas, 'servicos': servicos,
        'geral': mensalidades + produtos + taxas + servicos,
    }


def _painel_totais(contagem: dict[str, int], fin: dict[str, float]) -> list[str]:
    """
    Painel de totais no topo do relatório — a quantidade de tudo antes do
    detalhamento por cliente (pedido de 08/08/2026). Tabela de 5 colunas em
    caixa, no monoespaçado do relatório.
    """
    colunas = [
        ('Veículos', str(contagem['veiculos'])),
        ('Rastreadores', str(contagem['equipamentos'])),
        ('Instalações', str(contagem['instalacoes'])),
        ('Desinstalações', str(contagem['desinstalacoes'])),
        ('Total Geral', f'R$ {_v(fin["geral"])}'),
    ]
    w = 18  # 5 células de 18 + 6 bordas = 96 = _LARGURA
    borda = '+' + '+'.join('-' * w for _ in colunas) + '+'

    def _linha(celulas: list[str]) -> str:
        return '|' + '|'.join(c.center(w) for c in celulas) + '|'

    return [
        borda,
        _linha([rot for rot, _ in colunas]),
        borda,
        _linha([val for _, val in colunas]),
        borda,
    ]


def montar_linhas_simulacao(simulation: dict) -> list[str]:
    """
    Monta o relatório como lista de linhas de texto.

    Separado da geração do PDF para poder ser testado sem abrir o arquivo.
    """
    agora = datetime.now().strftime('%d/%m/%Y %H:%M:%S')
    mes_ref = simulation.get('reference_month', '')
    titulo = f'PRÉVIA DE FECHAMENTO — {_mes_extenso(mes_ref)}'.strip(' —')
    linhas: list[str] = [_SEP, titulo.center(_LARGURA), _SEP]

    itens = simulation.get('items') or []
    if not itens:
        linhas += ['', 'Nenhum contrato a faturar no período.']
        return linhas

    # 1) agrupa por interveniente  2) dentro dele, por veículo
    por_interveniente: dict[str, list[dict]] = defaultdict(list)
    for item in itens:
        por_interveniente[item.get('interveniente_nome') or item['client_name']].append(item)

    # As desinstalações vêm por cliente; o relatório agrupa por interveniente.
    # Este mapa leva uma à outra para a contagem cair no bloco certo.
    interveniente_do_cliente = {
        i.get('client_id'): (i.get('interveniente_nome') or i['client_name']) for i in itens
    }
    desinst_por_grupo: dict[str, list[dict]] = defaultdict(list)
    for ev in simulation.get('uninstall_events') or []:
        grupo = (
            ev.get('payer_name')
            or interveniente_do_cliente.get(ev.get('client_id'))
            or ev.get('client_name') or ''
        )
        desinst_por_grupo[grupo].append(ev)

    fin = _totais_financeiros(itens, simulation)

    # ── Painel de totais no topo (a quantidade de tudo antes dos clientes) ──
    linhas.append(_par(f'Mês de referência: {mes_ref}', f'Gerado em {agora}'))
    linhas.append('')
    linhas += _painel_totais(
        _contagens(itens, simulation.get('uninstall_events') or [], mes_ref), fin)
    linhas.append('')

    for interveniente, do_grupo in sorted(por_interveniente.items()):
        por_veiculo: dict[object, list[dict]] = defaultdict(list)
        for item in do_grupo:
            por_veiculo[_chave_veiculo(item)].append(item)

        venc = do_grupo[0].get('due_date')
        mes_venc = venc.strftime('%m/%Y') if venc else ''
        qtd = _contagens(do_grupo, desinst_por_grupo.get(interveniente, []), mes_ref)

        linhas.append(f'INTERVENIENTE: {interveniente}')
        linhas.append(f'MATRIZ/FILIAL: {_EMPRESA}')
        linhas.append('')
        linhas.append(_par(
            f'MÊS REFERENTE: {mes_ref}',
            _par(f'MÊS VENCIMENTO: {mes_venc}',
                 f'QUANTIDADE VEÍCULOS: {qtd["veiculos"]}', 62),
        ))
        linhas.append(_par(
            f'QUANTIDADE EQUIPAMENTOS: {qtd["equipamentos"]}',
            _par(f'INSTALAÇÕES NO MÊS: {qtd["instalacoes"]}',
                 f'DESINSTALAÇÕES NO MÊS: {qtd["desinstalacoes"]}', 62),
        ))
        linhas.append('')

        total_grupo = 0.0
        for contratos in por_veiculo.values():
            primeiro = contratos[0]
            venc_v = primeiro.get('due_date')
            dia = primeiro.get('billing_day') or (venc_v.day if venc_v else '')

            linhas.append(f'CLIENTE: {primeiro["client_name"]}')
            linhas.append(_par(
                f'PLACA: {primeiro.get("vehicle_plate") or "—"}',
                f'TIPO VEÍCULO: {(primeiro.get("vehicle_type") or "—").upper()}', 78))
            linhas.append(_par(
                f'DATA CADASTRO: {_d(primeiro.get("vehicle_created_at"))}',
                f'RASTREADOR: {primeiro.get("tracker_imei") or "—"}', 78))
            linhas.append(_par(
                f'DATA CONTRATO: {_d(primeiro.get("contract_start_date"))}',
                f'VENCIMENTO: {dia}[{_d(venc_v)}]', 78))
            linhas.append('')

            total_veiculo = 0.0
            for c in contratos:
                mensalidade = float(c.get('billing_amount') or 0)
                instalacao = _d(c.get('tracker_install_date'))
                rotulo = f'RASTREADOR: DATA INSTALAÇÃO [{instalacao}] - MENSALIDADE {_v(mensalidade)}:'
                linhas.append(' ' * 8 + f'{rotulo:<74}{_v(mensalidade):>12}'.rstrip())

                # Serviços/produtos embutidos na primeira cobrança
                produtos = c.get('first_month_charges') or []
                soma_produtos = 0.0
                for prod in produtos:
                    val = float(prod.get('amount') or 0)
                    soma_produtos += val
                    desc = f'PRODUTO - {str(prod.get("title") or "").upper()}:'
                    linhas.append(' ' * 8 + f'{desc:<74}{_v(val):>12}'.rstrip())
                if produtos:
                    linhas.append(_total('SOMA PRODUTOS:', soma_produtos))

                linhas.append(_total('TOTAL RASTREADOR:', mensalidade))
                linhas.append('')
                total_veiculo += mensalidade + soma_produtos

            linhas.append(_total('TOTAL VEÍCULO:', total_veiculo))
            linhas.append('')
            total_grupo += total_veiculo

        # Sem impostos configurados, os dois totais são iguais — as duas linhas
        # existem porque o relatório de referência as traz.
        linhas.append(_total('TOTAL BOLETO S/ IMPOSTOS:', total_grupo))
        linhas.append(_total('TOTAL BOLETO C/ IMPOSTOS:', total_grupo))
        linhas.append(_SEP)

    linhas += _movimentacao_do_mes(itens, simulation, por_interveniente, mes_ref)
    linhas += _resumo_geral(simulation, itens, por_interveniente, mes_ref, fin)
    return linhas


def _movimentacao_do_mes(itens: list[dict], simulation: dict,
                         por_interveniente: dict[str, list[dict]],
                         mes_ref: str) -> list[str]:
    """
    Instalações e desinstalações do período, uma a uma.

    Pedido da reunião de 07/08/2026: o resumo diz quantas foram; aqui se vê
    quais — por interveniente e por cliente, com data, placa e equipamento.
    """
    interveniente_do_cliente = {
        i.get('client_id'): (i.get('interveniente_nome') or i['client_name']) for i in itens
    }

    instalacoes: dict[str, list[dict]] = defaultdict(list)
    for item in itens:
        if _no_mes(item.get('tracker_install_date'), mes_ref):
            instalacoes[item.get('interveniente_nome') or item['client_name']].append(item)

    desinstalacoes: dict[str, list[dict]] = defaultdict(list)
    for ev in simulation.get('uninstall_events') or []:
        grupo = (
            ev.get('payer_name')
            or interveniente_do_cliente.get(ev.get('client_id'))
            or ev.get('client_name') or ''
        )
        desinstalacoes[grupo].append(ev)

    if not instalacoes and not desinstalacoes:
        return []

    linhas = ['', f'MOVIMENTAÇÃO DO PERÍODO — {mes_ref}'.center(_LARGURA), _SEP]

    for grupo in sorted(set(instalacoes) | set(desinstalacoes)):
        linhas.append(f'INTERVENIENTE: {grupo}')

        for item in sorted(instalacoes.get(grupo, []),
                           key=lambda i: (i.get('tracker_install_date') or date.min,
                                          i.get('vehicle_plate') or '')):
            linhas.append(_par(
                f'    INSTALAÇÃO  {_d(item.get("tracker_install_date"))}  '
                f'{(item.get("vehicle_plate") or "SEM PLACA"):<10} '
                f'RASTREADOR {item.get("tracker_imei") or "—"}',
                item['client_name'][:34],
            ))

        for ev in sorted(desinstalacoes.get(grupo, []),
                         key=lambda e: (e.get('uninstall_date') or date.min,
                                        e.get('vehicle_plate') or '')):
            taxa = float(ev.get('fee_amount') or 0)
            # O valor pequeno continua devido e será acumulado; o relatório não
            # pode apresentá-lo como isento ou descartado.
            sufixo = (
                f'TAXA {_v(taxa)} (AGUARDANDO ACUMULAÇÃO)'
                if ev.get('deferred') else f'TAXA {_v(taxa)}'
            )
            linhas.append(_par(
                f'    DESINSTALAÇÃO  {_d(ev.get("uninstall_date"))}  '
                f'{(ev.get("vehicle_plate") or "SEM PLACA"):<10} {sufixo}',
                (ev.get('client_name') or '')[:34],
            ))

        linhas.append('    Subtotal: ' + ' · '.join((
            _plural(len(instalacoes.get(grupo, [])), 'instalação', 'instalações'),
            _plural(len(desinstalacoes.get(grupo, [])), 'desinstalação', 'desinstalações'),
        )))
        linhas.append('')

    linhas.append(_SEP)
    return linhas


def _resumo_geral(simulation: dict, itens: list[dict],
                  por_interveniente: dict[str, list[dict]], mes_ref: str,
                  fin: dict[str, float]) -> list[str]:
    """Fecha o relatório com o consolidado do período (mesma conta do topo)."""
    desinstalacoes = simulation.get('uninstall_events') or []
    qtd = _contagens(itens, desinstalacoes, mes_ref)

    linhas = ['', f'RESUMO DO FECHAMENTO — {mes_ref}'.center(_LARGURA), _SEP]
    linhas.append(_par(
        f'INTERVENIENTES: {len(por_interveniente)}',
        _par(f'VEÍCULOS: {qtd["veiculos"]}',
             f'EQUIPAMENTOS: {qtd["equipamentos"]}', 62),
    ))
    linhas.append(_par(
        f'INSTALAÇÕES NO MÊS: {qtd["instalacoes"]}',
        _par(f'DESINSTALAÇÕES NO MÊS: {qtd["desinstalacoes"]}',
             f'CONTRATOS: {len(itens)}', 62),
    ))

    # Cobranças já geradas continuam listadas no detalhamento; sem a linha, o
    # total do resumo pareceria não bater com o que o fechamento vai gerar.
    ja_geradas = int(simulation.get('already_generated') or 0)
    if ja_geradas:
        linhas.append(f'CONTRATOS JÁ FATURADOS NO PERÍODO (inclusos acima): {ja_geradas}')

    linhas.append('')
    linhas.append(_total('TOTAL MENSALIDADES:', fin['mensalidades']))
    if fin['produtos']:
        linhas.append(_total('TOTAL PRODUTOS/SERVIÇOS NA 1ª COBRANÇA:', fin['produtos']))
    if fin['taxas']:
        linhas.append(_total('TOTAL TAXAS DE DESINSTALAÇÃO:', fin['taxas']))
    if fin['servicos']:
        linhas.append(_total('TOTAL SERVIÇOS AVULSOS:', fin['servicos']))
    linhas.append(_total('TOTAL GERAL:', fin['geral']))
    linhas.append(_SEP)
    return linhas


def _linhas_planilha(simulation: dict, incluir_ja_gerados: bool = False) -> list[list]:
    """Uma linha por cobrança do fechamento, todas no mesmo formato.

    Por padrão só entra o que este fechamento vai gerar, como na tela: o
    cliente reclamou (01/12/2026) que o "Todos" trazia os carnês e as
    mensalidades já gerados. Com "Mostrar já geradas" marcado na tela, o
    Excel também os inclui, com "Já gerado" na Situação.

    Mensalidade, pró-rata, serviço (embutido na 1ª cobrança ou avulso) e taxa
    de desinstalação ficam lado a lado, como o cliente vê no boleto único.
    Taxa aguardando o valor mínimo e serviço de carnê bloqueado ficam de fora,
    como no total da tela. A ordem é a do fechamento dentro de cada
    responsável: a mensalidade e, logo abaixo, os serviços da 1ª cobrança.
    """
    linhas: list[list] = []

    def _responsavel(entrada: dict) -> str:
        return (entrada.get('payer_name') or entrada.get('interveniente_nome')
                or entrada.get('client_name') or '')

    for it in simulation.get('items') or []:
        if it.get('already_generated') and not incluir_ja_gerados:
            continue
        situacao = 'Já gerado' if it.get('already_generated') else 'A gerar'
        base = [_responsavel(it), it.get('client_name') or '', it.get('vehicle_plate') or '']
        descricao = it.get('plan_name') or 'Mensalidade'
        periodo = it.get('service_period_label') or it.get('period_label')
        if periodo:
            descricao += f' — ref. {periodo}'
        if it.get('is_prorata') and it.get('prorated_days'):
            descricao += f' ({it["prorated_days"]} de {it.get("days_in_month")} dias)'
        linhas.append([*base, 'Pró-rata' if it.get('is_prorata') else 'Mensalidade', descricao,
                       it.get('due_date'), float(it.get('billing_amount') or 0), situacao])
        for produto in it.get('first_month_charges') or []:
            linhas.append([*base, 'Serviço', produto.get('title') or 'Serviço',
                           it.get('due_date'), float(produto.get('amount') or 0), situacao])

    for servico in simulation.get('charge_items') or []:
        if servico.get('carne_renewal_blocked'):
            continue
        descricao = servico.get('title') or 'Serviço'
        parcelas = int(servico.get('installment_count') or 1)
        if parcelas > 1:
            descricao += f' — parcela {int(servico.get("generated_count") or 0) + 1} de {parcelas}'
        vencimento = servico.get('start_date') if servico.get('date_basis') == 'due_date' else None
        linhas.append([_responsavel(servico), servico.get('client_name') or '',
                       servico.get('vehicle_plate') or '', 'Serviço', descricao, vencimento,
                       float(servico.get('amount_to_generate') or 0), 'A gerar'])

    for ev in simulation.get('uninstall_events') or []:
        if ev.get('deferred'):
            continue
        quando = ev.get('uninstall_date')
        quando = quando.strftime('%d/%m/%Y') if isinstance(quando, date) else (quando or '')
        linhas.append([_responsavel(ev), ev.get('client_name') or '', ev.get('vehicle_plate') or '',
                       'Taxa de desinstalação', f'Desinstalação em {quando}'.strip(), None,
                       float(ev.get('fee_amount') or 0), 'A gerar'])

    # Ordenação estável: agrupa por responsável e cliente sem mudar a ordem
    # do fechamento dentro do grupo (mensalidades, serviços, taxas; no carnê,
    # um mês por linha). A placa fica fora da chave: serviço sem placa não
    # pode subir acima das mensalidades.
    linhas.sort(key=lambda linha: (linha[0].casefold(), linha[1].casefold()))
    return linhas


def generate_closure_xlsx(simulation: dict, *, incluir_ja_gerados: bool = False) -> BytesIO:
    """
    Prévia do fechamento em Excel: UMA aba, uma linha por cobrança.

    Pedido do cliente (01/12/2026): mensalidades e serviços unificados na mesma
    aba, sem separar em Resumo/Contratos/Movimentação. Colunas para filtrar,
    ordenar e somar; o total no fim é fórmula e bate com o total da tela
    (sem as já geradas, a menos que `incluir_ja_gerados`).
    """
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    from app.core.timezone import agora

    MONEY = '"R$" #,##0.00'
    DATA = 'DD/MM/YYYY'
    FONTE = 'Arial'
    colunas = ['Responsável', 'Cliente', 'Placa', 'Tipo', 'Descrição', 'Vencimento', 'Valor', 'Situação']
    larguras = [34, 34, 10, 20, 46, 12, 14, 12]
    COL_VENC, COL_VALOR = 6, 7
    CABECALHO = 4

    servico = simulation.get('reference_month', '')
    vencimento = simulation.get('billing_month')
    titulo = (f'Fechamento — serviços de {servico} · vencimentos em {vencimento}'
              if vencimento else f'Fechamento — vencimentos em {servico}')
    if simulation.get('carne_installments'):
        titulo += f' · carnê de {simulation["carne_installments"]} parcelas'

    wb = Workbook()
    ws = wb.active
    ws.title = 'Fechamento'
    ws['A1'] = titulo
    ws['A1'].font = Font(name=FONTE, bold=True, size=13)
    ws['A2'] = (f'Gerado em {agora():%d/%m/%Y %H:%M} · '
                + ('inclui cobranças já geradas' if incluir_ja_gerados else 'somente o que este fechamento vai gerar'))
    ws['A2'].font = Font(name=FONTE, size=9, color='64748B')

    for ci, nome in enumerate(colunas, 1):
        cell = ws.cell(CABECALHO, ci, nome)
        cell.font = Font(name=FONTE, bold=True, color='FFFFFF')
        cell.fill = PatternFill('solid', fgColor='1F2A44')
        cell.alignment = Alignment(horizontal='center')
    ws.freeze_panes = ws.cell(CABECALHO + 1, 1)

    linhas = _linhas_planilha(simulation, incluir_ja_gerados)
    texto = Font(name=FONTE)
    for ri, valores in enumerate(linhas, CABECALHO + 1):
        for ci, val in enumerate(valores, 1):
            cell = ws.cell(ri, ci, val)
            cell.font = texto
            if ci == COL_VENC:
                cell.number_format = DATA
            elif ci == COL_VALOR:
                cell.number_format = MONEY

    ultima = CABECALHO + len(linhas)
    if linhas:
        ws.auto_filter.ref = f'A{CABECALHO}:{get_column_letter(len(colunas))}{ultima}'
    total = ultima + 1
    letra_valor = get_column_letter(COL_VALOR)
    rotulo = ws.cell(total, COL_VALOR - 1, 'TOTAL GERAL')
    soma = ws.cell(total, COL_VALOR,
                   f'=SUM({letra_valor}{CABECALHO + 1}:{letra_valor}{ultima})' if linhas else 0)
    soma.number_format = MONEY
    for cell in (rotulo, soma):
        cell.font = Font(name=FONTE, bold=True)
    rotulo.alignment = Alignment(horizontal='right')

    for ci, largura in enumerate(larguras, 1):
        ws.column_dimensions[get_column_letter(ci)].width = largura
    wb.calculation.fullCalcOnLoad = True

    buffer = BytesIO()
    wb.save(buffer)
    buffer.seek(0)
    return buffer


def generate_closure_pdf(simulation: dict) -> BytesIO:
    """Simulação de fechamento em PDF, no formato monoespaçado do SGR."""
    if simulation.get('carne_installments'):
        from app.services.billing_closure_carne_report import generate_carne_closure_pdf
        return generate_carne_closure_pdf(simulation)

    from reportlab.lib.pagesizes import A4
    from reportlab.lib.units import mm
    from reportlab.pdfgen import canvas as pdfcanvas

    linhas = montar_linhas_simulacao(simulation)

    buffer = BytesIO()
    c = pdfcanvas.Canvas(buffer, pagesize=A4)
    c.setTitle('Simulação de Fechamento — MasterSat')
    largura, altura = A4
    margem = 10 * mm
    topo = altura - margem
    passo = 3.3 * mm
    fonte = 6.5

    y = topo
    pagina = 1
    for linha in linhas:
        if y < margem + 8 * mm:
            c.setFont('Courier', 6)
            c.drawCentredString(largura / 2, margem, f'Página {pagina}')
            c.showPage()
            pagina += 1
            y = topo
        c.setFont('Courier', fonte)
        c.drawString(margem, y, linha)
        y -= passo

    c.setFont('Courier', 6)
    c.drawCentredString(largura / 2, margem, f'Página {pagina}')
    c.showPage()
    c.save()
    buffer.seek(0)
    return buffer
