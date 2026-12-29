export type CollectionType = 'works' | 'vibe' | 'opensource' | 'articles';

export type ItemStatus =
  | 'draft'
  | 'generating'
  | 'qa_failed'
  | 'needs_decision'
  | 'in_review'
  | 'revising'
  | 'approved'
  | 'synced'
  | 'published'
  | 'archived';

export interface RelationLink {
  type: 'references' | 'applied_in' | 'related' | 'series' | 'planned_extension';
  targetCollection?: CollectionType;
  targetSlug: string;
  label?: string;
}

export interface QaReport {
  passed: boolean;
  checkedAt: string;
  schemaErrors: string[];
  scriptIssues: string[];
  warnings: string[];
}

export interface StudioItem {
  id: string;
  collection: CollectionType;
  slug: string;
  title: string;
  subtitle: string | null;
  taxonomy: string | null;
  affiliate: string | null;
  date: string | null;
  summary: string;
  tags: string[];
  legacySlugs: string[];
  relations: RelationLink[];
  extra: Record<string, any>;
  status: ItemStatus;
  hasPreview: boolean;
  previewUrl: string | null;
  coverUrl?: string | null;
  assetCount: number;
  qaPassed: boolean | null;
  qaReport: QaReport | null;
  lastConversationId: string | null;
  sourceOrigin: string | null;
  reviewNote: string | null;
  displayOrder: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface AssetInfo {
  name: string;
  relPath: string;
  sizeBytes: number;
  ext: string;
}

export interface BacklinkInfo {
  fromCollection: CollectionType;
  fromSlug: string;
  fromTitle: string;
  type: string;
  label?: string;
}

export interface ItemDetailResponse {
  item: StudioItem;
  frontmatter: Record<string, any>;
  mdxBody: string;
  rawMdx: string;
  vibeCode: string | null;
  assets: AssetInfo[];
  backlinks: BacklinkInfo[];
  relatedProposals: EvolutionProposal[];
  recentJobs: AgentJob[];
}

export interface AgentJob {
  id: string;
  kind: 'create' | 'revise' | 'evolve';
  collection: CollectionType | null;
  target_slug: string | null;
  skill_id: string | null;
  model_id: string;
  prompt: string;
  source_path: string | null;
  status: 'queued' | 'running' | 'completed' | 'qa_failed' | 'failed' | 'cancelled';
  conversation_id: string | null;
  workspace_dir: string | null;
  result_json: string | null;
  error_text: string | null;
  usage_json: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface JobEventItem {
  id?: number;
  eventType: string;
  payload: Record<string, any>;
  createdAt: string;
}

export interface EvolutionProposal {
  id: string;
  skill_id: string;
  job_id: string | null;
  source_slug: string | null;
  title: string;
  blind_spot: string;
  evidence: string | null;
  target_layer: string;
  target_file: string;
  proposed_change: string;
  anti_bloat_note: string | null;
  status: 'pending' | 'promoting' | 'promoted' | 'dismissed' | 'rolled_back';
  backup_path: string | null;
  diff_text: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface EvolutionCluster {
  clusterId: string;
  tier: 'must' | 'optional' | 'skip';
  tierLabel: string;
  skillId: string;
  targetFile: string;
  plainTitle: string;
  problemPlain: string;
  withoutIt: string;
  withIt: string;
  hitCount: number;
  sourceSlugs: string[];
  memberIds: string[];
  members: Array<{ id: string; sourceSlug: string | null; title: string; targetFile: string }>;
  mergedDirective: string;
}

export type PromotionPhase =
  | 'queued'
  | 'backing_up'
  | 'running'
  | 'diffing'
  | 'completed'
  | 'failed';

export interface PromotionTask {
  taskId: string;
  clusterId: string | null;
  proposalIds: string[];
  skillId: string;
  title: string;
  modelId: string;
  phase: PromotionPhase;
  statusMessage: string;
  logs: Array<{ at: string; text: string }>;
  startedAt: string;
  finishedAt: string | null;
  diffText: string | null;
  backupPath: string | null;
  error: string | null;
  promotedCount: number;
}

export interface EvolutionDigestResponse {
  totalPending: number;
  clusters: EvolutionCluster[];
  counts: { must: number; optional: number; skip: number };
  activeTasks: PromotionTask[];
}

export interface SkillOverview {
  id: string;
  name: string;
  path: string;
  collections: string[];
  supportsEvolution: boolean;
  description: string;
  exists: boolean;
  totalLines: number;
  files: Array<{ relPath: string; lines: number; bytes: number }>;
}

export interface SyncBatch {
  id: string;
  branch_name: string;
  item_slugs_json: string;
  commit_hash: string | null;
  diff_summary: string | null;
  changes_draft: string | null;
  stage: 'synced_local' | 'pushed_branch' | 'released_main';
  created_at: string;
  updated_at: string;
  removed_slugs_json?: string | null;
  cumulative_count?: number | null;
  batch_kind?: string | null;
  stale?: boolean;
  staleReasons?: string[];
  branchExists?: boolean;
  isLatestPending?: boolean;
}

export interface PendingRemovalItem {
  key: string;
  collection: string;
  slug: string;
  title: string;
  currentStatus: string;
}

export interface RepoStatus {
  exists: boolean;
  repoPath: string;
  currentBranch: string;
  headCommit?: string;
  dirtyFiles: string[];
  aheadOfOriginMain: number;
  behindOfOriginMain?: number;
  contentBranches: string[];
  liveItemCount: number;
  pendingRemovals: PendingRemovalItem[];
  dirtyLiveKeys?: string[];
  orderChanged?: boolean;
  llmsChanged?: boolean;
  labChanged?: boolean;
  siteUrl?: string;
  preflightWarnings?: string[];
  icpGuardNote: string;
}

export interface ReservedQueueItem {
  id: string;
  zone: string;
  name: string;
  date: string;
  inputMode: string;
  track: string;
  taxonomy: string;
  ndaCaution: boolean;
  status: 'pending' | 'translating' | 'converted' | 'dismissed' | string;
  convertedCollection?: string | null;
  convertedSlug?: string | null;
  paths: string[];
  summary: string;
}

export interface ReservedQueueResponse {
  schemaVersion?: string;
  generatedAt?: string;
  purpose?: string;
  policy?: {
    nasReadOnly: boolean;
    nasRoot: string;
    requireUserConfirmationBeforeIngest: boolean;
  };
  metaCaseStudySeed?: {
    id: string;
    slug: string;
    title: string;
    taxonomy: string;
    affiliate: string;
    status: string;
    seedDoc: string;
    note: string;
  } | null;
  items: ReservedQueueItem[];
}

export interface CategoryInfo {
  name: string;
  sortOrder: number;
}

export interface HealthResponse {
  ok: boolean;
  studio: string;
  bind: string;
  agyAvailable: boolean;
  agyVersion: string | null;
  counts: Array<{ collection: CollectionType; status: ItemStatus; cnt: number }>;
  pendingEvolutionCount: number;
  activeJobsCount: number;
  reservedQueueCount: number;
  pendingTranslateCount?: number;
  reservedQueueTotal?: number;
  reservedQueueConverted?: number;
  categories?: CategoryInfo[];
  taxonomies: string[];
  statuses: ItemStatus[];
  collections: CollectionType[];
  registry: {
    skills: Array<{
      id: string;
      name: string;
      path: string;
      collections: string[];
      supportsEvolution: boolean;
      description: string;
    }>;
    models: Array<{ id: string; label: string; recommended?: boolean }>;
  };
}

export type SiteVerifyTarget = 'auto' | 'production' | 'esa_debug';

export type RemoteSiteStatus =
  | 'reachable'
  | 'auth_expired'
  | 'dns_pending'
  | 'unreachable'
  | 'unconfigured';

export type ItemPresenceState =
  | 'live_verified'
  | 'live_missing'
  | 'local_ready_remote_blocked'
  | 'pending_push'
  | 'missing_in_site';

export interface SiteItemVerification {
  key: string;
  collection: CollectionType;
  slug: string;
  inManifest: boolean;
  inDist: boolean;
  localSiteUrl: string;
  localStaticUrl: string;
  remoteStatus: 'live_ok' | 'live_missing' | 'auth_expired' | 'dns_pending' | 'unreachable' | 'skipped';
  remoteHttpStatus: number | null;
  remoteSiteUrl: string | null;
  remoteStaticUrl: string | null;
  presenceState: ItemPresenceState;
  detail: string;
}

export interface SiteVerificationSettings {
  verifyTarget: SiteVerifyTarget;
  productionUrl: string;
  esaDebugUrl: string;
  esaConsoleUrl: string;
  hasEsaAuthParams: boolean;
}

export interface SiteVerificationReport {
  checkedAt: string;
  settings: SiteVerificationSettings;
  localSite: {
    distReady: boolean;
    distStale: boolean;
    distBuiltAt: string | null;
    manifestCount: number;
    aheadOfOriginMain: number;
    homeUrl: string;
    labUrl: string;
  };
  remoteSite: {
    probedTarget: 'production' | 'esa_debug';
    probedOrigin: string;
    status: RemoteSiteStatus;
    httpStatus: number | null;
    llmsReachable: boolean | null;
    message: string;
    openUrl: string | null;
  };
  summary: {
    totalPublished: number;
    liveVerifiedCount: number;
    liveMissingCount: number;
    localReadyCount: number;
    missingInSiteCount: number;
  };
  items: Record<string, SiteItemVerification>;
}

export type LabSlideGroup = 'studio' | 'products' | 'about';
export type LabEmblemType = 'meon-mark' | 'aperture' | 'grid-cube' | 'about-mark';

export interface LabGlyphPalette {
  bg: string;
  ink: string;
  mid: string;
  accent: string;
  dim: string;
}

export interface LabMetric {
  value: string;
  label: string;
}

export interface LabPrinciple {
  title: string;
  desc: string;
}

export interface LabSlideConfig {
  id: string;
  group: LabSlideGroup;
  visible: boolean;
  sortOrder: number;
  name: string;
  indexTag?: string;
  detailTag?: string;
  headline?: string;
  summary: string;
  statusText?: string;
  statusLive?: boolean;
  iconSrc?: string;
  emblem?: LabEmblemType;
  fieldWord: string;
  fieldSeed: number;
  metrics?: LabMetric[];
  principles?: LabPrinciple[];
  link?: { label: string; href: string };
  palette: { light: LabGlyphPalette; dark: LabGlyphPalette };
}

export interface LabSlidesResponse {
  slides: LabSlideConfig[];
  labChanged: boolean;
  visibleCount: number;
  hiddenCount: number;
}
