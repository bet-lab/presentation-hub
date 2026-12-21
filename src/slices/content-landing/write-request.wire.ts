/** 검토와 시험 저장 모두 한 개의 문자열 필드만 받는다. JSON.parse가 합치는 중복 키도 거절한다. */
export function singleStringField(text: string, field: string): string | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return null;
	}
	if (!parsed || typeof parsed !== 'object' || Object.keys(parsed).length !== 1 || !Object.hasOwn(parsed, field)) return null;
	const value: unknown = Reflect.get(parsed, field);
	if (typeof value !== 'string') return null;
	// 올바른 JSON이므로 문자열 밖의 콜론만 세면 처음에 받은 필드 개수가 된다.
	let quoted = false;
	let count = 0;
	for (let i = 0; i < text.length; i++) {
		if (quoted && text[i] === '\\') i++;
		else if (text[i] === '"') quoted = !quoted;
		else if (!quoted && text[i] === ':' && ++count > 1) return null;
	}
	return value;
}

/** 요청으로 보낼 수 있는 값은 확인한 변경 전체에 대한 두 동작 중 하나뿐이다. */
export function reviewAction(text: string): 'accept' | 'discard' | null {
	const value = singleStringField(text, 'action');
	return value === 'accept' || value === 'discard' ? value : null;
}
