// 파생본이 다루는 값. 원시값은 parse 로만 들어오고, 생성자는 닫혀 있다.

/** 꼴이 틀린 파생본의 값(역할 이름, 정책의 판, 관계 파일 이름) */
export class InvalidDerived {
	declare private readonly nominal: void;
}

// 역할 이름은 소문자로 시작하는 짧은 낱말이다. 관계 파일 이름에서 점으로 나뉘므로 점을 받지 않는다
const ROLE = /^[a-z][a-z0-9-]*$/;

/** 파생본의 역할. 원본에서 무엇으로 쓰려고 만든 것인가다 */
export class DerivedRole {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	/** 영상의 재생용. 두 브라우저가 함께 재생하는 H.264 영상이다 */
	static readonly PLAY = new DerivedRole('play');
	/** 영상의 포스터. 첫 프레임의 그림이다 */
	static readonly POSTER = new DerivedRole('poster');
	/** 한 장짜리 그림의 무손실 후보 둘 */
	static readonly WEBP = new DerivedRole('webp');
	static readonly AVIF = new DerivedRole('avif');

	static parse(text: string): DerivedRole | InvalidDerived {
		return ROLE.test(text) ? new DerivedRole(text) : new InvalidDerived();
	}

	equals(other: DerivedRole): boolean {
		return this.text === other.text;
	}
}

// 판은 1부터 센다. 앞에 0 을 붙인 글은 받지 않는다(같은 판이 두 이름을 갖지 않게)
const VERSION = /^[1-9][0-9]{0,8}$/;

/** 인코딩 정책의 판. 인코딩 설정을 바꿔 파생본을 다시 만들 때 올린다 */
export class PolicyVersion {
	declare private readonly nominal: void;
	private constructor(readonly number: number) {}

	static parse(text: string): PolicyVersion | InvalidDerived {
		return VERSION.test(text) ? new PolicyVersion(Number(text)) : new InvalidDerived();
	}

	static of(number: number): PolicyVersion | InvalidDerived {
		return Number.isInteger(number) ? PolicyVersion.parse(String(number)) : new InvalidDerived();
	}

	/** 다른 판보다 앞서면 음수, 뒤면 양수, 같으면 0 이다 */
	compare(other: PolicyVersion): number {
		return this.number - other.number;
	}
}
