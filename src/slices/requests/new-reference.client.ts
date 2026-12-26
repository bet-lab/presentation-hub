/** 새 참고는 아직 항목이 없다. 그래서 요청의 대상은 넣을 묶음이거나 참고 화면 전체이고, 에이전트는 첫 줄로 할 일을 가린다. */
const line = '새 참고를 추가해 주세요.';

/** 참고를 넣을 묶음. 참고 화면이 자기 목록에서 넘긴다. */
export type ReferenceSet = { id: string; name: string };

/** 적은 그대로 돌려주되 앞의 https://가 빠졌으면 채운다. 웹 주소가 아니거나 비밀번호가 든 주소는 null이다. */
export function readAddress(value: string): string | null {
	const text = value.trim();
	const address = /^[a-z][a-z\d+.-]*:/i.test(text) ? text : 'https://' + text;
	if (/\s/.test(text) || !URL.canParse(address)) return null;
	const { protocol, hostname, username, password } = new URL(address);
	return /^https?:$/.test(protocol) && hostname.includes('.') && !username && !password ? address : null;
}

export function newReferenceText(address: string, note: string) {
	return [line, address, note.trim()].filter(Boolean).join('\n');
}
