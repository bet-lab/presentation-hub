// 짝을 잃은 발표자 보기가 같은 덱의 발표 화면을 찾는 길. 발표 화면을 닫고 목록에서 다시 열면 토큰이 새로 생겨, 열려 있던 발표자 보기는
// 제 토큰의 채널에서 아무도 만나지 못한다. 발표자 보기가 덱의 원본별 채널에 찾는다고 알리면, 발표자 보기가 붙지 않은 발표 화면이 제
// 토큰을 알려 준다.
// - 토큰은 청한 발표자 보기에만 답으로 간다. 발표 화면이 먼저 알리지 않는다.
// - 먼저 쓰는 화면이 있어 새 토큰으로 물러난 발표 화면(주소를 복사해 연 창)은 오래 찾는 창에만 답한다. 원래 화면을 다시 불러오는
//   동안 발표자 보기가 복사본으로 옮겨 가지 않고, 원래 화면이 끝내 돌아오지 않으면 남은 화면과 이어진다.
// - 발표자 보기가 붙은 발표 화면은 답하지 않고, 이어져 있는 발표자 보기는 찾지 않는다. 그래서 같은 덱의 두 발표가 섞이지 않는다.
// - 허브의 문서만 쓴다. 채널은 같은 출처의 문서에만 닿는다. file:// 에서는 다른 로컬 파일도 같은 채널을 열 수 있어, 토큰을 알리면 추측할
//   수 없다는 성질이 깨진다.
import type { Channel, OpenChannel } from './broadcast-transport.client.ts';
import { parseSeek, seekChannelName, serializeSeek } from './link.wire.ts';
import { Found, Seek } from './message.model.ts';
import type { SessionToken, WindowId } from './session.values.ts';

/** 배치나 정지 자리는 바뀌어도 같은 발표다. 저장본의 입장 조건은 입장 뒤의 주소와 같은 짝이다. */
export function seekKey({ pathname, searchParams }: URL): string {
	const run = searchParams.get('run');
	const suffix = run ? '&' + new URLSearchParams({ run, order: searchParams.get('order') ?? '' }) : '';
	const copy = searchParams.get('copy');
	if (copy !== null) return pathname + '?copy=' + encodeURIComponent(copy) + suffix;
	return searchParams.has('saved') || searchParams.get('source') === 'saved' ? pathname + '?source=saved' + suffix : pathname + suffix;
}

/** 짝을 잃고 이만큼 지나면 찾기 시작한다(ms). 다시 불러오는 발표 화면은 이 안에 제 토큰으로 돌아온다 */
export const SEEK_AFTER_MS = 5000;
/** 찾는다고 알리는 간격(ms) */
const SEEK_EVERY_MS = 1000;
/** 물러난 발표 화면은 한 창이 이만큼 이어서 찾은 뒤에 답한다(ms) */
export const YIELDED_WAIT_MS = 10_000;

const listen = (channel: Channel, hear: (message: Seek | Found) => void): void =>
	channel.addEventListener('message', (e) => {
		const message = parseSeek(e.data);
		if (message instanceof Seek || message instanceof Found) hear(message);
	});

/** 발표 화면 쪽. deck 은 발표자 보기의 경로와 원본 조건이다. token 이 null 이면 답하지 않는다. yielded 는 물러난 화면인지다 */
export function answerSeekers(open: OpenChannel, deck: string, o: { token(): SessionToken | null; yielded(): boolean; now(): number }): () => void {
	const channel = open(seekChannelName(deck));
	/** 창마다 이어서 찾기 시작한 때와 마지막으로 찾은 때 */
	const seekers = new Map<string, { readonly since: number; readonly last: number }>();
	const waited = ({ win }: Seek): number => {
		const now = o.now();
		const before = seekers.get(win.value);
		const since = before !== undefined && now - before.last < SEEK_EVERY_MS * 3 ? before.since : now;
		seekers.set(win.value, { since, last: now });
		return now - since;
	};
	listen(channel, (message) => {
		if (!(message instanceof Seek)) return;
		const long = waited(message) >= YIELDED_WAIT_MS;
		const mine = o.token();
		if (mine !== null && (long || !o.yielded())) channel.postMessage(serializeSeek(new Found(message.win, mine)));
	});
	return () => channel.close();
}

/** 발표자 보기 쪽. 짝을 잃은 동안(lostAt 이 그때다) 찾고, 처음 답한 발표 화면의 토큰을 found 로 넘긴다 */
export function seekStage(open: OpenChannel, deck: () => string, me: WindowId, o: { lostAt(): number | null; now(): number; found(token: SessionToken): void }): () => void {
	let current: { key: string; channel: Channel } | null = null;
	const seeking = (): boolean => {
		const since = o.lostAt();
		return since !== null && o.now() - since >= SEEK_AFTER_MS;
	};
	const timer = setInterval(() => {
		if (!seeking()) return;
		// 사본에서 노트를 저장하면 창을 새로 열지 않아도 주소가 바뀐다.
		const key = deck();
		if (current?.key !== key) {
			current?.channel.close();
			const channel = open(seekChannelName(key));
			listen(channel, (message) => {
				if (message instanceof Found && message.win.equals(me) && seeking() && deck() === key) o.found(message.token);
			});
			current = { key, channel };
		}
		current.channel.postMessage(serializeSeek(new Seek(me)));
	}, SEEK_EVERY_MS);
	return () => {
		clearInterval(timer);
		current?.channel.close();
	};
}
