// Compiled against the built package (dist) on the oldest supported TypeScript.
import { throwIfNotOk, capsule, on, otherwise } from '@gplopes/capsule';

class NotFound extends Error {}

export const get = capsule(
  async (id: string) => (await throwIfNotOk(await fetch(`/x/${id}`)).json()) as { id: string },
  on(NotFound, null),
  on({ status: '5xx' }, (_e, { args: [id] }) => ({ id })),
  on({ code: 'E' }, () => undefined),
  otherwise((e) => {
    throw e;
  }),
);

const result: Promise<{ id: string } | null | undefined> = get('1');
export { result };
