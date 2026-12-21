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
	return fieldCount(text) === 1 ? value : null;
}

/** JSON.parse 성공 뒤, 중복 키를 합치기 전의 필드 수를 문자열 밖의 콜론으로 센다. */
export function fieldCount(text: string): number {
	let quoted = false;
	let count = 0;
	for (let i = 0; i < text.length; i++) {
		if (quoted && text[i] === '\\') i++;
		else if (text[i] === '"') quoted = !quoted;
		else if (!quoted && text[i] === ':') count++;
	}
	return count;
}

/** 요청으로 보낼 수 있는 값은 확인한 변경 전체에 대한 두 동작 중 하나뿐이다. */
export function reviewAction(text: string): 'accept' | 'discard' | null {
	const value = singleStringField(text, 'action');
	return value === 'accept' || value === 'discard' ? value : null;
}

/** 중첩한 판정의 키도 JSON.parse에서 마지막 값으로 합쳐지기 전에 개수를 대조한다. */
export function uniqueLibraryFields(text: string): boolean {
	try {
		const raw: unknown = JSON.parse(text);
		return fieldCount(text) === fieldCount(JSON.stringify(raw));
	} catch {
		return false;
	}
}
