import { expect } from "bun:test";
import { type Result, ResultNS } from "true-myth";

export interface TrueMythMatchers {
	/**
	 * Asserts that the passed result is an ok result and optionally that the value matches the expected value.
	 *
	 * Uses `expect().toEqual()` to assert the value.
	 *
	 * @example
	 * ```ts
	 * const result: Result<string, Error> = Result.ok("Hello");
	 * expect(result).toBeOkResult(); // passes
	 * expect(result).toBeOkResult("Hello"); // passes
	 * expect(result).toBeOkResult("Bye"); // fails
	 * ```
	 */
	toBeOkResult<R>(expected?: R): void;
	/**
	 * Asserts that the passed result is an error result and optionally that the error matches the expected error.
	 *
	 * Uses `expect().toEqual()` to assert the error.
	 *
	 * @example
	 * ```ts
	 * const result: Result<string, Error> = Result.err("Bye");
	 * expect(result).toBeErrResult(); // passes
	 * expect(result).toBeErrResult("Bye"); // passes
	 * expect(result).toBeErrResult("Hello"); // fails
	 * ```
	 */
	toBeErrResult<R>(expected?: R): void;
}

/**
 * Asserts that the passed result is an ok result.
 *
 * If you just need to test the value see {@link TrueMythMatchers.toBeOkResult}.
 *
 * @example
 * ```ts
 * const result: Result<string, Error> = Result.ok("Hello");
 * assertIsOkResult(result);
 * // Safe to access the value
 * const value = result.value;
 * ```
 */
export function assertIsOkResult<T>(
	result: Result<T, unknown>,
): asserts result is ResultNS.Ok<T, unknown> {
	expect(result.isOk, "Expected result to be ok").toBe(true);
}

/**
 * Unwraps an ok result. Fails if the result is not ok.
 *
 * If you just need to test the value see {@link TrueMythMatchers.toBeOkResult}.
 *
 * @example
 * ```ts
 * const result: Result<string, Error> = Result.ok("Hello");
 * const value = unwrapResult(result);
 * doSomethingWithValue(value);
 * ```
 */
export function unwrapResult<T>(result: Result<T, unknown>): T {
	assertIsOkResult(result);
	return result.value;
}

/**
 * Asserts that the passed result is an error result.
 *
 * If you just need to test the value see {@link TrueMythMatchers.toBeErrResult}.
 *
 * @example
 * ```ts
 * const result: Result<string, string> = Result.err("Hello");
 * assertIsErrorResult(result);
 * // Safe to access the error
 * const error = result.error;
 * ```
 */
export function assertIsErrorResult<T>(
	result: Result<unknown, T>,
): asserts result is ResultNS.Err<unknown, T> {
	expect(result.isErr, "Expected result to be an error").toBe(true);
}

/**
 * Unwraps an error result. Fails if the result is not an error.
 *
 * If you just need to test the value see {@link TrueMythMatchers.toBeErrResult}.
 *
 * @example
 * ```ts
 * const result: Result<string, Error> = Result.err(new Error("Oh no!"));
 * const error = unwrapResultError(result);
 * doSomethingWithError(error);
 * ```
 */
export function unwrapResultError<T>(result: Result<unknown, T>): T {
	assertIsErrorResult(result);
	return result.error;
}

expect.extend({
	toBeOkResult(actual: unknown, expected?: unknown) {
		if (!ResultNS.isInstance(actual)) {
			return {
				pass: false,
				message: () => "invalid usage: expected received value to be a Result",
			};
		}

		if (actual.isErr) {
			return {
				pass: false,
				message: () =>
					`Result is not Ok. Received err:\n${this.utils.printReceived(actual.error)}`,
			};
		}

		if (!expected) {
			return { pass: true };
		}

		try {
			expect(actual.value).toEqual(expected);
		} catch (error) {
			return {
				pass: false,
				message: () =>
					`wrong result: Expected ${this.utils.printReceived(actual.value)} to be ${this.utils.printExpected(expected)}`,
			};
		}

		return { pass: true };
	},
	toBeErrResult(actual: unknown, expected: unknown) {
		if (!ResultNS.isInstance(actual)) {
			return {
				pass: false,
				message: () => "invalid usage: expected received value to be a Result",
			};
		}

		if (actual.isOk) {
			return {
				pass: false,
				message: () =>
					`Result is not an error. Received Ok:\n${this.utils.printReceived(actual.value)}`,
			};
		}

		if (!expected) {
			return { pass: true };
		}

		try {
			expect(actual.error).toEqual(expected);
		} catch (error) {
			return {
				pass: false,
				message: () =>
					`wrong result: Expected ${this.utils.printReceived(actual.error)} to be ${this.utils.printExpected(expected)}`,
			};
		}

		return { pass: true };
	},
});
