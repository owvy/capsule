// The README's opening example, kept compiling.
import { throwIfNotOk, capsule, on } from '@gplopes/capsule';

interface User {
  id: string;
}
class SchemaError extends Error {}
export class ValidationError extends Error {}
declare function parseUser(data: unknown): User; // throws SchemaError

/** (id: string) => Promise<User | null> */
export const getUser = capsule(
  async (id: string) => parseUser(await throwIfNotOk(await fetch(`/users/${id}`)).json()),
  on({ status: 404 }, null), // fallback value
  on(SchemaError, (e) => {
    throw new ValidationError('Invalid user payload', { cause: e }); // translate
  }),
);
