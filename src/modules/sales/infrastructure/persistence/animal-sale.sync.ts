import { ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { todayInBolivia } from '@shared/domain/date-only';
import { AnimalStatus } from '@modules/animals/domain/enums/animal.enums';

/**
 * Mantiene la parte comercial coherente con el inventario. La llama el módulo
 * de animales en la misma transacción que guarda un cambio de estado o un
 * borrado:
 *
 *  - Si el animal figura en una venta vigente, no puede quedar con otro estado
 *    ni con otra fecha, ni borrarse: antes hay que anular la venta.
 *  - Si salió de la cabaña por otro motivo, se cierran su oferta y su reserva.
 *    No se reabren al corregir la salida: se vuelve a ofrecer.
 */
export async function syncSalesWithAnimal(
  manager: EntityManager,
  animalId: string,
  actorId: string,
): Promise<void> {
  const [animal] = await manager.query<
    { status: AnimalStatus; status_date: string | null; deleted: boolean }[]
  >(
    `SELECT status, status_date::text AS status_date, deleted_at IS NOT NULL AS deleted
       FROM animals WHERE id = $1`,
    [animalId],
  );
  if (!animal) return;

  const [sale] = await manager.query<{ number: number; sold_on: string }[]>(
    `SELECT s.number, s.sold_on::text AS sold_on
       FROM sale_lines l JOIN sales s ON s.id = l.sale_id
      WHERE l.animal_id = $1 AND l.is_active`,
    [animalId],
  );
  if (sale) {
    const consistent =
      !animal.deleted &&
      animal.status === AnimalStatus.SOLD &&
      animal.status_date === sale.sold_on;
    if (!consistent) {
      throw new ConflictException(
        `El animal figura en la venta N.º ${sale.number}. Para corregirlo, anule la venta.`,
      );
    }
    return;
  }

  if (animal.status === AnimalStatus.ALIVE && !animal.deleted) return;
  await manager.query(
    `UPDATE sale_offers
        SET closed_on = $2, close_reason = 'EXITED', updated_at = now(), updated_by = $3
      WHERE animal_id = $1 AND closed_on IS NULL AND deleted_at IS NULL`,
    [animalId, todayInBolivia(), actorId],
  );
  await manager.query(
    `UPDATE animal_reservations
        SET status = 'CANCELLED', cancel_reason = 'El animal salió del inventario',
            updated_at = now(), updated_by = $2
      WHERE animal_id = $1 AND status = 'ACTIVE' AND deleted_at IS NULL`,
    [animalId, actorId],
  );
}
