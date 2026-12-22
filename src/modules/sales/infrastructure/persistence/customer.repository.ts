import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { UUID } from '@shared/domain/value-objects/uuid.vo';
import { Paginated, PaginationParams } from '@shared/domain/paginated';
import type { CustomerView, SellerView } from '../../application/sales.views';
import type { CustomerType } from '../../domain/sales.enums';
import { SqlConditions } from './sql-conditions';

export type CustomerData = Omit<CustomerView, 'id' | 'createdAt' | 'updatedAt'>;
export type SellerData = Omit<SellerView, 'id'>;

const CUSTOMER_COLUMNS = `c.id, c.type, c.name, c.document_type AS "documentType",
  c.document_number AS "documentNumber", c.contact_name AS "contactName", c.phone, c.email,
  c.locality, c.notes, c.created_at AS "createdAt", c.updated_at AS "updatedAt"`;

const SELLER_COLUMNS = `id, name, phone, commission_type AS "commissionType",
  commission_value::float8 AS "commissionValue", is_active AS "isActive"`;

/** Clientes y vendedores. */
@Injectable()
export class CustomerRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async findPaginated(
    filters: { search?: string; type?: CustomerType },
    { page, limit }: PaginationParams,
  ): Promise<Paginated<CustomerView & { sales: number }>> {
    const where = new SqlConditions()
      .add('c.deleted_at IS NULL')
      .equals('c.type', filters.type)
      .search(filters.search, [
        'c.name',
        'c.document_number',
        'c.contact_name',
        'c.phone',
        'c.locality',
      ]);
    const [{ total }] = await this.db.query<{ total: number }[]>(
      `SELECT COUNT(*)::int AS total FROM customers c ${where.toString()}`,
      where.params,
    );
    const items = await this.db.query<(CustomerView & { sales: number })[]>(
      `SELECT ${CUSTOMER_COLUMNS},
              (SELECT COUNT(*)::int FROM sales s
                WHERE s.customer_id = c.id AND s.cancelled_at IS NULL) AS sales
         FROM customers c ${where.toString()}
        ORDER BY c.name, c.id
        LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
      where.params,
    );
    return { items, total, page, limit };
  }

  async findById(id: string): Promise<CustomerView | null> {
    const rows = await this.db.query<CustomerView[]>(
      `SELECT ${CUSTOMER_COLUMNS} FROM customers c WHERE c.id = $1 AND c.deleted_at IS NULL`,
      [id],
    );
    return rows[0] ?? null;
  }

  /** Otro cliente con el mismo documento. */
  async findByDocument(
    type: string,
    number: string,
    excludeId: string | null,
  ): Promise<CustomerView | null> {
    const rows = await this.db.query<CustomerView[]>(
      `SELECT ${CUSTOMER_COLUMNS} FROM customers c
        WHERE c.deleted_at IS NULL AND c.document_type = $1
          AND upper(c.document_number) = upper($2) AND ($3::uuid IS NULL OR c.id <> $3)`,
      [type, number, excludeId],
    );
    return rows[0] ?? null;
  }

  async create(data: CustomerData, actorId: string): Promise<string> {
    const id = new UUID().getValue();
    await this.db.query(
      `INSERT INTO customers (id, type, name, document_type, document_number, contact_name,
                              phone, email, locality, notes, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)`,
      [id, ...customerValues(data), actorId],
    );
    return id;
  }

  async update(id: string, data: CustomerData, actorId: string): Promise<void> {
    await this.db.query(
      `UPDATE customers
          SET type = $2, name = $3, document_type = $4, document_number = $5, contact_name = $6,
              phone = $7, email = $8, locality = $9, notes = $10, updated_by = $11, updated_at = now()
        WHERE id = $1`,
      [id, ...customerValues(data), actorId],
    );
  }

  /** Ventas (también anuladas) y reservas del cliente. */
  async countUses(
    id: string,
  ): Promise<{ sales: number; reservations: number }> {
    const [row] = await this.db.query<
      { sales: number; reservations: number }[]
    >(
      `SELECT (SELECT COUNT(*)::int FROM sales WHERE customer_id = $1) AS sales,
              (SELECT COUNT(*)::int FROM animal_reservations
                WHERE customer_id = $1 AND deleted_at IS NULL) AS reservations`,
      [id],
    );
    return row;
  }

  async softDelete(
    table: 'customers' | 'sellers',
    id: string,
    actorId: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE ${table} SET deleted_at = now(), updated_at = now(), updated_by = $2 WHERE id = $1`,
      [id, actorId],
    );
  }

  // ---------- Vendedores ----------

  async findSellers(isActive?: boolean): Promise<SellerView[]> {
    const where = new SqlConditions()
      .add('deleted_at IS NULL')
      .equals('is_active', isActive);
    return this.db.query<SellerView[]>(
      `SELECT ${SELLER_COLUMNS} FROM sellers ${where.toString()} ORDER BY name`,
      where.params,
    );
  }

  async findSeller(id: string): Promise<SellerView | null> {
    const rows = await this.db.query<SellerView[]>(
      `SELECT ${SELLER_COLUMNS} FROM sellers WHERE id = $1 AND deleted_at IS NULL`,
      [id],
    );
    return rows[0] ?? null;
  }

  async sellerNameExists(
    name: string,
    excludeId: string | null,
  ): Promise<boolean> {
    const rows = await this.db.query<unknown[]>(
      `SELECT 1 FROM sellers
        WHERE deleted_at IS NULL AND lower(name) = lower($1) AND ($2::uuid IS NULL OR id <> $2)`,
      [name, excludeId],
    );
    return rows.length > 0;
  }

  async createSeller(data: SellerData, actorId: string): Promise<string> {
    const id = new UUID().getValue();
    await this.db.query(
      `INSERT INTO sellers (id, name, phone, commission_type, commission_value, is_active, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
      [id, ...sellerValues(data), actorId],
    );
    return id;
  }

  async updateSeller(
    id: string,
    data: SellerData,
    actorId: string,
  ): Promise<void> {
    await this.db.query(
      `UPDATE sellers
          SET name = $2, phone = $3, commission_type = $4, commission_value = $5, is_active = $6,
              updated_by = $7, updated_at = now()
        WHERE id = $1`,
      [id, ...sellerValues(data), actorId],
    );
  }

  async countSellerSales(id: string): Promise<number> {
    const [row] = await this.db.query<{ total: number }[]>(
      `SELECT COUNT(*)::int AS total FROM sales WHERE seller_id = $1`,
      [id],
    );
    return row.total;
  }
}

const customerValues = (d: CustomerData) => [
  d.type,
  d.name,
  d.documentType,
  d.documentNumber,
  d.contactName,
  d.phone,
  d.email,
  d.locality,
  d.notes,
];

const sellerValues = (d: SellerData) => [
  d.name,
  d.phone,
  d.commissionType,
  d.commissionValue,
  d.isActive,
];
