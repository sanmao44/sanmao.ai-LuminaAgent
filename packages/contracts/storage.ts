/**
 * Stable storage ports.
 *
 * These contracts describe persistence capabilities without naming IndexedDB,
 * localStorage, JSON files, a database client, or an HTTP API. Concrete DTOs
 * stay in the owning domain and are supplied to the ports as type parameters.
 */

export type StorageEntity = { id: string };

/** User-selected root for the app media library; media kinds use their own subdirectories. */
export type MediaLibrarySettings = { mediaStoragePath?: string };

export interface ConversationRepository<TConversation extends StorageEntity = StorageEntity> {
  list(): Promise<readonly TConversation[]>;
  get(id: string): Promise<TConversation | null>;
  save(conversation: TConversation): Promise<void>;
  remove(id: string): Promise<void>;
  replaceAll(conversations: readonly TConversation[]): Promise<void>;
}

export interface WorkspaceRepository<TSnapshot = unknown> {
  bootstrap(): Promise<{ offline: boolean }>;
  collect(): Promise<TSnapshot>;
  restore(snapshot: TSnapshot): Promise<void>;
}

/** Evaluated by the adapter immediately before a delayed replacement writes. */
export type StorageWriteGuard = () => boolean;

export interface AssetRepository<TAsset extends StorageEntity = StorageEntity, TGallery extends StorageEntity = TAsset, TIndex extends StorageEntity = TAsset> {
  list(extra?: TAsset[]): Promise<readonly TAsset[]>;
  listGallery(): Promise<TGallery[]>;
  saveGallery(items: readonly TGallery[]): Promise<void>;
  patchGallery(id: string, patch: Partial<TGallery>): Promise<void>;
  removeGallery(ids: readonly string[]): Promise<void>;
  replaceGallery(items: readonly TGallery[], canWrite?: StorageWriteGuard): Promise<void>;
  listIndex(): Promise<TIndex[]>;
  saveIndex(item: TIndex): Promise<void>;
  replaceIndex(items: readonly TIndex[], canWrite?: StorageWriteGuard): Promise<void>;
  listCollections(): Promise<{ id: string; name: string; color?: string; createdAt: number; updatedAt: number; builtin?: boolean }[]>;
  saveCollections(collections: readonly { id: string; name: string; color?: string; createdAt: number; updatedAt: number; builtin?: boolean }[], canWrite?: StorageWriteGuard): Promise<void>;
}

export type TaskRecord = StorageEntity & {
  createdAt: string;
  idempotencyKey?: string;
};

export type TaskInsertResult<TTask extends TaskRecord> = {
  task: TTask;
  created: boolean;
};

export type TaskPage<TTask> = {
  tasks: readonly TTask[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export interface TaskRepository<TTask extends TaskRecord = TaskRecord> {
  /** Serialized read-modify-write for domain-specific atomic transitions. */
  mutate<R>(fn: (tasks: TTask[]) => R | Promise<R>): Promise<R>;
  /** Check the current row and patch it in the same transaction. Missing row or null vetoes the write. */
  updateIf(id: string, change: (current: TTask) => Partial<TTask> | null): Promise<TTask | null>;
  find(id: string): Promise<TTask | null>;
  findByIdempotencyKey(key: string): Promise<TTask | null>;
  list(limit?: number): Promise<readonly TTask[]>;
  page(options?: {
    page?: number;
    pageSize?: number;
    defaultPageSize?: number;
    maxPageSize?: number;
    /** Restrict candidates before applying domain filters, sorting and pagination. */
    ids?: readonly string[];
    statuses?: readonly string[];
    matches?: (task: TTask) => boolean;
    compare?: (left: TTask, right: TTask) => number;
  }): Promise<TaskPage<TTask>>;
  insert(task: TTask): Promise<TaskInsertResult<TTask>>;
  update(id: string, patch: Partial<TTask>): Promise<TTask | null>;
  remove(id: string): Promise<TTask | null>;
}

export interface ProviderConfigRepository<TPublicState = unknown> {
  getPublicState(): Promise<TPublicState>;
}

/** Server-side durable provider state boundary. */
export interface ProviderStateRepository<TState = unknown> {
  read(): Promise<TState | null>;
  write(value: TState): Promise<void>;
}

/** Server-side workspace persistence boundary. */
export interface ServerWorkspaceRepository<TSnapshot = unknown> {
  read(): Promise<TSnapshot | null>;
  metadata(): Promise<{ updatedAt: number; revision: number } | null>;
  write(value: TSnapshot): Promise<void>;
}

/** Synchronous configuration port for local MCP registration. */
export interface McpConfigRepository<TServer = unknown> {
  list(): TServer[];
  save(servers: readonly TServer[]): TServer[];
}
