import type { IUserRepository } from '@modules/users/domain/repositories/user.repository.interface';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import {
  ControlType,
  NotificationTarget,
  NotificationType,
} from '../domain/notification.enums';
import type {
  ControlCounts,
  DueInstallmentRow,
  IControlsRepository,
  INotificationsRepository,
  NewNotification,
  NotificationRow,
  PushSubscriptionRow,
  QuarantineCohortRow,
  StoredSettings,
  UpcomingBirthRow,
} from '../domain/notifications.repository.interface';
import { NotificationDispatcher } from './notification-dispatcher.service';
import { DailyAlertsService } from './daily-alerts.service';
import { NotificationScheduler } from '../infrastructure/notification-scheduler';

const settings: StoredSettings = {
  weighingIntervalMonths: 3,
  healthIntervalMonths: 3,
  weaningAgeMonths: 3,
  weaningTrackingFrom: '2026-05-24',
  upcomingDays: 7,
  runHour: 6,
  generalVaccinationDate: null,
  generalVaccinationIntervalMonths: 12,
  lastRunOn: null,
  vapidPublicKey: null,
  vapidPrivateKey: null,
  updatedAt: new Date(),
  updatedBy: null,
};

class FakeNotifications implements Partial<INotificationsRepository> {
  rows: NotificationRow[] = [];
  subs: PushSubscriptionRow[] = [];
  results: [string, string][] = [];
  settings = { ...settings };
  getSettings = () => Promise.resolve({ ...this.settings });
  setLastRun = (date: string) => {
    this.settings.lastRunOn = date;
    return Promise.resolve();
  };
  initVapidKeys = (publicKey: string, privateKey: string) => {
    this.settings.vapidPublicKey ??= publicKey;
    this.settings.vapidPrivateKey ??= privateKey;
    return Promise.resolve();
  };
  insertMany = (rows: NewNotification[]) => {
    const fresh = rows
      .filter(
        (r) =>
          !this.rows.some(
            (x) => x.userId === r.userId && x.dedupKey === r.dedupKey,
          ),
      )
      .map((r, i) => ({
        ...r,
        id: `n${this.rows.length + i}`,
        createdAt: new Date(),
        readAt: null,
      }));
    this.rows.push(...fresh);
    return Promise.resolve(fresh);
  };
  subscriptionsFor = (ids: string[]) =>
    Promise.resolve(this.subs.filter((s) => ids.includes(s.userId)));
  recordPushResult = (id: string, r: 'ok' | 'gone' | 'failed') => {
    this.results.push([id, r]);
    return Promise.resolve();
  };
  purge = () => Promise.resolve(0);
}

const zero: ControlCounts = {
  overdue: 0,
  today: 0,
  upcoming: 0,
  enteringUpcoming: 0,
  newlyOverdue: 0,
};

class FakeControls implements Partial<IControlsRepository> {
  births: UpcomingBirthRow[] = [];
  byType: Partial<Record<ControlType, ControlCounts>> = {};
  upcomingBirths = () => Promise.resolve(this.births);
  counts = (type: ControlType) => Promise.resolve(this.byType[type] ?? zero);
  countHerd = () => Promise.resolve(217);
  cohorts: QuarantineCohortRow[] = [];
  quarantineCohorts = jest.fn(() => Promise.resolve(this.cohorts));
  installments: DueInstallmentRow[] = [];
  applyLateFees = jest.fn(() => Promise.resolve(0));
  installmentsDue = jest.fn((today: string, until: string) =>
    Promise.resolve(this.installments.filter((i) => i.dueOn <= until)),
  );
  protocol = { today: 0, overdue: 0, newlyOverdue: 0, animals: 0 };
  newbornProtocolCounts = jest.fn(() => Promise.resolve(this.protocol));
}

const user = (id: string, perms: string[]) => ({
  getId: () => id,
  getEffectivePermissionCodes: () => perms,
});

function setup() {
  const repo = new FakeNotifications();
  const controls = new FakeControls();
  const users = {
    findPaginated: () =>
      Promise.resolve({
        items: [
          user('admin', Object.values(PERMISSIONS)),
          user('vet', [PERMISSIONS.HEALTH_WRITE]),
          user('peon', [PERMISSIONS.WEIGHINGS_WRITE]),
        ],
        total: 3,
        page: 1,
        limit: 100,
      }),
  } as unknown as IUserRepository;
  const sent: { endpoint: string; payload: Record<string, unknown> }[] = [];
  const statusFor: Record<string, number> = {};
  const dispatcher = new NotificationDispatcher(
    repo as unknown as INotificationsRepository,
    users,
    (sub, payload) => {
      sent.push({
        endpoint: sub.endpoint,
        payload: payload as Record<string, unknown>,
      });
      return Promise.resolve(statusFor[sub.endpoint] ?? 201);
    },
    'https://santarosa.test',
    () => ({ publicKey: 'PUB', privateKey: 'PRIV' }),
  );
  const daily = new DailyAlertsService(
    repo as unknown as INotificationsRepository,
    controls as unknown as IControlsRepository,
    dispatcher,
  );
  return { repo, controls, dispatcher, daily, sent, statusFor };
}

const birth = (id: string, expected: string): UpcomingBirthRow => ({
  serviceId: id,
  expectedBirthDate: expected,
  status: 'PREGNANT',
  damEarTag: '0',
  damName: 'NALA',
  sireEarTag: '135',
  sireName: 'TORO',
  fetusCount: 2,
});

const installment = (
  id: string,
  dueOn: string,
  pending = 500,
): DueInstallmentRow => ({
  installmentId: id,
  saleId: 'sale-1',
  saleNumber: 12,
  customerName: 'Juan Pérez',
  currency: 'BOB',
  number: 2,
  dueOn,
  pending,
  total: 1000,
});

describe('Revisión diaria', () => {
  it('aplica el recargo por mora y avisa de cada cuota a 3 días, el día y vencida', async () => {
    const { repo, controls, daily } = setup();
    controls.installments = [installment('q2', '2026-11-27')];
    const first = await daily.run('2026-11-24', 2);
    expect(controls.applyLateFees).toHaveBeenCalledWith('2026-11-24');
    expect(controls.installmentsDue).toHaveBeenCalledWith(
      '2026-11-24',
      '2026-11-27',
    );
    expect(first.installments).toBe(1);
    const rows = () =>
      repo.rows.filter((r) => r.type === NotificationType.INSTALLMENT_DUE);
    // Solo a quien ve todas las ventas.
    expect(rows().map((r) => [r.userId, r.title])).toEqual([
      ['admin', 'Cuota 2 de la venta 12 vence en 3 días'],
    ]);
    expect(rows()[0]).toMatchObject({
      targetType: NotificationTarget.SALE,
      targetId: 'sale-1',
      dedupKey: 'installment:q2:soon',
    });
    expect(rows()[0].body).toContain('Pendiente: Bs 500,00 de Bs 1.000,00');

    await daily.run('2026-11-25', 3); // misma etapa: no repite
    await daily.run('2026-11-27', 5);
    await daily.run('2026-11-28', 6);
    await daily.run('2026-11-29', 0); // vencida: una sola vez
    expect(rows().map((r) => r.title)).toEqual([
      'Cuota 2 de la venta 12 vence en 3 días',
      'Cuota 2 de la venta 12 vence hoy',
      'Cuota 2 de la venta 12 vencida',
    ]);
  });

  it('avisa una vez de la cuarentena cumplida a quien mueve animales', async () => {
    const { repo, controls, daily } = setup();
    controls.cohorts = [
      {
        placeType: 'LOCATION',
        placeId: 'corral-q',
        placeName: 'Corral cuarentena',
        enteredOn: '2026-11-03',
        animals: ['C-1', 'C-2'],
      },
    ];
    const result = await daily.run('2026-11-24', 2);
    // Ingresos de hace 21 días, con 7 días de margen por si no corrió.
    expect(controls.quarantineCohorts).toHaveBeenCalledWith(
      '2026-10-27',
      '2026-11-03',
    );
    expect(result.quarantines).toBe(1);
    const rows = repo.rows.filter(
      (r) => r.type === NotificationType.QUARANTINE_DONE,
    );
    expect(rows.map((r) => [r.userId, r.title])).toEqual([
      ['admin', 'Cuarentena cumplida: 2 animales en Corral cuarentena'],
    ]);
    expect(rows[0]).toMatchObject({
      targetType: NotificationTarget.LOCATION,
      targetId: 'corral-q',
      dedupKey: 'quarantine:corral-q:2026-11-03',
    });
    expect(rows[0].body).toContain('C-1, C-2');
    expect(rows[0].body).toContain('24/11/2026');

    await daily.run('2026-11-25', 3);
    expect(
      repo.rows.filter((r) => r.type === NotificationType.QUARANTINE_DONE),
    ).toHaveLength(1);
  });

  it('avisa del parto a quien tiene reproduction:read, una vez por etapa', async () => {
    const { repo, controls, daily } = setup();
    controls.births = [birth('s1', '2026-11-29'), birth('s2', '2026-12-10')];
    await daily.run('2026-11-24', 2);
    const births = repo.rows.filter(
      (r) => r.type === NotificationType.BIRTH_UPCOMING,
    );
    expect(births.map((r) => [r.userId, r.title])).toEqual([
      ['admin', 'Parto probable en 5 días'],
    ]);
    expect(births[0]).toMatchObject({
      targetType: NotificationTarget.BREEDING_SERVICE,
      targetId: 's1',
      dedupKey: 'birth:s1:2026-11-29:5',
    });
    expect(births[0].body).toContain('0 — NALA · Preñada (2 fetos)');
    expect(births[0].body).toContain('29/11/2026');

    // Correrla de nuevo el mismo día (o al siguiente, aún en la etapa 5) no repite.
    await daily.run('2026-11-24', 2);
    await daily.run('2026-11-25', 3);
    expect(
      repo.rows.filter((r) => r.type === NotificationType.BIRTH_UPCOMING),
    ).toHaveLength(1);
    // A 2 días, la siguiente etapa.
    await daily.run('2026-11-27', 5);
    expect(
      repo.rows
        .filter((r) => r.type === NotificationType.BIRTH_UPCOMING)
        .map((r) => r.title),
    ).toEqual(['Parto probable en 5 días', 'Parto probable en 2 días']);
  });

  it('resume los controles con novedades, para los usuarios con el permiso del control', async () => {
    const { repo, controls, daily } = setup();
    controls.byType = {
      [ControlType.HEALTH]: {
        ...zero,
        overdue: 4,
        newlyOverdue: 1,
        upcoming: 2,
      },
      [ControlType.WEANING]: {
        ...zero,
        today: 2,
        upcoming: 3,
        enteringUpcoming: 1,
      },
      // Atrasados sin novedades: no avisa (no es lunes).
      [ControlType.WEIGHING]: { ...zero, overdue: 120 },
    };
    const result = await daily.run('2026-11-24', 2);
    const health = repo.rows.filter(
      (r) => r.type === NotificationType.HEALTH_DUE,
    );
    expect(health.map((r) => r.userId).sort()).toEqual(['admin', 'vet']);
    expect(health[0]).toMatchObject({
      title: 'Control sanitario: 4 atrasados',
      targetType: NotificationTarget.CONTROLS,
      targetFilter: ControlType.HEALTH,
      dedupKey: 'health:2026-11-24',
    });
    expect(health[0].body).toContain('justifique');
    const weaning = repo.rows.filter(
      (r) => r.type === NotificationType.WEANING_DUE,
    );
    expect(weaning.map((r) => r.userId).sort()).toEqual(['admin', 'peon']);
    expect(weaning[0].title).toBe('Destete: 2 para hoy');
    expect(
      repo.rows.some((r) => r.type === NotificationType.WEIGHING_DUE),
    ).toBe(false);
    expect(result.controls.WEIGHING.notified).toBe(false);
  });

  it('los lunes recuerda los atrasados aunque no haya novedades', async () => {
    const { repo, controls, daily } = setup();
    controls.byType = { [ControlType.WEIGHING]: { ...zero, overdue: 120 } };
    await daily.run('2026-11-23', 1);
    const rows = repo.rows.filter(
      (r) => r.type === NotificationType.WEIGHING_DUE,
    );
    expect(rows.map((r) => r.title)).toEqual([
      'Control de peso: 120 atrasados',
      'Control de peso: 120 atrasados',
    ]);
  });
});

describe('Envío push', () => {
  it('envía a los navegadores del usuario y borra las suscripciones anuladas', async () => {
    const { repo, controls, daily, sent, statusFor } = setup();
    repo.subs = [
      {
        id: 'a1',
        userId: 'admin',
        endpoint: 'https://fcm.googleapis.com/a1',
        p256dh: 'x',
        auth: 'y',
      },
      {
        id: 'a2',
        userId: 'admin',
        endpoint: 'https://fcm.googleapis.com/a2',
        p256dh: 'x',
        auth: 'y',
      },
      {
        id: 'v1',
        userId: 'vet',
        endpoint: 'https://fcm.googleapis.com/v1',
        p256dh: 'x',
        auth: 'y',
      },
    ];
    statusFor['https://fcm.googleapis.com/a2'] = 410;
    controls.births = [birth('s1', '2026-11-24')];
    await daily.run('2026-11-24', 2);
    expect(sent.map((s) => s.endpoint)).toEqual([
      'https://fcm.googleapis.com/a1',
      'https://fcm.googleapis.com/a2',
    ]);
    expect(sent[0].payload).toMatchObject({
      title: 'Parto probable hoy',
      target: { type: 'BREEDING_SERVICE', id: 's1', filter: null },
    });
    expect(repo.results).toEqual([
      ['a1', 'ok'],
      ['a2', 'gone'],
    ]);
    // Las claves VAPID se generaron una vez y quedaron guardadas.
    expect(repo.settings.vapidPublicKey).toBe('PUB');
  });
});

describe('Programador', () => {
  it('corre una vez al día, desde la hora configurada (hora de Bolivia)', async () => {
    const { repo, daily } = setup();
    const run = jest.spyOn(daily, 'run');
    const scheduler = new NotificationScheduler(
      repo as unknown as INotificationsRepository,
      daily,
      'America/La_Paz',
    );
    // 09:00 UTC = 05:00 en La Paz: todavía no.
    expect(await scheduler.tick(new Date('2026-11-24T09:00:00Z'))).toBe(false);
    // 10:05 UTC = 06:05: corre.
    expect(await scheduler.tick(new Date('2026-11-24T10:05:00Z'))).toBe(true);
    expect(run).toHaveBeenCalledWith('2026-11-24', 2);
    // Ya corrió hoy.
    expect(await scheduler.tick(new Date('2026-11-24T15:00:00Z'))).toBe(false);
    // Al día siguiente, aunque sea tarde (servidor apagado a las 06:00).
    expect(await scheduler.tick(new Date('2026-11-25T23:00:00Z'))).toBe(true);
    expect(repo.settings.lastRunOn).toBe('2026-11-25');
  });

  it('avisa de la vacunación general a quien tiene health:write, en cada etapa', async () => {
    const { repo, daily } = setup();
    repo.settings.generalVaccinationDate = '2025-12-07';
    const vaccination = () =>
      repo.rows.filter((r) => r.type === NotificationType.GENERAL_VACCINATION);

    // La fecha de 2025 ya pasó: la próxima es 2026-12-07, a 7 días.
    const result = await daily.run('2026-11-30', 1);
    expect(result.generalVaccination).toEqual({
      date: '2026-12-07',
      daysLeft: 7,
      notified: true,
    });
    expect(vaccination().map((r) => [r.userId, r.title])).toEqual([
      ['admin', 'Vacunación general en 7 días'],
      ['vet', 'Vacunación general en 7 días'],
    ]);
    expect(vaccination()[0].body).toContain('07/12/2026');
    expect(vaccination()[0].body).toContain('Animales en la cabaña: 217');

    // Otro día de la misma etapa no repite; el día anterior avisa de nuevo.
    await daily.run('2026-12-02', 3);
    expect(vaccination()).toHaveLength(2);
    await daily.run('2026-12-06', 0);
    expect(vaccination()).toHaveLength(4);
  });

  it('avisa del protocolo de crías con pasos de hoy o atrasados, y los lunes lo atrasado', async () => {
    const { repo, controls, daily } = setup();
    const protocol = () =>
      repo.rows.filter((r) => r.type === NotificationType.NEWBORN_PROTOCOL_DUE);

    // Nada para hoy ni recién atrasado, y no es lunes: no avisa.
    controls.protocol = { today: 0, overdue: 3, newlyOverdue: 0, animals: 2 };
    const quiet = await daily.run('2026-12-02', 3);
    expect(quiet.newbornProtocol.notified).toBe(false);
    expect(protocol()).toHaveLength(0);

    // Lunes con atrasados: recordatorio semanal a quien tiene health:write.
    await daily.run('2026-12-07', 1);
    expect(protocol().map((r) => [r.userId, r.title])).toEqual([
      ['admin', 'Protocolo de crías: 3 pasos atrasados'],
      ['vet', 'Protocolo de crías: 3 pasos atrasados'],
    ]);
    expect(protocol()[0].targetType).toBe('NEWBORN_PROTOCOL');
    expect(protocol()[0].targetFilter).toBe('OVERDUE');

    // Pasos para hoy: avisa (una vez por día).
    controls.protocol = { today: 1, overdue: 0, newlyOverdue: 0, animals: 1 };
    await daily.run('2026-12-08', 2);
    await daily.run('2026-12-08', 2);
    expect(protocol()).toHaveLength(4);
    expect(protocol()[2].title).toBe('Protocolo de crías: 1 paso para hoy');
    expect(protocol()[2].body).toContain('1 cría');
    expect(protocol()[2].targetFilter).toBe('TODAY');
  });

  it('sin fecha programada no avisa de la vacunación general', async () => {
    const { repo, daily } = setup();
    const result = await daily.run('2026-11-30', 1);
    expect(result.generalVaccination).toBeNull();
    expect(
      repo.rows.filter((r) => r.type === NotificationType.GENERAL_VACCINATION),
    ).toHaveLength(0);
  });
});
