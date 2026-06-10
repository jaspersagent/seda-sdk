// src/testing/true-myth.ts
import { expect } from "bun:test";
import { ResultNS } from "true-myth";
function assertIsOkResult(result) {
  expect(result.isOk, "Expected result to be ok").toBe(true);
}
function unwrapResult(result) {
  assertIsOkResult(result);
  return result.value;
}
function assertIsErrorResult(result) {
  expect(result.isErr, "Expected result to be an error").toBe(true);
}
function unwrapResultError(result) {
  assertIsErrorResult(result);
  return result.error;
}
expect.extend({
  toBeOkResult(actual, expected) {
    if (!ResultNS.isInstance(actual)) {
      return {
        pass: false,
        message: () => "invalid usage: expected received value to be a Result"
      };
    }
    if (actual.isErr) {
      return {
        pass: false,
        message: () => `Result is not Ok. Received err:
${this.utils.printReceived(actual.error)}`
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
        message: () => `wrong result: Expected ${this.utils.printReceived(actual.value)} to be ${this.utils.printExpected(expected)}`
      };
    }
    return { pass: true };
  },
  toBeErrResult(actual, expected) {
    if (!ResultNS.isInstance(actual)) {
      return {
        pass: false,
        message: () => "invalid usage: expected received value to be a Result"
      };
    }
    if (actual.isOk) {
      return {
        pass: false,
        message: () => `Result is not an error. Received Ok:
${this.utils.printReceived(actual.value)}`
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
        message: () => `wrong result: Expected ${this.utils.printReceived(actual.error)} to be ${this.utils.printExpected(expected)}`
      };
    }
    return { pass: true };
  }
});
export {
  unwrapResultError,
  unwrapResult,
  assertIsOkResult,
  assertIsErrorResult
};
