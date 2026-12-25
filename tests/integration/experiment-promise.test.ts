/**
 * 비교 목록의 약속을 무작위로 고친 라이브와 실험에서 확인한다. 막지 않은 목록은 실제로 합친 결과와 모두 맞아야 한다.
 * 기댓값은 라이브, 실험, 합친 커밋의 파일을 여기서 읽어 계산한다. 구현의 견주는 함수를 부르면 같은 실수를 함께 하게 된다.
 */
import { spawnSync } from 'node:child_process';
import { expect, it, onTestFinished } from 'vitest';
import { compareCommits, type Comparison } from '../../src/slices/content-landing/experiment-compare.server.ts';
import { mergeCommits } from '../../src/slices/content-landing/land-merge.server.ts';
import { deckReviewApi } from '../../src/slices/deck-editing/index.server.ts';
import { tempDir } from '../helpers/build.ts';

const SEED = Number(process.env.PROMISE_SEED ?? 20261225);
const CASES = Number(process.env.PROMISE_CASES ?? 160);

type Segment = { id: string; scene: string; props: Record<string, unknown>; beats: { at: number; notes?: string }[]; [key: string]: unknown };
type Deck = { title: string; canvas: object; theme: string; segments: Segment[]; [key: string]: unknown };
type Files = Record<string, string>;
type Side = { deck: Deck; files: Files };

const DECK = 'decks/book/deck.json';
const css = (theme: string) => 'themes/' + theme + '/theme.css';
/** 장면마다 쓰는 파일이다. 둘은 한 파일을 함께 쓴다. */
const USES: Record<string, string[]> = {
	title: ['scenes/title/Scene.svelte', 'scenes/shared/axis.ts'],
	chart: ['scenes/chart/Scene.svelte', 'scenes/shared/axis.ts'],
	quote: ['scenes/quote/Scene.svelte']
};
const THEMES = ['plain', 'dark'];
const PATHS = [DECK, ...new Set(Object.values(USES).flat()), ...THEMES.map(css)];
const SETTINGS = ['title', 'canvas', 'theme', 'derivedFrom', 'pageFrame', 'type'];

function mulberry(seed: number) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
const random = mulberry(SEED);
const int = (n: number) => Math.floor(random() * n);
const pick = <T>(list: readonly T[]) => list[int(list.length)];

function segmentOf(id: string): Segment {
	const segment = { id, scene: pick(Object.keys(USES)), sceneVersion: 1, seed: 1 + int(9), props: { title: id }, beats: [] };
	if (random() < 0.5) return segment;
	return {
		...segment, props: { title: id, body: '본문 ' + id, points: ['하나 ' + id, '둘 ' + id, '셋 ' + id] },
		beats: [{ at: 0.5, notes: '말 ' + id }, { at: 1 }], part: '묶음 ' + id, notes: '노트 ' + id, source: '출처 ' + id
	};
}

const FIELDS: ((segment: Segment, text: string) => void)[] = [
	(segment, text) => { segment.props.title = text; },
	(segment, text) => { segment.props = { ...segment.props, body: text }; },
	(segment, text) => { segment.notes = text; },
	(segment, text) => { segment.source = text; },
	(segment, text) => { segment.beats = [{ at: 0.5 }, { at: 1, notes: text }]; }
];
const line = (files: Files, path: string, text: string) => {
	const lines = files[path].split('\n');
	lines[int(lines.length - 1)] = text;
	files[path] = lines.join('\n');
};

/** 한 가지 일이다. 같은 씨앗을 양쪽에 쓰면 같은 값으로 고친다. */
const WORK: Record<string, (side: Side, text: string) => void> = {
	move: ({ deck: { segments } }) => segments.splice(int(segments.length), 0, ...segments.splice(int(segments.length), 1)),
	remove: ({ deck: { segments } }) => segments.splice(int(segments.length), 1),
	edit: ({ deck: { segments } }, text) => pick(FIELDS)(pick(segments), text),
	edits: ({ deck: { segments } }, text) => {
		const segment = pick(segments);
		for (let n = 0; n < 3; n++) pick(FIELDS)(segment, text + n);
	},
	add: ({ deck: { segments } }, text) => segments.splice(int(segments.length + 1), 0, segmentOf(random() < 0.1 ? 'x' : text.replace(' ', '-'))),
	copy: ({ deck: { segments } }, text) => {
		const copied = structuredClone(pick(segments));
		copied.props.title = text;
		segments.splice(int(segments.length + 1), 0, copied);
	},
	scene: ({ deck: { segments } }) => { pick(segments).scene = pick(Object.keys(USES)); },
	theme: ({ deck }) => { deck.theme = pick(THEMES); },
	setting: ({ deck }, text) => {
		const type = structuredClone(deck.type) as { scale: number; title: { weight: number }; body: { weight: number } };
		const change = int(6);
		if (change === 0) deck.canvas = { w: 1280, h: 800 };
		else if (change === 1) deck.title = text;
		else if (change === 2) deck.pageFrame = random() < 0.5;
		else if (change === 3) type.scale = pick([1.1, 1.2]);
		else pick([type.title, type.body]).weight = pick([300, 500, 600]);
		deck.type = type;
	},
	sceneFile: ({ files }, text) => line(files, 'scenes/' + pick(Object.keys(USES)) + '/Scene.svelte', '<!--' + text + '-->'),
	sharedFile: ({ files }, text) => line(files, 'scenes/shared/axis.ts', '// ' + text),
	themeFile: ({ files }, text) => line(files, css(pick(THEMES)), '/* ' + text + ' */')
};
/** 자주 하는 일은 여러 번 적는다. */
const TURNS = ['move', 'move', 'remove', 'edit', 'edit', 'edit', 'edits', 'add', 'copy', 'scene', 'theme', 'setting', 'sceneFile', 'sharedFile', 'themeFile'];

function caseOf() {
	const base: Side = {
		deck: {
			v: 1, id: 'book', title: '책', canvas: { w: 1280, h: 720 }, theme: 'plain', pageFrame: true,
			type: { scale: 1, title: { font: 'sans', weight: 700 }, body: { font: 'sans', weight: 400 } },
			segments: [...'abcdefgh'].slice(0, 3 + int(6)).map(segmentOf)
		},
		files: Object.fromEntries(PATHS.slice(1).map((path) => [path, Array.from({ length: 12 }, (_, i) => '/* ' + path + ' ' + i + ' */\n').join('')]))
	};
	const [live, trial] = [structuredClone(base), structuredClone(base)];
	const done = { live: [] as string[], trial: [] as string[] };
	const work = (side: 'live' | 'trial', name: string, text: string) => {
		const target = side === 'live' ? live : trial;
		if (target.deck.segments.length) WORK[name](target, text);
		done[side].push(name);
	};
	for (const side of ['live', 'trial'] as const) for (let n = int(3); n >= 0; n--) work(side, pick(TURNS), side + ' ' + n);
	if (random() < 0.25) {
		// 양쪽이 같은 값으로 고친다. 앞의 일로 덱이 달라졌으면 같은 id의 구간을 고친다.
		const [id, field] = [pick(base.deck.segments).id, pick(FIELDS)];
		for (const { deck } of [live, trial]) for (const segment of deck.segments) if (segment.id === id) field(segment, '함께');
		done.live.push('same');
		done.trial.push('same');
	}
	return { base, live, trial, done };
}

const written = ({ deck, files }: Side): Files => ({ [DECK]: JSON.stringify(deck, null, 2) + '\n', ...files });

/** 경우마다 이어지지 않은 이력 하나를 만든다. 한 번에 넣어 커밋마다 Git을 띄우지 않는다. */
function importStream(cases: ReturnType<typeof caseOf>[]) {
	const data = (text: string) => 'data ' + Buffer.byteLength(text) + '\n' + text + '\n';
	return cases.flatMap(({ base, live, trial }, at) => [base, live, trial].map((side, i) => {
		const mark = at * 3 + 1;
		return 'commit refs/heads/' + ['base', 'live', 'trial'][i] + at + '\nmark :' + (mark + i) + '\n' +
			'committer hub-test <hub-test@example.invalid> 1700000000 +0000\n' + data('시험') + (i ? 'from :' + mark + '\n' : '') +
			Object.entries(written(side)).map(([path, text]) => 'M 100644 inline ' + path + '\n' + data(text)).join('');
	})).join('');
}

/** 객체에 적은 열쇠의 차례는 값이 아니다. */
const value = (raw: unknown): string => JSON.stringify(raw, (_, entry: unknown) => entry && typeof entry === 'object' && !Array.isArray(entry)
	? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1))) : entry) ?? '';
const equal = (a: unknown, b: unknown) => value(a) === value(b);
const byId = (deck: Deck, id: string) => deck.segments.filter((segment) => segment.id === id);

/** 막지 않은 목록에서 약속과 어긋난 것을 적는다. */
function misses(found: Comparison, live: Files, trial: Files, merged: Files): string[] {
	const wrong: string[] = [];
	const must = (ok: boolean, text: string) => { if (!ok) wrong.push(text); };
	const [now, next, after]: Deck[] = [live, trial, merged].map((files) => JSON.parse(files[DECK]));
	const book = found.decks.find(({ id }) => id === 'book');
	const rows = book?.segments ?? [];
	const differ = (a: Files, b: Files, paths: string[]) => paths.some((path) => a[path] !== b[path]);
	const settings = (a: Deck, b: Deck) => SETTINGS.filter((key) => !equal(a[key], b[key]));
	const restyled = differ(live, merged, [css(after.theme)]);
	// 실험이 라이브에 이미 들어 있으면 라이브의 덱이 어떤 모양이든 달라지지 않는다.
	if (!differ(live, merged, PATHS)) return found.decks.length || found.outside.length ? ['달라지는 것이 없는데 실렸다'] : [];

	for (const id of new Set([now, next, after].flatMap(({ segments }) => segments.map(({ id }) => id)))) {
		const [[was], [will], own] = [byId(now, id), byId(after, id), byId(next, id)];
		const listed = rows.filter((row) => row.id === id);
		const [row] = listed;
		must(listed.length <= 1, id + ' 두 번 실렸다');
		must(byId(after, id).length <= 1, id + ' 합친 덱에 두 번 있다');
		const recoded = !!will && differ(live, merged, USES[will.scene]);
		const edited = !equal(was, will);
		const onlyLive = !own.length && !!was && !!will;
		must(!edited || !!row, id + ' 달라지는데 없다');
		must(!!row || onlyLive || !will || !(recoded || restyled), id + ' 장면이나 테마가 달라지는데 없다');
		if (!row) continue;
		must(edited || recoded || restyled || row.moved, id + ' 달라지지 않는데 실렸다');
		must(row.kind === (!was ? 'added' : !will ? 'removed' : edited || recoded || restyled ? 'changed' : 'moved'), id + ' 종류 ' + row.kind);
		must(!was || !will || row.causes.some((cause) => cause !== 'code' && cause !== 'theme') === edited, id + ' 값의 까닭 ' + row.causes);
		must(!was || !will || (row.causes.includes('code') === recoded && row.causes.includes('theme') === restyled), id + ' 코드의 까닭 ' + row.causes);
		for (const [side, deck] of [[row.now, now], [row.next, next]] as const) {
			if (!side) continue;
			const before = deck.segments.slice(0, side.number - 1);
			must(equal(deck.segments[side.number - 1], side.segment), id + ' 번호 ' + side.number);
			must(side.first === before.reduce((sum, { beats }) => sum + 1 + beats.length, 0), id + ' 첫 정지 자리 ' + side.first);
		}
		must(!!row.now === !!was && !!row.next === !!own.length, id + ' 앞뒤 화면');
		if (!row.next || !will) {
			must(!row.behind, id + ' 보일 그림이 없는데 behind다');
			continue;
		}
		const shown = equal(row.next.segment, will);
		must(shown || (row.behind && equal(will, was)), id + ' 보인 것과 다르게 합쳐진다');
		const same = shown && !differ(trial, merged, [...USES[will.scene], css(after.theme)]) &&
			!settings(next, after).some((key) => ['canvas', 'theme', 'type', 'pageFrame'].includes(key));
		must(row.behind === !same, id + ' behind ' + row.behind);
	}

	const order = (deck: Deck, other: Deck) => deck.segments.map(({ id }) => id).filter((id) => byId(other, id).length).join();
	must((order(now, after) !== order(after, now)) === rows.some(({ moved }) => moved), '차례');
	must(equal(settings(now, after).sort(), [...book?.settings ?? []].sort()), '설정 ' + book?.settings);
	must((book?.theme ?? restyled) === restyled || !book, '덱의 테마');
	const scenes = rows.flatMap(({ id }) => byId(after, id).flatMap(({ scene }) => USES[scene]));
	const tied = [...book ? [DECK, css(after.theme)] : [], ...scenes];
	const changed = PATHS.filter((path) => live[path] !== merged[path]);
	must(equal(changed.filter((path) => !tied.includes(path)).sort(), found.outside), '구간 밖 ' + found.outside);
	return wrong;
}

it('막지 않은 목록은 합친 결과와 같고, 목록에 없는 것은 달라지지 않는다', async () => {
	const { dir, cleanup } = await tempDir('ph-promise-');
	onTestFinished(cleanup);
	const git = (args: string[], input = '') => {
		const done = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: dir, input, maxBuffer: 1 << 30 });
		expect(done.status, done.stderr.toString()).toBe(0);
		return done.stdout;
	};
	const cases = Array.from({ length: CASES }, caseOf);
	git(['init', '-q', '-b', 'main']);
	git(['fast-import', '--quiet'], importStream(cases));
	const refs = new Map(git(['for-each-ref', '--format=%(refname:short) %(objectname)']).toString().trim().split('\n')
		.map((ref) => ref.split(' ') as [string, string]));

	const users = (path: string) => Object.keys(USES).filter((scene) => USES[scene].includes(path));
	const ports = {
		...deckReviewApi(async () => ({ scenes: [] })), build: async () => ({ failed: false, settled: true, built: { now: '', next: '' }, scenes: [] })
	};
	type Result = { at: number; found: Comparison; refused: boolean; commits: string[] };
	const results: Result[] = [];
	const queue = cases.map((_, at) => at);
	await Promise.all(Array.from({ length: 8 }, async () => {
		for (let at = queue.shift(); at !== undefined; at = queue.shift()) {
			const [live, head] = [refs.get('live' + at) ?? '', refs.get('trial' + at) ?? ''];
			const found = await compareCommits(dir, { live, head }, ports, { trial: true, use: async (paths) => paths.map(users) });
			// 비교 화면은 줄로 합친 결과를 보이고 어긋난 구간은 목록에서 막는다. 반영은 어긋난 덱을 스스로 거절한다.
			const [{ commit }, landed] = await Promise.all((['lines', 'strict'] as const).map((decks) => mergeCommits({ root: dir, ours: live, theirs: head, decks })));
			expect(found.conflict === null, '경우 ' + at + '의 충돌').toBe(commit !== null);
			if (commit) results.push({ at, found, refused: landed.commit === null, commits: [live, head, commit] });
		}
	}));

	const wanted = results.flatMap(({ commits }) => commits.flatMap((commit) => PATHS.map((path) => commit + ':' + path)));
	const output = git(['cat-file', '--batch'], wanted.join('\n') + '\n');
	let offset = 0;
	const texts = wanted.map(() => {
		const start = output.indexOf(10, offset) + 1;
		const size = Number(output.toString('latin1', offset, start).split(' ')[2]);
		offset = start + size + 1;
		return output.toString('utf8', start, start + size);
	});
	const count = { cases: CASES, conflict: CASES - results.length, both: 0, free: 0 };
	const wrong: string[] = [];
	for (const { at, found, refused, commits } of results) {
		const [live, trial, merged] = commits.map((): Files => Object.fromEntries(PATHS.map((path) => [path, texts.shift() ?? ''])));
		if (found.decks.some(({ both, segments }) => both || segments.some((row) => row.both))) count.both++;
		else {
			count.free++;
			wrong.push(...[...misses(found, live, trial, merged), ...(refused ? ['반영이 거절한다'] : [])]
				.map((text) => [at, cases[at].done.live, cases[at].done.trial, text].join(' | ')));
		}
	}
	expect(wrong, JSON.stringify(count)).toEqual([]);
	expect(count.free, JSON.stringify(count)).toBeGreaterThan(CASES / 5);
}, 180_000);
