import { Check, Column, Entity, Index, PrimaryColumn } from 'typeorm';
import { AuditableOrmEntity } from '@shared/infrastructure/persistence/audit-columns';

/**
 * Historial de ubicación y lote de cada animal. Las claves foráneas y los
 * índices los crea la migración HerdManagement.
 */
@Entity('animal_movements')
@Index('UQ_animal_movements_open', ['animalId'], {
  unique: true,
  where: '"left_on" IS NULL AND "deleted_at" IS NULL',
})
@Check(
  'CHK_animal_movements_place',
  '"location_id" IS NOT NULL OR "group_id" IS NOT NULL',
)
@Check(
  'CHK_animal_movements_dates',
  '"left_on" IS NULL OR "left_on" >= "entered_on"',
)
@Check(
  'CHK_animal_movements_exit',
  'NOT "closed_by_exit" OR "left_on" IS NOT NULL',
)
export class AnimalMovementOrmEntity extends AuditableOrmEntity {
  @PrimaryColumn('uuid')
  id: string;

  @Column({ name: 'animal_id', type: 'uuid' })
  animalId: string;

  @Column({ name: 'location_id', type: 'uuid', nullable: true })
  locationId: string | null;

  @Column({ name: 'group_id', type: 'uuid', nullable: true })
  groupId: string | null;

  @Column({ name: 'entered_on', type: 'date' })
  enteredOn: string;

  @Column({ name: 'left_on', type: 'date', nullable: true })
  leftOn: string | null;

  @Column({ name: 'closed_by_exit', default: false })
  closedByExit: boolean;

  @Column({ type: 'varchar', length: 255, nullable: true })
  reason: string | null;
}
