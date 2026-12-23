/**
 * 설치 스크립트(ops/macos/install.sh)가 빌드하거나 서비스를 바꾸기 전에 동기화 설정을 본다.
 * node scripts/verify-sync-settings.ts <내용 폴더> <허브 체크아웃> <원격 이름> <매체 폴더>
 * 서버가 회차를 시작할 때 쓰는 검사를 그대로 부른다. 원격에 접속하지 않고 아무것도 쓰지 않는다.
 * 의존성을 설치하기 전에도 돌아야 하므로 외부 패키지를 쓰는 파일은 불러오지 않는다.
 */
import { openGitRemote } from '../src/platform/git-remote.server.ts';
import { gitText } from '../src/platform/git.server.ts';
import { pinStoreFolder, separateStoreFolder } from '../src/slices/media/store-root.server.ts';

const [contentRoot = '', hubRoot = '', remote = '', store = ''] = process.argv.slice(2);

async function problem(): Promise<string | null> {
	const commonDir = await gitText(contentRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir']).catch(() => null);
	if (!commonDir) return '내용 폴더가 Git 저장소가 아니다: ' + contentRoot;
	try {
		await openGitRemote(contentRoot, remote);
	} catch (error) {
		return `내용 저장소의 원격 '${remote}' 을 쓸 수 없다. ` + (error instanceof Error ? error.message : String(error));
	}
	try {
		await pinStoreFolder(store);
		await separateStoreFolder(store, { hubRoot, contentRoot, commonDir });
	} catch {
		return '매체 폴더로 쓸 수 없다. 허브·내용·실험 폴더, Git 저장소와 겹치지 않는 폴더를 준다: ' + store;
	}
	return null;
}

const message = await problem();
if (message) {
	console.error(message);
	process.exitCode = 1;
}
