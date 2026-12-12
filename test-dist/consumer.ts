// Compiled against the built package (dist) on the oldest supported TypeScript.
import { capsule, on, otherwise, when } from '@gplopes/capsule';
import { assertOk, status } from '@gplopes/capsule/http';

class NotFound extends Error {}

export const get = capsule(
  async (id: string) => (await assertOk(await fetch(`/x/${id}`)).json()) as { id: string },
  on(NotFound, () => null),
  status('5xx', (_e, { args: [id] }) => ({ id })),
  when({ code: 'E' }, () => undefined),
  otherwise((e) => {
    throw e;
  }),
);

const result: Promise<{ id: string } | null | undefined> = get('1');
export { result };
