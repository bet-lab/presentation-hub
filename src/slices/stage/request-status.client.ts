// 남긴 요청이 어떻게 되고 있는지 알리는 줄. 여럿이면 사람이 할 일이 있는 것부터 하나만 보인다. 못 남긴 글, 기다리는 에이전트 없음, 수정됨과
// 답, 고치는 중, 남긴 것의 차례다.
import type { HeldJson, SentJson, SpotJson } from './slide-request.wire.ts';

/** 줄에 붙는 단추. rewrite 는 내려 둔 글을 다시 쓰고, copy 는 에이전트에게 줄 말을 담고, renew 는 새 내용을 보던 자리에서, go 는 고친 슬라이드에서 연다 */
type Act = 'rewrite' | 'hide' | 'copy' | 'renew' | 'go' | 'dismiss';
export type StatusLine = {
	readonly text: string;
	readonly detail: string | null;
	readonly acts: readonly Act[];
	/** 이 줄이 말하는 남긴 요청 */
	readonly about: readonly SentJson[];
};

/** 슬라이드 번호를 겹치지 않게 모아 부른다 */
function slides(spots: readonly SpotJson[]): string {
	const numbers = [...new Set(spots.map(({ slide }) => slide))].toSorted((a, b) => a - b);
	return numbers.length > 3 ? `${numbers[0]}번 외 ${numbers.length - 1}개 슬라이드` : `${numbers.map((n) => `${n}번`).join(', ')} 슬라이드`;
}

/** 보일 것이 없으면 null 이다. seen 은 지금 보는 슬라이드의 구간 id 다 */
export function statusLine({ held, sending, sent, fresh, nobody, copied, seen }: {
	held: readonly HeldJson[];
	/** 허브에 보내고 답을 기다리는 요청 */
	sending: readonly SpotJson[];
	sent: readonly SentJson[];
	fresh: boolean;
	nobody: boolean;
	/** 에이전트에게 줄 말을 담았는지. 담지 못했으면 false, 아직 누르지 않았으면 null 이다 */
	copied: boolean | null;
	seen: string | null;
}): StatusLine | null {
	const last = held.at(-1);
	if (last !== undefined) {
		const [first = ''] = last.draft.text.split('\n');
		return { text: last.problem ?? '쓰던 글이 있습니다.', detail: `${last.draft.spot.slide}번 슬라이드 · ${first}`, acts: ['rewrite', 'hide'], about: [] };
	}
	const shown = sent.filter(({ muted }) => !muted);
	const [open, doing, done] = (['open', 'doing', 'done'] as const).map((status) => shown.filter((row) => row.status === status));
	const line = (text: string, about: readonly SentJson[], acts: readonly Act[] = [], detail: string | null = null): StatusLine => {
		const rest = sending.length + open.length + doing.length - about.filter(({ status }) => status !== 'done').length;
		return { text: rest > 0 ? `${text} · 남은 요청 ${rest}개` : text, detail, acts: [...acts, 'dismiss'], about };
	};
	if (nobody && open.length > 0) {
		if (copied === true) return { ...line('복사했습니다', open), detail: '에이전트 대화에 붙여 넣어 주세요.' };
		return {
			text: copied === false ? '클립보드에 담지 못했습니다' : '요청을 기다리는 에이전트가 없습니다',
			detail: '이 말을 에이전트 대화에 한 번 붙여 넣으면 남긴 요청을 바로 받습니다.', acts: ['copy', 'dismiss'], about: open
		};
	}
	const latest = done.at(-1);
	if (latest !== undefined && fresh) {
		const elsewhere = done.some(({ spot }) => spot.segment !== seen);
		return line(`${slides(done.map(({ spot }) => spot))} 수정됨`, done, elsewhere ? ['renew', 'go'] : ['renew'], latest.reply);
	}
	if (latest !== undefined) return line(`${latest.spot.slide}번 슬라이드 답변`, [latest], [], latest.reply);
	if (doing.length > 0) return line(`${slides(doing.map(({ spot }) => spot))} 고치는 중`, doing);
	if (sending.length > 0) return { text: `${slides(sending)} 요청을 남기는 중`, detail: null, acts: [], about: [] };
	return open.length > 0 ? line(`${slides(open.map(({ spot }) => spot))}에 요청을 남겼습니다`, open) : null;
}

export type StatusView = { readonly element: HTMLElement; show(line: StatusLine | null): void };

const NAMES: Record<Act, string> = {
	rewrite: '다시 쓰기', hide: '알림 닫기', copy: '보낼 말 복사', renew: '새 내용 보기', go: '고친 슬라이드 열기', dismiss: '닫기'
};

/** 답에 적힌 주소는 새 탭으로 여는 링크로 바꾼다 */
export function linked(doc: Document, text: string): (Node | string)[] {
	return text.split(/(https?:\/\/[^\s<>"'()]+)/).map((part, i) => {
		if (i % 2 === 0) return part;
		const link = doc.createElement('a');
		Object.assign(link, { href: part, target: '_blank', rel: 'noreferrer', textContent: part });
		return link;
	});
}

/** 줄을 그린다. 단추를 누르면 그때 보이던 줄과 함께 알린다 */
export function createStatusView(doc: Document, pressed: (act: Act, line: StatusLine) => void): StatusView {
	const element = doc.createElement('div');
	element.className = 'ph-request-status';
	element.lang = 'ko';
	element.setAttribute('role', 'status');
	element.hidden = true;
	let drawn = '';
	return {
		element,
		show: (line) => {
			element.hidden = line === null;
			// 같은 글을 다시 넣으면 화면 낭독기가 되풀이해 읽고, 누르려던 단추가 바뀐다
			const next = JSON.stringify(line && { ...line, about: line.about.map(({ id }) => id) });
			if (next === drawn) return;
			drawn = next;
			element.replaceChildren();
			if (line === null) return;
			// 할 일도 답도 없는 줄은 한 줄로 그린다(player.css)
			element.toggleAttribute('data-brief', line.detail === null && line.acts.length === 1);
			const text = doc.createElement('p');
			text.textContent = line.text;
			element.append(text);
			if (line.detail !== null) {
				const detail = doc.createElement('p');
				detail.className = 'ph-request-detail';
				detail.append(...linked(doc, line.detail));
				element.append(detail);
			}
			const actions = doc.createElement('div');
			actions.className = 'ph-request-actions';
			for (const act of line.acts) {
				const button = doc.createElement('button');
				button.type = 'button';
				button.dataset.act = act;
				button.textContent = NAMES[act];
				if (act === 'hide') button.title = '글은 남아 있습니다. 요청 칸을 열면 다시 보입니다.';
				if (act === 'renew') {
					button.setAttribute('aria-keyshortcuts', 'U');
					const key = doc.createElement('kbd');
					key.textContent = 'U';
					button.append(key);
				}
				button.addEventListener('click', () => {
					// 초점이 단추에 남으면 다음에 누른 스페이스가 덱을 넘기지 않고 단추를 다시 누른다
					button.blur();
					pressed(act, line);
				});
				actions.append(button);
			}
			if (line.acts.length > 0) element.append(actions);
		}
	};
}
