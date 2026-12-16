export class DomainError extends Error {}

export class NotFoundError extends DomainError {
  constructor(
    readonly entity: string,
    readonly id: string,
  ) {
    super(`${entity} ${id} not found`);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends DomainError {
  constructor(
    readonly entity: string,
    readonly id: string,
    reason: string,
  ) {
    super(`${entity} ${id} conflicts: ${reason}`);
    this.name = 'ConflictError';
  }
}

/** Input that is well-formed but breaks a domain rule (e.g. new data for an agent item). */
export class InvalidInputError extends DomainError {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidInputError';
  }
}

/** A tool the feature needs is missing or broken on this machine (e.g. `rg` for text search). */
export class UnavailableError extends DomainError {
  constructor(message: string) {
    super(message);
    this.name = 'UnavailableError';
  }
}

/** A filesystem path outside the home directory or project folder, after resolving symlinks. */
export class PathNotAllowedError extends DomainError {
  constructor(
    readonly path: string,
    within = 'the home directory',
  ) {
    super(`${path} is outside ${within}`);
    this.name = 'PathNotAllowedError';
  }
}

/** A write based on an older version of the item than the stored one. */
export class StaleVersionError extends DomainError {
  constructor(
    readonly id: string,
    readonly version: string,
  ) {
    super(`item ${id} changed since version ${version}`);
    this.name = 'StaleVersionError';
  }
}

/** Meaning-based search can't answer now (no model, no memory, too slow); keywords still work. */
export class SemanticUnavailableError extends DomainError {
  constructor(message: string) {
    super(message);
    this.name = 'SemanticUnavailableError';
  }
}

/** Another process held the database's write lock for longer than a write waits. */
export class DatabaseBusyError extends UnavailableError {
  constructor(options?: ErrorOptions) {
    super(
      'The database was busy for too long, so this write was rolled back. The call is safe to repeat.',
    );
    if (options?.cause !== undefined) this.cause = options.cause;
    this.name = 'DatabaseBusyError';
  }
}
