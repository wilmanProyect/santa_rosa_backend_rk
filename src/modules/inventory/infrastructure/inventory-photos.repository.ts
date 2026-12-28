import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { Runner } from './inventory.repository';

export interface PhotoRow {
  id: string;
  itemId: string;
  /** Revisión en la que se tomó, si la hay. */
  reviewId: string | null;
  reviewedOn: string | null;
  objectKey: string;
  thumbnailKey: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  checksumSha256: string;
  description: string | null;
  isPrimary: boolean;
  uploadedAt: Date;
  uploadedBy: { id: string; name: string } | null;
}

export type NewPhoto = Omit<
  PhotoRow,
  'reviewId' | 'reviewedOn' | 'uploadedAt' | 'uploadedBy'
>;

const SELECT = `
  SELECT ph.id, ph.item_id AS "itemId", ph.review_id AS "reviewId",
         rv.reviewed_on::text AS "reviewedOn",
         ph.object_key AS "objectKey", ph.thumbnail_key AS "thumbnailKey",
         ph.original_name AS "originalName", ph.mime_type AS "mimeType",
         ph.size_bytes AS "sizeBytes", ph.width, ph.height,
         ph.checksum_sha256 AS "checksumSha256", ph.description,
         ph.is_primary AS "isPrimary", ph.uploaded_at AS "uploadedAt",
         CASE WHEN u.id IS NOT NULL THEN json_build_object('id', u.id,
           'name', concat_ws(' ', u.first_name, u.paternal_last_name)) END AS "uploadedBy"
    FROM inventory_item_photos ph
    LEFT JOIN inventory_reviews rv ON rv.id = ph.review_id
    LEFT JOIN users u ON u.id = ph.uploaded_by`;

/** Fotos de los artículos del inventario. */
@Injectable()
export class InventoryPhotosRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** La principal primero, después de la más nueva a la más vieja. */
  findByItem(itemId: string): Promise<PhotoRow[]> {
    return this.db.query<PhotoRow[]>(
      `${SELECT} WHERE ph.item_id = $1 ORDER BY ph.is_primary DESC, ph.uploaded_at DESC`,
      [itemId],
    );
  }

  async findById(id: string, q: Runner = this.db): Promise<PhotoRow | null> {
    const rows = await q.query<PhotoRow[]>(`${SELECT} WHERE ph.id = $1`, [id]);
    return rows[0] ?? null;
  }

  async findByChecksum(
    itemId: string,
    checksum: string,
  ): Promise<PhotoRow | null> {
    const rows = await this.db.query<PhotoRow[]>(
      `${SELECT} WHERE ph.item_id = $1 AND ph.checksum_sha256 = $2`,
      [itemId, checksum],
    );
    return rows[0] ?? null;
  }

  async count(itemId: string, q: Runner = this.db): Promise<number> {
    const [{ n }] = await q.query<{ n: number }[]>(
      `SELECT COUNT(*)::int AS n FROM inventory_item_photos WHERE item_id = $1`,
      [itemId],
    );
    return n;
  }

  /** La primera foto del artículo queda como principal. */
  async create(photo: NewPhoto, actorId: string): Promise<void> {
    await this.db.query(
      `INSERT INTO inventory_item_photos (id, item_id, object_key, thumbnail_key, original_name,
              mime_type, size_bytes, width, height, checksum_sha256, description, is_primary, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
               NOT EXISTS (SELECT 1 FROM inventory_item_photos WHERE item_id = $2), $12)`,
      [
        photo.id,
        photo.itemId,
        photo.objectKey,
        photo.thumbnailKey,
        photo.originalName,
        photo.mimeType,
        photo.sizeBytes,
        photo.width,
        photo.height,
        photo.checksumSha256,
        photo.description,
        actorId,
      ],
    );
  }

  async setDescription(id: string, description: string | null): Promise<void> {
    await this.db.query(
      `UPDATE inventory_item_photos SET description = $2 WHERE id = $1`,
      [id, description],
    );
  }

  async setPrimary(tx: Runner, itemId: string, id: string): Promise<void> {
    await tx.query(
      `UPDATE inventory_item_photos SET is_primary = false WHERE item_id = $1 AND is_primary`,
      [itemId],
    );
    await tx.query(
      `UPDATE inventory_item_photos SET is_primary = true WHERE id = $1`,
      [id],
    );
  }

  async linkReview(tx: Runner, id: string, reviewId: string): Promise<void> {
    await tx.query(
      `UPDATE inventory_item_photos SET review_id = $2 WHERE id = $1`,
      [id, reviewId],
    );
  }

  /** Borra la foto; si era la principal, pasa a serlo la más nueva. */
  async remove(tx: Runner, photo: PhotoRow): Promise<void> {
    await tx.query(`DELETE FROM inventory_item_photos WHERE id = $1`, [
      photo.id,
    ]);
    if (photo.isPrimary) {
      await tx.query(
        `UPDATE inventory_item_photos SET is_primary = true
          WHERE id = (SELECT id FROM inventory_item_photos WHERE item_id = $1
                       ORDER BY uploaded_at DESC LIMIT 1)`,
        [photo.itemId],
      );
    }
  }
}
