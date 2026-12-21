/** 허브가 소유권과 커밋을 확인한 같은 사본에서만 중단된 수집을 진단한다. 기록과 원문은 전송하지 않는다. */
import { fileURLToPath } from 'node:url';
import { hubRootFrom } from '../../platform/settings.server.ts';
import { bindCheckout, readHead } from './checkout.server.ts';
import { destinations, pendingCollection, proposal } from './collect-files.server.ts';
import type { CommandCheckout } from './command-checkout.server.ts';
import { collectionPending, pendingAt } from './experiment-media-files.server.ts';

const damaged = '수집 기록을 확인할 수 없습니다. 작업 파일과 Git 관리 폴더의 수집 기록을 보존하고 확인하세요.';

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

		// 셋 다 같은 재개 포트를 쓴다. 기록의 텍스트나 임의 경로를 명령에 넣지 않는다.
		const action = (['deck', 'site', 'effect'] as const).find((kind) =>
			plan.files.some(({ path }) => path.startsWith('library/items/' + kind + '-'))) ?? 'deck';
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
