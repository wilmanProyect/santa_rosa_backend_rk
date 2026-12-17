import { EntityManager } from 'typeorm';
import { PlaceUsage } from '../../domain/repositories/herd.repository.interface';

/** Movimientos que usaron una ubicación o un lote (incluidos los cerrados). */
export async function placeUsage(
  manager: Pick<EntityManager, 'query'>,
  column: 'location_id' | 'group_id',
  id: string,
): Promise<PlaceUsage> {
  const [row] = await manager.query<
    {
      movements: number;
      first_entry_on: string | null;
      last_exit_on: string | null;
    }[]
  >(
    `SELECT COUNT(*)::int AS movements,
            MIN(entered_on)::text AS first_entry_on,
            MAX(left_on)::text AS last_exit_on
       FROM animal_movements
      WHERE ${column} = $1 AND deleted_at IS NULL`,
    [id],
  );
  return {
    movements: row.movements,
    firstEntryOn: row.first_entry_on,
    lastExitOn: row.last_exit_on,
  };
}
