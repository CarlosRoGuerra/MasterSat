from __future__ import annotations

from collections import Counter, defaultdict
from calendar import monthrange
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy import String, and_, cast, func, or_, select
from sqlalchemy.orm import Session, aliased

from app.core.timezone import hoje
from app.models.billing import CONSOLIDATED_BILLING_TYPE, RECURRING_BILLING_TYPES, Billing
from app.models.client import Client
from app.models.client_charge_item import ClientChargeItem
from app.models.closure_job import ClosureJob
from app.models.contract import Contract
from app.models.enums import BillingStatus
from app.models.plan import Plan
from app.models.tracker import Tracker
from app.models.uninstall_event import UninstallEvent
from app.models.vehicle import Vehicle
from app.services.billing_closure.charge_items import _pending_charge_items
from app.services.billing_closure.carne import (
    carne_contracts_by_payer, expand_carne_items, scope_carne_obligations, validate_carne_request,
)
from app.services.billing_closure.recurring import (
    _billing_due_in_month,
    _contract_registry_issue,
    _first_cycle_charge_items,
    _ja_teve_mensalidade_antes,
    _locked_contracts,
    _prorata_fields,
    _validate_locked_contract_for_closure,
)
from app.services.billing_closure.shared import _lock_competencia, clientes_da_forma
from app.services.competencia import competencia_do_rotulo
from app.services.billing_closure.uninstall_fees import (
    _due_date_for_uninstall_event,
    _pending_uninstall_events_for_month,
    _uninstall_event_payer_client_id,
    uninstall_fee_for_event,
)
from app.services.financial import (
    InstallmentSplitError,
    _quantize_amount,
    add_months,
    associate_billing_charge_item,
    charge_item_effective_billing_count,
    contract_payer_client_id,
    decimal_to_float,
    existing_recurring_periods,
    generate_item_billings,
    lock_charge_items_for_update,
    mark_billings_substituted,
    normalize_due_date,
    plan_title,
    period_label_for_date,
    refresh_overdue_statuses,
    transfer_charge_items_to_billing,
)

MIN_BILLING_AMOUNT = Decimal('5.00')


def _has_existing_billing(db: Session, contract_id: int, period_label: str) -> bool:
    # RECURRING_BILLING_TYPES inclui 'carne': parcela de carnê já cobre o mês
    # — sem isto o fechamento mensal gerava uma mensalidade recorrente POR
    # CIMA de um mês já pago via carnê (cobrança duplicada). A mesma lista é
    # usada por /billings/parcelar (ver app.services.financial) para a
    # direção oposta — carnê não pode ser gerado por cima de um mês que o
    # fechamento já cobrou.
    if existing_recurring_periods(db, contract_id, [period_label]):
        return True
    return _boleto_sgr_cobre_o_mes(db, contract_id, period_label)


def _boleto_sgr_cobre_o_mes(db: Session, contract_id: int, period_label: str) -> bool:
    """Boleto importado do SGR que vence no mês já cobre o mês do contrato.

    No SGR a etiqueta do boleto é o mês do SERVIÇO, e ele vence no mês
    seguinte (ex.: "11/2026" vencendo em 21/12); no MasterSat a etiqueta é o
    mês do vencimento. Pela etiqueta, dezembro parecia descoberto e o
    fechamento "Todos" oferecia uma mensalidade POR CIMA do boleto do SGR —
    caso dos carnês migrados (contratos 283, 539 e 142 em 12/2026). Vale só
    para boleto do SGR não cancelado; os do próprio MasterSat seguem pela
    etiqueta.
    """
    inicio = competencia_do_rotulo(period_label)
    if inicio is None or not contract_id:
        return False
    return db.scalar(
        select(Billing.id).where(
            Billing.contract_id == contract_id,
            Billing.sgr_payload.is_not(None),
            # None gravado explicitamente vira o JSON "null", que não é NULL.
            cast(Billing.sgr_payload, String) != 'null',
            Billing.is_deleted.is_(False),
            Billing.status != BillingStatus.CANCELED,
            Billing.due_date >= inicio,
            Billing.due_date < add_months(inicio, 1),
        ).limit(1)
    ) is not None


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def simulate_closure(
    db: Session,
    reference_month: date,
    filter_type: str = 'all',
    client_id: int | None = None,
    *,
    commit: bool = True,
    activity_month: date | None = None,
    forma_cobranca: str | None = None,
    carne_installments: int | None = None,
) -> dict:
    validate_carne_request(forma_cobranca, carne_installments)
    # commit=False quando chamada de dentro de execute_closure: o refresh abaixo
    # comitava e, com isso, encerrava a transação que segura o lock da
    # competência — na prática o lock morria aqui, antes de qualquer cobrança
    # ser criada.
    refresh_overdue_statuses(db, commit=commit)
    activity_month = activity_month or reference_month

    # Cliente que responde pela cobrança (interveniente). Sem ele, o próprio
    # cliente do contrato é o responsável — é por ele que o relatório agrupa.
    Interveniente = aliased(Client)
    individual_payer = (
        or_(
            Contract.interveniente_client_id == client_id,
            and_(Contract.interveniente_client_id.is_(None), Contract.client_id == client_id),
        )
        if filter_type == 'client' and client_id else None
    )

    query = db.query(Contract, Client, Plan, Vehicle, Tracker, Interveniente).join(
        Client, Client.id == Contract.client_id
    ).join(
        Plan, Plan.id == Contract.plan_id
    ).outerjoin(
        Vehicle, Vehicle.id == Contract.vehicle_id
    ).outerjoin(
        Tracker, Tracker.id == Contract.tracker_id
    ).outerjoin(
        Interveniente, Interveniente.id == Contract.interveniente_client_id
    ).filter(
        Contract.is_deleted.is_(False),
        Contract.status == 'ativo',
        # Contrato com vigência já encerrada antes do mês de referência não entra
        # no fechamento — senão sairia boleto/NFS-e de um contrato que acabou.
        or_(Contract.end_date.is_(None), Contract.end_date >= activity_month),
    )

    if filter_type == 'pf':
        query = query.filter(Client.type == 'pf')
    elif filter_type == 'pj':
        query = query.filter(Client.type == 'pj')
    elif filter_type == 'client' and client_id:
        query = query.filter(individual_payer)
    if forma_cobranca:
        # Forma de cobrança do responsável financeiro (interveniente ou cliente).
        query = query.filter(func.coalesce(
            Contract.interveniente_client_id, Contract.client_id,
        ).in_(clientes_da_forma(forma_cobranca)))

    items = []
    # Contratos e taxas que ficam fora porque um cadastro foi excluído. Um
    # cadastro removido não pode interromper o fechamento dos demais clientes.
    pendencias_cadastro: list[dict] = []
    for contract, client, plan, vehicle, tracker, interveniente in query.all():
        pendencia = _contract_registry_issue(
            contract, client, plan, vehicle, tracker, interveniente,
        )
        if pendencia:
            pendencias_cadastro.append(pendencia)
            continue
        due_date = _billing_due_in_month(contract, plan, reference_month)
        if due_date is None:
            continue

        interval = max(int(getattr(plan, 'billing_interval_months', 1) or 1), 1)
        period_label = period_label_for_date(due_date, interval)
        already = _has_existing_billing(db, contract.id, period_label)
        plan_price = decimal_to_float(plan.price)

        # Primeiro boleto: plano mensal é sempre no mês SEGUINTE ao da
        # instalação, com o pró-rata dos dias usados no mês da instalação (o
        # mês de uso é cobrado no mês seguinte). Plano com intervalo maior
        # mantém a regra anterior: mês de início, ou o seguinte se o dia de
        # vencimento já passou.
        _billing_day = contract.billing_day or 1
        if interval == 1 or _billing_day < contract.start_date.day:
            _first_billing_month = add_months(contract.start_date.replace(day=1), 1)
        else:
            _first_billing_month = contract.start_date.replace(day=1)

        first_cycle = (
            reference_month.year == _first_billing_month.year
            and reference_month.month == _first_billing_month.month
            and not _ja_teve_mensalidade_antes(db, contract.id, reference_month)
        )
        if first_cycle:
            is_prorata, billing_amount, prorated_days, days_in_month = _prorata_fields(
                plan_price, contract.start_date
            )
            # Charge items with start_date in the contract's start month are embedded
            first_charges = _first_cycle_charge_items(
                db, client.id, contract.id,
                contract.start_date.replace(day=1),
            )
        else:
            is_prorata, billing_amount, prorated_days, days_in_month = False, plan_price, 0, 0
            first_charges = []

        total_first_billing = billing_amount + sum(c['amount'] for c in first_charges)

        items.append({
            'type': 'recorrente',
            'contract_id': contract.id,
            'client_id': client.id,
            'client_name': client.name,
            'payer_client_id': contract_payer_client_id(db, contract),
            'payer_name': (
                interveniente.name if interveniente and not interveniente.is_deleted else client.name
            ),
            'client_type': client.type,
            'vehicle_plate': vehicle.plate if vehicle else None,
            'tracker_imei': tracker.imei if tracker else None,
            'tracker_id': tracker.id if tracker else None,
            'plan_name': plan.name,
            'plan_price': plan_price,
            'billing_amount': billing_amount,
            'is_prorata': is_prorata,
            'prorated_days': prorated_days,
            'days_in_month': days_in_month,
            'first_month_charges': first_charges,
            'total_first_billing': total_first_billing,
            'period_label': period_label,
            'due_date': due_date,
            'already_generated': already,
            'billing_day': contract.billing_day,
            # Campos usados pelo relatório de simulação (formato do SGR):
            # agrupa por interveniente e detalha veículo + rastreadores.
            'interveniente_nome': (interveniente.name if interveniente else client.name),
            'vehicle_id': vehicle.id if vehicle else None,
            'vehicle_type': (vehicle.type if vehicle else None),
            'vehicle_created_at': (
                vehicle.created_at.date() if vehicle and getattr(vehicle, 'created_at', None) else None
            ),
            'contract_start_date': contract.start_date,
            'tracker_install_date': (tracker.install_date if tracker else None),
        })

    # A retirada cancela o contrato imediatamente, mas os dias usados no mês
    # da retirada ainda são cobrados no fechamento do mês seguinte.
    previous_month = add_months(reference_month.replace(day=1), -1)
    final_query = db.query(Contract, Client, Plan, Vehicle, Tracker, Interveniente).join(
        Client, Client.id == Contract.client_id
    ).join(
        Plan, Plan.id == Contract.plan_id
    ).outerjoin(
        Vehicle, Vehicle.id == Contract.vehicle_id
    ).outerjoin(
        Tracker, Tracker.id == Contract.tracker_id
    ).outerjoin(
        Interveniente, Interveniente.id == Contract.interveniente_client_id
    ).filter(
        Contract.is_deleted.is_(False),
        Contract.status == 'cancelado',
        Contract.uninstalled_at >= previous_month,
        Contract.uninstalled_at < reference_month.replace(day=1),
        Plan.billing_interval_months == 1,
    )
    if filter_type == 'pf':
        final_query = final_query.filter(Client.type == 'pf')
    elif filter_type == 'pj':
        final_query = final_query.filter(Client.type == 'pj')
    elif filter_type == 'client' and client_id:
        final_query = final_query.filter(individual_payer)
    if forma_cobranca:
        # Forma de cobrança do responsável financeiro (interveniente ou cliente).
        final_query = final_query.filter(func.coalesce(
            Contract.interveniente_client_id, Contract.client_id,
        ).in_(clientes_da_forma(forma_cobranca)))

    for contract, client, plan, vehicle, tracker, interveniente in final_query.all():
        pendencia = _contract_registry_issue(
            contract, client, plan, vehicle, tracker, interveniente,
            allow_deleted_tracker=True,
        )
        if pendencia:
            pendencias_cadastro.append(pendencia)
            continue
        uninstall_date = contract.uninstalled_at
        if uninstall_date < contract.start_date:
            continue
        month_start = uninstall_date.replace(day=1)
        used_from = max(contract.start_date, month_start)
        days_in_month = monthrange(uninstall_date.year, uninstall_date.month)[1]
        prorated_days = (uninstall_date - used_from).days + 1
        billing_amount = float(
            (Decimal(str(plan.price)) * Decimal(prorated_days) / Decimal(days_in_month)).quantize(
                Decimal('0.01'), rounding=ROUND_HALF_UP,
            )
        )
        due_date = normalize_due_date(reference_month.replace(day=1), 0, contract.billing_day, 1)
        period_label = period_label_for_date(due_date, 1)
        plan_price = decimal_to_float(plan.price)
        items.append({
            'type': 'recorrente',
            'contract_id': contract.id,
            'client_id': client.id,
            'client_name': client.name,
            'payer_client_id': contract_payer_client_id(db, contract),
            'payer_name': (
                interveniente.name if interveniente and not interveniente.is_deleted else client.name
            ),
            'client_type': client.type,
            'vehicle_plate': vehicle.plate if vehicle else None,
            'tracker_imei': tracker.imei if tracker else None,
            'plan_name': plan.name,
            'plan_price': plan_price,
            'billing_amount': billing_amount,
            'is_prorata': True,
            'is_final_prorata': True,
            'uninstall_date': uninstall_date,
            'prorated_days': prorated_days,
            'days_in_month': days_in_month,
            'first_month_charges': [],
            'total_first_billing': billing_amount,
            'period_label': period_label,
            'due_date': due_date,
            'already_generated': _has_existing_billing(db, contract.id, period_label),
            'billing_day': contract.billing_day,
            'interveniente_nome': (interveniente.name if interveniente else client.name),
            'vehicle_id': vehicle.id if vehicle else None,
            'vehicle_type': vehicle.type if vehicle else None,
            'vehicle_created_at': (
                vehicle.created_at.date() if vehicle and getattr(vehicle, 'created_at', None) else None
            ),
            'contract_start_date': contract.start_date,
            'tracker_install_date': (tracker.install_date if tracker else None),
        })

    if carne_installments is not None:
        items = expand_carne_items(db, items, activity_month, carne_installments)

    # Exclui dos serviços avulsos os itens já embutidos em cobranças de primeiro mês
    embedded_ids: set[int] = {
        c['item_id']
        for item in items
        for c in item['first_month_charges']
    }

    # Eventos de desinstalação vencidos até esta competência. Valores pequenos
    # são acumulados por cliente; nunca mais viram perda terminal em ``skipped``.
    uninstall_events = _pending_uninstall_events_for_month(
        db, activity_month, filter_type, client_id, forma_cobranca=forma_cobranca,
    )
    payer_ids_by_event: dict[int, int] = {}
    for event in uninstall_events:
        try:
            payer_ids_by_event[event.id] = _uninstall_event_payer_client_id(db, event)
        except ValueError as exc:
            # Responsável financeiro excluído: só esta taxa fica de fora.
            # A geração processa apenas eventos da prévia, então ela não entra.
            event_client = db.get(Client, event.client_id)
            event_vehicle = db.get(Vehicle, event.vehicle_id) if event.vehicle_id else None
            pendencias_cadastro.append({
                'tipo': 'taxa_desinstalacao',
                'contract_id': event.contract_id,
                'event_id': event.id,
                'client_id': event.client_id,
                'client_name': event_client.name if event_client else None,
                'vehicle_plate': event_vehicle.plate if event_vehicle else None,
                'motivo': str(exc),
            })
    uninstall_events = [event for event in uninstall_events if event.id in payer_ids_by_event]
    uninstall_amounts = {
        event.id: uninstall_fee_for_event(db, event)[0]
        for event in uninstall_events
    }
    totals_by_payer: dict[int, Decimal] = defaultdict(lambda: Decimal('0.00'))
    for event in uninstall_events:
        totals_by_payer[payer_ids_by_event[event.id]] += uninstall_amounts[event.id]

    uninstall_items = []
    for event in uninstall_events:
        client = db.get(Client, event.client_id)
        vehicle = db.get(Vehicle, event.vehicle_id)
        payer_id = payer_ids_by_event[event.id]
        payer = db.get(Client, payer_id)
        fee_amount = uninstall_amounts[event.id]
        aggregation_total = totals_by_payer[payer_id]
        deferred = aggregation_total < MIN_BILLING_AMOUNT
        uninstall_items.append({
            'type': 'taxa_desinstalacao',
            'event_id': event.id,
            'client_id': event.client_id,
            'client_name': client.name if client else f'Cliente #{event.client_id}',
            'payer_client_id': payer_id,
            'payer_name': payer.name if payer else f'Responsável financeiro #{payer_id}',
            'client_type': client.type if client else 'pf',
            'vehicle_plate': vehicle.plate if vehicle else None,
            'uninstall_date': event.uninstall_date,
            'fee_amount': float(fee_amount),
            'deferred': deferred,
            # Compatibilidade temporária para clientes antigos da API. Agora
            # significa "não faturado nesta rodada", sem mudar o evento para
            # um estado terminal.
            'skipped': deferred,
            'skip_reason': (
                f'Acumulado do cliente em R$ {float(aggregation_total):.2f}; '
                f'aguardando mínimo de R$ {float(MIN_BILLING_AMOUNT):.2f}'
                if deferred else None
            ),
            'aggregation_total': float(aggregation_total),
        })

    # Serviços / cobranças avulsas pendentes (exclui os embutidos)
    charge_items = _pending_charge_items(
        db, activity_month, exclude_ids=embedded_ids,
        filter_type=filter_type, client_id=client_id,
        billing_month=reference_month, forma_cobranca=forma_cobranca,
    )
    carne_renewal_blocks = (scope_carne_obligations(items, uninstall_items, charge_items)
                            if carne_installments is not None else [])

    to_generate = [i for i in items if not i['already_generated']]
    already_done = [i for i in items if i['already_generated']]
    # total_amount inclui os serviços embutidos na primeira cobrança
    total_amount = sum(i['total_first_billing'] for i in to_generate)
    total_uninstall = sum(i['fee_amount'] for i in uninstall_items if not i['deferred'])
    total_services = sum(i['amount_to_generate'] for i in charge_items if not i.get('carne_renewal_blocked'))
    payer_ids = {
        entry['payer_client_id']
        for entry in (*items, *uninstall_items, *charge_items)
    }
    payer_formats = {
        payer.id: ('unico' if carne_installments is not None or payer.forma_cobranca == 'pix_automatico'
                   else payer.boleto_format or 'unico')
        for payer in db.scalars(select(Client).where(Client.id.in_(payer_ids))).all()
    } if payer_ids else {}

    return {
        'reference_month': reference_month.strftime('%m/%Y'),
        'total_contracts': len({item['contract_id'] for item in items}),
        'carne_installments': carne_installments,
        'carne_renewal_blocks': carne_renewal_blocks,
        'to_generate': len(to_generate),
        'already_generated': len(already_done),
        'total_amount': round(total_amount, 2),
        'items': items,
        'uninstall_events': uninstall_items,
        'total_uninstall_fees': round(total_uninstall, 2),
        'charge_items': charge_items,
        'total_services': round(total_services, 2),
        'grand_total': round(total_amount + total_uninstall + total_services, 2),
        'payer_boleto_formats': payer_formats,
        'pendencias_cadastro': pendencias_cadastro,
    }


def _vencimento_do_boleto_unico(components: list[Billing]) -> date:
    """Vencimento do título único: o dia das mensalidades do pagador.

    Antes era o MAIOR vencimento do grupo: uma taxa de instalação lançada com
    data mais tarde (ex.: 28) empurrava o boleto inteiro do cliente que vence
    dia 10 — 15 dos 71 boletos únicos de 09/2026. Mensalidades em dias
    diferentes: vale o dia mais frequente (empate: o mais cedo). Pró-rata só
    conta sem mensalidade cheia no grupo — a pró-rata final de um contrato
    encerrado não decide o dia de quem continua. Sem mensalidade nenhuma (só
    taxas/serviços): o maior, como antes.
    """
    mensais = [
        b.due_date for b in components
        if b.billing_type in RECURRING_BILLING_TYPES and b.billing_type != 'prorata'
    ] or [b.due_date for b in components if b.billing_type == 'prorata']
    if not mensais:
        return max(b.due_date for b in components)
    contagem = Counter(mensais)
    return min(contagem, key=lambda venc: (-contagem[venc], venc))


def execute_closure(
    db: Session,
    reference_month: date,
    filter_type: str = 'all',
    client_id: int | None = None,
    contract_ids: list[int] | None = None,
    uninstall_event_ids: list[int] | None = None,
    charge_item_ids: list[int] | None = None,
    *,
    activity_month: date | None = None,
    forma_cobranca: str | None = None,
    carne_installments: int | None = None,
) -> dict:
    # Trava a competência ANTES de simular: simulação + geração ficam atômicas em
    # relação a outro fechamento do mesmo mês, fechando a corrida de duplicação.
    # O lock é de TRANSAÇÃO (pg_advisory_xact_lock), então nada daqui até o
    # commit final pode comitar — daí o commit=False propagado abaixo.
    _lock_competencia(db, reference_month)
    activity_month = activity_month or reference_month
    simulation = simulate_closure(
        db, reference_month, filter_type, client_id,
        commit=False, activity_month=activity_month, forma_cobranca=forma_cobranca,
        carne_installments=carne_installments,
    )
    # Ao receber qualquer lista de seleção, opera em modo snapshot/fail-closed:
    # categorias omitidas significam seleção vazia, não "processar tudo". Sem
    # lista alguma preservamos o comando administrativo de fechamento integral.
    exact_selection = any(
        ids is not None
        for ids in (contract_ids, uninstall_event_ids, charge_item_ids)
    )
    to_generate = [i for i in simulation['items'] if not i['already_generated']]
    if exact_selection:
        selected_contracts = set(contract_ids or [])
        to_generate = [
            item for item in to_generate
            if item['contract_id'] in selected_contracts
        ]
    if carne_installments is not None:
        expected_by_payer: dict[int, set[int]] = defaultdict(set)
        selected_by_payer: dict[int, set[int]] = defaultdict(set)
        for item in simulation['items']:
            if item.get('installment_number') and not item['already_generated']:
                expected_by_payer[item['payer_client_id']].add(item['contract_id'])
        for item in to_generate:
            if item.get('installment_number'):
                selected_by_payer[item['payer_client_id']].add(item['contract_id'])
        if any(ids != expected_by_payer[payer_id] for payer_id, ids in selected_by_payer.items()):
            raise ValueError('Selecione todos os contratos do responsável financeiro para renovar o carnê completo.')

    deferred_item_ids = {
        item['event_id'] for item in simulation['uninstall_events']
        if item['deferred'] and not item.get('carne_renewal_blocked')
    }
    selected_uninstall_items = [
        item for item in simulation['uninstall_events'] if not item['deferred']
    ]
    if exact_selection:
        selected = set(uninstall_event_ids or [])
        selected_uninstall_items = [
            item for item in selected_uninstall_items if item['event_id'] in selected
        ]

    selected_charge_items = [i for i in simulation['charge_items'] if not i.get('carne_renewal_blocked')]
    if exact_selection:
        selected = set(charge_item_ids or [])
        selected_charge_items = [
            item for item in selected_charge_items if item['item_id'] in selected
        ]
    if carne_installments is not None:
        # Uma seleção sem os contratos da renovação não transforma apenas as
        # taxas/serviços desse responsável em um carnê avulso de uma parcela.
        selected_uninstall_items = [i for i in selected_uninstall_items
                                    if i['payer_client_id'] in selected_by_payer]
        selected_charge_items = [i for i in selected_charge_items
                                 if i['payer_client_id'] in selected_by_payer]

    recurring_contract_ids = {item['contract_id'] for item in to_generate}
    final_items_by_contract = {
        item['contract_id']: item for item in to_generate if item.get('is_final_prorata')
    }
    selected_charge_ids = {item['item_id'] for item in selected_charge_items}
    charge_contract_ids = set(db.scalars(
        select(ClientChargeItem.contract_id).where(
            ClientChargeItem.id.in_(selected_charge_ids),
            ClientChargeItem.contract_id.is_not(None),
        )
    ).all()) if selected_charge_ids else set()
    relevant_contract_ids = recurring_contract_ids | charge_contract_ids
    locked_contracts = _locked_contracts(db, relevant_contract_ids)

    for contract_id in sorted(relevant_contract_ids):
        locked_contract = locked_contracts.get(contract_id)
        if not locked_contract or locked_contract.is_deleted:
            raise ValueError(
                f'Contrato #{contract_id} foi removido durante o fechamento. '
                'Refaça a simulação.'
            )
        final_item = final_items_by_contract.get(contract_id)
        if final_item and (
            locked_contract.status != 'cancelado'
            or locked_contract.uninstalled_at != final_item['uninstall_date']
            or _has_existing_billing(db, contract_id, final_item['period_label'])
        ):
            raise ValueError(
                f'Contrato #{contract_id} mudou durante o fechamento. Refaça a simulação.'
            )
        if contract_id in recurring_contract_ids and not final_item and locked_contract.status != 'ativo':
            raise ValueError(
                f'Contrato #{contract_id} deixou de estar ativo durante o fechamento. '
                'Refaça a simulação.'
            )
        if contract_id in recurring_contract_ids:
            _validate_locked_contract_for_closure(
                db, locked_contract, allow_deleted_tracker=final_item is not None,
            )

    for item in to_generate:
        if not item.get('installment_number'):
            continue
        contract = locked_contracts[item['contract_id']]
        service_month = add_months(activity_month, item['installment_number'] - 1)
        if ((contract.end_date and contract.end_date < service_month)
                or _has_existing_billing(db, contract.id, item['period_label'])):
            raise ValueError(f'Contrato #{contract.id} mudou durante a preparação do carnê. Refaça a simulação.')
        if contract_payer_client_id(db, contract) != item['payer_client_id']:
            raise ValueError(f'Responsável do contrato #{contract.id} mudou. Refaça a simulação.')
        if item['installment_number'] == 1:
            plan = db.get(Plan, contract.plan_id, populate_existing=True)
            if (contract.plan_id != item['carne_plan_id']
                    or contract.end_date != item['carne_contract_end_date']
                    or contract.start_date != item['contract_start_date']
                    or contract.billing_day != item['billing_day']
                    or not plan or int(plan.billing_interval_months or 1) != 1
                    or decimal_to_float(plan.price) != item['plan_price']):
                raise ValueError(f'Contrato #{contract.id} mudou durante a preparação do carnê. Refaça a simulação.')
    if carne_installments is not None:
        current_scope = carne_contracts_by_payer(db, set(selected_by_payer), activity_month, reference_month)
        for payer_id, selected_ids in selected_by_payer.items():
            payer = db.get(Client, payer_id, populate_existing=True)
            if current_scope[payer_id] != selected_ids or not payer or payer.forma_cobranca != 'carne_sicredi':
                raise ValueError('Os contratos ou a forma de cobrança do responsável mudaram. Refaça a simulação.')

    # Serviços que a simulação decidiu embutir na 1ª mensalidade: outro
    # fechamento (de outro mês) pode tê-los faturado depois da simulação e
    # antes da trava do contrato. Trava na ordem contrato → serviço (a mesma
    # de generate_item_billings) e revalida; se mudou, falha fechado (FIN-12).
    embedded_ids = sorted({
        charge['item_id']
        for item in to_generate
        for charge in item.get('first_month_charges', [])
    })
    for charge_obj in lock_charge_items_for_update(db, embedded_ids):
        if (
            charge_obj.is_deleted
            or not charge_obj.active
            or charge_item_effective_billing_count(db, charge_obj.id) > 0
        ):
            raise ValueError(
                f'Serviço #{charge_obj.id} foi faturado ou alterado por outra operação '
                'durante o fechamento. Refaça a simulação.'
            )

    # Somente depois dos locks e da revalidação começam as mutações. Assim,
    # um contrato removido durante a simulação falha antes de criar cobranças.
    # A mesma taxa pode aparecer em meses diferentes e ser excluída pela prévia.
    # Trava e atualiza o estado antes de qualquer escrita, compartilhando a
    # exclusão mútua com a ação de excluir a taxa e os outros fechamentos.
    reviewed_event_ids = deferred_item_ids | {item['event_id'] for item in selected_uninstall_items}
    locked_events = {event.id: event for event in db.scalars(
        select(UninstallEvent).where(UninstallEvent.id.in_(reviewed_event_ids))
        .order_by(UninstallEvent.id).with_for_update().execution_options(populate_existing=True)
    ).all()} if reviewed_event_ids else {}
    for event_id in sorted(reviewed_event_ids):
        event = locked_events.get(event_id)
        if event is None or event.status not in ('pending', 'skipped') or event.billing_id is not None:
            raise ValueError(
                f'Taxa de desinstalação #{event_id} foi excluída ou faturada durante o fechamento. Refaça a simulação.'
            )
    for event_id in deferred_item_ids:
        deferred_event = locked_events.get(event_id)
        if deferred_event and deferred_event.status == 'skipped':
            deferred_event.status = 'pending'
            deferred_event.processed_at = None

    created_ids = []
    for item in to_generate:
        contract = locked_contracts[item['contract_id']]
        plan = db.get(Plan, contract.plan_id)
        if not plan or plan.is_deleted:  # defesa adicional após a revalidação
            raise ValueError(
                f'Contrato #{contract.id} referencia plano removido #{contract.plan_id}.'
            )

        billing_amount = _quantize_amount(item['billing_amount'])
        first_charges = item.get('first_month_charges', [])

        if first_charges:
            # Cobrança combinada: mensalidade + serviços do primeiro mês
            service_total = sum(Decimal(str(c['amount'])) for c in first_charges)
            combined_amount = billing_amount + service_total

            service_parts = ' | '.join(
                f'{c["title"]}: R$ {c["amount"]:.2f}' for c in first_charges
            )
            if item['is_prorata']:
                plan_label = f'{plan_title(plan)} pró-rata {item["prorated_days"]} dias'
            else:
                plan_label = plan_title(plan)

            title = f'1ª cobrança — {plan_label}'
            notes = (
                f'Mensalidade ({plan.name}): R$ {float(billing_amount):.2f} | '
                + service_parts
                + f' | Total: R$ {float(combined_amount):.2f}'
            )
            billing_type = 'primeira_mensalidade'

            if item.get('installment_number'):
                title += f' • parcela {item["installment_number"]}/{item["installment_total"]}'
                billing_type = 'carne'
            billing = Billing(
                contract_id=contract.id,
                client_id=contract.client_id,
                payer_client_id=contract_payer_client_id(db, contract),
                vehicle_id=getattr(contract, 'vehicle_id', None),
                tracker_id=getattr(contract, 'tracker_id', None),
                amount=combined_amount,
                due_date=item['due_date'],
                status=BillingStatus.PENDING if item['due_date'] >= hoje() else BillingStatus.OVERDUE,
                period_label=item['period_label'],
                payment_method=contract.payment_method,
                notes=notes,
                title=title,
                billing_type=billing_type,
                installment_number=item.get('installment_number'),
                installment_total=item.get('installment_total'),
            )
            db.add(billing)
            db.flush()
            created_ids.append(billing.id)

            # Registra cada serviço no título combinado. A emissão apenas o marca
            # como faturado; a conclusão é derivada da baixa do pagamento.
            for charge in first_charges:
                charge_obj = db.get(ClientChargeItem, charge['item_id'])
                if charge_obj:
                    associate_billing_charge_item(db, billing, charge_obj, charge['amount'])
                    charge_obj.active = False
                    charge_obj.completed_at = None
                    charge_obj.status = 'faturado'

        else:
            # Cobrança normal (mensalidade ou pró-rata sem serviços embutidos)
            if item['is_prorata']:
                title = f'{plan_title(plan)} — pró-rata {item["prorated_days"]} dias'
                notes = (
                    f'Pró-rata: {item["prorated_days"]} de {item["days_in_month"]} dias'
                    f' — {item["period_label"]}'
                )
                if item.get('is_final_prorata'):
                    title = f'{plan_title(plan)} — pró-rata final {item["prorated_days"]} dias'
                    notes += f' | Desinstalado em {item["uninstall_date"].strftime("%d/%m/%Y")}'
                billing_type = 'prorata'
            else:
                title = plan_title(plan)
                notes = f'Fechamento — {item["period_label"]}'
                billing_type = 'recorrente'

            if item.get('installment_number'):
                title += f' • parcela {item["installment_number"]}/{item["installment_total"]}'
                billing_type = 'carne'
            billing = Billing(
                contract_id=contract.id,
                client_id=contract.client_id,
                payer_client_id=contract_payer_client_id(db, contract),
                vehicle_id=getattr(contract, 'vehicle_id', None),
                tracker_id=getattr(contract, 'tracker_id', None),
                amount=billing_amount,
                due_date=item['due_date'],
                status=BillingStatus.PENDING if item['due_date'] >= hoje() else BillingStatus.OVERDUE,
                period_label=item['period_label'],
                payment_method=contract.payment_method,
                notes=notes,
                title=title,
                billing_type=billing_type,
                installment_number=item.get('installment_number'),
                installment_total=item.get('installment_total'),
            )
            db.add(billing)
            db.flush()
            created_ids.append(billing.id)

    # Processa SOMENTE os eventos que pertenciam à simulação e foram enviados
    # pelo cliente da API. Isso fecha o TOCTOU em que uma taxa criada depois da
    # prévia entrava silenciosamente no fechamento.
    uninstall_billing_ids: list[int] = []
    deferred_events = len(deferred_item_ids)
    processed_events = 0
    allowed_event_ids = {item['event_id'] for item in selected_uninstall_items}
    uninstall_events = [
        event for event in _pending_uninstall_events_for_month(
            db, activity_month, filter_type, client_id, forma_cobranca=forma_cobranca,
        )
        if event.id in allowed_event_ids
    ]
    now_utc = datetime.now(timezone.utc)

    events_by_payer: dict[int, list[UninstallEvent]] = defaultdict(list)
    for event in uninstall_events:
        events_by_payer[_uninstall_event_payer_client_id(db, event)].append(event)

    for event_payer_id, events in events_by_payer.items():
        event_amounts = {
            event.id: uninstall_fee_for_event(db, event)[0]
            for event in events
        }
        total_fee = sum(event_amounts.values(), Decimal('0.00'))
        if total_fee < MIN_BILLING_AMOUNT:
            # Recupera inclusive os antigos ``skipped``. O grupo permanece
            # pendente e poderá ser somado a eventos de competências futuras.
            for event in events:
                event.status = 'pending'
                event.processed_at = None
            deferred_events += len(events)
            continue

        due_date = max(
            _due_date_for_uninstall_event(
                event, db, reference_month if activity_month != reference_month else None,
            )
            for event in events
        )
        # Só associa a cobrança agregada a um contrato quando TODOS os eventos
        # pertencem explicitamente ao mesmo contrato. Misturar evento sem
        # contrato com evento contratado e escolher o único ID conhecido
        # produziria uma associação contábil enganosa.
        contract_ids_in_group = {event.contract_id for event in events}
        owner_ids_in_group = {event.client_id for event in events}
        single_event = events[0] if len(events) == 1 else None
        if single_event is not None:
            _, fee_title = uninstall_fee_for_event(db, single_event)
        else:
            fee_title = f'Taxas de desinstalação agrupadas ({len(events)} eventos)'

        detail_parts = []
        for event in events:
            vehicle = db.get(Vehicle, event.vehicle_id)
            detail_parts.append(
                f'#{event.id} {vehicle.plate if vehicle else "veículo removido"} '
                f'{event.uninstall_date.strftime("%d/%m/%Y")}: '
                f'R$ {float(event_amounts[event.id]):.2f}'
            )
        fee_billing = Billing(
            contract_id=(
                next(iter(contract_ids_in_group))
                if len(contract_ids_in_group) == 1 and None not in contract_ids_in_group
                else None
            ),
            client_id=(
                next(iter(owner_ids_in_group))
                if len(owner_ids_in_group) == 1 else event_payer_id
            ),
            payer_client_id=event_payer_id,
            vehicle_id=(single_event.vehicle_id if single_event else None),
            tracker_id=(single_event.tracker_id if single_event else None),
            title=fee_title,
            billing_type='taxa_desinstalacao',
            amount=total_fee,
            due_date=due_date,
            status=BillingStatus.PENDING if due_date >= hoje() else BillingStatus.OVERDUE,
            period_label=due_date.strftime('%m/%Y'),
            notes='Taxas processadas no fechamento: ' + ' | '.join(detail_parts),
        )
        db.add(fee_billing)
        db.flush()
        for event in events:
            event.status = 'processed'
            event.billing_id = fee_billing.id
            event.processed_at = now_utc
            processed_events += 1
        uninstall_billing_ids.append(fee_billing.id)

    # Gera billings para serviços/cobranças avulsas pendentes (os não embutidos)
    services_generated = 0
    service_billing_ids: list[int] = []
    # Serviços que outro fechamento (de qualquer mês) faturou enquanto este
    # esperava a trava do item — ver generate_item_billings (FIN-12).
    services_already_billed: list[int] = []
    for charge_item_dict in selected_charge_items:
        item_obj = db.get(ClientChargeItem, charge_item_dict['item_id'])
        if item_obj:
            try:
                parcelado = int(item_obj.installment_count or 1) > 1
                if item_obj.date_basis == 'due_date':
                    new_billings = generate_item_billings(db, item_obj, commit=False, only_next=parcelado)
                elif activity_month != reference_month or parcelado:
                    charge_contract = db.get(Contract, item_obj.contract_id) if item_obj.contract_id else None
                    charge_client = db.get(Client, item_obj.client_id)
                    billing_day = (
                        (charge_contract.billing_day if charge_contract else None)
                        or (charge_client.billing_day if charge_client else None)
                        or min(item_obj.start_date.day, 28)
                    )
                    first_due_date = normalize_due_date(reference_month, 0, billing_day, 1)
                    # Serviço parcelado: só a parcela do mês, as outras saem
                    # nos fechamentos seguintes (uma por mês).
                    new_billings = generate_item_billings(
                        db, item_obj, commit=False, first_due_date=first_due_date,
                        only_next=parcelado,
                    )
                else:
                    new_billings = generate_item_billings(db, item_obj, commit=False)
            except InstallmentSplitError as exc:
                raise ValueError(f'Lançamento #{item_obj.id}: {exc}') from exc
            if not new_billings:
                services_already_billed.append(item_obj.id)
            for b in new_billings:
                service_billing_ids.append(b.id)
            services_generated += len(new_billings)

    # O fechamento cria componentes separados para conservar contrato, placa,
    # competência, parcela e taxa. O pagador recebe apenas um título efetivo:
    # as componentes ficam canceladas e apontam para o substituto. Somente a
    # opção explícita "individual" impede essa consolidação no fechamento
    # mensal. No carnê, cada responsável recebe uma parcela por mês.
    monthly_source_ids = set(created_ids)
    source_monthly_amount = sum(Decimal(str(db.get(Billing, bid).amount)) for bid in created_ids)
    source_uninstall_amount = sum(Decimal(str(db.get(Billing, bid).amount)) for bid in uninstall_billing_ids)
    source_service_amount = sum(Decimal(str(db.get(Billing, bid).amount)) for bid in service_billing_ids)
    payment_billing_ids = created_ids + uninstall_billing_ids + service_billing_ids
    consolidated_ids: list[int] = []
    by_payer: dict[tuple[int, date], list[Billing]] = defaultdict(list)
    for billing_id in payment_billing_ids:
        billing = db.get(Billing, billing_id)
        # Each month of a booklet remains a separate payable title. Extra fees
        # and services are included only in the first month of this closing.
        due_month = (billing.due_date.replace(day=1)
                     if carne_installments is not None and billing.billing_type == 'carne'
                     else reference_month.replace(day=1))
        by_payer[(billing.payer_client_id or billing.client_id, due_month)].append(billing)

    for (payer_id, due_month), components in by_payer.items():
        if len(components) < 2:
            continue
        payer = db.get(Client, payer_id)
        if not payer or (carne_installments is None and payer.boleto_format == 'individual'
                         and payer.forma_cobranca != 'pix_automatico'):
            continue

        total = sum((Decimal(str(b.amount)) for b in components), Decimal('0.00'))
        due_date = _vencimento_do_boleto_unico(components)
        owners = {b.client_id for b in components}
        # Competência do título único é a do serviço; o vencimento continua
        # no mês seguinte. As componentes conservam a competência técnica que
        # protege cada contrato contra cobrança duplicada.
        offset = ((due_month.year - reference_month.year) * 12
                  + due_month.month - reference_month.month) if carne_installments else 0
        period = add_months(activity_month, offset).strftime('%m/%Y')
        details = []
        for component in components:
            vehicle = db.get(Vehicle, component.vehicle_id) if component.vehicle_id else None
            plate = vehicle.plate if vehicle and not vehicle.is_deleted else None
            details.append(
                f'{plate + " - " if plate else ""}{component.title or component.billing_type}: '
                f'R$ {Decimal(str(component.amount)):.2f}'
            )
        unico = Billing(
            client_id=next(iter(owners)) if len(owners) == 1 else payer_id,
            payer_client_id=payer_id,
            billing_type=CONSOLIDATED_BILLING_TYPE,
            title=f'Fechamento {period} - ' + ('Pix Automático' if payer.forma_cobranca == 'pix_automatico' else 'boleto único'),
            installment_number=offset + 1 if carne_installments else None,
            installment_total=carne_installments,
            amount=total,
            due_date=due_date,
            status=BillingStatus.PENDING if due_date >= hoje() else BillingStatus.OVERDUE,
            period_label=period,
            payment_method=components[0].payment_method,
            notes=f'Período de serviço: {period} | Itens do boleto único ({period}): ' + ' | '.join(details),
        )
        db.add(unico)
        db.flush()
        transfer_charge_items_to_billing(db, components, unico)
        mark_billings_substituted(components, unico, f'Consolidada no boleto único #{unico.id}.')
        for component in components:
            payment_billing_ids.remove(component.id)
            if component.id in monthly_source_ids:
                created_ids.remove(component.id)
                monthly_source_ids.remove(component.id)
        payment_billing_ids.append(unico.id)
        if any(component.billing_type in RECURRING_BILLING_TYPES for component in components):
            created_ids.append(unico.id)
        consolidated_ids.append(unico.id)

    lote = ClosureJob(
        reference_month=activity_month.strftime('%Y-%m'),
        filter_type=filter_type,
        client_id=client_id,
        status='completed',
        result={'payment_billing_ids': payment_billing_ids, 'carne_installments': carne_installments},
        started_at=now_utc,
        completed_at=datetime.now(timezone.utc),
    )
    db.add(lote)
    db.flush()

    # Apenas reserva a fila local. O worker respeita autorização e janela de
    # 2 a 10 dias; fechar o mês nunca envia débitos diretamente ao banco.
    from app.services.sicredi_pix import enfileirar_fechamento
    enfileirar_fechamento(db, payment_billing_ids)

    # Único commit do fechamento: até aqui nada foi confirmado, então uma falha
    # em qualquer etapa acima desfaz o fechamento inteiro em vez de deixar
    # metade das cobranças gravadas.
    db.commit()
    refresh_overdue_statuses(db)

    # Totais por categoria vêm das componentes, antes da consolidação. O título
    # único contém a soma delas e não deve inflar o total do fechamento.
    total_mensalidades = round(float(source_monthly_amount), 2)
    total_uninstall_amount = round(float(source_uninstall_amount), 2)
    total_services_amount = round(float(source_service_amount), 2)

    return {
        'closure_batch_id': lote.id,
        'carne_installments': carne_installments,
        'carne_renewal_blocks': simulation['carne_renewal_blocks'],
        'reference_month': simulation['reference_month'],
        'generated': len(created_ids),
        'billing_ids': created_ids,
        'payment_billing_ids': payment_billing_ids,
        'payment_titles_generated': len(payment_billing_ids),
        'consolidated_unico': len(consolidated_ids),
        'total_amount': total_mensalidades,
        'uninstall_fees_generated': len(uninstall_billing_ids),
        'uninstall_events_processed': processed_events,
        'uninstall_fees_deferred': deferred_events,
        # Compatibilidade com consumidores antigos: eventos não são mais
        # descartados, portanto o total de ignorados é sempre zero.
        'uninstall_fees_skipped': 0,
        'uninstall_billing_ids': uninstall_billing_ids,
        'services_generated': services_generated,
        'service_billing_ids': service_billing_ids,
        'services_already_billed': services_already_billed,
        'total_services_amount': total_services_amount,
        'grand_total': round(total_mensalidades + total_uninstall_amount + total_services_amount, 2),
        'pendencias_cadastro': simulation['pendencias_cadastro'],
    }


# ---------------------------------------------------------------------------
# Relatório de simulação de fechamento — em billing_closure_report.py (BE-03):
# não toca em banco, só transforma o dict de simulate_closure em texto/XLSX/PDF.
# Reexportado aqui porque api/v1/endpoints/billing_closure.py e os testes de
# serviço importam esses nomes de app.services.billing_closure.
# ---------------------------------------------------------------------------
from app.services.billing_closure_report import (  # noqa: F401,E402
    generate_closure_pdf,
    generate_closure_xlsx,
    montar_linhas_simulacao,
)
