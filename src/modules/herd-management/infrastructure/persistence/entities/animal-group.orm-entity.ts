import { Check, Column, Entity, PrimaryColumn } from 'typeorm';
import { AuditableOrmEntity } from '@shared/infrastructure/persistence/audit-columns';
import { sqlIn } from '@shared/infrastructure/persistence/sql-in';
import { HerdPurpose } from '../../../domain/herd.enums';

// Nombre único entre los lotes abiertos (índice UQ_animal_groups_name_open sobre
// lower(name)): lo crea la migración HerdManagement.
@Entity('animal_groups')
@Check('CHK_animal_groups_purpose', sqlIn('purpose', HerdPurpose))
@Check(
  'CHK_animal_groups_dates',
  '"closed_on" IS NULL OR "closed_on" >= "opened_on"',
)
export class AnimalGroupOrmEntity extends AuditableOrmEntity {
  @PrimaryColumn('uuid')
  id: string;

  @Column({ length: 100 })
  name: string;

  @Column({ type: 'varchar', length: 20 })
  purpose: HerdPurpose;

  @Column({ type: 'varchar', length: 255, nullable: true })
  description: string | null;

  @Column({ name: 'opened_on', type: 'date' })
  openedOn: string;

  @Column({ name: 'closed_on', type: 'date', nullable: true })
  closedOn: string | null;
}
