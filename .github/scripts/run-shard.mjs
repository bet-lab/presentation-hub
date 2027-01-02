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
	'editor-list': 510, 'editor-element': 330, 'check-scenes': 320, 'editor-save': 310, 'editor-inspector': 210, 'deck-review': 200,
	'editor-controls': 200, 'request-pins': 190, 'editor-import': 180, 'deck-check': 170, 'hub-a11y': 170, requests: 170, 'scene-watch': 160,
	'picture-crop': 150, assets: 140, 'editor-boxes': 140, 'editor-ratio': 140, 'editor-slide-grid': 140, 'baked-deck': 130, 'editor-media': 130,
	'editor-replace': 130, 'theme-write': 130, 'editor-align': 130, 'editor-sections': 100, 'editor-send': 120, 'free-layout-editor': 120, 'request-objects': 120,
	'editor-picture-insert': 120, 'editor-emphasis': 130, 'theme-apply': 110, 'theme-flow': 110, 'speaker-pdf': 40, 'present-loop': 110, 'editor-box-groups': 100, 'editor-workspaces': 110, present: 110, 'presenter-reopen': 110, slides: 110, workspaces: 110,
	'editor-boxes-away': 110, 'deck-removal': 100, 'library-pointing': 100, 'library-requests': 100, 'library-write': 100, presenter: 100,
	'scene-list': 100, 'editor-migrate': 90, 'hub-land': 90, 'presenter-review': 90, themes: 90, 'working-copy': 90, decks: 80,
	'editor-playback': 80, 'present-pointer': 70, 'pdf-range': 50, 'presenter-tools': 50, 'deck-tools': 20, 'export-run': 50, handout: 20, 'presenter-note-requests': 80, 'theme-language': 80, 'theme-draft': 80, 'specimen-insert': 80, 'deck-creation': 70, 'deck-rename': 70, 'editor-paste': 70,
	'effect-scenes': 70, 'experiment-cleanup': 70, 'live-bakes': 70, 'pointing-present': 70, 'present-requests': 70, 'presenter-notes-edit': 70,
	'ux-present-source': 70, 'ux-theme-target': 70, 'deck-arrival': 60, 'editor-history': 60, finals: 60, 'free-layout': 60, 'hub-shell': 60,
	'take-strip': 60, 'theme-detail': 60, 'sync-checks': 60, 'default-scenes': 50, 'library-recovery': 50, 'library-removal': 50, offline: 50,
	pdf: 50, 'presenter-version': 50, runs: 90, 'request-roundtrip': 50, 'scene-recovery': 50, 'synced-deck': 50, 'take-recovery': 50, 'theme-export': 50,
	'unused-slides': 50, 'theme-diff': 50, 'present-zoom': 50, 'element-links': 60, 'bake-equivalence': 40, 'detail-history': 40, 'editor-adjust': 40,
	'editor-conflict': 40, morph: 40, 'morph-pseudo': 40, preload: 40, 'presenter-marks': 40, 'presenter-rehearsal': 40, 'sync-status': 40,
	'theme-removal': 40, 'ux-experiment-scope': 40, authoring: 30, 'editor-present': 30, 'editor-transitions': 30, 'editor-wait': 30, 'slide-png': 30, 'frame-timing': 30,
	'inspector-media-focus': 30, library: 30, 'rapid-morph': 30, 'take-chooser': 30, 'take-removal': 30, 'theme-judgment-conflict': 30,
	'theme-specimen': 30, thumbnails: 30, 'write-review': 30, capture: 20, 'deck-start': 20, 'editor-theme': 20, 'final-present': 20,
	'hub-screens': 20, 'library-canvas': 20, 'library-initial': 20, 'library-judgment-conflict': 20, 'library-usage': 20, 'media-clock': 20,
	'media-owner': 20, 'morph-hidden': 20, 'overlay-values': 20, 'page-frame': 20, 'pointing-scenes': 20, 'preload-media': 20,
	'presenter-recovery-layout': 20, 'scene-compare': 20, stage: 20, 'take-merge': 20, 'taste-canvas': 20, 'theme-scope': 20, transitions: 20,
	'write-service': 20, 'theme-live-selection': 10, 'ux-request-copy': 10
};

/** 첫 조각의 잡은 모든 조각의 목록을 대조하고 `pnpm check:scenes`도 돌린다. 그만큼 시험을 덜 맡긴다. */
const FIRST_BROWSER_SECONDS = 100;

/** 통합 시험. CI 로그에서 러너의 빠르기를 맞춰 얻은 값이고 대략 60초를 넘는 파일만 적는다. 적지 않은 파일은 그 평균인 13초로 센다. */
const INTEGRATION_SECONDS = {
	watch: 240, 'deck-removal': 220, 'hub-land': 200, 'example-media': 180, 'live-verifier-versions': 180, 'build-references': 170,
	'bake-command': 160, 'ops-update': 160, 'experiment-changes': 150, 'theme-removal': 150, 'candidate-changes': 140, 'library-land': 140,
	'example-assets': 120, 'collect-write': 110, 'library-removal': 110, 'live-publication': 110, 'build-rejections': 100, 'deck-save': 100,
	finals: 100, 'hub-take-command': 100, 'ref-collect': 100, 'request-validation': 100, 'scene-removal': 100, 'live-shared-module': 90,
	'same-pictures': 90, 'build-memory': 80, 'experiment-owner': 80, 'request-history': 80, 'theme-write': 80, 'validate-write': 80,
	'writer-guard': 80, 'browser-experiments': 70, 'build-generation': 70, 'build-snapshot': 70, 'experiment-service': 70,
	'library-write': 70, 'live-bake-code': 70, 'live-bake-notices': 70, 'ref-media-roles': 70, 'sync-failure': 70, 'validated-generation': 70,
	assets: 60, 'editor-media': 60, 'finals-hub': 60, 'hub-deck-command': 60, 'merged-deck': 60, 'request-reply': 60,
	'request-withdrawal': 60, 'theme-land': 60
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
		split: (tests) => balance(tests, INTEGRATION_SECONDS, 13, 'tests/integration/', '.test.ts'),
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
