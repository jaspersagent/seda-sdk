import { Maybe } from "true-myth";
import * as v from "valibot";

/**
 * Creates a valibot schema that replaces the optional schema output to a Maybe.
 *
 * @param schema - The schema to wrap in a Maybe.
 */
export function maybe<T>(
	schema: v.BaseSchema<unknown, T, v.BaseIssue<unknown>>,
) {
	return v.pipe(
		v.optional(schema),
		v.transform((v): Maybe<T> => Maybe.of(v)),
	);
}
