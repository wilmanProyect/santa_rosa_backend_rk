import { UUID } from '@shared/domain/value-objects/uuid.vo';
import { DomainError } from '@shared/domain/errors/domain.error';
import { AuditInfo, newAuditInfo } from '@shared/domain/audit-info';
import { GroupStatus, HerdPurpose } from '../herd.enums';

export interface AnimalGroupProps {
  id: string;
  name: string;
  purpose: HerdPurpose;
  description: string | null;
  /** Fecha de apertura (YYYY-MM-DD). */
  openedOn: string;
  /** Fecha de cierre. Nula: el lote está abierto. */
  closedOn: string | null;
  audit: AuditInfo;
}

export interface AnimalGroupChanges {
  name?: string;
  purpose?: HerdPurpose;
  description?: string | null;
  openedOn?: string;
}

/**
 * Lote de manejo: un grupo de animales que se trabaja junto (servicio,
 * recría, venta...). Es independiente de la ubicación: un lote puede ocupar
 * un corral o repartirse en varios.
 */
export class AnimalGroup {
  constructor(private readonly props: AnimalGroupProps) {}

  static create(
    params: { name: string; purpose: HerdPurpose; openedOn: string } & Omit<
      AnimalGroupChanges,
      'name' | 'purpose' | 'openedOn'
    >,
    today: string,
    createdBy: string | null,
  ): AnimalGroup {
    const group = new AnimalGroup({
      id: new UUID().getValue(),
      name: '',
      purpose: params.purpose,
      description: null,
      openedOn: params.openedOn,
      closedOn: null,
      audit: newAuditInfo(createdBy),
    });
    group.update(params, today);
    return group;
  }

  getId(): string {
    return this.props.id;
  }
  getName(): string {
    return this.props.name;
  }
  getPurpose(): HerdPurpose {
    return this.props.purpose;
  }
  getDescription(): string | null {
    return this.props.description;
  }
  getOpenedOn(): string {
    return this.props.openedOn;
  }
  getClosedOn(): string | null {
    return this.props.closedOn;
  }
  getStatus(): GroupStatus {
    return this.props.closedOn ? GroupStatus.CLOSED : GroupStatus.OPEN;
  }
  isOpen(): boolean {
    return this.props.closedOn === null;
  }
  getAudit(): AuditInfo {
    return this.props.audit;
  }

  /**
   * `firstEntryOn`: primer ingreso de un animal al lote (si tuvo alguno). La
   * apertura no puede quedar después de ese ingreso.
   */
  update(
    changes: AnimalGroupChanges,
    today: string,
    firstEntryOn: string | null = null,
  ): void {
    if (changes.name !== undefined) {
      const name = changes.name.trim();
      if (!name) {
        throw new DomainError('El nombre del lote no puede estar vacío');
      }
      this.props.name = name;
    }
    if (changes.purpose !== undefined) this.props.purpose = changes.purpose;
    if (changes.description !== undefined) {
      this.props.description = changes.description?.trim() || null;
    }
    if (changes.openedOn !== undefined) {
      if (changes.openedOn > today) {
        throw new DomainError('La fecha de apertura no puede ser futura');
      }
      if (firstEntryOn && changes.openedOn > firstEntryOn) {
        throw new DomainError(
          `La fecha de apertura no puede ser posterior al primer ingreso de un animal al lote (${firstEntryOn})`,
        );
      }
      if (this.props.closedOn && changes.openedOn > this.props.closedOn) {
        throw new DomainError(
          'La fecha de apertura no puede ser posterior al cierre del lote',
        );
      }
      this.props.openedOn = changes.openedOn;
    }
  }

  /**
   * Cierra el lote. Debe estar vacío (sin animales); `lastExitOn` es la
   * última salida de un animal del lote, si tuvo alguno.
   */
  close(date: string, today: string, lastExitOn: string | null): void {
    if (this.props.closedOn) {
      throw new DomainError(`El lote ya está cerrado (${this.props.closedOn})`);
    }
    if (date > today) {
      throw new DomainError('La fecha de cierre no puede ser futura');
    }
    if (date < this.props.openedOn) {
      throw new DomainError(
        `La fecha de cierre no puede ser anterior a la apertura (${this.props.openedOn})`,
      );
    }
    if (lastExitOn && date < lastExitOn) {
      throw new DomainError(
        `La fecha de cierre no puede ser anterior a la última salida de un animal del lote (${lastExitOn})`,
      );
    }
    this.props.closedOn = date;
  }

  reopen(): void {
    if (!this.props.closedOn) {
      throw new DomainError('El lote ya está abierto');
    }
    this.props.closedOn = null;
  }

  markUpdatedBy(actorId: string): void {
    this.props.audit.updatedBy = actorId;
  }
}
