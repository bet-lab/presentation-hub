// CI에서 시험의 한 조각을 실행한다. node .github/scripts/run-shard.mjs <chrome|webkit|integration> <조각> <조각 수> [--list]
// 첫 조각이 목록을 대조해 모든 시험이 빠짐없이 한 조각에만 들어 있는지 본다. 목록과 실행은 같은 인자에서 만든다.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [target, shardText, totalText, only] = process.argv.slice(2);
const [index, total] = [Number(shardText), Number(totalText)];
if (!Number.isInteger(total) || !Number.isInteger(index) || index < 1 || index > total) {
	throw new Error('Usage: run-shard.mjs <chrome|webkit|integration> <shard> <total> [--list]');
}

function run(args, options) {
	const { status, error } = spawnSync('pnpm', ['exec', ...args], options);
	if (error) throw error;
	return status ?? 1;
}

/** 목록은 파일로 받는다. 도구가 표준 출력에 다른 글을 적어도 섞이지 않는다. */
function readJson(command, env = {}) {
	const dir = mkdtempSync(join(tmpdir(), 'shard-'));
	try {
		const file = join(dir, 'list.json');
		const args = command(file);
		const status = run(args, { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, ...env, PLAYWRIGHT_JSON_OUTPUT_FILE: file } });
		if (status !== 0) throw new Error('Could not list the tests: ' + args.join(' '));
		return JSON.parse(readFileSync(file, 'utf8'));
	} finally {
		rmSync(dir, { recursive: true });
	}
}

const specsOf = (suites) => suites.flatMap((suite) => [...(suite.specs ?? []), ...specsOf(suite.suites ?? [])]);

function browser(engine) {
	const args = ['--project=' + engine, '--workers=1', '--grep-invert', '@observe'];
	return {
		run: (shard) => ['playwright', 'test', ...args, ...shard],
		list: (shard) => {
			const { suites, errors } = readJson(() => ['playwright', 'test', ...args, ...shard, '--list', '--reporter=json']);
			if (errors.length) throw new Error('Playwright could not collect the tests');
			return specsOf(suites).map((spec) => {
				if (!spec.id || spec.tests.length !== 1 || spec.tests[0].projectName !== engine) {
					throw new Error(`Expected one ${engine} test for ${spec.file}: ${spec.title}`);
				}
				return { id: spec.id, watch: spec.file === 'scene-watch.spec.ts' && spec.title.includes('reports/watch-latency.json') };
			});
		},
		watches: 1
	};
}

const targets = {
	chrome: browser('chrome'),
	webkit: browser('webkit'),
	// Vitest는 파일 단위로 나눈다.
	integration: {
		run: (shard) => ['vitest', 'run', '--project', 'integration', ...shard],
		list: (shard) => readJson((file) => ['vitest', 'list', '--project', 'integration', ...shard, '--filesOnly', '--json=' + file])
			.map(({ file }) => ({ id: file, watch: false })),
		watches: 0
	}
};
const job = targets[target];
if (!job) throw new Error('Unknown target: ' + target);

const shardArgs = (i) => [`--shard=${i}/${total}`];
function list(name, args) {
	const tests = job.list(args);
	if (!tests.length) throw new Error('No tests in ' + name);
	return tests;
}

const own = list('shard ' + index, shardArgs(index));
if (index === 1) {
	const full = list('the full gate', []);
	const shards = [own];
	for (let i = 2; i <= total; i++) shards.push(list('shard ' + i, shardArgs(i)));
	const known = new Set(full.map(({ id }) => id));
	const seen = new Set();
	const wrong = [];
	for (const { id } of shards.flat()) {
		if (seen.has(id) || !known.has(id)) wrong.push(id);
		seen.add(id);
	}
	const missing = [...known].filter((id) => !seen.has(id));
	if (known.size !== full.length || wrong.length || missing.length) {
		throw new Error(`Invalid ${target} partition ${JSON.stringify({ wrong, missing })}`);
	}
	if (full.filter(({ watch }) => watch).length !== job.watches) throw new Error('Unexpected number of watch-latency tests');
	console.log(`${target} partition verified: ${shards.map((tests) => tests.length).join(' + ')} = ${full.length}`);
}

const ownsReport = own.some(({ watch }) => watch);
console.log(`${target} shard ${index}/${total}: ${own.length}, watch-latency producer: ${ownsReport}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `watch_latency=${ownsReport}\n`);
if (only !== '--list') process.exit(run(job.run(shardArgs(index)), { stdio: 'inherit' }));
