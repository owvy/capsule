import { describe, expect, it, vi } from 'vitest';

import { capsule, on, otherwise } from './index.js';
import { boom, reject } from './test/fixtures.js';

describe('otherwise()', () => {
	it('receives raw non-Error throwables', () => {
		const fallback = vi.fn(() => 'fb');
		expect(capsule(boom('boom'), on(Error, 'error'), otherwise(fallback))()).toBe('fb');
		expect(fallback).toHaveBeenCalledWith('boom', { args: [] });
		expect(
			capsule(
				boom(null),
				otherwise(() => 'null'),
			)(),
		).toBe('null');
	});

	it('is where custom checks live', () => {
		const fn = capsule(
			boom(new Error('quota exceeded')),
			otherwise((e) => {
				if (e instanceof Error && e.message.includes('quota')) {
					return 'quota';
				}
				throw e;
			}),
		);
		expect(fn()).toBe('quota');
	});

	it('never receives AbortError; explicit on() can', async () => {
		const fallback = vi.fn();
		const abort = AbortSignal.abort().reason as Error;
		await expect(capsule(reject(abort), otherwise(fallback))()).rejects.toBe(abort);
		expect(fallback).not.toHaveBeenCalled();
		const cancellable = capsule(reject(abort), on({ name: 'AbortError' }, 'cancelled'), otherwise(fallback));
		await expect(cancellable()).resolves.toBe('cancelled');
	});
});

describe('otherwise() and timeouts', () => {
	it('receives a TimeoutError: a time limit running out is a failure', async () => {
		const timeout = new DOMException('t', 'TimeoutError');
		const fn = capsule(
			reject(timeout),
			otherwise((e) => (e === timeout ? 'timed out' : 'other')),
		);
		await expect(fn()).resolves.toBe('timed out');
	});

	it('receives the TimeoutError of a real AbortSignal.timeout', async () => {
		const signal = AbortSignal.timeout(1);
		await new Promise((resolve) => {
			signal.addEventListener('abort', resolve, { once: true });
		});
		const fn = capsule(
			reject(signal.reason as Error),
			otherwise((e: unknown) => (e as Error).name),
		);
		await expect(fn()).resolves.toBe('TimeoutError');
	});
});
