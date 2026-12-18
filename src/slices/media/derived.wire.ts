// 관계 파일의 이름. <역할>.v<정책의 판>.<파생본 sha256>.json 이고, 이름이 곧 관계다(파일의 내용은 언제나 {} 와 줄바꿈이다).
import { Derivative } from './derived.model.ts';
import { DerivedRole, InvalidDerived, PolicyVersion } from './derived.values.ts';
import { InvalidMediaHash, MediaHash } from './media-hash.values.ts';

const NAME = /^([^.]+)\.v([^.]+)\.([^.]+)\.json$/;

/** 관계 파일의 내용 */
export const RELATION_TEXT = '{}\n';

/** 관계 파일의 이름에서 읽은 파생본. 그 꼴이 아니면(쓰는 중인 옆 이름, 다른 파일) InvalidDerived 다 */
export function readRelationName(name: string): Derivative | InvalidDerived {
	const [, roleText, versionText, hashText] = NAME.exec(name) ?? [];
	if (roleText === undefined || versionText === undefined || hashText === undefined) return new InvalidDerived();
	const role = DerivedRole.parse(roleText);
	const version = PolicyVersion.parse(versionText);
	const hash = MediaHash.parse(hashText);
	if (role instanceof InvalidDerived || version instanceof InvalidDerived || hash instanceof InvalidMediaHash) return new InvalidDerived();
	return new Derivative(role, version, hash);
}

/** 그 파생본의 관계 파일 이름 */
export function relationName(derivative: Derivative): string {
	return `${derivative.role.text}.v${derivative.version.number}.${derivative.hash.hex}.json`;
}

/**
 * 덱이 가리키는 원본마다 고른 파생본. play 는 영상의 재생용, poster 는 포스터 그림의 sha256 이다(없으면 null). 파생본이 하나도
 * 없는 원본은 표에 없다. 플레이어 문서의 부트 값에 그대로 실린다
 */
export type DerivedMediaJson = { original: string; play: string | null; poster: string | null }[];
