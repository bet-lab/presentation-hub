/** 허브가 소유권과 커밋을 확인한 같은 사본에서만 중단된 수집을 진단한다. 기록과 원문은 전송하지 않는다. */
import { fileURLToPath } from 'node:url';
import { hubRootFrom } from '../../platform/settings.server.ts';
import { bindCheckout, readHead } from './checkout.server.ts';
import { destinations, pendingCollection, proposal } from './collect-files.server.ts';
import type { CommandCheckout } from './command-checkout.server.ts';
import { collectionPending, pendingAt } from './experiment-media-files.server.ts';

const damaged = '수집 기록을 확인할 수 없습니다. 작업 파일과 Git 관리 폴더의 수집 기록을 보존하고 확인하세요.';

/** 모든 명령은 같은 계획을 재개한다. 확인한 경로로 명령을 고르고 기록에 든 글은 출력하지 않는다. */
function resumeAction(files: readonly { path: string }[]) {
	if (files.some(({ path }) => path.startsWith('library/taste/'))) return 'canvas';
	if (files.some(({ path }) => path.startsWith('library/sets/'))) return 'import';
	return (['deck', 'site', 'effect'] as const).find((kind) =>
		files.some(({ path }) => path.startsWith('library/items/' + kind + '-'))) ?? 'deck';
}

export async function collectionNotice(here: CommandCheckout, server: URL) {
	try {
		if (!collectionPending(here)) return null;
		const site = await bindCheckout(here);
		const head = await readHead(site);
		const record = pendingCollection(site);
		if (!record || pendingAt(site) || head.text !== here.checkout.commit ||
			(record.base !== head.text && record.next !== head.text)) return damaged;
		const plan = proposal(site, record);
		if (destinations(plan).length !== record.entries.length) return damaged;

		const action = resumeAction(plan.files);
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
