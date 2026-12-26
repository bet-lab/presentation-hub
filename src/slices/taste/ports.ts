import type { TasteIssueJson } from './taste.values.ts';

/** 내용 루트 기준 경로와 그 판의 원문이다. ETag 계산에 쓰는 원문은 바꾸지 않는다. */
export type LibraryFile = { path: string; bytes: Uint8Array };

/** 항목의 원본과 조각은 같은 판의 검사 결과만 사용한다. */
export type LibraryResult<T> = { ok: true; value: T } | { ok: false; issues: TasteIssueJson[] };

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** 묶음과 진술도 항목과 같은 UTF-8·중복 키 규칙을 거친다. */
export type DecodeLibraryJson = (path: string, bytes: Uint8Array) => LibraryResult<JsonValue>;

/** 바꿀 파일의 원문. with에는 그 파일과 같은 커밋에 넣어야 검사를 지나는 파일을 둔다. */
export type LibraryEdit = LibraryFile & { with?: LibraryFile[] };

/** 편집할 한 파일의 원문과 허용된 판정 변경은 항목을 읽는 쪽에 맡긴다. */
export type ChangeItem = (files: readonly LibraryFile[], id: string, patch: Uint8Array) => LibraryResult<LibraryEdit>;
