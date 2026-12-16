// Recipe: a repository that returns `null` on not-found and translates driver errors.
import { capsule, on } from '@owvy/capsule';

export class NotFoundError extends Error {}
export class ConflictError extends Error {}

interface User {
	id: string;
	email: string;
}

declare const db: {
	findUser: (id: string) => Promise<User>;
	insertUser: (user: User) => Promise<User>;
};

/** (id: string) => Promise<User | null> */
export const findUser = capsule(async (id: string) => db.findUser(id), on(NotFoundError, null));

/** Only the API client's own 404 means "no such user"; a 404 from anything else still throws. */
export class ApiError extends Error {
	readonly status: number;
	constructor(status: number) {
		super(`API ${String(status)}`);
		this.status = status;
	}
}
declare const api: { getUser: (id: string) => Promise<User> };
export const fetchUser = capsule(async (id: string) => api.getUser(id), on(ApiError, { status: 404 }, null));

/** Postgres unique violation (23505) becomes a domain error; everything else propagates. */
export const createUser = capsule(
	async (user: User) => db.insertUser(user),
	on({ code: '23505' }, (e, { args: [user] }) => {
		throw new ConflictError(`User ${user.email} already exists`, { cause: e });
	}),
);
