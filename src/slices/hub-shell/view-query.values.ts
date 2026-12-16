// 보기 상태의 물음(허브 화면 계획 6.1절). 공유할 만한 보기 상태는 주소의 ? 뒤에 두고, 주소 하나가 정본이다. 해시는 쓰지 않는다.
// 경로는 다루지 않는다. 이동은 페이지 배선이 제 경로 이름으로 짓는다.

/** 주소의 ? 뒤. 이름과 그 차례를 지킨다 */
export class ViewQuery {
	declare private readonly nominal: void;
	private constructor(private readonly query: string) {}

	static of(search: string): ViewQuery {
		return new ViewQuery(new URLSearchParams(search).toString());
	}

	/** 주소에 붙일 꼴. 이름이 없으면 '' 이고, 있으면 ? 로 시작한다 */
	get search(): '' | `?${string}` {
		return this.query === '' ? '' : `?${this.query}`;
	}

	/** 이름 하나. 없으면 null 이다 */
	get(name: string): string | null {
		return new URLSearchParams(this.query).get(name);
	}

	/** 이름 하나를 바꾸거나(value) 지운(null 이나 빈 값) 물음. 나머지 이름과 그 차례는 지킨다 */
	with(name: string, value: string | null): ViewQuery {
		const search = new URLSearchParams(this.query);
		if (value === null || value === '') search.delete(name);
		else search.set(name, value);
		return new ViewQuery(search.toString());
	}
}
