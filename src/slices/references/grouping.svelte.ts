/**
 * 참고를 묶음에 넣고 뺀다. 저장 하나가 몇 초씩 걸리므로 누른 차례대로 이어서 보내고, 보낼 때마다 그 묶음을 새로 읽어 자리와 태그를 얻는다.
 * 화면을 떠나도 저장과 알림이 이어지도록 화면보다 오래 산다.
 */
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { showResult } from '$hub-ui/parts/result-toast.ts';
import type { Group } from './browser.client.ts';
import { errorMessage, readMembers, readTag } from './screen.wire.ts';

type Member = Group['members'][number];
type Target = { item: string; piece?: string };
/** set 이 비어 있으면 name 으로 새 묶음을 만든다. count 는 이 일이 끝났을 때 그 묶음에 그 참고가 들어 있을 수다. */
export type Errand = {
	api: string; act: 'add' | 'remove'; set: string; name: string; member: Member; at?: number; count: number;
	/** 목록을 다시 읽는다. 떠난 화면에서는 아무 일도 하지 않는다. */
	reload: () => Promise<unknown>;
};

const same = (member: Target, target: Target) => member.item === target.item && member.piece === target.piece;
export const countIn = (members: readonly Target[], target: Target) => members.filter((member) => same(member, target)).length;

let waiting = $state.raw<readonly Errand[]>([]);
let last = Promise.resolve('');

/** 아직 끝나지 않은 일. 저장한 뒤 목록까지 새로 읽으면 빠진다. */
export const errands = (api: string) => waiting.filter((errand) => errand.api === api);

/** 이름이 영문이면 거기서, 아니면 날짜에서 파일 이름을 얻는다. 다른 묶음이 이미 쓰면 뒤에 번호를 붙인다. */
function fileName(name: string, turn: number) {
	const words = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48).replace(/^-|-$/g, '');
	const now = new Date();
	const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('');
	return (words || 'set-' + date) + (turn ? '-' + (turn + 1) : '');
}

/** 파일이 없으면 null, 읽지 못했으면 그 이유를 준다. */
async function read(url: string) {
	const response = await fetch(url, { cache: 'no-store', redirect: 'error' });
	const raw: unknown = await response.json().catch(() => null);
	if (response.status === 404) return null;
	const found = response.ok ? readMembers(raw) : null;
	const tag = readTag(response.headers.get('etag'));
	return found && tag ? { ...found, tag } : errorMessage(raw, '묶음을 읽지 못했습니다.');
}

/** 태그가 없으면 새 파일을 만든다. 저장했으면 빈 글, 먼저 온 저장 때문에 거절되었으면 null, 그 밖에는 실패한 이유를 준다. */
async function write(url: string, body: object, tag?: string) {
	const response = await fetch(url, {
		method: tag ? 'PUT' : 'POST', redirect: 'error', body: JSON.stringify(body),
		headers: { 'Content-Type': 'application/json', ...tag ? { 'If-Match': tag } : { 'If-None-Match': '*' } }
	});
	if (response.ok) return '';
	const reason = errorMessage(await response.json().catch(() => null), '저장하지 못했습니다.');
	return response.status === 412 ? null : reason;
}

/**
 * 끝낸 묶음의 id 나 실패한 이유를 준다. 먼저 온 저장 때문에 거절되면 새로 읽은 묶음에 다시 맞춘다. 이미 이루어진 일은 보내지 않으므로, 응답을
 * 잃은 뒤 같은 일을 다시 해도 두 번 넣지 않는다.
 */
async function carry({ api, act, set, name, member, at, count }: Errand): Promise<{ id: string } | { reason: string }> {
	let turn = 0;
	for (let refused = 0; refused < 5;) {
		const id = set || fileName(name, turn);
		const url = api + '/sets/' + id;
		const found = await read(url);
		if (typeof found === 'string') return { reason: found };
		if (!found && act === 'remove') return { id };
		if (!found && set) return { reason: '그 묶음이 없습니다.' };
		// 이름이 다른 묶음이 이 파일 이름을 쓰고 있으면 비켜 간다. 이름까지 같으면 그 묶음에 넣는다.
		if (found && !set && found.name !== name) {
			turn++;
			continue;
		}
		const members = found?.members ?? [];
		const now = countIn(members, member);
		if (found && (act === 'add' ? now >= count : now <= count)) return { id };
		const { item, piece } = member;
		const place = act === 'add' ? Math.min(at ?? members.length, members.length) :
			at !== undefined && members[at] && same(members[at], member) ? at : members.findIndex((one) => same(one, member));
		const reason = await write(url, !found ? { name, add: member } :
			act === 'add' ? { add: member, at: place } : { remove: { item, piece }, at: place }, found?.tag);
		if (reason === '') return { id };
		if (reason) return { reason };
		refused++;
	}
	return { reason: '다른 곳에서 계속 고치고 있습니다.' };
}

/** 넣거나 뺀 묶음의 id 를 준다. 실패하면 빈 글을 주고, 알림에서 같은 일을 다시 할 수 있게 한다. */
export function send(errand: Errand): Promise<string> {
	const { act, name, member } = errand;
	waiting = [...waiting, errand];
	return last = last.then(async () => {
		const result = await carry(errand).catch(() => ({ reason: '저장 결과를 확인하지 못했습니다.' }));
		await errand.reload().catch(() => {});
		waiting = waiting.filter((one) => one !== errand);
		const key = ['grouping', errand.api, errand.set || name, member.item, member.piece].join('/');
		if ('reason' in result) {
			showFailure(`「${name}」에${act === 'add' ? ' 넣지' : '서 빼지'} 못했습니다. ${result.reason}`, () => void send(errand), undefined, key);
			return '';
		}
		if (act === 'remove') {
			const back: Errand = { ...errand, act: 'add', count: errand.count + 1 };
			showResult(`「${name}」에서 뺐습니다.`, { id: key, action: { label: '되돌리기', run: () => void send(back) } });
		}
		return result.id;
	});
}
