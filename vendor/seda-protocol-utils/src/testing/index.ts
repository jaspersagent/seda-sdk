import type { TrueMythMatchers } from "./true-myth";
export * from "./true-myth";

declare module "bun:test" {
	interface Matchers extends TrueMythMatchers {}
}
