import { cp, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { HUB, listFiles, tempDir } from './build.ts';

// 스킬(skills/<이름>/)의 글과 예제를 읽는 도움 함수. 시험이 만드는 것은 모두 리포 밖 임시 폴더에 둔다.

export const SKILLS = join(HUB, 'skills');

/** skills/ 아래 글 파일과 그 내용. 없는 폴더는 빈 목록이다 */
export const skillTexts = async (): Promise<{ file: string; text: string }[]> => {
	const files = (await listFiles(SKILLS)).filter((f) => /\.(?:md|ts|svelte|json|css)$/.test(f));
	return Promise.all(files.map(async (file) => ({ file, text: await readFile(join(SKILLS, file), 'utf8') })));
};

/** skills/ 의 글에 든 ```json 블록 가운데 compilerOptions 가 있는 것(내용 폴더의 tsconfig.json) */
export const skillTsconfigs = async (): Promise<unknown[]> => {
	const texts = await skillTexts();
	const blocks = texts.flatMap(({ text }) => [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1] ?? ''));
	return blocks.flatMap((block) => {
		try {
			const parsed: unknown = JSON.parse(block);
			return typeof parsed === 'object' && parsed !== null && 'compilerOptions' in parsed ? [parsed] : [];
		} catch {
			return [];
		}
	});
};

/** 예제 장면(examples/scenes/)을 가진 스킬의 이름. 이름 차례다 */
export async function skillsWithExamples(): Promise<string[]> {
	const skills = (await readdir(SKILLS, { withFileTypes: true })).filter((e) => e.isDirectory());
	const found: string[] = [];
	for (const skill of skills) {
		if ((await stat(join(SKILLS, skill.name, 'examples', 'scenes')).catch(() => null))?.isDirectory() === true) found.push(skill.name);
	}
	return found.sort();
}

export type SkillContent = {
	/** 내용 뿌리(스킬의 examples/ 를 복사한 폴더) */
	root: string;
	/** root 를 담은 임시 폴더. 세대 캐시처럼 내용 옆에 둘 것을 여기 둔다 */
	dir: string;
	/** 예제 장면의 id(scenes/ 아래 폴더 이름) */
	scenes: string[];
	cleanup(): Promise<void>;
};

/**
 * 스킬의 예제 폴더(skills/<스킬>/examples/)를 리포 밖의 내용 뿌리로 복사한다. 제 package.json·pnpm-lock.yaml 이 없으면 기본 예제
 * 내용의 것(의존성 없음)을 둔다
 */
export async function copySkillContent(skill: string): Promise<SkillContent> {
	const tmp = await tempDir('ph-skill-');
	try {
		const root = join(tmp.dir, 'content');
		await cp(join(SKILLS, skill, 'examples'), root, { recursive: true });
		for (const name of ['package.json', 'pnpm-lock.yaml']) {
			if ((await stat(join(root, name)).catch(() => null)) === null) {
				await cp(join(HUB, 'examples', 'content', name), join(root, name));
			}
		}
		const scenes = (await readdir(join(root, 'scenes'), { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
		return { root, dir: tmp.dir, scenes, cleanup: tmp.cleanup };
	} catch (error) {
		await tmp.cleanup();
		throw error;
	}
}
