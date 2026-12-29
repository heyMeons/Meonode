import type {
  AgentJob,
  CategoryInfo,
  CollectionType,
  EvolutionDigestResponse,
  EvolutionProposal,
  HealthResponse,
  ItemDetailResponse,
  ItemStatus,
  JobEventItem,
  LabSlideConfig,
  LabSlidesResponse,
  PromotionTask,
  QaReport,
  RepoStatus,
  ReservedQueueResponse,
  SiteVerificationReport,
  SiteVerifyTarget,
  SkillOverview,
  StudioItem,
  SyncBatch,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export const api = {
  health: () => request<HealthResponse>('/api/health'),

  listCategories: () => request<{ categories: CategoryInfo[] }>('/api/categories'),

  createCategory: (name: string) =>
    request<{ category: CategoryInfo; categories: CategoryInfo[] }>('/api/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),

  renameCategory: (name: string, newName: string) =>
    request<{ categories: CategoryInfo[]; updatedItems: number }>(
      `/api/categories/${encodeURIComponent(name)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newName }),
      }
    ),

  reorderCategories: (names: string[]) =>
    request<{ categories: CategoryInfo[] }>('/api/categories/reorder', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ names }),
    }),

  deleteCategory: (name: string) =>
    request<{ categories: CategoryInfo[]; movedToUncategorized: number }>(
      `/api/categories/${encodeURIComponent(name)}`,
      { method: 'DELETE' }
    ),

  intakeQueue: () => request<ReservedQueueResponse>('/api/intake-queue'),

  dismissIntakeQueueItem: (id: string) =>
    request<{ ok: boolean; id: string }>(`/api/intake-queue/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  metaCase: () =>
    request<{
      seedPath: string;
      archiveDir: string;
      seedMarkdown: string | null;
      archiveFiles: string[];
    }>('/api/meta-case'),

  listItems: (params?: {
    collection?: CollectionType;
    status?: ItemStatus;
    taxonomy?: string;
    q?: string;
  }) => {
    const sp = new URLSearchParams();
    if (params?.collection) sp.set('collection', params.collection);
    if (params?.status) sp.set('status', params.status);
    if (params?.taxonomy) sp.set('taxonomy', params.taxonomy);
    if (params?.q) sp.set('q', params.q);
    const qs = sp.toString();
    return request<{ items: StudioItem[] }>(`/api/items${qs ? `?${qs}` : ''}`);
  },

  createItem: (payload: Record<string, unknown>) =>
    request<{ item: StudioItem }>('/api/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getItemDetail: (collection: CollectionType, slug: string) =>
    request<ItemDetailResponse>(`/api/items/${collection}/${encodeURIComponent(slug)}`),

  updateItem: (
    collection: CollectionType,
    slug: string,
    payload: {
      frontmatter?: Record<string, unknown>;
      mdxBody?: string;
      vibeCode?: string;
      reviewNote?: string;
    }
  ) =>
    request<{ item: StudioItem; qa: QaReport }>(
      `/api/items/${collection}/${encodeURIComponent(slug)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),

  updateStatus: (
    collection: CollectionType,
    slug: string,
    status: ItemStatus,
    reviewNote?: string
  ) =>
    request<{ item: StudioItem }>(
      `/api/items/${collection}/${encodeURIComponent(slug)}/status`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, reviewNote }),
      }
    ),

  toggleFeatured: (
    collection: CollectionType,
    slug: string,
    featured: boolean
  ) =>
    request<{ item: StudioItem; llms?: { featuredCount: number; updatedAt: string } | null }>(
      `/api/items/${collection}/${encodeURIComponent(slug)}/featured`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ featured }),
      }
    ),

  updateItemTaxonomy: (
    collection: CollectionType,
    slug: string,
    taxonomy: string | null
  ) =>
    request<{ item: StudioItem; categories: CategoryInfo[] }>(
      `/api/items/${collection}/${encodeURIComponent(slug)}/taxonomy`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ taxonomy }),
      }
    ),

  batchUpdateStatus: (
    items: Array<{ collection: CollectionType; slug: string }>,
    status: ItemStatus,
    reviewNote?: string
  ) =>
    request<{ ok: boolean; updatedCount: number }>('/api/items/batch-status', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items, status, reviewNote }),
    }),

  reorderItems: (items: Array<{ collection: CollectionType; slug: string }>) =>
    request<{ ok: boolean; updatedCount: number }>('/api/items/reorder', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    }),

  resetDisplayOrder: (collections?: CollectionType[], status: ItemStatus = 'published') =>
    request<{ ok: boolean; updatedCount: number }>('/api/items/reorder', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reset: true, collections, status }),
    }),

  getLlms: () =>
    request<{
      llms: string;
      llmsFull: string;
      featuredCount: number;
      featuredItems: Array<{ collection: string; slug: string; title: string; date: string | null }>;
      stats: { works: number; articles: number; lab: number; total: number; clientsApprox: number };
      updatedAt: string;
      exportPaths: { llms: string; llmsFull: string };
    }>('/api/llms'),

  exportLlms: () =>
    request<{
      llms: string;
      featuredCount: number;
      updatedAt: string;
      exportPaths: { llms: string; llmsFull: string };
    }>('/api/llms/export', { method: 'POST' }),

  runQa: (collection: CollectionType, slug: string) =>
    request<{ qa: QaReport; item: StudioItem }>(
      `/api/items/${collection}/${encodeURIComponent(slug)}/qa`,
      { method: 'POST' }
    ),

  deleteItem: (collection: CollectionType, slug: string) =>
    request<{ ok: true; collection: CollectionType; slug: string; trashPath: string }>(
      `/api/items/${collection}/${encodeURIComponent(slug)}`,
      { method: 'DELETE' }
    ),

  listJobs: () => request<{ jobs: AgentJob[] }>('/api/jobs'),

  getJob: (jobId: string) =>
    request<{ job: AgentJob; events: JobEventItem[] }>(`/api/jobs/${jobId}`),

  startJobForm: (form: FormData) =>
    request<{ job: AgentJob }>('/api/jobs', {
      method: 'POST',
      body: form,
    }),

  startJobJson: (payload: Record<string, unknown>) =>
    request<{ job: AgentJob }>('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  cancelJob: (jobId: string) =>
    request<{ ok: boolean }>(`/api/jobs/${jobId}/cancel`, { method: 'POST' }),

  listSkills: () => request<{ skills: SkillOverview[] }>('/api/skills'),

  listEvolution: (status?: string) =>
    request<{ proposals: EvolutionProposal[] }>(
      `/api/evolution${status ? `?status=${status}` : ''}`
    ),

  evolutionDigest: () => request<EvolutionDigestResponse>('/api/evolution/digest'),

  promoteEvolutionCluster: (clusterId: string, modelId?: string) =>
    request<{ task: PromotionTask }>('/api/evolution/clusters/promote', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clusterId, modelId }),
    }),

  dismissEvolutionCluster: (payload: { ids?: string[]; dismissAllSkip?: boolean }) =>
    request<{ dismissedCount: number }>('/api/evolution/clusters/dismiss', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  createEvolution: (payload: Record<string, unknown>) =>
    request<{ proposal: EvolutionProposal }>('/api/evolution', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  promoteEvolution: (id: string, modelId?: string) =>
    request<{ task: PromotionTask }>(`/api/evolution/${id}/promote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId }),
    }),

  dismissEvolution: (id: string) =>
    request<{ proposal: EvolutionProposal }>(`/api/evolution/${id}/dismiss`, {
      method: 'POST',
    }),

  rollbackEvolution: (id: string) =>
    request<{ proposal: EvolutionProposal }>(`/api/evolution/${id}/rollback`, {
      method: 'POST',
    }),

  publishStatus: () =>
    request<{ repo: RepoStatus; batches: SyncBatch[] }>('/api/publish/status'),

  syncBatch: (
    targets: Array<{ collection: CollectionType; slug: string }>,
    branchSuffix?: string,
    allowReconcile?: boolean
  ) =>
    request<{ batch: SyncBatch }>('/api/publish/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targets, branchSuffix, allowReconcile: Boolean(allowReconcile) }),
    }),

  pushContentBranch: (batchId: string) =>
    request<{ batch: SyncBatch }>(`/api/publish/${encodeURIComponent(batchId)}/push-branch`, {
      method: 'POST',
    }),

  releaseMain: (batchId: string) =>
    request<{ batch: SyncBatch }>(`/api/publish/${encodeURIComponent(batchId)}/release-main`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmed: true }),
    }),

  deletePublishBatch: (batchId: string) =>
    request<{ ok: boolean; deletedBranch: boolean; revertedCount: number }>(
      `/api/publish/${encodeURIComponent(batchId)}`,
      { method: 'DELETE' }
    ),

  siteVerify: (force?: boolean) =>
    request<SiteVerificationReport>(`/api/site/verify${force ? '?force=1' : ''}`),

  updateSiteSettings: (payload: {
    verifyTarget?: SiteVerifyTarget;
    productionUrl?: string;
    esaDebugUrl?: string;
  }) =>
    request<SiteVerificationReport>('/api/site/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  rebuildSitePreview: () =>
    request<SiteVerificationReport>('/api/site/rebuild-preview', {
      method: 'POST',
    }),

  listLabSlides: () => request<LabSlidesResponse>('/api/lab/slides'),

  createLabSlide: (payload: Partial<LabSlideConfig>) =>
    request<LabSlidesResponse>('/api/lab/slides', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  updateLabSlide: (id: string, payload: Partial<LabSlideConfig>) =>
    request<LabSlidesResponse>(`/api/lab/slides/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  toggleLabSlideVisibility: (id: string, visible: boolean) =>
    request<LabSlidesResponse>(`/api/lab/slides/${encodeURIComponent(id)}/visibility`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visible }),
    }),

  reorderLabSlides: (ids: string[]) =>
    request<LabSlidesResponse>('/api/lab/slides/reorder', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    }),

  deleteLabSlide: (id: string) =>
    request<LabSlidesResponse>(`/api/lab/slides/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  uploadLabIcon: (id: string, file: File) => {
    const form = new FormData();
    form.append('icon', file);
    return request<{ iconSrc: string; response: LabSlidesResponse }>(
      `/api/lab/slides/${encodeURIComponent(id)}/icon`,
      {
        method: 'POST',
        body: form,
      }
    );
  },

  resetLabSlidesFromSite: () =>
    request<LabSlidesResponse>('/api/lab/slides/reset', {
      method: 'POST',
    }),
};

export type StatusFilterGroup =
  | 'all'
  | 'decision'
  | 'review'
  | 'deploy'
  | 'live'
  | 'archived'
  | 'attention';

export const STATUS_FILTER_OPTIONS: Array<{
  id: StatusFilterGroup;
  label: string;
  statuses: ItemStatus[];
}> = [
  { id: 'all', label: '全部状态', statuses: [] },
  { id: 'decision', label: '待决策', statuses: ['needs_decision'] },
  { id: 'review', label: '待审阅', statuses: ['in_review', 'draft'] },
  { id: 'deploy', label: '待部署', statuses: ['approved', 'synced'] },
  { id: 'live', label: '已上线', statuses: ['published'] },
  { id: 'archived', label: '已归档', statuses: ['archived'] },
  {
    id: 'attention',
    label: '处理中 / 异常',
    statuses: ['generating', 'revising', 'qa_failed'],
  },
];

export function matchesStatusFilter(
  status: ItemStatus,
  filter: StatusFilterGroup
): boolean {
  if (filter === 'all') return true;
  const opt = STATUS_FILTER_OPTIONS.find((o) => o.id === filter);
  return opt ? opt.statuses.includes(status) : false;
}

export const STATUS_LABELS: Record<ItemStatus, string> = {
  draft: '草稿',
  generating: '转换中',
  qa_failed: '质检未过',
  needs_decision: '待决策',
  in_review: '待审阅',
  revising: '修订中',
  approved: '待部署',
  synced: '已打包',
  published: '已上线',
  archived: '已归档',
};

export const COLLECTION_LABELS: Record<CollectionType, string> = {
  works: '深度案例',
  vibe: 'Vibe Coding',
  opensource: '开源项目',
  articles: '文章随笔',
};
