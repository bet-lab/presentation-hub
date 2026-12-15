import { PartialBody, UnsatisfiableRange, WholeBody, type ByteSize } from './byte-range.values.ts';

// 요청의 Range 머리(RFC 9110 14.1)를 매체 크기에 맞춰 읽어 보낼 범위를 정한다. 보낼 범위의 값은 byte-range.values.ts 에 있다.
// 받는 것은 바이트 범위 하나다. 읽지 못하는 머리와 범위 여럿은 무시하고 전체를 보낸다(그렇게 해도 된다고 RFC 가 적는다).

// bytes=<처음>-<끝>, bytes=<처음>-, bytes=-<끝에서 센 길이>. 단위와 = 사이의 빈칸만 받는다
const SINGLE = /^bytes\s*=\s*(\d*)-(\d*)\s*$/i;

// 숫자만 든 글이라 아주 길어도 수(커서 무한대가 되어도)로 읽힌다. 크기와 견주어 자르므로 정확하지 않아도 된다
const toIndex = (digits: string): number | null => (digits === '' ? null : Number(digits));

/** 요청의 Range 머리(없으면 null)를 이 크기의 매체에 대어 보낼 것을 정한다 */
export function readRange(header: string | null, size: ByteSize): WholeBody | PartialBody | UnsatisfiableRange {
	if (header === null) return new WholeBody();
	const found = SINGLE.exec(header);
	if (found === null) return new WholeBody();
	const [, first = '', last = ''] = found;
	const start = toIndex(first);
	const end = toIndex(last);
	// 끝에서 센 길이: 마지막 n 바이트. 0 바이트를 달라는 것은 들어줄 수 없다
	if (start === null) {
		if (end === null) return new WholeBody();
		if (end === 0 || size.bytes === 0) return UnsatisfiableRange.of(size);
		return PartialBody.within(size, Math.max(0, size.bytes - end), size.bytes - 1);
	}
	if (end !== null && end < start) return new WholeBody();
	if (start >= size.bytes) return UnsatisfiableRange.of(size);
	return PartialBody.within(size, start, end ?? size.bytes - 1);
}
