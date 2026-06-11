// VM execution mode benchmark. Runtime-agnostic: run with both `bun` and
// `node` against the nx-built dist output.
//
//   bunx nx build vm
//   node libs/vm/node-tests/vm-bench.mjs
//   bun  libs/vm/node-tests/vm-bench.mjs
//
// All host actions are served by in-process mock adapters so the numbers
// isolate VM execution overhead (compile, instantiate, run, bridge hops).
// Set HTTP_DELAY_MS to add artificial latency to every proxy fetch and see
// how network time masks the difference between the modes: the worker mode
// saves (extra wasm runs x wasm run time), so when one upstream fetch costs
// 300ms and a wasm run costs 5ms, every mode measures ~300ms and the saving
// disappears into noise. Benchmarks against a remote proxy measure the
// network, not the VM.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

const SDK_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const DIST = join(SDK_ROOT, "dist/libs/vm/src");

const { callVm, TallyVmAdapter, HttpFetchResponse, PromiseStatus } =
	await import(pathToFileURL(join(DIST, "index.js")));
const { Result } = await import("true-myth");

const WORKER_URL = pathToFileURL(join(DIST, "worker.js"));
const HTTP_DELAY_MS = Number(process.env.HTTP_DELAY_MS ?? 0);

const runtime =
	typeof Bun !== "undefined" ? `Bun ${Bun.version}` : `Node ${process.version}`;

const tallyProgram = readFileSync(
	join(SDK_ROOT, "libs/wasm-integration-tests/test-vm.wasm"),
);
const proxyFetchProgram = new Uint8Array(
	readFileSync(join(SDK_ROOT, "libs/vm/node-tests/fixtures/proxy-fetch.wasm")),
);

const cacheDir = mkdtempSync(join(tmpdir(), "vm-bench-"));

const PRICE_FEED_REVEALS = JSON.stringify(
	Array.from({ length: 10 }, (_, i) => ({
		salt: [115, 101, 100, 97, 95, 115, 100, 107],
		exit_code: 0,
		gas_used: 196 + i,
		reveal: Array.from(Buffer.from(`{"price": ${1129928 + i}}`)),
	})),
);

function tallyCallData() {
	return {
		args: [
			Buffer.from("price_feed_tally").toString("hex"),
			PRICE_FEED_REVEALS,
			"[0,0,0,0,0,0,0,0,0,0]",
		],
		binary: tallyProgram,
		envs: {
			CONSENSUS: "true",
			VM_MODE: "tally",
			DR_TALLY_GAS_LIMIT: "50000000000000",
		},
		vmMode: "tally",
		gasLimit: 50000000000000n,
		cache: { dir: cacheDir, id: "bench-tally" },
	};
}

function proxyCallData() {
	return {
		args: [],
		vmMode: "exec",
		envs: {},
		binary: proxyFetchProgram,
		cache: { dir: cacheDir, id: "bench-proxy" },
	};
}

function proxyStubAdapter() {
	return {
		modifyVmCallData: (input) => input,
		setProcessId: () => {},
		getClockTime: () => Date.now(),
		getProxyHttpFetchGasCost: async () => Result.ok(0n),
		proxyHttpFetch: async () => {
			if (HTTP_DELAY_MS > 0) await sleep(HTTP_DELAY_MS);
			return PromiseStatus.fulfilled(
				new HttpFetchResponse({
					status: 200,
					bytes: [1, 2, 3],
					content_length: 3,
					headers: {},
					url: "http://proxy.example/feed",
				}),
			);
		},
		httpFetch: async () => {
			throw new Error("httpFetch not used");
		},
	};
}

function assertOk(result, label) {
	if (result.exitCode !== 0 || result.crashed) {
		throw new Error(
			`${label}: exitCode=${result.exitCode} crashed=${result.crashed} stderr=${result.stderr}`,
		);
	}
}

function stats(samples) {
	const sorted = [...samples].sort((a, b) => a - b);
	const at = (q) =>
		sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
	return {
		avg: samples.reduce((a, b) => a + b, 0) / samples.length,
		p50: at(0.5),
		p99: at(0.99),
		min: sorted[0],
	};
}

async function bench(name, fn, { warmup = 5, iters = 40 } = {}) {
	for (let i = 0; i < warmup; i++) await fn();
	const samples = [];
	for (let i = 0; i < iters; i++) {
		const start = performance.now();
		await fn();
		samples.push(performance.now() - start);
	}
	const s = stats(samples);
	const fmt = (v) => v.toFixed(2).padStart(8);
	console.log(
		`${name.padEnd(44)} avg ${fmt(s.avg)}ms  p50 ${fmt(s.p50)}ms  p99 ${fmt(s.p99)}ms  min ${fmt(s.min)}ms`,
	);
}

console.log(`runtime: ${runtime}  HTTP_DELAY_MS=${HTTP_DELAY_MS}\n`);

// --- tally program (pure compute, no host calls) ---

await bench("tally / sync in-process (1 run)", async () => {
	assertOk(
		await callVm(tallyCallData(), undefined, new TallyVmAdapter(), true),
		"sync",
	);
});

await bench(
	"tally / 3x sync (abort-replay model)",
	async () => {
		for (let i = 0; i < 3; i++) {
			assertOk(
				await callVm(tallyCallData(), undefined, new TallyVmAdapter(), true),
				"3x sync",
			);
		}
	},
	{ warmup: 3, iters: 25 },
);

{
	const worker = new Worker(WORKER_URL);
	await bench("tally / persistent worker", async () => {
		assertOk(
			await callVm(tallyCallData(), worker, new TallyVmAdapter()),
			"persistent",
		);
	});
	await worker.terminate();
}

await bench(
	"tally / fresh worker per call",
	async () => {
		const worker = new Worker(WORKER_URL);
		try {
			assertOk(
				await callVm(tallyCallData(), worker, new TallyVmAdapter()),
				"fresh",
			);
		} finally {
			await worker.terminate();
		}
	},
	{ warmup: 3, iters: 20 },
);

// --- exec program with one proxy_http_fetch host call (Atomics bridge) ---

{
	const worker = new Worker(WORKER_URL);
	await bench("exec+proxy / persistent worker", async () => {
		assertOk(
			await callVm(proxyCallData(), worker, proxyStubAdapter()),
			"proxy persistent",
		);
	});
	await worker.terminate();
}
