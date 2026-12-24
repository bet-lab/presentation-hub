import { realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hubRootFrom } from '../../platform/settings.server.ts';

const EXAMPLE_CONTENT = ['examples', 'content'];

/** 작업 폴더의 .hub/pdf 가 이 모듈로 가면 그 폴더의 실제 경로(내용 폴더에서 링크로 불렀다), 아니면 null */
const linkedFolder = async (cwd: string, self: string): Promise<string | null> => {
	const real = await realpath(cwd);
	const linked = await realpath(join(real, '.hub', 'pdf')).catch(() => null);
	return linked !== null && linked === (await realpath(self)) ? real : null;
};

/**
 * 서버 없이 도는 명령(hub pdf, hub deck check)이 볼 내용 폴더. 적은 폴더(content), 적지 않았으면 .hub/pdf 링크가 있는 작업 폴더,
 * 그것도 아니면 이 허브 체크아웃의 예제 내용이다. moduleUrl 은 빌드한 pdf.js 의 주소다. 상대 경로는 base 를 기준으로 푼다: 링크로
 * 불렀으면 작업 폴더, 아니면 pnpm 을 부른 폴더(INIT_CWD. 없으면 작업 폴더)다. 폴더가 없으면 contentRoot 가 null 이다
 */
export async function findContent(o: { content: string | null; env: NodeJS.ProcessEnv; cwd: string; moduleUrl: string }) {
	const self = fileURLToPath(o.moduleUrl);
	const hubRoot = hubRootFrom(self);
	const linked = await linkedFolder(o.cwd, self);
	const base = linked ?? (o.env.INIT_CWD || o.cwd);
	const given = o.content !== null ? resolve(base, o.content) : (linked ?? join(hubRoot, ...EXAMPLE_CONTENT));
	const found = await realpath(given).catch(() => null);
	const contentRoot = found !== null && (await stat(found)).isDirectory() ? found : null;
	return { hubRoot, base, given, contentRoot };
}
