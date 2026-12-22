/** 허브가 소유권과 커밋을 확인한 같은 사본에서만 중단된 수집을 진단한다. 기록과 원문은 전송하지 않는다. */
import { fileURLToPath } from 'node:url';
import { hubRootFrom } from '../../platform/settings.server.ts';
import { bindCheckout, readHead, type Checkout } from './checkout.server.ts';
import { destinations, expectCollection, pendingCollection, proposal } from './collect-files.server.ts';
import type { CommandCheckout } from './command-checkout.server.ts';
import { collectionPending, pendingAt } from './experiment-media-files.server.ts';
import { treeOf } from './objects.server.ts';
import { compareDisk } from './worktree.server.ts';
import type { WritePath } from './write.values.ts';

const damaged = '수집 기록을 확인할 수 없습니다. 작업 파일과 Git 관리 폴더의 수집 기록을 보존하고 확인하세요.';

/** 파일 이름 속 개행이나 방향 제어 문자가 진단을 바꾸지 않도록 인용한다. */
function separateEdits(edits: WritePath[]) {
	const names = edits.slice(0, 3).map(({ text }) => JSON.stringify(text).replace(
		/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (char) => '\\u{' + char.codePointAt(0)?.toString(16) + '}'
	));
	return [
		`수집 대상 밖의 파일 ${edits.length}개가 달라져 중단된 수집을 재개할 수 없습니다(${names.join(', ')}${edits.length > 3 ? ' 등' : ''}).`,
		'수집 대상과 Git 관리 폴더의 수집 기록은 그대로 두세요. 모르는 변경은 소유자와 먼저 확인하세요.',
		'본인이 편집한 파일을 작업 사본 밖에 보관하고 복사본을 확인한 뒤 그 파일만 HEAD 상태로 돌리세요. 직접 만든 새 파일은 사본 밖으로 옮기세요.',
		'같은 사본에서 hub status가 재개 명령을 표시하면 실행하고, 수집이 끝나면 보관한 편집을 다시 적용하세요.'
	].join(' ');
}

/** 모든 명령은 같은 계획을 재개한다. 확인한 경로로 명령을 고르고 기록에 든 글은 출력하지 않는다. */
function resumeAction(files: readonly { path: string }[]) {
	if (files.some(({ path }) => path.startsWith('library/taste/'))) return 'canvas';
	if (files.some(({ path }) => path.startsWith('library/sets/'))) return 'import';
	return (['deck', 'site', 'effect'] as const).find((kind) =>
		files.some(({ path }) => path.startsWith('library/items/' + kind + '-'))) ?? 'deck';
}

/** 설치가 멈춘 시점에 따라 승인한 경로 일부는 이미 달라져 있다. 그 밖의 편집만 재개 전에 알린다. */
export async function collectionToResume(site: Checkout, commit: string) {
	try {
		const record = pendingCollection(site);
		if (!record) return null;
		const head = await readHead(site);
		if (pendingAt(site) || head.text !== commit || (record.base !== commit && record.next !== commit)) {
			return { message: damaged };
		}
		const plan = proposal(site, record);
		const files = destinations(plan);
		if (files.length !== record.entries.length) return { message: damaged };
		const disk = await compareDisk(site, await treeOf(site, head));
		if (!disk) {
			return { message: '중단된 수집의 작업 파일을 대조할 수 없습니다. 작업 파일과 Git 관리 폴더의 수집 기록을 보존하고 소유자와 확인하세요.' };
		}
		expectCollection(site, record);
		const targets = new Set(files.map(({ path }) => path));
		const edits = disk.different.filter(({ text }) => !targets.has(text));
		if (edits.length) return { message: separateEdits(edits) };
		return { action: resumeAction(plan.files), token: record.token, digest: record.digest };
	} catch {
		return { message: damaged };
	}
}

export async function collectionNotice(here: CommandCheckout, server: URL) {
	try {
		if (!collectionPending(here)) return null;
		const recovery = await collectionToResume(await bindCheckout(here), here.checkout.commit);
		if (!recovery) return damaged;
		if ('message' in recovery) return recovery.message;
		const { action } = recovery;
		const root = hubRootFrom(fileURLToPath(import.meta.url));
		const unsafe = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(root);
		const hub = unsafe ? '"$HUB"' : "'" + root.replaceAll("'", "'\\''") + "'";
		return '중단된 수집이 있습니다. 같은 작업 사본에서 다음 명령으로 이어 가세요.\n' +
			(unsafe ? 'HUB 환경 변수에 허브 폴더의 절대 경로를 지정하세요.\n' : '') +
			'pnpm --dir ' + hub + ' ref:' + action + ' --resume --server ' + server.origin;
	} catch {
		return damaged;
	}
}
