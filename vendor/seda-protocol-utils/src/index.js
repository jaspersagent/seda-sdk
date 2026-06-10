// src/result-helpers.ts
import { Result } from "true-myth";
function trySync(callback) {
  return trySyncUnknown(callback).mapErr(mapUnknownToError);
}
function trySyncUnknown(callback) {
  try {
    return Result.ok(callback());
  } catch (error) {
    return Result.err(error);
  }
}
async function tryAsync(callback) {
  const result = await tryAsyncUnknown(callback);
  return result.mapErr(mapUnknownToError);
}
async function tryAsyncUnknown(callback) {
  if ("then" in callback) {
    return callback.then((v) => Result.ok(v)).catch((e) => Result.err(e));
  }
  try {
    return Result.ok(await callback());
  } catch (error) {
    return Result.err(error);
  }
}
function mapUnknownToError(error) {
  if (error instanceof Error) {
    return error;
  }
  return new Error(`${error}`);
}
function makeSyncResultable(callback) {
  return (...args) => {
    return trySync(() => callback(...args));
  };
}
function makeAsyncResultable(callback) {
  return (...args) => {
    return tryAsync(() => callback(...args));
  };
}
// src/valibot-helpers.ts
import { Result as Result2 } from "true-myth";
import * as v from "valibot";
function tryParseSync(schema, input, info) {
  const result = v.safeParse(schema, input, info);
  if (result.success) {
    return Result2.ok(result.output);
  }
  return Result2.err(result.issues);
}
// src/valibot/maybe.ts
import { Maybe } from "true-myth";
import * as v2 from "valibot";
function maybe(schema) {
  return v2.pipe(v2.optional(schema), v2.transform((v3) => Maybe.of(v3)));
}
export {
  trySyncUnknown,
  trySync,
  tryParseSync,
  tryAsyncUnknown,
  tryAsync,
  maybe,
  makeSyncResultable,
  makeAsyncResultable
};
