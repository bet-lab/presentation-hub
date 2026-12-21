/** 디스크의 중단 기록과 서버 호출자가 주고받는 바이트·진단 형식. */
import * as v from 'valibot';
import { BrokenRecord, WriteRecord } from './write.model.ts';
import { ObjectName, WritePath } from './write.values.ts';

/** Git에서 허용하는 일반 파일의 두 모드다. */
export type FileMode = '100644' | '100755';

/** 삭제는 null이고 모드를 주지 않는다. 일반 저장에서 생략한 모드는 기존 값을 따른다. */
export type FileChange = { path: string; bytes: Uint8Array | null; mode?: FileMode };

/** 부재와 길이 0을 구분한다. 강한 ETag는 호출자가 원문으로 계산한다. */
export type CommittedFile = { head: string; bytes: Uint8Array | null; mode: FileMode | null };

/** HTTP 상태로의 변환은 호출자가 맡는다. 경로는 리포 안에서의 상대 이름뿐이다. */
export type WriteReport = {
	head: string;
	paths: string[];
	problem: null | 'external' | 'journal' | 'conflict' | 'invalid';
};

/** 확인받아 해결할 수 있을 때만 changes에 외부 변경의 원문 전체를 담는다. */
export type WriteInspection = WriteReport & { changes: FileChange[]; issue?: 'staged' | 'unmerged' };

const schema = v.strictObject({ from: v.string(), to: v.string(), paths: v.array(v.string()) });

/** 필드 순서와 인코딩을 하나로 고정해 중복 키와 서로 다른 판을 구분한다. */
export function encodeRecord(record: WriteRecord): string {
	return JSON.stringify({ from: record.from.text, to: record.to.text, paths: record.paths.map((p) => p.text) });
}

/** 기록 하나라도 틀렸으면 부분 해석하지 않는다. 저장소의 실제 두 트리 대조는 서버에서 한다. */
export function decodeRecord(raw: string, format: string): WriteRecord | BrokenRecord {
	let source: unknown;
	try {
		source = JSON.parse(raw);
	} catch {
		return new BrokenRecord();
	}
	const parsed = v.safeParse(schema, source);
	if (!parsed.success) return new BrokenRecord();
	const from = ObjectName.parse(parsed.output.from, format);
	const to = ObjectName.parse(parsed.output.to, format);
	if (!from || !to || from.text === to.text) return new BrokenRecord();
	const paths: WritePath[] = [];
	for (const name of parsed.output.paths) {
		const path = WritePath.parse(name);
		if (!path) return new BrokenRecord();
		paths.push(path);
	}
	const record = new WriteRecord(from, to, paths);
	return encodeRecord(record) === raw ? record : new BrokenRecord();
}
