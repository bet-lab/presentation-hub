/** 같은 커밋에서 읽은 파일과 서버가 쓸 수 있는 후보 한 건의 경계다. */

/** 내용 뿌리에서 시작하는 Git 경로와 그 커밋에서 읽은 일반 파일의 원문. */
export type ReferenceFile = { path: string; bytes: Uint8Array };

/** file은 파일 이름, path는 그 안의 JSON 포인터다. 파일 전체는 빈 포인터로 표시한다. */
export type ReferenceIssue = { file: string; path: string; rule: string; message: string };

/** 실패하면 저장할 수 있는 부분 결과를 내지 않는다. */
export type ReferenceResult<T> = { ok: true; value: T } | { ok: false; issues: ReferenceIssue[] };

/** 묶음과 요청에서 존재를 확인할 때 필요한 항목별 목록. */
export type ReferenceTarget = { id: string; pieces: string[] };

/** 원래 파일과 변경 요청은 모두 UTF-8이다. 후보는 한 파일만 돌려주며 커밋은 호출자가 한다. */
export type ChangeItem = (files: readonly ReferenceFile[], id: string, patch: Uint8Array) => ReferenceResult<ReferenceFile>;

/** 조각을 생략하면 항목 자체가 있는지만 본다. */
export type HasReference = (targets: readonly ReferenceTarget[], target: { item: string; piece?: string }) => boolean;
