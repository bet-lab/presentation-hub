// 고친 내용을 찾을 때와 사용자가 그 내용을 열 때만 준비창의 저장본 조건을 뗀다.
// 발표 사본은 편집기가 저장을 마치고 주소에서 copy를 거둘 때까지 계속 그 사본을 가리킨다.
function updated(href: string) {
	const next = new URL(href);
	if (next.searchParams.has('saved')) next.searchParams.delete('saved');
	return next;
}

export function comparisonAddress(location: Pick<Location, 'href'>) {
	const { pathname, search } = updated(location.href);
	return pathname + search;
}

/** 명시적으로 새 내용을 열어도 두 창의 연결과 보던 자리를 담은 해시는 유지한다. */
export function openUpdate(location: Pick<Location, 'href' | 'reload' | 'replace'> | undefined) {
	if (!location) return;
	const next = updated(location.href);
	if (next.href === location.href) location.reload();
	else location.replace(next.href);
}
