# Vendored dependencies for Node.js compatibility

These are unmodified copies of published npm packages plus the minimal fixes
needed to make `@seda-protocol/vm` run under Node.js. Bun transpiles
TypeScript anywhere, but Node refuses to type-strip files under
`node_modules` (`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`) and its ESM
loader requires explicit file extensions on relative imports. The root
`package.json` maps these via `overrides`, so a plain `bun install` picks
them up.

## seda-protocol-utils (@seda-protocol/utils@1.3.0)

The published package exports raw `.ts` sources. Added `bun build
--target=node` output next to each entrypoint (`src/index.js`,
`src/valibot/index.js`, `src/testing/index.js`) and remapped `exports` so
`default` points at the compiled JS while `types` keeps the `.ts` sources.
Test files are dropped.

## seda-protocol-wasm-metering-ts (@seda-protocol/wasm-metering-ts@2.0.1)

The published package ships compiled JS except one stray TypeScript file.
Added the compiled `src/preallocated-buffer.js` and gave its import in
`src/json2wasm.js` an explicit `.js` extension.

Both fixes belong upstream (publish compiled JS); delete the vendor copy of
a package once its published version is Node-loadable.
