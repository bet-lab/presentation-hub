// CI에서 시험의 한 조각을 실행한다. webkit은 CI가 돌리지 않고(ADR-0039) 로컬에서 나눠 돌릴 때만 쓴다.
// node .github/scripts/run-shard.mjs <chrome|webkit|integration> <조각> <조각 수> [--list]
// 첫 조각이 목록을 대조해 모든 시험이 빠짐없이 한 조각에만 들어 있는지 본다. 목록과 실행은 같은 인자에서 만든다.
import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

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

// 시험은 파일마다 걸리는 시간이 크게 다르다. 시험이나 파일의 수로 나누면 오래 걸리는 파일이 몰린 조각이 시간 상한에 닿는다.
// 그래서 파일마다 어림한 초를 합이 고르게 나눈다. 어림값은 나누는 데만 쓴다. 틀리면 조각의 길이가 고르지 않을 뿐 판정은 같다.
// CI 로그의 시험별 시간과 크게 벌어진 파일만 고친다. 표에 있는 파일의 이름을 바꾸거나 지우면 표도 고친다. 없는 파일이 표에 있으면 모든 조각이 실패한다.

/**
 * 브라우저 시험. 두 엔진이 같은 표를 쓴다. CI 로그의 Chrome 시간에 맞춘다. 고친 지 오래된 값에는 WebKit 시간이 섞여 있다. WebKit은 이보다 약
 * 1.5배 걸린다. 적지 않은 파일은 시험 하나를 2초로 센다.
 */
const BROWSER_SECONDS = {
	'editor-list': 440, 'check-scenes': 300, 'editor-element': 290, 'editor-save': 260, 'editor-inspector': 260, 'hub-a11y': 210,
	'editor-import': 210, 'deck-check': 170, 'scene-watch': 170, 'editor-controls': 160, 'editor-send': 140, 'deck-review': 140,
	'free-layout-editor': 140, 'editor-ratio': 130, 'request-pins': 130, 'theme-write': 130, 'baked-deck': 130, requests: 120, workspaces: 120,
	slides: 120, 'library-requests': 110, 'editor-media': 110, 'request-objects': 110, present: 110, assets: 100, 'editor-history': 100,
	'library-write': 100, presenter: 100, 'presenter-reopen': 100, 'editor-workspaces': 90, 'deck-arrival': 90, themes: 90,
	'presenter-review': 90, 'deck-removal': 80, 'experiment-cleanup': 80, 'working-copy': 80, 'editor-playback': 80, 'presenter-notes-edit': 80,
	decks: 70, finals: 70, 'library-removal': 70, 'hub-land': 70, 'effect-scenes': 60, 'theme-judgment-conflict': 60, 'unused-slides': 60,
	'detail-history': 50, 'editor-transitions': 50, 'free-layout': 50, 'take-recovery': 50, 'deck-creation': 40, 'editor-adjust': 40,
	'hub-shell': 40, 'inspector-media-focus': 40, 'library-recovery': 40, 'live-bakes': 40, offline: 40, pdf: 40, 'scene-recovery': 40,
	'take-removal': 40, 'take-strip': 40, 'bake-equivalence': 30, 'editor-present': 30, 'editor-theme': 30, 'library-initial': 30,
	'morph-pseudo': 30, 'presenter-version': 30, 'request-roundtrip': 30, 'synced-deck': 30, 'take-chooser': 30, 'take-merge': 30,
	'theme-export': 30, 'write-service': 30, 'library-judgment-conflict': 20, authoring: 20, 'final-present': 20, 'library-canvas': 20,
	'library-usage': 20, 'morph-hidden': 20, 'rapid-morph': 20, 'taste-canvas': 20, 'theme-live-selection': 20, 'media-owner': 10
};

/** 첫 조각의 잡은 모든 조각의 목록을 대조하고 `pnpm check:scenes`도 돌린다. 그만큼 시험을 덜 맡긴다. */
const FIRST_BROWSER_SECONDS = 100;

/** 통합 시험. CI 여섯 번의 로그에서 얻은 중간값이고 대략 60초를 넘는 파일만 적는다. 적지 않은 파일은 그 평균인 14초로 센다. */
const INTEGRATION_SECONDS = {
	watch: 250, 'deck-removal': 200, 'hub-land': 190, 'ops-update': 180, 'build-references': 150, 'live-verifier-versions': 150,
	'candidate-changes': 140, 'experiment-changes': 140, 'bake-command': 130, 'library-removal': 130, 'library-land': 120, 'ref-collect': 110,
	'live-shared-module': 100, 'scene-removal': 100, 'collect-write': 90, 'deck-save': 90, 'browser-experiments': 80, 'editor-media': 80,
	'experiment-owner': 80, 'live-publication': 80, 'request-history': 80, 'request-validation': 80, 'theme-write': 80, assets: 70,
	'build-generation': 70, 'build-rejections': 70, 'live-font-notices': 70, 'ref-media-roles': 70, 'request-reply': 70,
	'theme-land': 70, 'validated-generation': 70, 'writer-guard': 70, 'build-snapshot': 60, 'experiment-service': 60, finals: 60,
	'library-write': 60, 'pictures-ahead': 60, 'validate-write': 60, 'ops-auto-update': 50
};

/**
 * 오래 걸리는 파일부터 그때 가장 짧은 조각에 넣는다. 같은 목록이면 어느 잡에서나 같은 조각이 나온다.
 * @param table 파일마다 어림한 초
 * @param each 표에 없는 파일이 목록의 한 줄(브라우저는 시험 하나, 통합은 파일 하나)마다 더하는 초
 * @param first 첫 조각의 잡이 시험 말고 따로 쓰는 초
 */
function balance(tests, table, each, folder, suffix, first = 0) {
	const seconds = new Map();
	for (const { file } of tests) seconds.set(file, (seconds.get(file) ?? 0) + each);
	for (const [name, value] of Object.entries(table)) {
		const file = name + suffix;
		if (!seconds.has(file)) throw new Error('No such test file in the table of seconds: ' + folder + file);
		seconds.set(file, value);
	}
	const shards = Array.from({ length: total }, (_, at) => ({ seconds: at === 0 ? first : 0, files: [] }));
	for (const [file, value] of [...seconds].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1))) {
		const shard = shards.reduce((least, next) => next.seconds < least.seconds ? next : least);
		shard.seconds += value;
		shard.files.push(folder + file);
	}
	return shards.map(({ files }) => files);
}

const specsOf = (suites) => suites.flatMap((suite) => [...(suite.specs ?? []), ...specsOf(suite.suites ?? [])]);

function browser(engine) {
	const args = ['--project=' + engine, '--workers=1', '--grep-invert', '@observe'];
	return {
		// 시험별 시간을 로그에 남긴다. 시간 상한에 닿은 잡도 어느 시험이 오래 걸렸는지 보인다.
		run: (shard) => ['playwright', 'test', ...args, '--reporter=list', ...shard],
		split: (tests) => balance(tests, BROWSER_SECONDS, 2, 'tests/e2e/', '.spec.ts', FIRST_BROWSER_SECONDS),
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
	integration: {
		run: (shard) => ['vitest', 'run', '--project', 'integration', ...shard],
		split: (tests) => balance(tests, INTEGRATION_SECONDS, 14, 'tests/integration/', '.test.ts'),
		list: (shard) => readJson((file) => ['vitest', 'list', '--project', 'integration', ...shard, '--filesOnly', '--json=' + file])
			.map(({ file }) => ({ id: file, file: relative('tests/integration', file), watch: false })),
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
