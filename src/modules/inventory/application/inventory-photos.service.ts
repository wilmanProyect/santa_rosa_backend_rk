import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { FILE_STORAGE } from '@shared/application/ports/file-storage.interface';
import type { IFileStorage } from '@shared/application/ports/file-storage.interface';
import { IMAGE_PROCESSOR } from '@shared/application/ports/image-processor.interface';
import type { IImageProcessor } from '@shared/application/ports/image-processor.interface';
import { sanitizeFileName } from '@shared/application/document-file-type';
import { todayInBolivia } from '@shared/domain/date-only';
import { DomainError } from '@shared/domain/errors/domain.error';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import type { AuthenticatedUser } from '@modules/auth/domain/authenticated-user';
import { PERMISSIONS } from '@modules/roles-permissions/domain/permission-catalog';
import { MAX_ITEM_PHOTOS } from '../domain/inventory.enums';
import { isDurable } from '../domain/inventory-rules';
import {
  InventoryPhotosRepository,
  PhotoRow,
} from '../infrastructure/inventory-photos.repository';
import {
  InventoryRepository,
  ItemRow,
  Runner,
} from '../infrastructure/inventory.repository';

/** Tamaño máximo de una foto. */
export const ITEM_PHOTO_MAX_BYTES = 15 * 1024 * 1024;

export interface PhotoView {
  id: string;
  itemId: string;
  reviewId: string | null;
  /** Fecha de la revisión en que se tomó. */
  reviewedOn: string | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  description: string | null;
  isPrimary: boolean;
  uploadedAt: Date;
  uploadedBy: { id: string; name: string } | null;
  url: string;
  downloadUrl: string;
  thumbnailUrl: string;
  urlsExpireAt: Date;
}

/**
 * Fotos de los artículos del inventario: opcionales, salvo en herramientas y
 * equipos, que necesitan una antes de registrar un ingreso. Las URL son
 * temporales y firmadas, como las de las fotos de los animales.
 */
@Injectable()
export class InventoryPhotosService {
  private readonly logger = new Logger(InventoryPhotosService.name);

  constructor(
    private readonly photos: InventoryPhotosRepository,
    private readonly inventory: InventoryRepository,
    @Inject(FILE_STORAGE) private readonly files: IFileStorage,
    @Inject(IMAGE_PROCESSOR) private readonly images: IImageProcessor,
  ) {}

  /** Suben y cambian fotos quienes administran artículos o los revisan. */
  private assertCanEdit(actor: AuthenticatedUser): void {
    if (
      !actor.permissions.includes(PERMISSIONS.INVENTORY_MANAGE) &&
      !actor.permissions.includes(PERMISSIONS.INVENTORY_ADJUST)
    ) {
      throw new ForbiddenException(
        'No tiene permiso para cambiar las fotos del inventario',
      );
    }
  }

  async list(itemId: string): Promise<PhotoView[]> {
    await this.requireItem(itemId);
    return this.views(await this.photos.findByItem(itemId));
  }

  async upload(
    actor: AuthenticatedUser,
    itemId: string,
    upload: { content: Buffer; originalName: string },
    description: string | null,
  ): Promise<PhotoView> {
    this.assertCanEdit(actor);
    await this.requireItem(itemId);
    if ((await this.photos.count(itemId)) >= MAX_ITEM_PHOTOS) {
      throw new DomainError(
        `El artículo ya tiene ${MAX_ITEM_PHOTOS} fotos: elimine alguna antes de subir otra`,
      );
    }
    const info = await this.images.analyze(upload.content);
    if (!info) {
      throw new BadRequestException(
        'La foto debe ser una imagen JPG, PNG o WEBP. Las fotos HEIC de iPhone deben convertirse a JPG antes de subirlas.',
      );
    }
    const checksumSha256 = createHash('sha256')
      .update(upload.content)
      .digest('hex');
    const existing = await this.photos.findByChecksum(itemId, checksumSha256);
    if (existing) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'DUPLICATE_PHOTO',
        message: 'Esta foto ya está en el artículo',
        photoId: existing.id,
      });
    }

    const id = new UUID().getValue();
    const prefix = `inventory/items/${itemId}/photos/${id}`;
    const photo = {
      id,
      itemId,
      objectKey: `${prefix}/original.${info.extension}`,
      thumbnailKey: `${prefix}/thumbnail.webp`,
      originalName: sanitizeFileName(
        upload.originalName,
        `foto.${info.extension}`,
      ),
      mimeType: info.mimeType,
      sizeBytes: upload.content.length,
      width: info.width,
      height: info.height,
      checksumSha256,
      description: description?.trim() || null,
      isPrimary: false,
    };
    const thumbnail = await this.images.createThumbnail(upload.content);
    // Primero los archivos; si falla la BD se borran para no dejar huérfanos.
    await this.files.save(photo.objectKey, upload.content, photo.mimeType);
    try {
      await this.files.save(
        photo.thumbnailKey,
        thumbnail.content,
        thumbnail.mimeType,
      );
      await this.photos.create(photo, actor.id);
    } catch (error) {
      await this.deleteQuietly(photo.objectKey);
      await this.deleteQuietly(photo.thumbnailKey);
      throw error;
    }
    return this.view((await this.photos.findById(id))!);
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    description: string | null,
  ): Promise<PhotoView[]> {
    this.assertCanEdit(actor);
    const photo = await this.requirePhoto(id);
    await this.photos.setDescription(id, description?.trim() || null);
    return this.views(await this.photos.findByItem(photo.itemId));
  }

  async setPrimary(actor: AuthenticatedUser, id: string): Promise<PhotoView[]> {
    this.assertCanEdit(actor);
    const photo = await this.requirePhoto(id);
    await this.inventory.transaction((tx) =>
      this.photos.setPrimary(tx, photo.itemId, id),
    );
    return this.views(await this.photos.findByItem(photo.itemId));
  }

  /**
   * Una herramienta o equipo con ingresos no se queda sin foto: hay que subir
   * otra antes de borrar la última.
   */
  async remove(actor: AuthenticatedUser, id: string): Promise<PhotoView[]> {
    this.assertCanEdit(actor);
    const photo = await this.requirePhoto(id);
    const item = await this.requireItem(photo.itemId);
    await this.inventory.transaction(async (tx) => {
      if (
        isDurable(item.category, item.supplyType) &&
        item.batches > 0 &&
        (await this.photos.count(item.id, tx)) <= 1
      ) {
        throw new DomainError(
          'Es la única foto de la herramienta o equipo: suba otra antes de eliminarla',
        );
      }
      await this.photos.remove(tx, photo);
    });
    await this.deleteQuietly(photo.objectKey);
    await this.deleteQuietly(photo.thumbnailKey);
    return this.views(await this.photos.findByItem(photo.itemId));
  }

  /** Herramientas y equipos: la foto se exige antes de registrar un ingreso. */
  async assertHasPhoto(item: ItemRow): Promise<void> {
    if (!isDurable(item.category, item.supplyType)) return;
    if ((await this.photos.count(item.id)) === 0) {
      throw new DomainError(
        'Agregue una foto de la herramienta o equipo antes de registrar su ingreso',
      );
    }
  }

  /** Foto del artículo que se adjunta a una revisión. */
  async requireForReview(itemId: string, photoId: string): Promise<PhotoRow> {
    const photo = await this.photos.findById(photoId);
    if (!photo || photo.itemId !== itemId) {
      throw new DomainError('La foto no es de este artículo');
    }
    if (photo.reviewId) {
      throw new DomainError('La foto ya está en otra revisión');
    }
    return photo;
  }

  /** Enlaza la foto a su revisión, dentro de la transacción de la revisión. */
  linkToReview(tx: Runner, photoId: string, reviewId: string): Promise<void> {
    return this.photos.linkReview(tx, photoId, reviewId);
  }

  /** Fotos de las revisiones, por id de foto. */
  async byIds(itemId: string): Promise<Map<string, PhotoView>> {
    const views = await this.views(await this.photos.findByItem(itemId));
    return new Map(views.map((v) => [v.id, v]));
  }

  /** Miniatura firmada de la foto principal (para listados). */
  async primary(
    photo: { id: string; thumbnailKey: string } | null,
  ): Promise<{ id: string; thumbnailUrl: string; urlsExpireAt: Date } | null> {
    if (!photo) return null;
    return {
      id: photo.id,
      thumbnailUrl: await this.files.getTemporaryUrl(photo.thumbnailKey),
      urlsExpireAt: this.expiresAt(),
    };
  }

  async views(rows: PhotoRow[]): Promise<PhotoView[]> {
    return Promise.all(rows.map((r) => this.view(r)));
  }

  private async view(p: PhotoRow): Promise<PhotoView> {
    const [url, downloadUrl, thumbnailUrl] = await Promise.all([
      this.files.getTemporaryUrl(p.objectKey, { fileName: p.originalName }),
      this.files.getTemporaryUrl(p.objectKey, {
        fileName: p.originalName,
        download: true,
      }),
      this.files.getTemporaryUrl(p.thumbnailKey),
    ]);
    return {
      id: p.id,
      itemId: p.itemId,
      reviewId: p.reviewId,
      reviewedOn: p.reviewedOn,
      originalName: p.originalName,
      mimeType: p.mimeType,
      sizeBytes: p.sizeBytes,
      width: p.width,
      height: p.height,
      description: p.description,
      isPrimary: p.isPrimary,
      uploadedAt: p.uploadedAt,
      uploadedBy: p.uploadedBy,
      url,
      downloadUrl,
      thumbnailUrl,
      urlsExpireAt: this.expiresAt(),
    };
  }

  private expiresAt(): Date {
    return new Date(Date.now() + this.files.temporaryUrlTtlSeconds * 1000);
  }

  private async requireItem(id: string): Promise<ItemRow> {
    const item = await this.inventory.findItem(todayInBolivia(), id);
    if (!item) throw new NotFoundException('Artículo no encontrado');
    return item;
  }

  private async requirePhoto(id: string): Promise<PhotoRow> {
    const photo = await this.photos.findById(id);
    if (!photo) throw new NotFoundException('Foto no encontrada');
    return photo;
  }

  private async deleteQuietly(key: string): Promise<void> {
    try {
      await this.files.delete(key);
    } catch (error) {
      this.logger.warn(`No se pudo borrar ${key}: ${String(error)}`);
    }
  }
}
