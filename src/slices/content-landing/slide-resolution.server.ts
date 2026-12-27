/** 충돌 기록이 가리키는 세 원문으로 장별 선택을 다시 만든다. 브라우저에는 장 번호만 보낸다. */
import type { Conflict } from './catchup.wire.ts';
import type { Checkout } from './checkout.server.ts';
import { slideResolution } from './merged-deck.wire.ts';
import { blob } from './objects.server.ts';

export async function splitConflict(site: Checkout, item?: Conflict) {
	if (!item || item.kind !== 'text' || item.files.length !== 1 || !/^decks\/[a-z0-9-]+\/deck\.json$/.test(item.path)) return null;
	const { base, ours, theirs, path } = item.files[0];
	if (path !== item.path || !base || !ours || !theirs || ours.mode !== theirs.mode || ours.mode !== base.mode) return null;
	try {
		const decode = new TextDecoder('utf-8', { fatal: true });
		const [from, a, b] = await Promise.all([base, ours, theirs].map(async (entry) => decode.decode(await blob(site, entry))));
		return slideResolution({ base: from, ours: a, theirs: b });
	} catch {
		return null;
	}
}
