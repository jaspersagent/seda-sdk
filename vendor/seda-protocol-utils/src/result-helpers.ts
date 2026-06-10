import { Result, type ResultNS } from "true-myth";

/**
 * Extracts the type of the value from a Result.Ok.
 */
export type GetOkResultType<T> = T extends ResultNS.Ok<infer U, unknown>
	? U
	: never;

/**
 * Extracts the type of the error from a Result.Err.
 */
export type GetErrResultType<T> = T extends ResultNS.Err<unknown, infer U>
	? U
	: never;

/**
 * Runs the provided callback and returns a Result. If an error is thrown it is wrapped in `Result.err`.
 * If the thrown value is not an error it is stringified and passed to `new Error` and then wrapped in `Result.err`.
 * For most usecases this should be sufficient, but if you need more control over the error type
 * you can use {@linkcode trySyncUnknown} instead.
 *
 * See {@linkcode tryAsync} for the asynchronous version.
 */
export function trySync<T>(callback: () => T): Result<T, Error> {
	return trySyncUnknown(callback).mapErr(mapUnknownToError);
}

/**
 * This is a lower level function that does not perform any error mapping, for most usecases you should use {@linkcode trySync} instead.
 *
 * See {@linkcode tryAsyncUnknown} for the asynchronous version.
 */
export function trySyncUnknown<T>(callback: () => T): Result<T, unknown> {
	try {
		return Result.ok(callback());
	} catch (error) {
		return Result.err(error);
	}
}

/**
 * Runs the provided async callback or Promise and returns a Result. If an error is thrown it is wrapped in `Result.err`.
 * If the thrown value is not an error it is stringified and passed to `new Error` and then wrapped in `Result.err`.
 * For most usecases this should be sufficient, but if you need more control over the error type
 * you can use {@linkcode tryAsyncUnknown} instead.
 *
 * See {@linkcode trySync} for the synchronous version.
 */
export async function tryAsync<T>(
	callback: (() => Promise<T>) | Promise<T>,
): Promise<Result<T, Error>> {
	const result = await tryAsyncUnknown(callback);

	return result.mapErr(mapUnknownToError);
}

/**
 * This is a lower level function that does not perform any error mapping, for most usecases you should use {@linkcode tryAsync} instead.
 *
 * See {@linkcode trySyncUnknown} for the synchronous version.
 */
export async function tryAsyncUnknown<T>(
	callback: (() => Promise<T>) | Promise<T>,
): Promise<Result<T, unknown>> {
	if ("then" in callback) {
		return callback.then((v) => Result.ok(v)).catch((e) => Result.err(e));
	}

	try {
		return Result.ok(await callback());
	} catch (error) {
		return Result.err(error);
	}
}

function mapUnknownToError(error: unknown): Error {
	if (error instanceof Error) {
		return error;
	}
	return new Error(`${error}`);
}

/**
 * Higher order function that wraps the provided function in {@linkcode trySync} so that it returns a Result.
 *
 * See {@linkcode makeAsyncResultable} for the asynchronous version.
 */
export function makeSyncResultable<A extends unknown[], R>(
	callback: (...args: A) => R,
): (...args: A) => Result<R, Error> {
	return (...args) => {
		return trySync(() => callback(...args));
	};
}

/**
 * Higher order function that wraps the provided function in {@linkcode tryAsync} so that it returns a `Promise<Result>`.
 *
 * See {@linkcode makeSyncResultable} for the synchronous version.
 */
export function makeAsyncResultable<A extends unknown[], R>(
	callback: (...args: A) => Promise<R>,
): (...args: A) => Promise<Result<R, Error>> {
	return (...args) => {
		return tryAsync(() => callback(...args));
	};
}
