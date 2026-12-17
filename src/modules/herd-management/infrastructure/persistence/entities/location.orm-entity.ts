import { Check, Column, Entity, PrimaryColumn } from 'typeorm';
import { AuditableOrmEntity } from '@shared/infrastructure/persistence/audit-columns';
import { sqlIn } from '@shared/infrastructure/persistence/sql-in';
import { HerdPurpose, LocationType } from '../../../domain/herd.enums';

// Nombre único sin distinguir mayúsculas (índice UQ_locations_name_active sobre
// lower(name)): lo crea la migración HerdManagement.
@Entity('locations')
@Check('CHK_locations_type', sqlIn('type', LocationType))
@Check('CHK_locations_purpose', sqlIn('purpose', HerdPurpose))
@Check('CHK_locations_capacity', '"capacity" IS NULL OR "capacity" > 0')
export class LocationOrmEntity extends AuditableOrmEntity {
  @PrimaryColumn('uuid')
  id: string;

  @Column({ length: 100 })
  name: string;

  @Column({ type: 'varchar', length: 20 })
  type: LocationType;

  @Column({ type: 'varchar', length: 20 })
  purpose: HerdPurpose;

  @Column({ type: 'integer', nullable: true })
  capacity: number | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  description: string | null;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;
}
