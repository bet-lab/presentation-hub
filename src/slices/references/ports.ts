/** 같은 커밋에서 읽은 파일과 서버가 쓸 수 있는 후보 한 건의 경계다. */

/** 내용 뿌리에서 시작하는 Git 경로와 그 커밋에서 읽은 일반 파일의 원문. */
export type ReferenceFile = { path: string; bytes: Uint8Array };

/** file은 파일 이름, path는 그 안의 JSON 포인터다. 파일 전체는 빈 포인터로 표시한다. */
export type ReferenceIssue = { file: string; path: string; rule: string; message: string };

/** 실패하면 저장할 수 있는 부분 결과를 내지 않는다. */
export type ReferenceResult<T> = { ok: true; value: T } | { ok: false; issues: ReferenceIssue[] };

/** 묶음과 요청에서 존재를 확인할 때 필요한 항목별 목록. */
export type ReferenceTarget = { id: string; pieces: string[] };

/** 원래 파일과 변경 요청은 모두 UTF-8이다. 후보는 한 파일이고, with에는 같은 커밋에 넣을 이유 목록만 온다. 커밋은 호출자가 한다. */
export type ChangeItem = (
	files: readonly ReferenceFile[], id: string, patch: Uint8Array
) => ReferenceResult<ReferenceFile & { with?: ReferenceFile[] }>;

/** 조각을 생략하면 항목 자체가 있는지만 본다. */
export type HasReference = (targets: readonly ReferenceTarget[], target: { item: string; piece?: string }) => boolean;

/** 파일을 열어 바이트를 읽은 뒤에는 원래 경로를 저장 계획에 보내지 않는다. */
export type MediaInput = { name: string; bytes: Uint8Array };

/** added는 원본을 넣은 순서이고 files는 중복을 뺀 메타와 파생 관계다. */
export type MediaPlan = {
	added: { name: string; ref: string; type: string; size: number }[];
	files: { path: string; text: string }[];
};

/** 지정한 작업 사본에서 공유하는 기기 저장소만 사용한다. 준비 단계에서는 작업 파일을 쓰지 않는다. */
export type ReferenceMediaPorts = {
	prepare(root: string, inputs: readonly MediaInput[]): Promise<MediaPlan>;
	document(root: string, ref: string): Promise<{ bytes: Uint8Array; type: string }>;
};

/** 작업 사본을 확인한 뒤에 받은 한 커밋의 라이브러리 원문이다. */
export type CollectSnapshot = { root: string; commit: string; files: ReferenceFile[] };

/** replace는 기존 항목을 다시 재거나 가져와 갱신할 때만 지정한다. 한 번에 저장할 파일 전부를 돌려준다. */
export type PrepareCollection = (snapshot: CollectSnapshot) => Promise<{
	files: { path: string; text: string; replace?: boolean }[];
	media?: MediaPlan;
}>;
