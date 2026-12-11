// 세션 토큰·재시작 번호·창 id 를 만든다. file:// 은 보안 문맥이 아닐 수 있어 randomUUID 를 쓰지 않는다.
export function randomToken(bytes = 16): string {
	const buf = new Uint8Array(bytes);
	crypto.getRandomValues(buf);
	let out = '';
	for (const b of buf) out += b.toString(16).padStart(2, '0');
	return out;
}
