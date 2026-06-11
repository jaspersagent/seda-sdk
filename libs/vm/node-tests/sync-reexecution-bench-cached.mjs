// sync-reexecution-bench.mjs with one change: every callData carries
// cache: { dir, id }, which is how the production executer always calls the
// VM. Without it each call re-meters and recompiles the binary (~85-130ms of
// identical work per call for the rs-sdk program), which buries the actual
// difference between the execution modes. See README.md in this directory.
//
// Run with:
//   bunx nx build vm && node libs/vm/node-tests/sync-reexecution-bench-cached.mjs
//
// Requires the rs-sdk integration test WASM to exist at:
//   target/wasm32-wasip1/release-wasm/rs-sdk-integration-tests.wasm

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

const SDK_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const DIST = join(SDK_ROOT, "dist/libs/vm/src");

const { callVm, TallyVmAdapter, DataRequestVmAdapter } = await import(
	pathToFileURL(join(DIST, "index.js"))
);

const WORKER_URL = pathToFileURL(join(DIST, "worker.js"));
const CACHE_DIR = mkdtempSync(join(tmpdir(), "vm-bench-cache-"));

// ---------------------------------------------------------------------------
// Test data
// ---------------------------------------------------------------------------

const oracleProgram = readFileSync(
	resolve(
		SDK_ROOT,
		"target/wasm32-wasip1/release-wasm/rs-sdk-integration-tests.wasm",
	),
);

const tallyProgram = readFileSync(
	resolve(SDK_ROOT, "libs/wasm-integration-tests/test-vm.wasm"),
);

const MOCK_JSON = JSON.stringify({
	userId: 200,
	id: 999,
	title: "mocked",
	completed: true,
});

const { Response } = await import("node-fetch");

function createMockFetch() {
	return async () => new Response(MOCK_JSON);
}

const PRICE_FEED_REVEALS =
	'[{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":200,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,50,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":198,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,52,53,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":201,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,50,56,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":199,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,55,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":202,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,48,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":197,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,52,49,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":200,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,53,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":203,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,57,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":196,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,51,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":201,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,54,125]}]';
const PRICE_FEED_CONSENSUS = "[0,0,0,0,0,0,0,0,0,0]";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeProxyExecCallData(fetchMock, mockProxyGasCost) {
	const adapter = new DataRequestVmAdapter({
		fetchMock,
		mockProxyGasCost,
	});
	const callData = {
		args: [Buffer.from("testProxyHttpFetch").toString("hex")],
		envs: { CHAIN_ID: "seda-1-local" },
		binary: new Uint8Array(oracleProgram),
		vmMode: "exec",
		cache: { dir: CACHE_DIR, id: "bench-exec" },
	};
	return { callData, adapter };
}

function makeTallyCallData() {
	return {
		args: [
			Buffer.from("price_feed_tally").toString("hex"),
			PRICE_FEED_REVEALS,
			PRICE_FEED_CONSENSUS,
		],
		binary: tallyProgram,
		envs: {
			CONSENSUS: "true",
			VM_MODE: "tally",
			DR_TALLY_GAS_LIMIT: "50000000000000",
		},
		vmMode: "tally",
		cache: { dir: CACHE_DIR, id: "bench-tally" },
		gasLimit: 50000000000000n,
	};
}

class SyncGasCostAdapter extends DataRequestVmAdapter {
	constructor(fetchMock) {
		super({ fetchMock, mockProxyGasCost: 0n });
	}
	getProxyHttpFetchGasCostSync(_action) {
		return 0n;
	}
}

const WARMUP = 2;
const ITERATIONS = 10;

function pad(str, len) {
	return str + " ".repeat(Math.max(0, len - str.length));
}

function fmt(n) {
	return n.toFixed(1).padStart(8);
}

async function bench(label, fn) {
	for (let i = 0; i < WARMUP; i++) await fn();

	const times = [];
	for (let i = 0; i < ITERATIONS; i++) {
		const t0 = performance.now();
		await fn();
		times.push(performance.now() - t0);
	}
	const avg = times.reduce((a, b) => a + b, 0) / times.length;
	const min = Math.min(...times);
	const max = Math.max(...times);
	const sorted = [...times].sort((a, b) => a - b);
	const p50 = sorted[Math.floor(times.length / 2)];
	console.log(
		`  ${pad(label, 50)} avg=${fmt(avg)}ms  p50=${fmt(p50)}ms  min=${fmt(min)}ms  max=${fmt(max)}ms`,
	);
	return { label, avg, p50, min, max, times };
}

// ---------------------------------------------------------------------------
// Spin up the single worker and warm it up
// ---------------------------------------------------------------------------

const worker = new Worker(WORKER_URL);
worker.setMaxListeners(200);

{
	const { callData, adapter } = makeProxyExecCallData(createMockFetch(), 0n);
	const warmup = await callVm(callData, worker, adapter);
	assert.equal(warmup.exitCode, 0, "worker warmup call failed");
}
console.log("Worker spawned and warmed up.\n");

// ---------------------------------------------------------------------------
// Run the full suite RUNS times
// ---------------------------------------------------------------------------

const RUNS = 3;
const mockFetch = createMockFetch();

for (let run = 1; run <= RUNS; run++) {
	console.log(
		`\n========== RUN ${run}/${RUNS}  (Node.js ${process.version}) ==========\n`,
	);

	// ---- Proxy HTTP fetch paths -------------------------------------------

	console.log("--- proxy_http_fetch (re-execution paths) ---\n");

	const syncNoOpt = await bench(
		"sync  (no getProxyHttpFetchGasCostSync)",
		async () => {
			const { callData, adapter } = makeProxyExecCallData(mockFetch, 0n);
			const r = await callVm(callData, undefined, adapter, true);
			assert.equal(r.exitCode, 0);
			assert.equal(r.resultAsString, MOCK_JSON);
		},
	);

	const syncWithOpt = await bench(
		"sync  (with getProxyHttpFetchGasCostSync)",
		async () => {
			const adapter = new SyncGasCostAdapter(mockFetch);
			const callData = {
				args: [Buffer.from("testProxyHttpFetch").toString("hex")],
				envs: { CHAIN_ID: "seda-1-local" },
				binary: new Uint8Array(oracleProgram),
				vmMode: "exec",
				cache: { dir: CACHE_DIR, id: "bench-exec" },
			};
			const r = await callVm(callData, undefined, adapter, true);
			assert.equal(r.exitCode, 0);
			assert.equal(r.resultAsString, MOCK_JSON);
		},
	);

	const workerProxy = await bench(
		"worker (reused, Atomics bridge)",
		async () => {
			const { callData, adapter } = makeProxyExecCallData(mockFetch, 0n);
			const r = await callVm(callData, worker, adapter);
			assert.equal(r.exitCode, 0);
			assert.equal(r.resultAsString, MOCK_JSON);
		},
	);

	console.log("");
	console.log(
		`  getProxyHttpFetchGasCostSync speedup:  ${(syncNoOpt.avg / syncWithOpt.avg).toFixed(2)}x  (saves ~${(syncNoOpt.avg - syncWithOpt.avg).toFixed(1)}ms/call)`,
	);
	console.log(
		`  worker vs sync (no opt) speedup:       ${(syncNoOpt.avg / workerProxy.avg).toFixed(2)}x`,
	);
	console.log(
		`  worker vs sync (with opt) speedup:     ${(syncWithOpt.avg / workerProxy.avg).toFixed(2)}x`,
	);

	// ---- 3x proxy HTTP fetch (amplified re-execution overhead) -------------

	const PROXY_FETCHES = 3;
	console.log(
		`\n--- ${PROXY_FETCHES}x proxy_http_fetch per iteration (amplified re-execution) ---\n`,
	);

	const sync3xNoOpt = await bench(
		`sync  ${PROXY_FETCHES}x (no getProxyHttpFetchGasCostSync)`,
		async () => {
			for (let f = 0; f < PROXY_FETCHES; f++) {
				const { callData, adapter } = makeProxyExecCallData(mockFetch, 0n);
				const r = await callVm(callData, undefined, adapter, true);
				assert.equal(r.exitCode, 0);
			}
		},
	);

	const sync3xWithOpt = await bench(
		`sync  ${PROXY_FETCHES}x (with getProxyHttpFetchGasCostSync)`,
		async () => {
			for (let f = 0; f < PROXY_FETCHES; f++) {
				const adapter = new SyncGasCostAdapter(mockFetch);
				const callData = {
					args: [Buffer.from("testProxyHttpFetch").toString("hex")],
					envs: { CHAIN_ID: "seda-1-local" },
					binary: new Uint8Array(oracleProgram),
					vmMode: "exec",
					cache: { dir: CACHE_DIR, id: "bench-exec" },
				};
				const r = await callVm(callData, undefined, adapter, true);
				assert.equal(r.exitCode, 0);
			}
		},
	);

	const worker3x = await bench(
		`worker ${PROXY_FETCHES}x (reused, Atomics bridge)`,
		async () => {
			for (let f = 0; f < PROXY_FETCHES; f++) {
				const { callData, adapter } = makeProxyExecCallData(mockFetch, 0n);
				const r = await callVm(callData, worker, adapter);
				assert.equal(r.exitCode, 0);
			}
		},
	);

	console.log("");
	console.log(
		`  getProxyHttpFetchGasCostSync speedup (${PROXY_FETCHES}x):  ${(sync3xNoOpt.avg / sync3xWithOpt.avg).toFixed(2)}x  (saves ~${(sync3xNoOpt.avg - sync3xWithOpt.avg).toFixed(1)}ms)`,
	);
	console.log(
		`  worker vs sync no-opt (${PROXY_FETCHES}x):                 ${(sync3xNoOpt.avg / worker3x.avg).toFixed(2)}x`,
	);
	console.log(
		`  worker vs sync with-opt (${PROXY_FETCHES}x):               ${(sync3xWithOpt.avg / worker3x.avg).toFixed(2)}x`,
	);

	// ---- Tally paths (baseline, no re-execution) --------------------------

	console.log("\n--- tally (no http fetch, no re-execution) ---\n");

	const tallySync = await bench("tally sync", async () => {
		const r = await callVm(
			makeTallyCallData(),
			undefined,
			new TallyVmAdapter(),
			true,
		);
		assert.equal(r.exitCode, 0);
		assert.equal(r.stdout, "1129935\n");
	});

	const tallyWk = await bench("tally worker (reused)", async () => {
		const r = await callVm(makeTallyCallData(), worker, new TallyVmAdapter());
		assert.equal(r.exitCode, 0);
		assert.equal(r.stdout, "1129935\n");
	});

	console.log("");
	console.log(
		`  tally sync/worker ratio: ${(tallySync.avg / tallyWk.avg).toFixed(2)}x  (should be ~1x)`,
	);
}

await worker.terminate();
console.log("\n=== done ===\n");
