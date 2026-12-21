import type { Stats } from 'node:fs';
import { lstat, mkdir, readdir, readlink, realpath, rename, rm, stat, symlink, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hubRootFrom } from '../../platform/settings.server.ts';
import {
	ContentFolderMissing,
	ContentLink,
	HubPartMissing,
	Linked,
	SpotTaken,
	type LinkOutcome
} from './content-link.model.ts';
import { FsPath, InvalidPath } from './generation.values.ts';

// 내용 폴더에 허브의 것을 잇는다(pnpm content:link <내용 폴더>). 내용의 파일에는 허브의 경로를 적지 않고 이 링크로만 닿는다.
// 링크는 모두 내용 리포의 git 이 무시하는 자리(.hub/ 와 두 스킬 자리의 presentation-hub-*)에 둔다.

/** 거는 링크. at 은 내용 폴더 기준, target 은 허브 뿌리 기준의 경로다 */
type Planned = { at: string; target: string };

/** 허브의 스킬이 사는 폴더(허브 뿌리 기준) */
const HUB_SKILLS = 'skills';

/**
 * 내용 폴더에서 일하는 에이전트가 스킬을 찾는 두 자리. 에이전트는 <자리>/<이름>/SKILL.md 한 단계만 보므로
 * 허브의 스킬마다 presentation-hub-<스킬> 링크를 따로 건다
 */
const SKILL_HOMES = ['.agents/skills', '.claude/skills'] as const;
const SKILL_PREFIX = 'presentation-hub-';

// 쓰기 후보에는 명령과 스킬을 잇지 않고, 타입 검사에서 쓰는 두 링크만 건다.
export const TYPE_LINKS: readonly Planned[] = [
	{ at: '.hub/scene-kit', target: 'node_modules/@presentation-hub/scene-kit' },
	{ at: '.hub/svelte', target: 'node_modules/svelte' }
];

const HUB_LINKS: readonly Planned[] = [
	...TYPE_LINKS,
	// 내용 폴더에서 돌리는 검사
	{ at: '.hub/check', target: 'build/content-check.js' },
	// 내용 폴더에서 그림·영상을 들이는 명령
	{ at: '.hub/media-add', target: 'build/media-add.js' },
	// 내용 폴더에서 덱의 PDF 를 만드는 명령
	{ at: '.hub/pdf', target: 'build/pdf.js' },
	{ at: '.hub/bake', target: 'build/bake.js' }
];

const USAGE = '쓰는 법: pnpm content:link <내용 폴더>';

/** resolve 와 join 을 거친 경로라 늘 절대 경로다. 아니면 결함이다 */
const fsPath = (raw: string): FsPath => {
	const path = FsPath.parse(raw);
	if (path instanceof InvalidPath) throw new Error(`절대 경로가 아니다: ${raw}`);
	return path;
};

/** 그 경로에 아무것도 없다(중간의 이름이 폴더가 아닌 경우 포함) */
const isAbsent = (error: unknown): boolean =>
	error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR');

/** 링크를 따라가지 않고 본다(lstat), 또는 링크를 따라간 끝을 본다(stat). 없으면 null */
const look = async (read: (path: string) => Promise<Stats>, path: string): Promise<Stats | null> => {
	try {
		return await read(path);
	} catch (error) {
		if (isAbsent(error)) return null;
		throw error;
	}
};

/** 허브의 skills/ 아래 SKILL.md 가 있는 폴더의 이름. 이름 차례다 */
async function hubSkills(skillsRoot: string): Promise<string[]> {
	const skills: string[] = [];
	for (const name of (await readdir(skillsRoot)).sort()) {
		if ((await look(stat, join(skillsRoot, name, 'SKILL.md')))?.isFile() === true) skills.push(name);
	}
	return skills;
}

/** 스킬마다 두 스킬 자리에 거는 링크 */
const skillLinks = (skills: readonly string[]): Planned[] =>
	SKILL_HOMES.flatMap((home) =>
		skills.map((skill) => ({ at: `${home}/${SKILL_PREFIX}${skill}`, target: `${HUB_SKILLS}/${skill}` }))
	);

/** 있는 데까지는 링크를 푼 실제 경로로 바꾸고, 그 아래 없는 부분은 이름 그대로 잇는다 */
async function settled(path: string): Promise<string> {
	const tail: string[] = [];
	for (let at = path; ; at = dirname(at)) {
		const real = await realpath(at).catch((error: unknown) => {
			if (isAbsent(error)) return null;
			throw error;
		});
		if (real !== null) return join(real, ...tail);
		if (dirname(at) === at) return path;
		tail.unshift(basename(at));
	}
}

/** path 가 root 의 안쪽(root 자신은 빼고)이다 */
const isInside = (root: string, path: string): boolean => {
	const rel = relative(root, path);
	return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/**
 * 지울 옛 스킬 링크. 두 스킬 자리의 presentation-hub-* 가운데 이번에 걸 자리가 아니고, 링크이며,
 * 허브의 skills/ 안을 가리키는데 그것이 없어진 것이다. 링크가 아닌 것과 다른 곳을 가리키는 링크는 남긴다.
 * skillsRoot 는 허브 skills/ 의 실제 경로, planned 는 이번에 걸 링크의 절대 경로다
 */
async function staleLinks(contentDir: string, skillsRoot: string, planned: ReadonlySet<string>): Promise<string[]> {
	const stale: string[] = [];
	// 두 스킬 자리가 한 폴더를 함께 쓰면(한쪽이 다른 쪽으로 가는 링크) 같은 링크가 두 번 보인다. 실제 자리로 한 번만 센다
	const seen = new Set<string>();
	for (const home of SKILL_HOMES) {
		const dir = join(contentDir, home);
		if ((await look(stat, dir))?.isDirectory() !== true) continue;
		// 상대 경로로 적은 링크는 링크가 놓인 폴더의 실제 경로 기준으로 풀린다
		const realDir = await realpath(dir);
		for (const name of (await readdir(dir)).sort()) {
			const at = join(dir, name);
			if (!name.startsWith(SKILL_PREFIX) || planned.has(at) || seen.has(join(realDir, name))) continue;
			seen.add(join(realDir, name));
			if ((await look(lstat, at))?.isSymbolicLink() !== true) continue;
			// 따라가 닿는 것이 있으면 없어진 것이 아니다
			if ((await look(stat, at)) !== null) continue;
			if (isInside(skillsRoot, await settled(resolve(realDir, await readlink(at))))) stale.push(at);
		}
	}
	return stale;
}

/**
 * 링크 하나를 걸 수 있는지 본다. 위 폴더(.hub, .agents/skills 등)는 없거나 폴더(폴더로 가는 링크 포함)여야 하고,
 * 링크의 자리는 비었거나 링크여야 한다. 걸 수 없으면 막은 자리를 돌려준다.
 */
async function blockedSpot(contentDir: string, at: string): Promise<string | null> {
	const segments = at.split('/');
	for (let depth = 1; depth < segments.length; depth++) {
		const parent = join(contentDir, ...segments.slice(0, depth));
		// 없는 폴더 아래는 모두 비었다
		if ((await look(lstat, parent)) === null) return null;
		if ((await look(stat, parent))?.isDirectory() !== true) return parent;
	}
	const spot = join(contentDir, at);
	const found = await look(lstat, spot);
	return found === null || found.isSymbolicLink() ? null : spot;
}

/** 링크를 옆 이름으로 만든 뒤 제자리로 옮긴다. 있던 링크는 옮기는 순간 바뀐다 */
async function placeLink(at: string, target: string): Promise<void> {
	await mkdir(dirname(at), { recursive: true });
	const next = join(dirname(at), `.${basename(at)}.${process.pid}.link`);
	await rm(next, { force: true });
	await symlink(target, next);
	try {
		await rename(next, at);
	} catch (error) {
		await rm(next, { force: true });
		throw error;
	}
}

/**
 * 내용 폴더에 허브의 스킬(스킬마다 하나), scene-kit, svelte, 검사 명령으로 가는 링크를 건다. 링크는 허브의 절대 경로를 가리킨다.
 * 허브의 skills/ 안의 없어진 것을 가리키는 옛 스킬 링크는 지운다.
 * 모든 자리와 허브의 대상을 먼저 본 뒤에 바꾼다. 하나라도 걸 수 없으면 아무것도 바꾸지 않는다.
 */
export async function linkContent(hubRoot: string, contentDir: string): Promise<LinkOutcome> {
	if ((await look(stat, contentDir))?.isDirectory() !== true) return new ContentFolderMissing(fsPath(contentDir));
	const skillsDir = join(hubRoot, HUB_SKILLS);
	if ((await look(stat, skillsDir))?.isDirectory() !== true) return new HubPartMissing(fsPath(skillsDir));
	const skillsRoot = await realpath(skillsDir);
	const planned = [...skillLinks(await hubSkills(skillsRoot)), ...HUB_LINKS];
	for (const link of planned) {
		const target = join(hubRoot, link.target);
		if ((await look(stat, target)) === null) return new HubPartMissing(fsPath(target));
		const blocked = await blockedSpot(contentDir, link.at);
		if (blocked !== null) return new SpotTaken(fsPath(blocked));
	}
	const stale = await staleLinks(contentDir, skillsRoot, new Set(planned.map((link) => join(contentDir, link.at))));
	for (const at of stale) await unlink(at);
	const links: ContentLink[] = [];
	for (const link of planned) {
		const at = join(contentDir, link.at);
		const target = join(hubRoot, link.target);
		await placeLink(at, target);
		links.push(new ContentLink(fsPath(at), fsPath(target)));
	}
	return new Linked(
		links,
		stale.map((at) => fsPath(at))
	);
}

/** 결과를 알리고 종료 코드를 돌려준다. 실패는 표준 오류로 간다 */
function report(outcome: LinkOutcome, contentDir: string): number {
	const fail = (text: string): number => {
		process.stderr.write(`${text}\n`);
		return 1;
	};
	if (outcome instanceof Linked) {
		const lines = outcome.links.map((link) => `  ${relative(contentDir, link.at.text)}  ${link.target.text}`);
		process.stdout.write(`내용 폴더에 허브로 가는 링크를 걸었다: ${contentDir}\n${lines.join('\n')}\n`);
		const removed = outcome.removed.map((at) => `  ${relative(contentDir, at.text)}`);
		if (removed.length > 0) process.stdout.write(`허브에서 없어진 스킬로 가던 링크를 지웠다:\n${removed.join('\n')}\n`);
		return 0;
	}
	if (outcome instanceof SpotTaken) {
		return fail(
			`링크를 걸 자리에 링크가 아닌 것이 있어 아무 링크도 걸지 않았다: ${outcome.spot.text}\n` +
				'그 자리의 것을 옮기거나 지운 뒤 다시 돌린다.'
		);
	}
	if (outcome instanceof ContentFolderMissing) {
		return fail(`내용 폴더가 없거나 폴더가 아니다: ${outcome.folder.text}`);
	}
	if (outcome instanceof HubPartMissing) {
		return fail(
			`링크가 가리킬 허브의 것이 없어 아무 링크도 걸지 않았다: ${outcome.part.text}\n` +
				'허브 폴더에서 pnpm install 과 pnpm build 를 먼저 돌린다.'
		);
	}
	const unreachable: never = outcome;
	return unreachable;
}

/**
 * pnpm content:link 의 본체. 인자 하나(내용 폴더)를 받는다. 상대 경로는 pnpm 을 부른 폴더(INIT_CWD) 기준이고,
 * 그 값이 없으면 작업 폴더 기준이다. 허브는 이 모듈의 자리에서 찾는다. 종료 코드를 돌려준다(0 성공, 1 실패, 2 쓰는 법).
 */
export async function contentLinkMain(
	args: readonly string[],
	env: NodeJS.ProcessEnv,
	cwd: string,
	moduleUrl: string
): Promise<number> {
	// pnpm 이 스크립트 이름 뒤의 -- 를 그대로 넘길 수 있다
	const given = args.filter((arg) => arg !== '--');
	const [dir] = given;
	if (given.length !== 1 || dir === undefined || dir === '') {
		process.stderr.write(`${USAGE}\n`);
		return 2;
	}
	const base = env.INIT_CWD !== undefined && env.INIT_CWD !== '' ? env.INIT_CWD : cwd;
	const contentDir = resolve(base, dir);
	return report(await linkContent(hubRootFrom(fileURLToPath(moduleUrl)), contentDir), contentDir);
}
