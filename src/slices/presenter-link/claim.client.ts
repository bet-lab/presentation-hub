// 한 토큰을 발표 화면 하나만 쓰게 한다. 발표 주소에는 토큰이 들어 있어, 주소를 다른 탭에 붙여 넣거나 탭을 복제하면 두 발표 화면이 같은
// 채널에 선다. 그러면 발표자 보기는 두 화면의 상태를 번갈아 받고, 명령은 둘 가운데 하나에만 닿아 청중 화면이 갈라진다.
// - 주소에서 토큰을 읽은 문서는 받기 전에 그 토큰의 채널에 먼저 쓰는 화면이 있는지 묻는다(claim). 있으면 그 화면이 답하고(taken), 물은
//   문서가 새 토큰으로 물러난다.
// - 다시 불러온 문서는 앞 문서가 이미 떠났으므로 답을 받지 않고 제 토큰을 지킨다.
// - 멈춰 있다가 늦게 물음을 읽은 화면은 답하지 않고 스스로 물러난다. 그사이 물은 화면이 이미 발표를 잇고 있다.
import type { Channel, OpenChannel } from './broadcast-transport.client.ts';
import { claimChannelName, parseClaim, serializeClaim } from './link.wire.ts';
import { Claim, LateClaim, Taken } from './message.model.ts';
import type { RestartId, SessionToken } from './session.values.ts';

/** 먼저 쓰는 화면의 답을 기다리는 시간(ms). 청중에게 보이는 화면이 무거운 장면을 그리느라 늦게 읽어도 제 토큰을 지킬 만큼 둔다 */
export const CLAIM_MS = 600;
/** 물음이 이보다 오래됐으면 늦게 읽은 것이다(ms). 기다리는 시간보다 짧아, 답한 것이 늘 기다리는 동안에 닿는다 */
const ANSWER_MS = 450;

export type ClaimListener = {
	/** 이 토큰을 써도 된다. 묻지 않았으면 부르지 않는다 */
	settled(): void;
	/** 이 토큰은 다른 화면의 것이다. 새 토큰으로 옮긴다 */
	taken(): void;
};

/** me 는 이 문서의 재시작 번호다. ask 가 거짓이면(방금 만든 토큰) 묻지 않고 답하기만 한다. 돌려준 함수는 채널을 닫는다 */
export function claimToken(open: OpenChannel, token: SessionToken, me: RestartId, ask: boolean, on: ClaimListener): () => void {
	const channel: Channel = open(claimChannelName(token));
	let timer: ReturnType<typeof setTimeout> | null = null;
	const stop = (): void => {
		if (timer !== null) clearTimeout(timer);
		timer = null;
		channel.close();
	};
	channel.addEventListener('message', (e) => {
		const now = Date.now();
		const m = parseClaim(e.data, now, ANSWER_MS);
		if (m instanceof Claim && !m.restart.equals(me)) channel.postMessage(serializeClaim(new Taken(m.restart), now));
		if (m instanceof LateClaim && !m.restart.equals(me)) on.taken();
		if (m instanceof Taken && m.restart.equals(me)) on.taken();
	});
	if (ask) {
		channel.postMessage(serializeClaim(new Claim(me), Date.now()));
		timer = setTimeout(on.settled, CLAIM_MS);
	}
	return stop;
}
