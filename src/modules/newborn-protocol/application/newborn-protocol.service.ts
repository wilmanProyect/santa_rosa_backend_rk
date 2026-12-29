import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { todayInBolivia } from '@shared/domain/date-only';
import { DomainError } from '@shared/domain/errors/domain.error';
import { addDays } from '@modules/animals/domain/models/animal-event-date';
import { GetAnimalUseCase } from '@modules/animals/application/use-cases/animals/get-animal.use-case';
import { HealthRecordService } from '@modules/animals/application/use-cases/health/health-record.service';
import {
  HealthEventType,
  HealthRecord,
} from '@modules/animals/domain/models/health-record.model';
import type { Animal } from '@modules/animals/domain/models/animal.model';
import { HealthRecordMapper } from '@modules/animals/infrastructure/persistence/mappers/health-record.mapper';
import { GetVeterinaryProductUseCase } from '@modules/veterinary/application/use-cases/veterinary-product.use-cases';
import type { VeterinaryProduct } from '@modules/veterinary/domain/models/veterinary-product.model';
import type {
  AdministrationRoute,
  DoseUnit,
} from '@modules/veterinary/domain/enums/veterinary.enums';
import { InventoryHealthService } from '@modules/inventory/application/inventory-health.service';
import {
  DEFAULT_UPCOMING_DAYS,
  assertSkipReason,
  assertStep,
  dueDate,
  stepStatus,
} from '../domain/newborn-protocol.rules';
import {
  NewbornProtocolRepository,
  type ItemData,
  type ProtocolItemRow,
  type ProtocolStepRow,
} from '../infrastructure/newborn-protocol.repository';
import type {
  ApplyStepDto,
  CreateProtocolStepDto,
  PendingQueryDto,
  ProtocolItemDto,
  UpdateProtocolStepDto,
} from './newborn-protocol.dto';

const clean = (value: string | null | undefined) => value?.trim() || null;

/**
 * Protocolo de recién nacidos: pasos por edad con sus productos y dosis. Cada
 * producto aplicado es un registro sanitario (y, si está en el inventario, un
 * consumo de su dosis); también se puede omitir con motivo.
 */
@Injectable()
export class NewbornProtocolService {
  constructor(
    private readonly repository: NewbornProtocolRepository,
    private readonly getAnimal: GetAnimalUseCase,
    private readonly getProduct: GetVeterinaryProductUseCase,
    private readonly healthRecords: HealthRecordService,
    private readonly stock: InventoryHealthService,
  ) {}

  // ── Protocolo ───────────────────────────────────────────────────────────

  async get() {
    const [settings, steps] = await Promise.all([
      this.repository.getSettings(),
      this.repository.findSteps(),
    ]);
    return { trackingFrom: settings.trackingFrom, steps };
  }

  async setTrackingFrom(actorId: string, date: string) {
    if (date > todayInBolivia()) {
      throw new DomainError('La fecha no puede ser futura');
    }
    await this.repository.setTrackingFrom(date, actorId);
    return this.get();
  }

  private async requireStep(id: string): Promise<ProtocolStepRow> {
    const step = await this.repository.findStep(id);
    if (!step) throw new NotFoundException('Paso del protocolo no encontrado');
    return step;
  }

  /** Nombre y producto de cada línea: con productId, el del catálogo. */
  private async itemData(dto: ProtocolItemDto): Promise<ItemData> {
    let productName = dto.productName?.trim() ?? '';
    if (dto.productId) {
      const product = await this.getProduct.executeActive(dto.productId);
      productName = product.getName();
    }
    return {
      productId: dto.productId ?? null,
      productName,
      type: dto.type,
      doseQuantity: dto.doseQuantity ?? null,
      doseUnit: dto.doseUnit ?? null,
      route: dto.route ?? null,
    };
  }

  async createStep(actorId: string, dto: CreateProtocolStepDto) {
    const items = await Promise.all(dto.items.map((i) => this.itemData(i)));
    const name = dto.name.trim();
    assertStep({ name, ageDays: dto.ageDays, items });
    const id = await this.repository.transaction(async (tx) => {
      const stepId = await this.repository.insertStep(
        tx,
        {
          name,
          stage: clean(dto.stage),
          ageDays: dto.ageDays,
          notes: clean(dto.notes),
        },
        actorId,
      );
      for (const [position, item] of items.entries()) {
        await this.repository.insertItem(tx, stepId, position, item, actorId);
      }
      return stepId;
    });
    return this.requireStep(id);
  }

  async updateStep(actorId: string, id: string, dto: UpdateProtocolStepDto) {
    const step = await this.requireStep(id);
    const name = dto.name?.trim() ?? step.name;
    const ageDays = dto.ageDays ?? step.ageDays;
    const active = step.items.filter((i) => i.isActive);
    const items = dto.items
      ? await Promise.all(
          dto.items.map(async (i) => ({
            id: i.id,
            ...(await this.itemData(i)),
          })),
        )
      : active.map((i) => ({ id: i.id, ...rowToData(i) }));
    assertStep({ name, ageDays, items });
    const known = new Set(step.items.map((i) => i.id));
    for (const item of items) {
      if (item.id && !known.has(item.id)) {
        throw new DomainError('Uno de los productos no es de este paso');
      }
    }
    await this.repository.transaction(async (tx) => {
      await this.repository.updateStep(
        tx,
        id,
        {
          name,
          stage: dto.stage === undefined ? step.stage : clean(dto.stage),
          ageDays,
          notes: dto.notes === undefined ? step.notes : clean(dto.notes),
          isActive: dto.isActive ?? step.isActive,
        },
        actorId,
      );
      if (!dto.items) return;
      const kept = new Set(items.flatMap((i) => (i.id ? [i.id] : [])));
      for (const old of active) {
        if (!kept.has(old.id))
          await this.repository.removeItem(tx, old.id, actorId);
      }
      for (const [position, { id: itemId, ...data }] of items.entries()) {
        if (itemId)
          await this.repository.updateItem(tx, itemId, position, data, actorId);
        else await this.repository.insertItem(tx, id, position, data, actorId);
      }
    });
    return this.requireStep(id);
  }

  /** Solo se borra un paso que nunca se aplicó; si no, se desactiva. */
  async removeStep(id: string): Promise<void> {
    const step = await this.requireStep(id);
    if (step.applications > 0) {
      throw new DomainError(
        `El paso ya tiene ${step.applications} aplicación(es) registradas: desactívelo en lugar de borrarlo`,
      );
    }
    await this.repository.deleteStep(id);
  }

  // ── Pendientes y ficha ──────────────────────────────────────────────────

  async pending(query: PendingQueryDto) {
    const today = todayInBolivia();
    const days = query.days ?? DEFAULT_UPCOMING_DAYS;
    const status = query.status ?? 'ALL';
    const until =
      status === 'OVERDUE'
        ? addDays(today, -1)
        : status === 'TODAY'
          ? today
          : addDays(today, days);
    const [steps, rows, settings] = await Promise.all([
      this.repository.findSteps(),
      this.repository.pending(until, query),
      this.repository.getSettings(),
    ]);
    const byId = new Map(steps.map((s) => [s.id, s]));
    const items = rows
      .map((r) => ({ ...r, status: stepStatus(r.dueDate, today, false, days) }))
      .filter((r) => status === 'ALL' || r.status === status)
      .map((r) => {
        const step = byId.get(r.stepId)!;
        const itemsById = new Map(step.items.map((i) => [i.id, i]));
        return {
          animal: r.animal,
          step: {
            id: step.id,
            name: step.name,
            stage: step.stage,
            ageDays: step.ageDays,
          },
          dueDate: r.dueDate,
          status: r.status,
          items: r.items.map((i) => ({
            ...i,
            productName: itemsById.get(i.itemId)?.productName ?? '',
          })),
        };
      });
    const count = (s: string) => items.filter((i) => i.status === s).length;
    return {
      today,
      trackingFrom: settings.trackingFrom,
      totals: {
        overdue: count('OVERDUE'),
        today: count('TODAY'),
        upcoming: count('UPCOMING'),
      },
      items,
    };
  }

  /** El protocolo de una cría: cada paso con su fecha y lo hecho en cada producto. */
  async forAnimal(animalId: string) {
    const animal = await this.repository.findAnimal(animalId);
    if (!animal) throw new NotFoundException('Animal no encontrado');
    const [settings, steps, applications] = await Promise.all([
      this.repository.getSettings(),
      this.repository.findSteps(),
      this.repository.findApplications(animalId),
    ]);
    const today = todayInBolivia();
    const byItem = new Map(applications.map((a) => [a.itemId, a]));
    const follows =
      !animal.isExternal &&
      animal.status === 'ALIVE' &&
      !!animal.birthDate &&
      animal.birthDate >= settings.trackingFrom;
    return {
      animal: {
        id: animal.id,
        earTag: animal.earTag,
        name: animal.name,
        species: animal.species,
        birthDate: animal.birthDate,
      },
      trackingFrom: settings.trackingFrom,
      follows,
      steps: steps
        // Los pasos desactivados solo se muestran si la cría tiene algo registrado en ellos.
        .filter((s) => s.isActive || s.items.some((i) => byItem.has(i.id)))
        .map((s) => {
          const items = s.items
            .filter((i) => i.isActive || byItem.has(i.id))
            .map((i) => ({
              id: i.id,
              productName: i.productName,
              type: i.type,
              doseQuantity: i.doseQuantity,
              doseUnit: i.doseUnit,
              isActive: i.isActive,
              application: byItem.get(i.id) ?? null,
            }));
          const due = animal.birthDate
            ? dueDate(animal.birthDate, s.ageDays)
            : null;
          const resolved = items
            .filter((i) => i.isActive)
            .every((i) => i.application);
          return {
            id: s.id,
            name: s.name,
            stage: s.stage,
            ageDays: s.ageDays,
            isActive: s.isActive,
            dueDate: due,
            status: due ? stepStatus(due, today, resolved) : null,
            items,
          };
        }),
    };
  }

  // ── Aplicar ─────────────────────────────────────────────────────────────

  async apply(actorId: string, dto: ApplyStepDto) {
    const today = todayInBolivia();
    if (dto.appliedAt > today)
      throw new DomainError('La fecha no puede ser futura');
    if (new Set(dto.animalIds).size !== dto.animalIds.length) {
      throw new BadRequestException('Hay animales repetidos en la lista');
    }
    if (new Set(dto.items.map((i) => i.itemId)).size !== dto.items.length) {
      throw new BadRequestException('Hay productos repetidos');
    }
    const step = await this.requireStep(dto.stepId);
    if (!step.isActive)
      throw new DomainError(`El paso «${step.name}» está desactivado`);
    const stepItems = new Map(
      step.items.filter((i) => i.isActive).map((i) => [i.id, i]),
    );

    // Qué se hace con cada producto: aplicar (con el producto y la dosis del protocolo o los cambiados) u omitir.
    const plans: {
      item: ProtocolItemRow;
      skip: string | null;
      product: VeterinaryProduct | null;
      doseQuantity: number | null;
      doseUnit: DoseUnit | null;
    }[] = [];
    for (const input of dto.items) {
      const item = stepItems.get(input.itemId);
      if (!item)
        throw new DomainError(
          'Uno de los productos no es de este paso o está desactivado',
        );
      if (input.skip) {
        plans.push({
          item,
          skip: assertSkipReason(input.reason),
          product: null,
          doseQuantity: null,
          doseUnit: null,
        });
        continue;
      }
      const productId = input.productId ?? item.product?.id ?? null;
      const product = productId
        ? await this.getProduct.executeActive(productId)
        : null;
      let doseQuantity: number | null;
      let doseUnit: DoseUnit | null;
      if (input.doseQuantity !== undefined) {
        doseQuantity = input.doseQuantity;
        doseUnit =
          input.doseUnit ??
          product?.getDoseUnit() ??
          (item.doseUnit as DoseUnit | null);
      } else if (input.productId) {
        // Otro producto sin dosis indicada: no se arrastra la dosis del anterior.
        doseQuantity = null;
        doseUnit = null;
      } else {
        doseQuantity = item.doseQuantity;
        doseUnit = item.doseUnit as DoseUnit | null;
      }
      if ((doseQuantity === null) !== (doseUnit === null)) {
        throw new DomainError(
          `${item.productName}: indique la dosis junto con su unidad`,
        );
      }
      plans.push({ item, skip: null, product, doseQuantity, doseUnit });
    }

    const animals: Animal[] = [];
    const errors: { animalId: string; message: string }[] = [];
    for (const id of dto.animalIds) {
      try {
        animals.push(await this.getAnimal.execute(id));
      } catch (error) {
        if (!(error instanceof NotFoundException)) throw error;
        errors.push({ animalId: id, message: error.message });
      }
    }

    const notes = [
      `Protocolo de recién nacidos: ${step.name}`,
      clean(dto.notes),
    ]
      .filter(Boolean)
      .join(' · ');
    const deduct = dto.deductStock ?? true;
    const eventId = randomUUID();
    const now = new Date();

    return this.repository.transactionWithManager(async (tx) => {
      const done = await this.repository.resolvedPairs(
        tx,
        animals.map((a) => a.getId()),
        plans.map((p) => p.item.id),
      );
      const records: {
        record: HealthRecord;
        plan: (typeof plans)[number];
        animal: Animal;
      }[] = [];
      const skips: { animal: Animal; plan: (typeof plans)[number] }[] = [];
      let alreadyDone = 0;
      for (const animal of animals) {
        for (const plan of plans) {
          if (done.has(`${animal.getId()}:${plan.item.id}`)) {
            alreadyDone++;
            continue;
          }
          if (plan.skip !== null) {
            if (
              animal.getBirthDate() &&
              dto.appliedAt < animal.getBirthDate()!
            ) {
              errors.push({
                animalId: animal.getId(),
                message: 'La fecha es anterior al nacimiento',
              });
              continue;
            }
            skips.push({ animal, plan });
            continue;
          }
          try {
            records.push({
              animal,
              plan,
              record: HealthRecord.create({
                animal,
                product: plan.product,
                eventId,
                data: {
                  type: plan.item.type as HealthEventType,
                  appliedAt: dto.appliedAt,
                  doseQuantity: plan.doseQuantity,
                  doseUnit: plan.doseUnit,
                  route:
                    (plan.item.route as AdministrationRoute | null) ??
                    plan.product?.getDefaultRoute() ??
                    null,
                  appliedBy: clean(dto.appliedBy),
                  notes: plan.product
                    ? notes
                    : `${plan.item.productName} · ${notes}`,
                },
                createdBy: actorId,
                now,
              }),
            });
          } catch (error) {
            if (!(error instanceof DomainError)) throw error;
            errors.push({
              animalId: animal.getId(),
              message: `${plan.item.productName}: ${error.message}`,
            });
          }
        }
      }
      if (errors.length > 0) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: `No se guardó nada: ${errors.length} error(es)`,
          errors,
        });
      }

      if (records.length)
        await tx.save(records.map((r) => HealthRecordMapper.toOrm(r.record)));

      // Dosis al inventario: el registro toma lo que costó.
      const stock = new Map<
        string,
        { productName: string; quantity: number; cost: number }
      >();
      const notDeducted = new Set<string>();
      let cost = 0;
      for (const { record, plan } of records) {
        if (!deduct) continue;
        if (!plan.product) {
          notDeducted.add(
            `${plan.item.productName}: sin producto del catálogo`,
          );
          continue;
        }
        if (plan.doseQuantity === null || plan.doseUnit === null) {
          notDeducted.add(`${plan.product.getName()}: sin dosis`);
          continue;
        }
        const used = await this.stock.consumeDose(
          tx,
          {
            productId: plan.product.getId(),
            dose: plan.doseQuantity,
            doseUnit: plan.doseUnit,
            date: dto.appliedAt,
            healthRecordId: record.getId(),
            notes,
          },
          actorId,
        );
        if (!used) {
          notDeducted.add(
            `${plan.product.getName()}: no está en el inventario`,
          );
          continue;
        }
        await this.repository.setRecordCost(tx, record.getId(), used.cost);
        cost += used.cost;
        const key = plan.product.getId();
        const prev = stock.get(key) ?? {
          productName: plan.product.getName(),
          quantity: 0,
          cost: 0,
        };
        stock.set(key, {
          productName: prev.productName,
          quantity: Math.round((prev.quantity + used.quantity) * 1000) / 1000,
          cost: Math.round((prev.cost + used.cost) * 100) / 100,
        });
      }

      for (const { record, plan, animal } of records) {
        await this.repository.insertApplication(
          tx,
          {
            animalId: animal.getId(),
            itemId: plan.item.id,
            status: 'APPLIED',
            date: dto.appliedAt,
            healthRecordId: record.getId(),
            reason: null,
          },
          actorId,
        );
      }
      for (const { plan, animal } of skips) {
        await this.repository.insertApplication(
          tx,
          {
            animalId: animal.getId(),
            itemId: plan.item.id,
            status: 'SKIPPED',
            date: dto.appliedAt,
            healthRecordId: null,
            reason: plan.skip,
          },
          actorId,
        );
      }

      return {
        eventId: records.length ? eventId : null,
        applied: records.length,
        skipped: skips.length,
        alreadyDone,
        stock: [...stock.values()],
        cost: Math.round(cost * 100) / 100,
        notDeducted: [...notDeducted],
      };
    });
  }

  /**
   * Deshace una aplicación: si se omitió, vuelve a quedar pendiente; si se
   * aplicó, se borra su registro sanitario (y el consumo vuelve al stock).
   */
  async removeApplication(actorId: string, id: string): Promise<void> {
    const application = await this.repository.findApplication(id);
    if (!application) throw new NotFoundException('Aplicación no encontrada');
    if (application.healthRecordId) {
      await this.healthRecords.delete(actorId, application.healthRecordId);
    } else {
      await this.repository.deleteApplication(id);
    }
  }
}

function rowToData(row: ProtocolItemRow): ItemData {
  return {
    productId: row.product?.id ?? null,
    productName: row.productName,
    type: row.type,
    doseQuantity: row.doseQuantity,
    doseUnit: row.doseUnit,
    route: row.route,
  };
}
