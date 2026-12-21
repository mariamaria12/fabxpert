import type { PersonDto } from '@fabxpert/shared';
import { matchesSearchText } from '@/utils/searchText';

/**
 * Case- and diacritic-insensitive: "stefan" finds "Ștefan".
 * TODO: switch to server-side ?search= when Person list API supports it.
 */
export function personMatchesSearch(person: PersonDto, query: string): boolean {
  const fields = [
    `${person.firstName} ${person.lastName}`,
    `${person.lastName} ${person.firstName}`,
    person.email ?? '',
    person.phone ?? '',
    person.employeeRole?.name ?? '',
  ];

  return fields.some((field) => matchesSearchText(field, query));
}

export function paginateSlice<T>(items: T[], page: number, pageSize: number): T[] {
  const start = (page - 1) * pageSize;
  return items.slice(start, start + pageSize);
}
