import { request } from './client';
import type {
  CreateHoursCategoryInput,
  HoursCategoryDto,
  UpdateHoursCategoryInput,
} from '../dto/hours-category.dto';

export function listHoursCategories(includeInactive?: boolean) {
  const query = includeInactive === true ? '?includeInactive=true' : '';
  return request<HoursCategoryDto[]>(`/hours-categories${query}`);
}

export function createHoursCategory(input: CreateHoursCategoryInput) {
  return request<HoursCategoryDto>('/hours-categories', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateHoursCategory(id: string, input: UpdateHoursCategoryInput) {
  return request<HoursCategoryDto>(`/hours-categories/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

/** Saves the order of the whole list; the first id fills the norm first. */
export function reorderHoursCategories(ids: string[]) {
  return request<HoursCategoryDto[]>('/hours-categories/order', {
    method: 'PUT',
    body: JSON.stringify({ ids }),
  });
}

export function deleteHoursCategory(id: string) {
  return request<void>(`/hours-categories/${id}`, { method: 'DELETE' });
}
