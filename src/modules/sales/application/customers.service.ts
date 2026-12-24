import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DomainError } from '@shared/domain/errors/domain.error';
import { CustomerType } from '../domain/sales.enums';
import {
  CustomerData,
  CustomerRepository,
  SellerUser,
} from '../infrastructure/persistence/customer.repository';
import type {
  CreateCustomerDto,
  CreateSellerDto,
  ListCustomersQueryDto,
  UpdateCustomerDto,
  UpdateSellerDto,
} from './dtos/customer.dto';
import type { CustomerView, SellerView } from './sales.views';

/** Texto sin espacios sobrantes; vacío equivale a no tener dato. */
export const cleanText = (value: string | null | undefined) =>
  value?.trim() || null;

/** Valor nuevo si se envió (null lo borra) o el actual si se omitió. */
const pick = (next: string | null | undefined, current: string | null) =>
  next === undefined ? current : cleanText(next);

function requiredName(name: string): string {
  const clean = name.trim();
  if (!clean) throw new DomainError('Indique el nombre');
  return clean;
}

@Injectable()
export class CustomersService {
  constructor(private readonly repository: CustomerRepository) {}

  // ---------- Clientes ----------

  list(query: ListCustomersQueryDto) {
    return this.repository.findPaginated(query, query);
  }

  async get(id: string): Promise<CustomerView> {
    const customer = await this.repository.findById(id);
    if (!customer) throw new NotFoundException('Cliente no encontrado');
    return customer;
  }

  async create(actorId: string, dto: CreateCustomerDto): Promise<CustomerView> {
    const data = this.customerData(dto);
    await this.assertDocument(data, null);
    return this.get(await this.repository.create(data, actorId));
  }

  async update(
    actorId: string,
    id: string,
    dto: UpdateCustomerDto,
  ): Promise<CustomerView> {
    const data = this.customerData(dto, await this.get(id));
    await this.assertDocument(data, id);
    await this.repository.update(id, data, actorId);
    return this.get(id);
  }

  async remove(actorId: string, id: string): Promise<void> {
    await this.get(id);
    const uses = await this.repository.countUses(id);
    if (uses.sales > 0 || uses.reservations > 0) {
      throw new ConflictException(
        `No se puede eliminar el cliente: tiene ${uses.sales} venta(s) y ${uses.reservations} reserva(s)`,
      );
    }
    await this.repository.softDelete('customers', id, actorId);
  }

  private customerData(
    dto: UpdateCustomerDto,
    current?: CustomerView,
  ): CustomerData {
    const text = (
      field:
        | 'documentNumber'
        | 'contactName'
        | 'phone'
        | 'email'
        | 'locality'
        | 'notes',
    ) => pick(dto[field], current?.[field] ?? null);
    const documentNumber = text('documentNumber');
    const documentType =
      dto.documentType === undefined
        ? (current?.documentType ?? null)
        : dto.documentType;
    if (documentNumber && !documentType) {
      throw new DomainError('Indique el tipo de documento (CI, NIT u otro)');
    }
    return {
      type: dto.type ?? current?.type ?? CustomerType.PERSON,
      name: requiredName(dto.name ?? current?.name ?? ''),
      documentNumber,
      // Sin número no hay documento: el tipo solo no dice nada.
      documentType: documentNumber ? documentType : null,
      contactName: text('contactName'),
      phone: text('phone'),
      email: text('email'),
      locality: text('locality'),
      notes: text('notes'),
    };
  }

  private async assertDocument(
    data: CustomerData,
    excludeId: string | null,
  ): Promise<void> {
    if (!data.documentType || !data.documentNumber) return;
    const other = await this.repository.findByDocument(
      data.documentType,
      data.documentNumber,
      excludeId,
    );
    if (other) {
      throw new ConflictException(
        `Ya existe un cliente con ese documento: ${other.name}`,
      );
    }
  }

  // ---------- Vendedores ----------

  listSellers(isActive?: boolean): Promise<SellerView[]> {
    return this.repository.findSellers(isActive);
  }

  /** Vendedor activo con el que vende este usuario; nulo si no es vendedor. */
  sellerOfUser(userId: string): Promise<SellerView | null> {
    return this.repository.findSellerByUser(userId);
  }

  async getSeller(id: string): Promise<SellerView> {
    const seller = await this.repository.findSeller(id);
    if (!seller) throw new NotFoundException('Vendedor no encontrado');
    return seller;
  }

  /** Asigna un usuario del sistema como vendedor y le da el rol Vendedor. */
  async createSeller(
    actorId: string,
    dto: CreateSellerDto,
  ): Promise<SellerView> {
    const user = await this.sellerUser(dto.userId, null);
    return this.getSeller(
      await this.repository.createSeller(
        { userId: user.id, name: user.name, phone: user.phone, isActive: true },
        actorId,
      ),
    );
  }

  /** Cambia el usuario o lo activa/desactiva; las ventas hechas no cambian. */
  async updateSeller(
    actorId: string,
    id: string,
    dto: UpdateSellerDto,
  ): Promise<SellerView> {
    const current = await this.getSeller(id);
    const userId = dto.userId ?? current.user?.id;
    if (!userId) {
      throw new DomainError(
        'Este vendedor no tiene usuario: elija el usuario del sistema con el que vende',
      );
    }
    const user =
      userId === current.user?.id
        ? await this.sellerUser(userId, id, false)
        : await this.sellerUser(userId, id);
    const isActive = dto.isActive ?? current.isActive;
    if (isActive && !user.isActive) {
      throw new DomainError(
        `El usuario de ${user.name} está inactivo: actívelo antes de activar el vendedor`,
      );
    }
    await this.repository.updateSeller(
      id,
      { userId, name: user.name, phone: user.phone, isActive },
      current.user?.id ?? null,
      actorId,
    );
    return this.getSeller(id);
  }

  async removeSeller(actorId: string, id: string): Promise<void> {
    const seller = await this.getSeller(id);
    const sales = await this.repository.countSellerSales(id);
    if (sales > 0) {
      throw new ConflictException(
        `No se puede eliminar el vendedor: tiene ${sales} venta(s). Desactívelo para que no aparezca en las ventas nuevas.`,
      );
    }
    await this.repository.removeSeller(id, seller.user?.id ?? null, actorId);
  }

  /** El usuario existe, no es vendedor de otro y (si se pide) está activo. */
  private async sellerUser(
    userId: string,
    excludeId: string | null,
    mustBeActive = true,
  ): Promise<SellerUser> {
    const user = await this.repository.findSellerUser(userId);
    if (!user) throw new NotFoundException('Usuario no encontrado');
    if (mustBeActive && !user.isActive) {
      throw new DomainError(`El usuario de ${user.name} está inactivo`);
    }
    const other = await this.repository.sellerUsingUser(userId, excludeId);
    if (other) {
      throw new ConflictException(`${user.name} ya es vendedor`);
    }
    return user;
  }
}
