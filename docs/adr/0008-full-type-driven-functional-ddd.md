# ADR-0008: 타입 기반 함수형 DDD를 전면 적용한다

| | |
| --- | --- |
| **번호** | ADR-0008 |
| **제목** | 타입 기반 함수형 DDD를 전면 적용한다 |
| **상태** | 승인됨 |
| **결정일** | 2026-12-12 |
| **결정자** | 리포 소유자 |
| **부분 대체** | ADR-0001 「결정 — 축별 채택과 이탈」의 축 3(함수형 관용구 범위) |
| **출처** | 2026-12-12 소유자의 지시("엄격하게 적용한다. 어떤 이유도 용납하지 않는다"). 승인된 설계 문서(`docs/superpowers/specs/2026-12-11-presentation-hub-design.md`) 6.2절, 8.6절, 11.3절, 13.1절의 타입 |

## 맥락

ADR-0001의 축 3은 함수형 관용구를 "정신만" 쓴다고 정했다. 순수 코어와 경계 스키마까지만 채택한 것이다. 그 결과 설계 문서의 타입에는 불법 상태를 표현할 수 있는 자리가 여럿 남았다.

- `Transition.kind` 는 `'cut' | … | string` 이다. `| string` 때문에 리터럴 union이 `string` 으로 무너져, 빠뜨린 경우를 컴파일러가 잡지 못한다.
- `Request` 는 `status: 'open' | 'doing' | 'done'` 과 `reply?` 를 함께 가진다. 끝났는데 답이 없는 요청을 만들 수 있다.
- `ThemeMeta` 는 `status` 와 `set?`, `sources` 를 함께 가진다. 세트에서 만든 테마의 출처가 비는 경우를 런타임 검사로 잡는다.
- 재해석 표의 `how: 'drop'` 은 `ours` 를 빈 문자열로 채운다.
- 덱 id, 구간 id, 진행도가 모두 `string` 과 `number` 다.

관련 설계 결정 축: 축 3(함수형 관용구 범위).

## 결정

모든 슬라이스의 도메인 코드에 타입 기반 함수형 DDD를 예외 없이 적용한다.

1. **상태, 결과, 거절은 각각 별도 클래스다.** 닫힌 union으로 묶는다. 도메인 타입에는 `status`, `kind`, `type`, `reason`, `code` 필드와 상태를 가르는 enum·boolean 플래그를 두지 않는다. 경우마다 데이터가 같거나 없어도 마찬가지다.
2. **도메인 로직은 원시값을 다루지 않는다.** `string`, `number`, `boolean`, `Date` 와 그 컨테이너를 받지도, 보관하지도, 돌려주지도 않는다. 개념마다 값 클래스를 두고, 생성자가 그 값의 불변식을 지킨다. 원시값은 `.values.ts` 의 값 클래스 안과 `.wire.ts` 의 경계에만 나타난다.
3. **매칭은 빠짐없이 한다.** `instanceof` 로 좁히고, 마지막 `else` 에서 남은 값을 `never` 에 대입한다. 경우가 늘면 빠뜨린 자리에서 컴파일이 실패한다.
4. **예상된 실패는 값이다.** 결정 함수와 parser는 성공 또는 거절 타입을 돌려준다. `throw` 는 결함과 인프라 장애에만 쓴다.
5. **경계에서 한 번 parse한다.** 파일, HTTP, 창 사이 메시지의 `kind`·`status` 문자열은 `.wire.ts` 에서만 읽어 도메인 클래스로 바꾸고, 내보낼 때만 다시 문자열로 쓴다. 필드 오류는 모아서 한 번에 돌려준다.
6. **탈출구를 쓰지 않는다.** 도메인 코드에 `as` 단언, `any`, `!` 단언, `@ts-ignore`, `@ts-expect-error` 가 없다.

설계 문서의 타입은 다음과 같이 바뀐다. 파일 형식(JSON)은 그대로이고, 도메인 타입만 달라진다.

| 지금 | 바뀐 뒤 |
| --- | --- |
| `Transition.kind: … \| string` 과 `params?: Record<string, unknown>` | `Cut \| Fade \| Crossfade \| Push \| Zoom \| Morph \| Continue`. 종류마다 자기 매개변수만 가진다 |
| `Request.status` 와 `reply?` | `OpenRequest \| DoingRequest \| DoneRequest`. 답은 `DoneRequest` 만 가진다 |
| `Request.target` 의 태그 없는 union | `SegmentTarget \| SceneTarget \| ItemTarget \| SetTarget \| ThemeTarget` |
| `ThemeMeta.status` 와 `set?`, `sources` | `CandidateTheme \| AdoptedTheme \| RetiredTheme`. 출처는 `HandmadeOrigin \| AbsorbedOrigin` 이고, `AbsorbedOrigin` 은 세트와 한 개 이상의 출처를 가진다 |
| 재해석 표의 `how` 와 빈 `ours` | `Take \| Change \| Drop`. `Drop` 에는 우리 쪽 값이 없다 |
| 취향 진술의 `state` | `OpenStatement \| ConfirmedStatement \| RejectedStatement` |
| `Segment.part?` | `StandaloneSegment \| PartSegment` |
| `Beat.auto?` | `ManualBeat \| AutoBeat`. 대기 시간은 `AutoBeat` 만 가진다 |
| `string`, `number` 인 id와 수치 | `DeckId`, `SegmentId`, `SceneId`, `ThemeId`, `Progress`, `ProgressRange`, `Millis`, `Seed` 같은 값 클래스 |

### 경계로 분류한 것

장면이 받는 입력(`progress`, `time`, `seed`, `props`, `canvas`)은 원시값으로 둔다. 장면은 허브 밖에서 작성하는 플러그인이므로, 이 입력은 도메인 타입이 아니라 플러그인 경계의 형식이다. `stage` 슬라이스가 자기 도메인 값을 이 형식으로 직렬화해 넘긴다. 창 사이 메시지와 슬라이스 사이의 JSON도 같은 경계 형식이다.

### 강제 수단

[ADR-0007](0007-zero-import-slices-and-wiring.md)의 아키텍처 테스트가 `.values.ts`, `.model.ts`, `.decide.ts` 파일의 AST를 읽어 다음을 거절한다.

- 도메인 타입의 `status`, `kind`, `type`, `reason`, `code` 필드와 상태를 가르는 리터럴 union·enum·boolean 필드
- `.model.ts` 와 `.decide.ts` 의 시그니처와 필드에 나타난 원시 타입과 그 컨테이너
- `.values.ts` 와 `.wire.ts` 밖에서 원시값으로 값 클래스를 직접 만드는 호출
- `as`, `any`, `!`, `@ts-ignore`, `@ts-expect-error`

규칙마다 위반을 심은 픽스처로 테스트가 실패하는지 확인한다. 타입 검사는 `strict` 로 유지한다.

## Trade-off

**얻는 것.**

- 끝났는데 답이 없는 요청, 출처가 빈 흡수 테마처럼 지금은 런타임 검사로 잡는 상태를 만들 수 없게 된다.
- 경우를 추가하면 처리하지 않은 자리를 컴파일러가 알려 준다.
- 구간 id 자리에 덱 id를 넘기는 실수가 타입 오류가 된다.

**치르는 것.**

- 값 클래스, 경우별 클래스, 형식 변환 코드의 분량이 늘어난다.
- JSON 파일 형식과 도메인 타입을 따로 유지하고, 둘 사이의 왕복을 테스트해야 한다.
- TypeScript의 관용적인 판별 union(`kind` 필드와 `switch`)을 도메인에서 쓸 수 없다. 처음 보는 기여자에게 낯설다.
- 클래스 인스턴스는 `postMessage` 나 JSON을 지나면 프로토타입을 잃는다. 창과 슬라이스의 경계마다 직렬화와 parse가 필요하다.

## 대안

| 대안 | 고르지 않은 이유 |
| --- | --- |
| 축 3의 "정신만"을 유지 | 위 맥락의 불법 상태가 타입에 남는다 |
| `kind` 필드를 가진 판별 union과 `switch` 의 exhaustive 검사 | 판별 필드 하나가 경우별 데이터를 optional로 만들기 쉽고, 상태 문자열이 도메인 안으로 들어온다. 소유자가 판별 필드 없는 모델을 지시했다 |
| 장면 입력까지 값 클래스로 감싸기 | 장면 작성자가 매 프레임 값을 풀어 써야 하고, 얻는 검증이 없다. 플러그인 경계의 형식으로 분류했다 |

## 결과

- 설계 문서 6.2절, 6.3절, 8.2절, 8.6절, 11절, 13.1절의 타입을 파일 형식과 도메인 타입으로 나눠 다시 적는다.
- PR #3의 `presenter-link/protocol.ts` 에 있는 `Command` 는 메시지 형식으로 남기고, 같은 슬라이스에 도메인 클래스(`Next`, `Prev`, `GoTo`, `ResetClock`)를 둔다.
- 편집 연산은 적용된 덱과 되돌리는 연산, 또는 거절 타입을 돌려준다.
- Handbook의 「구조와 불변식」과 「도메인 모델」에 이 규칙과 바뀐 타입을 적고, 「검증」에 모델링 검사를 추가한다.
