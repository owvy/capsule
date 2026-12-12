// Recipe: a repository that returns `null` on not-found and translates driver errors.
import { capsule, on, when } from '@gplopes/capsule';

export class NotFoundError extends Error {}
export class ConflictError extends Error {}
export class DomainError extends Error {}

interface User {
  id: string;
  email: string;
}

declare const db: {
  findUser(id: string): Promise<User>;
  insertUser(user: User): Promise<User>;
};

/** (id: string) => Promise<User | null> */
export const findUser = capsule(
  async (id: string) => db.findUser(id),
  on(NotFoundError, () => null),
);

/** (user: User) => Promise<User> — unique violations become a domain error. */
export const createUser = capsule(
  async (user: User) => db.insertUser(user),
  when({ code: '23505' }, (_e, { args: [user] }) => {
    throw new ConflictError(`User ${String((user as User | undefined)?.email)} already exists`);
  }),
  on(Error, (e) => {
    throw new DomainError('Could not create user', { cause: e });
  }),
);
