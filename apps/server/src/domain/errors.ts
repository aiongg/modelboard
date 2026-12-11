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
