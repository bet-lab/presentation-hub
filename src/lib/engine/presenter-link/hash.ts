// 주소의 해시가 역할, 세션 토큰, 지금 자리를 담는다(설계 9.1절).
export type PresentHash = { role: 'present'; token: string | null; at: number | null };
export type PresenterHash = { role: 'presenter'; token: string };

export function parseHash(hash: string): PresentHash | PresenterHash {
	const parts = (hash.startsWith('#') ? hash.slice(1) : hash).split('&');
	const params = new Map<string, string>();
	let presenter = false;
	for (const part of parts) {
		if (part === 'presenter') presenter = true;
		const eq = part.indexOf('=');
		if (eq > 0) params.set(part.slice(0, eq), part.slice(eq + 1));
	}
	const token = params.get('s') || null;
	if (presenter && token) return { role: 'presenter', token };
	const rawAt = params.get('at');
	// 숫자가 아니거나 안전한 정수가 아니면 자리를 모르는 것으로 본다
	const at = rawAt !== undefined && /^\d+$/.test(rawAt) && Number.isSafeInteger(Number(rawAt)) ? Number(rawAt) : null;
	return { role: 'present', token, at };
}

export function presentHash(token: string, at: number): string {
	return `#s=${token}&at=${at}`;
}

export function presenterHash(token: string): string {
	return `#presenter&s=${token}`;
}
