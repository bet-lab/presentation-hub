/** 허브에서 확인한 작업 사본의 테마 두 파일만 기존 내용과 대조해 바꾼다. */
import {
	closeSync, constants, fchmodSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync,
	renameSync, rmdirSync, unlinkSync, writeFileSync, type BigIntStats
} from 'node:fs';
import { join } from 'node:path';

type Snapshot = { stat: BigIntStats; text: string };
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** 같은 파일 시스템 객체인지 확인한다. */
function sameFile(left: BigIntStats, right: BigIntStats): boolean {
	return left.dev === right.dev && left.ino === right.ino;
}

/** 링크나 별도 Git 뿌리로 이어지는 폴더는 테마의 쓰기 대상이 아니다. */
function directory(path: string): BigIntStats {
	const stat = lstatSync(path, { bigint: true });
	if (!stat.isDirectory() || realpathSync.native(path) !== path ||
		lstatSync(join(path, '.git'), { throwIfNoEntry: false })) {
		throw new Error(`테마 폴더가 일반 디렉터리가 아닙니다. ${path}`);
	}
	return stat;
}

/** 없는 파일은 null이다. 기존 파일은 링크를 따라가지 않고 실제 파일과 이름을 함께 확인한다. */
function snapshot(path: string): Snapshot | null {
	const named = lstatSync(path, { bigint: true, throwIfNoEntry: false });
	if (!named) return null;
	if (!named.isFile() || named.nlink !== 1n) throw new Error(`일반 파일 하나가 필요합니다. ${path}`);
	const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = fstatSync(fd, { bigint: true });
		if (!stat.isFile() || stat.nlink !== 1n || !sameFile(stat, named)) throw new Error(`파일이 바뀌었습니다. ${path}`);
		try {
			return { stat, text: utf8.decode(readFileSync(fd)) };
		} catch (error) {
			throw new Error(`UTF-8 파일을 읽지 못했습니다. ${path}`, { cause: error });
		}
	} finally {
		closeSync(fd);
	}
}

/** 파일 두 개와 상위 폴더를 고정한다. 변경이 필요할 때만 새 내용을 준비하고, 두 번째 교체 실패 때 첫 파일을 복원한다. */
export function openTheme(root: string, id: string, checkCheckout: () => void) {
	const themes = join(root, 'themes');
	const folder = join(themes, id);
	const parent = directory(themes);
	const target = directory(folder);
	const cssPath = join(folder, 'theme.css');
	const tokensPath = join(folder, 'tokens.ts');
	const css = snapshot(cssPath);
	if (!css) throw new Error(`theme.css 가 없습니다. ${cssPath}`);
	const tokens = snapshot(tokensPath);

	/** 확인 이후 폴더가 교체되면 원래 파일을 안전하게 찾을 수 없다. */
	function verifyFolder() {
		checkCheckout();
		if (!sameFile(parent, directory(themes)) || !sameFile(target, directory(folder))) {
			throw new Error(`테마 폴더가 바뀌었습니다. ${folder}`);
		}
	}

	return {
		css: css.text, tokens: tokens?.text,
		write(plan: { css: string; tokens: string }) {
			const files = [
				{ path: tokensPath, before: tokens, after: plan.tokens, expected: tokens },
				{ path: cssPath, before: css, after: plan.css, expected: css }
			];
			/** 결과가 그대로인 입력과 없었던 경로도 계획에 쓴 판과 맞아야 한다. */
			function verifyInputs() {
				for (const { path, expected } of files) {
					const current = snapshot(path);
					if (current?.text !== expected?.text || (current && expected &&
						(!sameFile(current.stat, expected.stat) || current.stat.mode !== expected.stat.mode))) {
						throw new Error(`파일이 바뀌었습니다. ${path}`);
					}
				}
			}
			verifyFolder();
			verifyInputs();
			const edits = files.filter(({ before, after }) => before?.text !== after);
			if (!edits.length) return;
			const scratch = join(folder, '.theme-fill');
			try {
				mkdirSync(scratch, { mode: 0o700 });
			} catch (error) {
				if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
				throw new Error(`테마 채우기가 진행 중이거나 중단된 기록이 있습니다. ${scratch}와 hub status를 확인하세요.`, { cause: error });
			}
			const staging = directory(scratch);
			/** 승인한 폴더와 이 호출이 만든 임시 디렉터리에 파일 작업을 묶는다. */
			function verifyStaging() {
				verifyFolder();
				if (!sameFile(staging, directory(scratch))) throw new Error(`임시 폴더가 바뀌었습니다. ${scratch}`);
			}
			const prepared: string[] = [];
			const installed: { path: string; stat: BigIntStats; backup?: string }[] = [];
			let preserve = false;
			/** 이 호출이 놓은 판이 남아 있을 때만 원래 파일로 돌린다. */
			function restore() {
				for (const edit of installed.reverse()) {
					verifyStaging();
					const stat = lstatSync(edit.path, { bigint: true });
					if (!sameFile(stat, edit.stat) || stat.mode !== edit.stat.mode ||
						stat.mtimeNs !== edit.stat.mtimeNs || stat.size !== edit.stat.size) {
						throw new Error(`파일이 바뀌었습니다. ${edit.path}`);
					}
					if (edit.backup) renameSync(edit.backup, edit.path);
					else unlinkSync(edit.path);
				}
			}
			/** 임시 파일의 이름이 이미 있으면 보존하고, 이 호출이 만든 파일만 지울 목록에 넣는다. */
			function stage(name: string, text: string, mode: number, keepMode = false): string {
				const file = join(scratch, name);
				const fd = openSync(file, 'wx', mode);
				prepared.push(file);
				try {
					writeFileSync(fd, text);
					if (keepMode) fchmodSync(fd, mode);
				} finally {
					closeSync(fd);
				}
				return file;
			}
			try {
				// 자동 저장이 중간 파일이나 복구본을 실험 커밋에 넣지 않게 한다.
				stage('.gitignore', '*\n', 0o600);
				const ready = edits.map((edit, index) => {
					const mode = edit.before ? Number(edit.before.stat.mode & 0o777n) : 0o666;
					const next = stage(`${index}-next`, edit.after, mode, Boolean(edit.before));
					const backup = edit.before && stage(`${index}-before`, edit.before.text, mode, true);
					return { edit, next, backup };
				});
				for (const { edit, next, backup } of ready) {
					verifyStaging();
					verifyInputs();
					const stat = lstatSync(next, { bigint: true });
					if (edit.before) renameSync(next, edit.path);
					else linkSync(next, edit.path);
					installed.push({ path: edit.path, stat, backup: backup ?? undefined });
					if (!edit.before) unlinkSync(next);
					edit.expected = { stat, text: edit.after };
				}
				verifyStaging();
				verifyInputs();
			} catch (error) {
				try {
					restore();
				} catch (rollbackError) {
					preserve = true;
					throw new Error(`테마 파일 복원을 확인하지 못했습니다. ${scratch}의 복구 파일과 hub status를 확인하세요. ${String(error)}`,
						{ cause: rollbackError });
				}
				throw error;
			} finally {
				if (!preserve) {
					verifyStaging();
					for (const path of prepared.reverse()) {
						if (lstatSync(path, { throwIfNoEntry: false })) unlinkSync(path);
					}
					rmdirSync(scratch);
				}
			}
		}
	};
}
