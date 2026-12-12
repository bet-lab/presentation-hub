export type MediaResolver = (ref: string) => string;

// media:<sha256, 소문자 16진수 64자>
const MEDIA_REF = /^media:[0-9a-f]{64}$/;

// 세대마다 장면 묶음이 이 모듈의 사본을 따로 가지므로, 해석기도 사본마다 하나다
let resolver: MediaResolver | undefined;

// 장면 묶음이 불러 온 세대의 매체 주소 규칙을 건다
export function configureMedia(next: MediaResolver): void {
	resolver = next;
}

export function mediaUrl(ref: string): string {
	// test 는 인자를 문자열로 바꾸므로 형을 먼저 본다
	if (typeof ref !== 'string' || !MEDIA_REF.test(ref)) throw new Error(`매체 참조 꼴이 맞지 않는다: ${ref}`);
	if (resolver === undefined) throw new Error('configureMedia 로 해석기를 걸기 전에는 mediaUrl 을 쓸 수 없다');
	return resolver(ref);
}
