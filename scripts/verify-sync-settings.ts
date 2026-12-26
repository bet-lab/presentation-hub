/**
 * 설치 스크립트(ops/shared/install.sh)가 빌드하거나 서비스를 바꾸기 전에 동기화 설정을 본다.
 * node scripts/verify-sync-settings.ts <내용 폴더> <허브 체크아웃> <원격 이름> [매체 폴더]
 * 매체 폴더를 주지 않으면 매체도 그 원격으로 주고받는 설정이다.
 * 원격과 매체 폴더의 자리는 서버가 회차를 시작할 때 쓰는 검사를 그대로 부른다. 원격에 접속하지 않고 아무것도 쓰지 않는다.
 * 의존성을 설치하기 전에도 돌아야 하므로 외부 패키지를 쓰는 파일은 불러오지 않는다.
 */
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { openGitRemote } from '../src/platform/git-remote.server.ts';
import { gitText } from '../src/platform/git.server.ts';
import { pinStoreFolder, separateStoreFolder } from '../src/slices/media/store-root.server.ts';
import { MediaStoreUnavailable } from '../src/slices/media/store.values.ts';

const [contentRoot = '', hubRoot = '', remote = '', store] = process.argv.slice(2);

async function problem(): Promise<string | null> {
	const places = await gitText(contentRoot, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir']).catch(() => '');
	const [top, commonDir = ''] = places.split('\n');
	if (top !== contentRoot) return '내용 폴더가 Git 저장소의 맨 위 폴더가 아니다: ' + contentRoot;
	// 서버는 main 을 체크아웃한 라이브에서만 쓰고 동기화한다. 분리된 HEAD 도 받지 않는다
	const head = await gitText(contentRoot, ['symbolic-ref', '--quiet', 'HEAD']).catch(() => '');
	if (head !== 'refs/heads/main') return '내용 폴더에 main 브랜치가 체크아웃돼 있지 않다: ' + contentRoot;
	try {
		await openGitRemote(contentRoot, remote);
	} catch (error) {
		return `내용 저장소의 원격 '${remote}' 을 쓸 수 없다. ` + (error instanceof Error ? error.message : String(error));
	}
	if (store === undefined) return null;
	try {
		await pinStoreFolder(store);
		await separateStoreFolder(store, { hubRoot, contentRoot, commonDir });
		await access(store, constants.R_OK | constants.W_OK | constants.X_OK);
	} catch (error) {
		// 파일을 읽지 못한 오류에는 코드가 있고, 자리가 겹쳐 거절한 오류에는 없다
		const cause = error instanceof MediaStoreUnavailable ? error.cause : error;
		if (cause instanceof Error && 'code' in cause) return `매체 폴더를 읽고 쓸 수 없다(${String(cause.code)}): ` + store;
		return '매체 폴더로 쓸 수 없다. 허브·내용·실험 폴더, Git 저장소와 겹치지 않는 폴더를 준다: ' + store;
	}
	return null;
}

const message = await problem();
if (message) {
	console.error(message);
	process.exitCode = 1;
}
