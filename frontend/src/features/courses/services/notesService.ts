import { apiService } from '@/features/auth/services/apiClient';

export interface NoteRecord {
  id: string;
  topicId: string;
  materialId?: string | null;
  type: 'student' | 'ai_generated' | 'peer_shared';
  content: string;
  isStale: boolean;
  createdAt: string;
  lastUpdatedAt: string;
  topic?: {
    id: string;
    name: string;
    unit?: { id: string; name: string; course?: { id: string; name: string } | null } | null;
  };
  material?: { id: string; title: string } | null;
}

export const notesService = {
  async list(filters: { topicId?: string; materialId?: string } = {}): Promise<NoteRecord[]> {
    const response = await apiService.get<NoteRecord[]>('/notes', { params: filters });
    return Array.isArray(response.data) ? response.data : [];
  },

  async create(input: { topicId: string; materialId?: string; content: string; type?: NoteRecord['type'] }): Promise<NoteRecord> {
    const response = await apiService.post<NoteRecord>('/notes', input);
    return response.data;
  },

  async update(id: string, content: string): Promise<NoteRecord> {
    const response = await apiService.put<NoteRecord>(`/notes/${encodeURIComponent(id)}`, { content });
    return response.data;
  },

  async remove(id: string): Promise<void> {
    await apiService.delete(`/notes/${encodeURIComponent(id)}`);
  },
};
