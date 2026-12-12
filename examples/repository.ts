// Recipe: a repository that returns `null` on not-found and translates driver errors.
import { capsule, on, when } from '@gplopes/capsule';

export class NotFoundError extends Error {}
export class ConflictError extends Error {}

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

/** Postgres unique violation (23505) becomes a domain error; everything else propagates. */
export const createUser = capsule(
  async (user: User) => db.insertUser(user),
  when({ code: '23505' }, (e, { args: [user] }) => {
    throw new ConflictError(`User ${user.email} already exists`, { cause: e });
  }),
);
