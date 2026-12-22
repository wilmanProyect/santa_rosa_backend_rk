import { escapeLike } from '@shared/infrastructure/persistence/escape-like';

/** Arma un WHERE con parámetros numerados ($1, $2...). */
export class SqlConditions {
  readonly params: unknown[] = [];
  private readonly conditions: string[] = [];

  /** Agrega un parámetro y devuelve su marcador. */
  param(value: unknown): string {
    this.params.push(value);
    return `$${this.params.length}`;
  }

  /** Agrega la condición si el valor está definido. */
  when<T>(value: T | null | undefined, condition: (value: T) => string): this {
    if (value !== undefined && value !== null) {
      this.conditions.push(condition(value));
    }
    return this;
  }

  /** Condición `columna = valor`, si el valor está definido. */
  equals(column: string, value: unknown): this {
    return this.when(value, (v) => `${column} = ${this.param(v)}`);
  }

  /** Alguna de las columnas contiene el texto. */
  search(text: string | undefined, columns: string[]): this {
    const term = text?.trim();
    return this.when(term || undefined, (t) => {
      const marker = this.param(`%${escapeLike(t)}%`);
      return `(${columns.map((c) => `${c} ILIKE ${marker}`).join(' OR ')})`;
    });
  }

  add(condition: string): this {
    this.conditions.push(condition);
    return this;
  }

  toString(): string {
    return this.conditions.length
      ? `WHERE ${this.conditions.join(' AND ')}`
      : '';
  }
}

/** Datos mínimos de un animal, como JSON. */
export const animalRefSql = (alias: string) =>
  `json_build_object('id', ${alias}.id, 'earTag', ${alias}.ear_tag, 'name', ${alias}.name,
                     'species', ${alias}.species, 'sex', ${alias}.sex)`;
