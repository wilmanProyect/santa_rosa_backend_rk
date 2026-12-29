import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  addDays,
  daysBetween,
} from '@modules/animals/domain/models/animal-event-date';
import {
  BIRTH_ALERT_DAYS,
  CONTROL_LABEL,
  INSTALLMENT_ALERT_DAYS,
  CONTROL_NOTIFICATION,
  ControlType,
  NotificationTarget,
  NotificationType,
} from '../domain/notification.enums';
import {
  birthAlertStage,
  birthAlertTitle,
  generalVaccinationStage,
  generalVaccinationTitle,
  nextGeneralVaccination,
} from '../domain/notification-rules';
import {
  CONTROLS_REPOSITORY,
  ControlCounts,
  DueInstallmentRow,
  NewbornProtocolCounts,
  NOTIFICATIONS_REPOSITORY,
  UpcomingBirthRow,
} from '../domain/notifications.repository.interface';
import type {
  IControlsRepository,
  INotificationsRepository,
} from '../domain/notifications.repository.interface';
import {
  QUARANTINE_DAYS,
  quarantineEndsOn,
} from '@modules/herd-management/domain/movement-rules';
import { NotificationDispatcher } from './notification-dispatcher.service';
import { formatDate } from './farm-clock';

/** Las leídas se borran a los 90 días; todas, a los 180. */
const PURGE_READ_DAYS = 90;
const PURGE_ANY_DAYS = 180;
/**
 * Se avisa de las cuarentenas cumplidas en los últimos días (no solo hoy), por
 * si la revisión no corrió algún día. Cada grupo se avisa una sola vez.
 */
const QUARANTINE_LOOKBACK_DAYS = 7;
/** Animales que se nombran en el aviso; el resto se resume. */
const QUARANTINE_LISTED = 10;
/** Día del recordatorio semanal de lo atrasado (1 = lunes). */
const WEEKLY_DIGEST_WEEKDAY = 1;

export interface DailyRunResult {
  date: string;
  births: number;
  /** Próxima vacunación general y si hoy se avisó (null: sin programar). */
  generalVaccination: {
    date: string;
    daysLeft: number;
    notified: boolean;
  } | null;
  controls: Record<ControlType, ControlCounts & { notified: boolean }>;
  /** Grupos de animales que cumplieron la cuarentena (avisados o ya avisados). */
  quarantines: number;
  /** Cuotas que recibieron recargo por mora hoy. */
  lateFees: number;
  /** Cuotas pendientes avisadas o ya avisadas (por vencer, hoy o vencidas). */
  installments: number;
  /** Protocolo de recién nacidos: pasos de hoy y atrasados (cría × paso). */
  newbornProtocol: NewbornProtocolCounts & { notified: boolean };
  created: number;
  purged: number;
}

const describe = (earTag: string | null, name: string | null) =>
  [earTag, name].filter(Boolean).join(' — ') || 'sin identificar';

/**
 * Revisión diaria (la lanza NotificationScheduler a la hora configurada).
 * Es idempotente: correrla dos veces el mismo día no repite avisos.
 */
@Injectable()
export class DailyAlertsService {
  private readonly logger = new Logger(DailyAlertsService.name);

  constructor(
    @Inject(NOTIFICATIONS_REPOSITORY)
    private readonly repository: INotificationsRepository,
    @Inject(CONTROLS_REPOSITORY)
    private readonly controls: IControlsRepository,
    private readonly dispatcher: NotificationDispatcher,
  ) {}

  async run(today: string, weekday: number): Promise<DailyRunResult> {
    const settings = await this.repository.getSettings();
    let created = 0;

    // 1. Partos: un aviso por monta en cada etapa (10, 5, 2, 1 y 0 días).
    const births = await this.controls.upcomingBirths(
      today,
      addDays(today, Math.max(...BIRTH_ALERT_DAYS)),
    );
    const birthItems = births.flatMap((b) => {
      const daysLeft = daysBetween(today, b.expectedBirthDate);
      const stage = birthAlertStage(daysLeft);
      if (stage === null) return [];
      return [
        {
          title: birthAlertTitle(daysLeft),
          body: birthBody(b),
          targetType: NotificationTarget.BREEDING_SERVICE,
          targetId: b.serviceId,
          targetFilter: null,
          // Incluye la fecha probable: si se corrige la monta, se vuelve a avisar.
          dedupKey: `birth:${b.serviceId}:${b.expectedBirthDate}:${stage}`,
        },
      ];
    });
    created += (
      await this.dispatcher.publish(NotificationType.BIRTH_UPCOMING, birthItems)
    ).length;

    // 2. Vacunación general: un aviso en cada etapa (30, 7, 1 y 0 días).
    let generalVaccination: DailyRunResult['generalVaccination'] = null;
    const vaccinationDate = nextGeneralVaccination(
      settings.generalVaccinationDate,
      settings.generalVaccinationIntervalMonths,
      today,
    );
    if (vaccinationDate) {
      const daysLeft = daysBetween(today, vaccinationDate);
      const stage = generalVaccinationStage(daysLeft);
      let notified = false;
      if (stage !== null) {
        const herd = await this.controls.countHerd();
        const inserted = await this.dispatcher.publish(
          NotificationType.GENERAL_VACCINATION,
          [
            {
              title: generalVaccinationTitle(daysLeft),
              body: `Fecha programada: ${formatDate(vaccinationDate)} · Animales en la cabaña: ${herd} · Registre cada vacuna en el registro sanitario (tipo Vacunación).`,
              targetType: null,
              targetId: null,
              targetFilter: null,
              // Incluye la fecha: si se reprograma, se vuelve a avisar.
              dedupKey: `general-vaccination:${vaccinationDate}:${stage}`,
            },
          ],
        );
        created += inserted.length;
        notified = inserted.length > 0;
      }
      generalVaccination = { date: vaccinationDate, daysLeft, notified };
    }

    // 3. Controles: un resumen por tipo cuando hay novedades ese día (algo
    //    entra en "próximos", vence hoy o se atrasó), y los lunes si hay
    //    atrasados aunque no haya novedades.
    const controls = {} as DailyRunResult['controls'];
    for (const type of Object.values(ControlType)) {
      const counts = await this.controls.counts(type, settings, today);
      const news =
        counts.enteringUpcoming > 0 ||
        counts.today > 0 ||
        counts.newlyOverdue > 0;
      const weekly = weekday === WEEKLY_DIGEST_WEEKDAY && counts.overdue > 0;
      let notified = false;
      if (news || weekly) {
        const inserted = await this.dispatcher.publish(
          CONTROL_NOTIFICATION[type],
          [
            {
              title: controlTitle(type, counts),
              body: controlBody(counts, settings.upcomingDays),
              targetType: NotificationTarget.CONTROLS,
              targetId: null,
              targetFilter: type,
              dedupKey: `${type.toLowerCase()}:${today}`,
            },
          ],
        );
        created += inserted.length;
        notified = inserted.length > 0;
      }
      controls[type] = { ...counts, notified };
    }

    // 4. Cuarentenas cumplidas: un aviso por grupo (lugar y fecha de ingreso).
    const enteredTo = addDays(today, -QUARANTINE_DAYS);
    const cohorts = await this.controls.quarantineCohorts(
      addDays(enteredTo, -QUARANTINE_LOOKBACK_DAYS),
      enteredTo,
    );
    created += (
      await this.dispatcher.publish(
        NotificationType.QUARANTINE_DONE,
        cohorts.map((c) => ({
          title: `Cuarentena cumplida: ${c.animals.length} ${c.animals.length === 1 ? 'animal' : 'animales'} en ${c.placeName}`,
          body: quarantineBody(c.animals, c.enteredOn),
          targetType:
            c.placeType === 'LOCATION'
              ? NotificationTarget.LOCATION
              : NotificationTarget.ANIMAL_GROUP,
          targetId: c.placeId,
          targetFilter: null,
          dedupKey: `quarantine:${c.placeId}:${c.enteredOn}`,
        })),
      )
    ).length;

    // 5. Plan de pagos: recargo por mora y aviso de cada cuota a 3 días, el
    //    día del vencimiento y una vez vencida.
    const lateFees = await this.controls.applyLateFees(today);
    const dueRows = await this.controls.installmentsDue(
      today,
      addDays(today, INSTALLMENT_ALERT_DAYS),
    );
    const installmentItems = dueRows.map((row) => {
      const daysLeft = daysBetween(today, row.dueOn);
      const stage =
        daysLeft < 0 ? 'overdue' : daysLeft === 0 ? 'today' : 'soon';
      return {
        title: installmentTitle(row, daysLeft),
        body: installmentBody(row),
        targetType: NotificationTarget.SALE,
        targetId: row.saleId,
        targetFilter: null,
        dedupKey: `installment:${row.installmentId}:${stage}`,
      };
    });
    created += (
      await this.dispatcher.publish(
        NotificationType.INSTALLMENT_DUE,
        installmentItems,
      )
    ).length;

    // 6. Protocolo de recién nacidos: un resumen cuando hay pasos para hoy o
    //    alguno se atrasó, y los lunes si queda algo atrasado.
    const protocol = await this.controls.newbornProtocolCounts(today);
    let protocolNotified = false;
    if (
      protocol.today > 0 ||
      protocol.newlyOverdue > 0 ||
      (weekday === WEEKLY_DIGEST_WEEKDAY && protocol.overdue > 0)
    ) {
      const inserted = await this.dispatcher.publish(
        NotificationType.NEWBORN_PROTOCOL_DUE,
        [
          {
            title: newbornProtocolTitle(protocol),
            body: newbornProtocolBody(protocol),
            targetType: NotificationTarget.NEWBORN_PROTOCOL,
            targetId: null,
            targetFilter: protocol.overdue > 0 ? 'OVERDUE' : 'TODAY',
            dedupKey: `newborn-protocol:${today}`,
          },
        ],
      );
      created += inserted.length;
      protocolNotified = inserted.length > 0;
    }

    const purged = await this.repository.purge(PURGE_READ_DAYS, PURGE_ANY_DAYS);
    this.logger.log(
      `Revisión del ${today}: ${birthItems.length} avisos de parto, ${created} notificaciones nuevas, ${purged} viejas borradas`,
    );
    return {
      date: today,
      births: birthItems.length,
      generalVaccination,
      controls,
      quarantines: cohorts.length,
      lateFees,
      installments: installmentItems.length,
      newbornProtocol: { ...protocol, notified: protocolNotified },
      created,
      purged,
    };
  }
}

const steps = (n: number) => `${n} ${n === 1 ? 'paso' : 'pasos'}`;

function newbornProtocolTitle(c: NewbornProtocolCounts): string {
  const parts = [
    c.today > 0 ? `${steps(c.today)} para hoy` : null,
    c.overdue > 0
      ? `${steps(c.overdue)} ${c.overdue === 1 ? 'atrasado' : 'atrasados'}`
      : null,
  ].filter(Boolean);
  return `Protocolo de crías: ${parts.join(', ')}`;
}

function newbornProtocolBody(c: NewbornProtocolCounts): string {
  const crias = `${c.animals} ${c.animals === 1 ? 'cría' : 'crías'}`;
  return `${crias} con productos del protocolo de recién nacidos por aplicar. Regístrelos o indique por qué no se aplican.`;
}

const money = (amount: number, currency: string) =>
  `${currency === 'USD' ? 'US$' : 'Bs'} ${amount.toLocaleString('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function installmentTitle(row: DueInstallmentRow, daysLeft: number): string {
  const what = `Cuota ${row.number} de la venta ${row.saleNumber}`;
  if (daysLeft < 0) return `${what} vencida`;
  if (daysLeft === 0) return `${what} vence hoy`;
  return `${what} vence en ${daysLeft} ${daysLeft === 1 ? 'día' : 'días'}`;
}

function installmentBody(row: DueInstallmentRow): string {
  return [
    row.customerName,
    `Vence el ${formatDate(row.dueOn)}`,
    `Pendiente: ${money(row.pending, row.currency)} de ${money(row.total, row.currency)}`,
  ].join(' · ');
}

function birthBody(b: UpcomingBirthRow): string {
  const diagnosis =
    b.status === 'PREGNANT'
      ? b.fetusCount
        ? `Preñada (${b.fetusCount} ${b.fetusCount === 1 ? 'feto' : 'fetos'})`
        : 'Preñada'
      : 'Sin diagnóstico de preñez';
  return `${describe(b.damEarTag, b.damName)} · ${diagnosis} · Macho: ${describe(b.sireEarTag, b.sireName)} · Fecha probable: ${formatDate(b.expectedBirthDate)}`;
}

function quarantineBody(animals: string[], enteredOn: string): string {
  const listed = animals.slice(0, QUARANTINE_LISTED).join(', ');
  const rest = animals.length - QUARANTINE_LISTED;
  return [
    `Ingresaron el ${formatDate(enteredOn)} y cumplieron ${QUARANTINE_DAYS} días el ${formatDate(quarantineEndsOn(enteredOn))}`,
    `${listed}${rest > 0 ? ` y ${rest} más` : ''}`,
    'Revise su estado y muévalos a su ubicación definitiva.',
  ].join(' · ');
}

function controlTitle(type: ControlType, c: ControlCounts): string {
  const parts: string[] = [];
  if (c.today) parts.push(`${c.today} para hoy`);
  if (c.overdue)
    parts.push(`${c.overdue} ${c.overdue === 1 ? 'atrasado' : 'atrasados'}`);
  if (!parts.length)
    parts.push(`${c.upcoming} ${c.upcoming === 1 ? 'próximo' : 'próximos'}`);
  return `${CONTROL_LABEL[type]}: ${parts.join(', ')}`;
}

function controlBody(c: ControlCounts, upcomingDays: number): string {
  return [
    `Atrasados: ${c.overdue}`,
    `Hoy: ${c.today}`,
    `Próximos ${upcomingDays} días: ${c.upcoming}`,
    c.overdue ? 'Registre el control o justifique por qué no se hizo.' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
