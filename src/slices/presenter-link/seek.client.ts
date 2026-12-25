// 짝을 잃은 발표자 보기가 같은 덱의 발표 화면을 찾는 길. 발표 화면을 닫고 목록에서 다시 열면 토큰이 새로 생겨, 열려 있던 발표자 보기는
// 제 토큰의 채널에서 아무도 만나지 못한다. 발표자 보기가 덱마다 하나인 채널에 찾는다고 알리면, 발표자 보기가 붙지 않은 발표 화면이 제
// 토큰을 알려 준다.
// - 토큰은 청한 발표자 보기에만 답으로 간다. 발표 화면이 먼저 알리지 않는다.
// - 주소를 복사해 열어 제 토큰으로 물러난 발표 화면은 답하지 않는다. 원래 화면이 잠깐 끊긴 사이에 발표자 보기가 옮겨 가면 안 된다.
// - 발표자 보기가 붙은 발표 화면은 답하지 않고, 이어져 있는 발표자 보기는 찾지 않는다. 그래서 같은 덱의 두 발표가 섞이지 않는다.
// - 허브의 문서만 쓴다. 채널은 같은 출처의 문서에만 닿는다. file:// 에서는 다른 로컬 파일도 같은 채널을 열 수 있어, 토큰을 알리면 추측할
//   수 없다는 성질이 깨진다.
import type { Channel, OpenChannel } from './broadcast-transport.client.ts';
import { parseSeek, seekChannelName, serializeSeek } from './link.wire.ts';
import { Found, Seek } from './message.model.ts';
import type { SessionToken, WindowId } from './session.values.ts';

/** 짝을 잃고 이만큼 지나면 찾기 시작한다(ms). 다시 불러오는 발표 화면은 이 안에 제 토큰으로 돌아온다 */
export const SEEK_AFTER_MS = 5000;
/** 찾는다고 알리는 간격(ms) */
const SEEK_EVERY_MS = 1000;

const listen = (channel: Channel, hear: (message: Seek | Found) => void): void =>
	channel.addEventListener('message', (e) => {
		const message = parseSeek(e.data);
		if (message instanceof Seek || message instanceof Found) hear(message);
	});

/** 발표 화면 쪽. deck 은 그 덱의 발표자 보기 주소다. token 이 null 이면 답하지 않는다 */
export function answerSeekers(open: OpenChannel, deck: string, token: () => SessionToken | null): () => void {
	const channel = open(seekChannelName(deck));
	listen(channel, (message) => {
		const mine = message instanceof Seek ? token() : null;
		if (message instanceof Seek && mine !== null) channel.postMessage(serializeSeek(new Found(message.win, mine)));
	});
	return () => channel.close();
}

/** 발표자 보기 쪽. 짝을 잃은 동안(lostAt 이 그때다) 찾고, 처음 답한 발표 화면의 토큰을 found 로 넘긴다 */
export function seekStage(open: OpenChannel, deck: string, me: WindowId, o: { lostAt(): number | null; now(): number; found(token: SessionToken): void }): () => void {
	const channel = open(seekChannelName(deck));
	const seeking = (): boolean => {
		const since = o.lostAt();
		return since !== null && o.now() - since >= SEEK_AFTER_MS;
	};
	listen(channel, (message) => {
		if (message instanceof Found && message.win.equals(me) && seeking()) o.found(message.token);
	});
	const timer = setInterval(() => {
		if (seeking()) channel.postMessage(serializeSeek(new Seek(me)));
	}, SEEK_EVERY_MS);
	return () => {
		clearInterval(timer);
		channel.close();
	};
}
