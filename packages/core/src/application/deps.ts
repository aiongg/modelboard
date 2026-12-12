import type {
  AccountDirectory,
  ChatSearch,
  Clock,
  EventPublisher,
  FileSystem,
  GithubSource,
  GitSource,
  QuotaSource,
  Repositories,
  TextSearch,
  TransactionRunner,
  TranscriptReader,
} from '../domain/ports.ts';

/** Everything the use cases need; each factory takes the parts it uses. */
export interface CoreDeps {
  /** Repositories outside any transaction, for reads. */
  repos: Repositories;
  tx: TransactionRunner;
  clock: Clock;
  events: EventPublisher;
  fs: FileSystem;
  textSearch: TextSearch;
  accounts: AccountDirectory;
  quota: QuotaSource;
  chatSearch: ChatSearch;
  github: GithubSource;
  transcripts: TranscriptReader;
  git: GitSource;
}
