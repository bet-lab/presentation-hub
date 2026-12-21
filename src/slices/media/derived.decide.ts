// 한 원본의 한 역할에 파생본이 여럿일 때 쓸 차례를 정한다.
import type { Derivative, ImageCandidate } from './derived.model.ts';
import type { DerivedRole } from './derived.values.ts';

/**
 * 그 역할의 파생본을 쓸 차례로 늘어놓는다. 정책의 판이 큰 것이 앞이고, 판이 같으면 해시가 작은 것이 앞이다. 맨 앞이 쓸 것이다.
 * 부르는 쪽은 앞에서부터 이 기기에 바이트가 있는 첫 것을 쓴다
 */
export function rankDerived(all: readonly Derivative[], role: DerivedRole): Derivative[] {
	return all
		.filter((one) => one.role.equals(role))
		.toSorted((a, b) => b.version.compare(a.version) || (a.hash.hex < b.hash.hex ? -1 : a.hash.hex > b.hash.hex ? 1 : 0));
}

/** 원본보다 작은 그림만 크기 차례로 견준다. 같은 크기라면 WebP 가 AVIF 보다 앞선다 */
export function smallerImages(original: ImageCandidate, webp: ImageCandidate | null, avif: ImageCandidate | null): ImageCandidate[] {
	return [webp, avif]
		.filter((one): one is ImageCandidate => one !== null && one.size.bytes < original.size.bytes)
		.toSorted((a, b) => a.size.bytes - b.size.bytes);
}
