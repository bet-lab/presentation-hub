const lifetime = 12 * 60 * 60 * 1000;
const key = (id: string, workspace?: string) => 'ph-last-run:' + JSON.stringify([workspace ?? null, id]);

/** 허브의 발표 문서만 발표자 보기 주소를 받는다. 사본은 저장된 덱의 구성을 덮지 않는다. */
export function rememberPresentation(presenter: string | null) {
	if (!presenter) return;
	try {
		const url = new URL(presenter, location.origin);
		const match = /^(?:\/w\/([^/]+))?\/decks\/([^/]+)\/presenter$/.exec(url.pathname);
		if (!match || url.searchParams.has('copy')) return;
		const name = key(decodeURIComponent(match[2]), match[1] && decodeURIComponent(match[1]));
		const run = url.searchParams.get('run');
		if (run) localStorage.setItem(name, JSON.stringify({ run, at: Date.now() }));
		else localStorage.removeItem(name);
	} catch { /* 저장소가 막혀 있어도 발표를 시작한다. */ }
}

export function recentRun(id: string, workspace?: string): string {
	const name = key(id, workspace);
	try {
		const text = localStorage.getItem(name);
		if (!text) return '';
		const data: unknown = JSON.parse(text);
		if (data && typeof data === 'object' && 'run' in data && typeof data.run === 'string' &&
			'at' in data && typeof data.at === 'number' && Number.isSafeInteger(data.at)) {
			const age = Date.now() - data.at;
			if (age >= 0 && age < lifetime) return data.run;
		}
		localStorage.removeItem(name);
	} catch { /* 저장 기록을 읽지 못하면 전체로 연다. */ }
	return '';
}
