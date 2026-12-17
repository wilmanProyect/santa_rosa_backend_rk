import { UUID } from '@shared/domain/value-objects/uuid.vo';
import { DomainError } from '@shared/domain/errors/domain.error';
import { AuditInfo, newAuditInfo } from '@shared/domain/audit-info';
import { HerdPurpose, LocationType } from '../herd.enums';

export interface LocationProps {
  id: string;
  name: string;
  type: LocationType;
  purpose: HerdPurpose;
  /** Cantidad máxima de animales. Nula: sin límite definido. */
  capacity: number | null;
  description: string | null;
  isActive: boolean;
  audit: AuditInfo;
}

export interface LocationChanges {
  name?: string;
  type?: LocationType;
  purpose?: HerdPurpose;
  capacity?: number | null;
  description?: string | null;
}

/** Instalación donde están los animales: un corral, un potrero, un galpón. */
export class Location {
  constructor(private readonly props: LocationProps) {}

  static create(
    params: { name: string; type?: LocationType; purpose?: HerdPurpose } & Omit<
      LocationChanges,
      'name' | 'type' | 'purpose'
    >,
    createdBy: string | null,
  ): Location {
    const location = new Location({
      id: new UUID().getValue(),
      name: '',
      type: params.type ?? LocationType.CORRAL,
      purpose: params.purpose ?? HerdPurpose.GENERAL,
      capacity: null,
      description: null,
      isActive: true,
      audit: newAuditInfo(createdBy),
    });
    location.update(params);
    return location;
  }

  getId(): string {
    return this.props.id;
  }
  getName(): string {
    return this.props.name;
  }
  getType(): LocationType {
    return this.props.type;
  }
  getPurpose(): HerdPurpose {
    return this.props.purpose;
  }
  getCapacity(): number | null {
    return this.props.capacity;
  }
  getDescription(): string | null {
    return this.props.description;
  }
  getIsActive(): boolean {
    return this.props.isActive;
  }
  getAudit(): AuditInfo {
    return this.props.audit;
  }

  update(changes: LocationChanges): void {
    if (changes.name !== undefined) {
      const name = changes.name.trim();
      if (!name) {
        throw new DomainError('El nombre de la ubicación no puede estar vacío');
      }
      this.props.name = name;
    }
    if (changes.type !== undefined) this.props.type = changes.type;
    if (changes.purpose !== undefined) this.props.purpose = changes.purpose;
    if (changes.capacity !== undefined) {
      const capacity = changes.capacity;
      if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1)) {
        throw new DomainError(
          'La capacidad debe ser un número entero mayor a 0',
        );
      }
      this.props.capacity = capacity;
    }
    if (changes.description !== undefined) {
      this.props.description = changes.description?.trim() || null;
    }
  }

  activate(): void {
    this.props.isActive = true;
  }

  deactivate(): void {
    this.props.isActive = false;
  }

  markUpdatedBy(actorId: string): void {
    this.props.audit.updatedBy = actorId;
  }
}
