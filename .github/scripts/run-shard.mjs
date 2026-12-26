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

// 브라우저 시험은 파일마다 걸리는 시간이 크게 다르다. 시험 수로 나누면 오래 걸리는 파일이 이웃한 조각이 시간 상한에 닿는다.
// 그래서 파일마다 어림한 초를 합이 고르게 나눈다. 적지 않은 파일은 시험 하나를 2초로 센다. 개발 기기에서 잰 값이고, CI는 그 1.5~2.5배가 걸린다.
// 어림값은 나누는 데만 쓴다. 틀리면 조각의 길이가 고르지 않을 뿐 판정은 같다. CI 로그의 시험별 시간과 크게 벌어진 파일만 고친다.
const SECONDS = {
	'editor-save': 260, 'library-requests': 250, requests: 250, 'theme-judgment-conflict': 240, 'editor-list': 260, 'deck-review': 380,
	'check-scenes': 200, 'request-pins': 200, 'editor-controls': 160, 'editor-inspector': 160, assets: 150, 'free-layout-editor': 140,
	'editor-history': 185, 'theme-write': 130, 'editor-workspaces': 110, 'editor-adjust': 110, 'editor-element': 360, 'editor-ratio': 110, 'editor-send': 290, 'library-write': 100, 'request-roundtrip': 100, 'scene-watch': 90,
	'take-chooser': 80, 'take-strip': 75, 'take-recovery': 90, finals: 70, 'experiment-cleanup': 80, 'working-copy': 80, 'inspector-media-focus': 70, workspaces: 70, 'hub-a11y': 270,
	present: 60, presenter: 60, 'editor-present': 60, 'editor-media': 50, 'editor-transitions': 50, 'free-layout': 50, 'library-judgment-conflict': 50,
	'request-objects': 50, themes: 50, 'baked-deck': 40, 'hub-shell': 40, 'library-recovery': 40, offline: 40, pdf: 40, 'live-bakes': 40,
	'scene-recovery': 40, 'bake-equivalence': 30, decks: 30, 'editor-theme': 30, 'library-initial': 30, 'morph-pseudo': 30,
	'presenter-version': 30, 'synced-deck': 30, 'theme-export': 30, 'write-service': 30, authoring: 20, 'library-canvas': 20,
	'library-usage': 20, 'final-present': 20, 'morph-hidden': 20, 'rapid-morph': 20, 'taste-canvas': 20, 'theme-live-selection': 20, 'media-owner': 10
};

/** 오래 걸리는 파일부터 그때 가장 짧은 조각에 넣는다. 같은 목록이면 어느 잡에서나 같은 조각이 나온다. */
function balance(tests) {
	const seconds = new Map();
	for (const { file } of tests) seconds.set(file, (seconds.get(file) ?? 0) + 2);
	for (const [name, value] of Object.entries(SECONDS)) {
		const file = name + '.spec.ts';
		if (!seconds.has(file)) throw new Error('No such test file in SECONDS: ' + file);
		seconds.set(file, value);
	}
	const shards = Array.from({ length: total }, () => ({ seconds: 0, files: [] }));
	for (const [file, value] of [...seconds].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))) {
		const shard = shards.reduce((least, next) => next.seconds < least.seconds ? next : least);
		shard.seconds += value;
		shard.files.push('tests/e2e/' + file);
	}
	return shards.map(({ files }) => files);
}

const specsOf = (suites) => suites.flatMap((suite) => [...(suite.specs ?? []), ...specsOf(suite.suites ?? [])]);

function browser(engine) {
	const args = ['--project=' + engine, '--workers=1', '--grep-invert', '@observe'];
	return {
		// 시험별 시간을 로그에 남긴다. 시간 상한에 닿은 잡도 어느 시험이 오래 걸렸는지 보인다.
		run: (shard) => ['playwright', 'test', ...args, '--reporter=list', ...shard],
		split: balance,
		list: (shard) => {
			const { suites, errors } = readJson(() => ['playwright', 'test', ...args, ...shard, '--list', '--reporter=json']);
			if (errors.length) throw new Error('Playwright could not collect the tests');
			return specsOf(suites).map((spec) => {
				if (!spec.id || spec.tests.length !== 1 || spec.tests[0].projectName !== engine) {
					throw new Error(`Expected one ${engine} test for ${spec.file}: ${spec.title}`);
				}
				return { id: spec.id, file: spec.file, watch: spec.file === 'scene-watch.spec.ts' && spec.title.includes('reports/watch-latency.json') };
			});
		},
		watches: 1
	};
}

const targets = {
	chrome: browser('chrome'),
	webkit: browser('webkit'),
	// 통합 시험은 Vitest가 파일 단위로 나눈다.
	integration: {
		run: (shard) => ['vitest', 'run', '--project', 'integration', ...shard],
		split: () => Array.from({ length: total }, (_, i) => [`--shard=${i + 1}/${total}`]),
		list: (shard) => readJson((file) => ['vitest', 'list', '--project', 'integration', ...shard, '--filesOnly', '--json=' + file])
			.map(({ file }) => ({ id: file, watch: false })),
		watches: 0
	}
};
const job = targets[target];
if (!job) throw new Error('Unknown target: ' + target);

function list(name, args) {
	const tests = job.list(args);
	if (!tests.length) throw new Error('No tests in ' + name);
	return tests;
}

const full = list('the full gate', []);
const parts = job.split(full);
if (parts.some((part) => !part.length)) throw new Error('More shards than test files');
const own = list('shard ' + index, parts[index - 1]);
if (index === 1) {
	const shards = [own, ...parts.slice(1).map((part, i) => list('shard ' + (i + 2), part))];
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
if (only !== '--list') process.exit(run(job.run(parts[index - 1]), { stdio: 'inherit' }));
