/** Git의 공용 pre-commit 한 개와 워크트리별 표시. 다른 훅을 이어 붙이거나 설정을 바꾸지 않는다. */
import { randomUUID } from 'node:crypto';
import {
	accessSync, closeSync, constants, fchmodSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync,
	readFileSync, realpathSync, unlinkSync, writeFileSync
} from 'node:fs';
import { dirname, join } from 'node:path';

/** gitDir는 이 워크트리의 표시와 복구 기록을 둘 실제 경로다. commonDir는 리포지토리 안에서 공유한다. */
export type WriterCheckout = { root: string; commonDir: string; gitDir: string; branch: string };

const MARKER = 'presentation-hub-writer';
const HEADER = 'presentation-hub writer v1';

/** 관리하는 워크트리를 경로만으로 열어 원래의 허가 검사를 건너뛰지 않는다. */
export function hasWriterFiles({ gitDir, commonDir }: Pick<WriterCheckout, 'gitDir' | 'commonDir'>): boolean {
	return !!lstatSync(join(gitDir, MARKER), { throwIfNoEntry: false }) ||
		!!lstatSync(join(commonDir, 'hooks/pre-commit'), { throwIfNoEntry: false });
}

// 같은 훅을 직접 만든 워크트리에서도 실행한다. 표시 전체가 지금 폴더와 브랜치에 맞을 때만 막는다.
// 설정·경로·브랜치 이름은 실행 코드에 넣지 않는다. 서버는 commit-tree와 update-ref를 쓴다.
const HOOK = `#!/bin/sh
dir=$(git rev-parse --absolute-git-dir) || exit 1
marker="$dir/${MARKER}"
[ ! -L "$marker" ] && [ -f "$marker" ] || exit 0
ref=$(git symbolic-ref --quiet HEAD) || {
    [ "$?" -eq 1 ] && exit 0
    exit 1
}
root=$(git rev-parse --show-toplevel) || exit 1
printf '%s\\n' '${HEADER}' "$dir" "$root" "$ref" | cmp -s - "$marker"
case $? in
    1) exit 0 ;;
    0) echo '이 워크트리의 커밋은 허브 서버에서만 만들 수 있습니다.' >&2 ;;
    *) echo '워크트리의 쓰기 표시를 읽을 수 없습니다.' >&2 ;;
esac
exit 1
`;

/** 설치할 두 파일의 내용과 모드. 기존 파일의 내용이나 모드는 고치지 않는다. */
type Installation = { path: string; text: string; mode: number };

/** 파일 자체가 없는 경우만 null이다. 링크, 다른 내용과 실행할 수 없는 훅은 false다. */
function installed({ path, text, mode }: Installation): boolean | null {
	const entry = lstatSync(path, { bigint: true, throwIfNoEntry: false });
	if (!entry) return null;
	if (!entry.isFile() || entry.nlink !== 1n || entry.size !== BigInt(Buffer.byteLength(text))) return false;
	const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const opened = fstatSync(fd, { bigint: true });
		if (opened.dev !== entry.dev || opened.ino !== entry.ino || opened.ctimeNs !== entry.ctimeNs) return false;
		if (mode & 0o100) {
			if (!(opened.mode & 0o111n)) return false;
			accessSync(path, constants.X_OK);
		}
		const bytes = readFileSync(fd);
		const now = lstatSync(path, { bigint: true });
		return now.dev === entry.dev && now.ino === entry.ino && now.ctimeNs === entry.ctimeNs && bytes.equals(Buffer.from(text));
	} finally {
		closeSync(fd);
	}
}

/** 다 쓴 파일만 보인다. 동시에 누가 같은 이름을 차지하면 link가 실패하므로 그 파일은 그대로 두고 호출자가 재확인한다. */
function publish({ path, text, mode }: Installation, verify: () => void): void {
	verify();
	const tmp = join(dirname(path), '.presentation-hub-' + randomUUID());
	const fd = openSync(tmp, 'wx', mode);
	try {
		writeFileSync(fd, text);
		fchmodSync(fd, mode);
		verify();
		const opened = fstatSync(fd, { bigint: true });
		const entry = lstatSync(tmp, { bigint: true });
		if (opened.dev !== entry.dev || opened.ino !== entry.ino) throw new Error('설치 파일이 바뀌었습니다.');
		try {
			linkSync(tmp, path);
		} catch (error) {
			if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
		}
	} finally {
		try {
			const opened = fstatSync(fd, { bigint: true });
			const entry = lstatSync(tmp, { bigint: true, throwIfNoEntry: false });
			if (opened.dev === entry?.dev && opened.ino === entry.ino) unlinkSync(tmp);
		} finally {
			closeSync(fd);
		}
	}
}

const invalidHook = '기존 pre-commit 훅이 다르거나 실행할 수 없어 서버 쓰기를 껐습니다.';
const invalidMarker = '워크트리의 기존 쓰기 표시가 현재 경로 또는 브랜치와 다릅니다.';

function installation(tree: WriterCheckout) {
	const hooks = join(tree.commonDir, 'hooks');
	const hook = { path: join(hooks, 'pre-commit'), text: HOOK, mode: 0o700 };
	const marker = {
		path: join(tree.gitDir, MARKER),
		text: [HEADER, tree.gitDir, tree.root, 'refs/heads/' + tree.branch, ''].join('\n'),
		mode: 0o600
	};
	return { hooks, hook, marker };
}

/** 다른 Git 조회가 끝난 뒤에도 두 파일의 원문과 훅 실행 권한을 같은 차례 안에서 확인한다. */
export function inspectWriterHook(tree: WriterCheckout): string | null {
	const { hooks, hook, marker } = installation(tree);
	if (!installed(marker)) return invalidMarker;
	if (realpathSync.native(hooks) !== hooks || !installed(hook)) return invalidHook;
	return null;
}

/**
 * Git의 훅 전달 경로와 브랜치·관리 경로를 먼저 확인한 워크트리에만 쓴다. 기존 파일과 충돌하면 두 파일을 모두
 * 그대로 두고 사유를 돌려준다. 공용 훅과 폴더를 설치할 권한은 정상 시작에만 있다.
 */
export async function installWriterHook(
	tree: WriterCheckout, checkTrees: () => void, recheck: () => Promise<string | null>,
	mode: 'install' | 'mark' | 'inspect'
): Promise<string | null> {
	if (mode === 'inspect') return inspectWriterHook(tree);
	const { hooks, hook, marker } = installation(tree);
	const marked = installed(marker);
	if (marked === false) return invalidMarker;
	if (mode === 'install') {
		checkTrees();
		try {
			mkdirSync(hooks);
		} catch (error) {
			if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
		}
	}
	if (realpathSync.native(hooks) !== hooks) return 'Git 훅 폴더가 링크라서 서버 쓰기를 껐습니다.';
	const before = lstatSync(hooks, { bigint: true });
	const verify = () => {
		checkTrees();
		const now = lstatSync(hooks, { bigint: true });
		if (!now.isDirectory() || now.dev !== before.dev || now.ino !== before.ino || realpathSync.native(hooks) !== hooks) {
			throw new Error('훅 폴더가 바뀌었습니다.');
		}
	};
	verify();
	const active = installed(hook);
	if (active === false || (active === null && mode === 'mark')) return invalidHook;
	if (active === null) {
		publish(hook, verify);
		if (!installed(hook)) return invalidHook;
	}
	if (marked === null) publish(marker, verify);
	const changed = await recheck();
	if (changed) return changed;
	verify();
	return inspectWriterHook(tree);
}
