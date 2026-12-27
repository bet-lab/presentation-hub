import { spawn } from 'node:child_process';
import { cp, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURE = fileURLToPath(new URL('../fixtures/content/', import.meta.url));
const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));

/** 시험용 내용이 가진 장면 id */
export const FIXTURE_SCENES: readonly string[] = ['css-motion', 'lerp-card', 'media-card', 'probe-media', 'progress-part', 'raw-canvas', 'sample-card', 'webgl-probe'];

export type FixtureContent = { root: string; cleanup(): Promise<void> };

// 내용이 필요한 시험은 이 함수 하나로 내용 뿌리를 얻는다. 리포를 더럽히지 않도록 시험용 내용을 리포 밖
// 임시 폴더로 복사하고, 그 폴더가 제 잠금 파일로 의존성을 설치한다(허브의 작업 공간과 무관하다).
//
// 실제 내용 리포의 워크트리로 도는 시험(@real 꼬리표)만 `realContentRoot()` 로 그 폴더를 읽는다.
// 있는 파일을 고치는 시험과 거절 시험은 언제나 이 복사본에서 돈다.
export async function copyFixtureContent(): Promise<FixtureContent> {
	// 임시 폴더도 실제 경로로 둔다. macOS 의 /var 는 /private/var 로 풀려서, 시험이 받는 경로와 목록의 경로가 어긋난다.
	// 내용은 그 안의 content 에 둔다. 시험이 내용 옆에 만드는 워크트리도 같은 폴더에 들어가 함께 지워진다.
	const folder = await mkdtemp(join(await realpath(tmpdir()), 'ph-content-'));
	const root = join(folder, 'content');
	const cleanup = (): Promise<void> => rm(folder, { recursive: true, force: true });
	try {
		await cp(FIXTURE, root, { recursive: true, filter: (from) => !from.split(/[/\\]/).includes('node_modules') });
		await install(root);
	} catch (error) {
		await cleanup();
		throw error;
	}
	return { root, cleanup };
}

/**
 * tests/fixtures/<dir> 의 장면 폴더 하나를 내용 사본의 scenes/ 에 넣는다. 폴더 이름이 장면 id 다.
 * 공용 시험용 내용에 두지 않는 장면(그 시험만 쓰는 장면)을 넣는 길이다. 감시가 쓰는 도중의 폴더를 읽지 않게 허브를 띄우기 전에 부른다.
 */
export async function addFixtureScene(root: string, dir: string): Promise<void> {
	await cp(join(FIXTURES, dir), join(root, 'scenes', basename(dir)), { recursive: true, errorOnExist: true, force: false });
}

/** HUB_TEST_CONTENT 가 가리키는 실제 내용 폴더. 없으면 undefined. @real 시험만 읽는다. */
export function realContentRoot(): string | undefined {
	const value = process.env.HUB_TEST_CONTENT;
	return value === undefined || value === '' ? undefined : value;
}

/**
 * HUB_TEST_WORKSPACE 가 가리키는 실제 내용 리포의 다른 워크트리. 그 폴더 이름이 작업 공간 이름이다.
 * HUB_TEST_CONTENT 가 없으면 이것만 있어도 undefined 다. @real 시험만 읽는다.
 */
export function realWorkspaceRoot(): string | undefined {
	const value = process.env.HUB_TEST_WORKSPACE;
	return realContentRoot() === undefined || value === undefined || value === '' ? undefined : value;
}

// 설치의 출력은 모아 두었다가 실패할 때만 오류에 싣는다. 시험 출력을 어지럽히지 않는다.
export function install(dir: string, args: string[] = ['--frozen-lockfile']): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn('pnpm', ['install', ...args, '--ignore-workspace', '--dir', dir], {
			stdio: ['ignore', 'pipe', 'pipe']
		});
		let output = '';
		const keep = (chunk: Buffer): void => {
			output += chunk.toString('utf8');
		};
		child.stdout.on('data', keep);
		child.stderr.on('data', keep);
		child.on('error', reject);
		child.on('close', (code) => {
			if (code === 0) resolve();
			else reject(new Error(`시험용 내용의 의존성 설치가 실패했다(종료 코드 ${code}): ${dir}\n${output}`));
		});
	});
}
