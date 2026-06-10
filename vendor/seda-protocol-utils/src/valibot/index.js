// src/valibot/maybe.ts
import { Maybe } from "true-myth";
import * as v from "valibot";
function maybe(schema) {
  return v.pipe(v.optional(schema), v.transform((v2) => Maybe.of(v2)));
}
export {
  maybe
};
