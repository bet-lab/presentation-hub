/** 새 작업 사본에만 편집 설정과 로컬 링크를 준비한다. 파일을 넘긴 뒤에는 다시 쓰지 않는다. */
import { lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, statSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { blob, candidate, treeOf } from './objects.server.ts';
import { distinctPaths } from './worktree.server.ts';
import type { ObjectName } from './write.values.ts';

/** 실험을 만들 때 넣는 첫 커밋의 제목. 사람이 한 저장을 셀 때 이 커밋을 뺀다(experiment-ahead.server.ts) */
export const SETUP_TITLE = '작업 사본의 타입과 로컬 링크 설정';

const homes = ['.agents/skills', '.claude/skills'];
const ignores = ['node_modules/', '.hub/', '.DS_Store', ...homes.map((home) => home + '/presentation-hub-*')];
const defaults = {
	compilerOptions: {
		target: 'ESNext', module: 'ESNext', moduleResolution: 'bundler', strict: true,
		noEmit: true, skipLibCheck: true, verbatimModuleSyntax: true, allowImportingTsExtensions: true, types: [],
		paths: {
			'@presentation-hub/scene-kit': ['./.hub/scene-kit/index.ts'],
			svelte: ['./.hub/svelte'],
			'svelte/*': ['./.hub/svelte/*']
		}
	},
	include: ['scenes/**/*.ts', 'scenes/**/*.svelte', '.hub/scene-kit/assets.d.ts']
};

/** 설정의 객체가 아닌 값을 빈 객체로 덮어쓰지 않는다. */
function object(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 장면 작성 스킬의 경로만 보충한다. 이미 연결되면 기존 주석과 들여쓰기까지 유지한다. */
async function config(text: string | undefined): Promise<string | null> {
	if (text === undefined) return JSON.stringify(defaults, null, '\t') + '\n';
	const { parseConfigFileTextToJson } = await import('typescript');
	const parsed = parseConfigFileTextToJson('tsconfig.json', text);
	const original: unknown = parsed.config;
	if (parsed.error || !object(original)) throw new Error('tsconfig.json을 읽을 수 없습니다.');
	const options = original.compilerOptions ?? {};
	const include = original.include ?? [];
	if (!object(options) || !Array.isArray(include)) throw new Error('편집기의 타입 설정을 확인할 수 없습니다.');
	const paths = options.paths ?? {};
	if (!object(paths)) throw new Error('타입 경로를 확인할 수 없습니다.');
	const needed = defaults.compilerOptions.paths;
	for (const [key, target] of Object.entries(needed)) {
		const current = paths[key];
		if (current !== undefined && (!Array.isArray(current) || ![target[0], target[0].slice(2)].includes(current[0]))) {
			throw new Error('다른 타입 경로를 사용하고 있습니다.');
		}
	}
	const missing = defaults.include.filter((path) => !include.includes(path));
	if (!missing.length && Object.keys(needed).every((key) => Object.hasOwn(paths, key))) return null;
	return JSON.stringify({
		...original, compilerOptions: { ...options, paths: { ...needed, ...paths } }, include: [...include, ...missing]
	}, null, '\t') + '\n';
}

/** 생성 때와 비교 때 같은 규칙으로 고정한 원문에서 필요한 설정만 구한다. */
export async function setupChanges(read: (path: string) => Promise<string | undefined>) {
	const changes: { path: string; bytes: Buffer }[] = [];
	const text = await config(await read('tsconfig.json'));
	if (text !== null) changes.push({ path: 'tsconfig.json', bytes: Buffer.from(text) });
	const ignore = await read('.gitignore') ?? '';
	// 앞의 /는 맨 위 폴더에만 걸린다. 맨 위에만 생기는 폴더는 그것으로 충분하지만 .DS_Store는 하위 폴더에도 생긴다.
	const lines = new Set(ignore.split(/\r?\n/).map((line) => line === '/.DS_Store' ? line : line.replace(/^\//, '')));
	const missing = ignores.filter((rule) => !lines.has(rule) && !(rule === 'node_modules/' && lines.has('node_modules')));
	if (missing.length) {
		const prefix = ignore && !ignore.endsWith('\n') ? ignore + '\n' : ignore;
		changes.push({ path: '.gitignore', bytes: Buffer.from(prefix + missing.join('\n') + '\n') });
	}
	return changes;
}

/** 라이브 파일·인덱스를 건드리지 않고 고정한 커밋에서 시작한다. 필요한 경우에만 실험 전용 첫 커밋을 만든다. */
export async function initialCommit(live: Checkout, head: ObjectName): Promise<ObjectName> {
	const before = await treeOf(live, head);
	const read = async (path: string) => {
		const entry = before.get(path);
		return entry && new TextDecoder('utf-8', { fatal: true }).decode(await blob(live, entry));
	};
	const changes = await setupChanges(read);
	if (!distinctPaths(new Set([...before.keys(), ...changes.map(({ path }) => path)]))) {
		throw new Error('편집 설정 경로가 겹칩니다.');
	}
	return changes.length ? candidate(live, head, before, changes, SETUP_TITLE) : head;
}

/** 없는 폴더를 만들 때도 이미 있는 링크나 중첩 Git 폴더를 따라가지 않는다. */
function directory(root: string, path: string, create: boolean): void {
	let at = root;
	for (const part of path.split('/')) {
		at = join(at, part);
		if (!lstatSync(at, { throwIfNoEntry: false })) {
			if (!create) return;
			mkdirSync(at);
		}
		if (!lstatSync(at).isDirectory() || realpathSync.native(at) !== at ||
			lstatSync(join(at, '.git'), { throwIfNoEntry: false })) throw new Error('준비 폴더의 위치가 다릅니다.');
	}
}

/** 설치 전과 후에 같은 검사를 한다. 중단된 준비는 비어 있는 자리만 채우고 기존 링크를 절대 교체하지 않는다. */
export function editorLinks(site: Checkout, hubRoot: string, create: boolean): void {
	checkAnchor(site);
	directory(site.root, 'node_modules', false);
	const links = new Map([
		['.hub/scene-kit', 'node_modules/@presentation-hub/scene-kit'],
		['.hub/svelte', 'node_modules/svelte'],
		['.hub/skills', 'skills']
	]);
	for (const entry of readdirSync(join(hubRoot, 'skills'), { withFileTypes: true })) {
		if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
		const skill = entry.name;
		if (!statSync(join(hubRoot, 'skills', skill, 'SKILL.md'), { throwIfNoEntry: false })?.isFile()) continue;
		for (const home of homes) links.set(home + '/presentation-hub-' + skill, 'skills/' + skill);
	}
	const missing = new Map<string, string>();
	for (const [at, to] of links) {
		const path = join(site.root, at);
		const target = join(hubRoot, to);
		if (!statSync(target).isDirectory()) throw new Error('허브 타입이나 스킬이 없습니다.');
		directory(site.root, dirname(at), false);
		const entry = lstatSync(path, { throwIfNoEntry: false });
		if (entry) {
			if (!entry.isSymbolicLink() || readlinkSync(path) !== target) throw new Error('편집기의 링크 자리가 다릅니다.');
		} else missing.set(at, target);
	}
	if (!create) return;
	for (const [at, target] of missing) {
		checkAnchor(site);
		directory(site.root, dirname(at), true);
		symlinkSync(target, join(site.root, at));
	}
}
