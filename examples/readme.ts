// The README's opening example, kept compiling.
import { capsule, on } from '@gplopes/capsule';
import { assertOk, status } from '@gplopes/capsule/http';

interface User {
  id: string;
}
class SchemaError extends Error {}
export class ValidationError extends Error {}
declare function parseUser(data: unknown): User; // throws SchemaError

/** (id: string) => Promise<User | null> */
export const getUser = capsule(
  async (id: string) => parseUser(await assertOk(await fetch(`/users/${id}`)).json()),
  status(404, () => null), // fallback value
  on(SchemaError, (e) => {
    throw new ValidationError('Invalid user payload', { cause: e }); // translate
  }),
);
