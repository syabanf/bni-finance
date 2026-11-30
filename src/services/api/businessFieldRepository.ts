import { api } from '@/lib/apiClient'
import type { BusinessFieldRepository } from '@/services/types'
import type { BusinessField } from '@/types'

export const apiBusinessFieldRepository: BusinessFieldRepository = {
  async list() {
    return (await api.get<{ data: BusinessField[] }>('/business-fields')).data
  },
  async create(name) {
    return api.post<BusinessField>('/business-fields', { name })
  },
  async rename(id, name) {
    return api.patch<BusinessField>(`/business-fields/${id}`, { name })
  },
  async remove(id) {
    await api.delete(`/business-fields/${id}`)
  },
}
