import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { HUB } from './build.ts';
import { copyFixtureContent, type FixtureContent } from './content.ts';

// 허브의 명령을 프로세스로 돌리는 도움 함수. 통합 시험(vitest)과 브라우저 시험(Playwright)이 함께 쓰므로 단언은 두지 않고,
// 뜻대로 되지 않으면 던진다. 먼저 pnpm build 가 있어야 한다.

export type Run = { code: number | null; output: string };

/** 명령 하나를 돌려 종료 코드와 표준 출력·오류를 합친 글을 받는다. 이 시험을 돌리는 Node 를 PATH 맨 앞에 둔다 */
export const run = (command: string, args: string[], cwd: string): Promise<Run> =>
	new Promise((resolve, reject) => {
		const child = spawn(command, args, {
			cwd,
			env: { ...process.env, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}` },
			stdio: ['ignore', 'pipe', 'pipe']
		});
		let output = '';
		const keep = (chunk: Buffer): void => {
			output += chunk.toString('utf8');
		};
		child.stdout.on('data', keep);
		child.stderr.on('data', keep);
		child.on('error', reject);
		child.on('close', (code) => resolve({ code, output }));
	});

/** 허브 폴더에서 `pnpm content:link <내용 폴더>` 를 돌린다 */
export const contentLink = (dir: string): Promise<Run> => run('pnpm', ['--silent', 'content:link', dir], HUB);

/** 내용 폴더에서 node 를 앞에 붙이지 않고 .hub/check 를 바로 돌린다 */
export const hubCheck = (root: string): Promise<Run> => run('./.hub/check', [], root);

/** 허브 폴더에서 `pnpm check:scenes` 를 돌린다. content 가 없으면 인자 없이(허브의 예제 내용) 돌린다 */
export const checkScenes = (content?: string): Promise<Run> =>
	run('pnpm', ['--silent', 'check:scenes', ...(content === undefined ? [] : ['--content', content])], HUB);

/** 내용 폴더에 content:link 를 건다. 실패하면 던진다 */
export async function linkContent(root: string): Promise<void> {
	const linked = await contentLink(root);
	if (linked.code !== 0) throw new Error(`content:link 가 실패했다(종료 코드 ${linked.code}).\n${linked.output}`);
}

/** 시험용 내용을 리포 밖으로 복사하고 content:link 를 건다. 링크가 실패하면 복사본을 지우고 던진다 */
export async function linkedFixture(): Promise<FixtureContent> {
	const content = await copyFixtureContent();
	try {
		await linkContent(content.root);
	} catch (error) {
		await content.cleanup();
		throw error;
	}
	return content;
}

/** 복사본의 장면 파일 하나를 고친다. 고친 글이 그대로면(바꿀 자리를 찾지 못했다) 던진다 */
export async function editScene(root: string, file: string, edit: (text: string) => string): Promise<void> {
	const path = join(root, 'scenes', file);
	const before = await readFile(path, 'utf8');
	const after = edit(before);
	if (after === before) throw new Error(`장면 파일에서 고칠 자리를 찾지 못했다: ${file}`);
	await writeFile(path, after);
}
