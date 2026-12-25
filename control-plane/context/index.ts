export { ContextService } from './context-service.ts';
export { ContextConsolidationScheduler } from './context-consolidation-scheduler.ts';
export type {
  ContextConsolidationRun,
  ContextConsolidationSchedulerOptions,
} from './context-consolidation-scheduler.ts';
export type {
  ContextConsolidationOptions,
  ContextConsolidationResult,
  ContextEntryRecord,
  ContextEntryVersionRecord,
  ContextMemoryAccess,
  ContextProjectionOptions,
  ContextProjectionResult,
  ContextRetrievalOptions,
  ContextRetrievalTrace,
  ContextRetrievalTraceEntry,
  ContextScope,
  ContextSelection,
  ContextSensitivity,
  ContextServiceContext,
  ContextWriteInput,
  MemoryAuthority,
  MemoryCategory,
  MemoryClass,
  MemoryVerificationStatus,
  RetrievalStrategy,
} from './context-types.ts';
export {
  CONTEXT_SCOPES,
  CONTEXT_SENSITIVITIES,
  MEMORY_AUTHORITIES,
  MEMORY_CATEGORIES,
  MEMORY_CLASSES,
  MEMORY_VERIFICATION_STATUSES,
  RETRIEVAL_STRATEGIES,
} from './context-types.ts';
export {
  buildRepositoryContext,
  buildRepositoryIndex,
  extractExports,
  extractImports,
  extractSymbols,
  searchRepositoryIndex,
} from './repository-index.ts';
export type {
  RepositoryContextBundle,
  RepositoryContextFile,
  RepositoryContextOptions,
  RepositoryIndex,
  RepositoryIndexOptions,
  RepositoryIndexedFile,
} from './repository-index.ts';
export {
  REPOSITORY_CONTEXT_VERSION,
  REPOSITORY_CONTEXT_MAX_FILES,
  REPOSITORY_CONTEXT_MAX_CHARS,
  REPOSITORY_CONTEXT_MAX_PROMPT_CHARS,
  REPOSITORY_CONTEXT_MAX_FILE_BYTES,
  REPOSITORY_CONTEXT_MAX_TOTAL_BYTES,
  buildRepositoryContextPackage,
} from './repository-context-package.ts';
export type {
  RepositoryContextPackage,
  RepositoryContextPackageOptions,
  RepositoryContextPackageResult,
  RepositoryContextEvidence,
} from './repository-context-package.ts';
