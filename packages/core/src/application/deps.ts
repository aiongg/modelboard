import type {
  AccountDirectory,
  BoardEventPublisher,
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
  /** The owner's board: closing a task takes it off. */
  boardEvents: BoardEventPublisher;
  fs: FileSystem;
  textSearch: TextSearch;
  accounts: AccountDirectory;
  quota: QuotaSource;
  chatSearch: ChatSearch;
  github: GithubSource;
  transcripts: TranscriptReader;
  git: GitSource;
}
