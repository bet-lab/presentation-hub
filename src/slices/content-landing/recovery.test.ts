/** ADR-0020을 순서와 무관한 파일 집합과 손상된 기록에 대해 확인한다. */
import { describe, expect, it } from 'vitest';
import { decideRecovery } from './recovery.decide.ts';
import {
	BrokenRecord, CancelWrite, CheckIndex, FinishWrite, NoRecord, PreserveRecord, ReviewChanges, WriteRecord
} from './write.model.ts';
import { ObjectName, WritePath } from './write.values.ts';
import { decodeRecord, encodeRecord } from './write.wire.ts';

/** 유효한 입력이 거절되면 시험 자료 단계에서 확인한다. */
function valid<T>(value: T | null): T {
	if (value === null) throw new Error('잘못된 시험 자료');
	return value;
}

const a = valid(ObjectName.parse('a'.repeat(40), 'sha1'));
const b = valid(ObjectName.parse('b'.repeat(40), 'sha1'));
const foreign = valid(ObjectName.parse('c'.repeat(40), 'sha1'));
const files = ['한글/한 줄', '-file', 'a\tb\nc', 'third'].map((name) => valid(WritePath.parse(name)));
const record = new WriteRecord(a, b, files.slice(0, 3));

describe('복구 판정', () => {
	it('기록이 없을 때 파일이 같아야 인덱스를 다시 만들 수 있다', () => {
		expect(decideRecovery(a, new NoRecord(), [], [])).toBeInstanceOf(CheckIndex);
		expect(decideRecovery(a, new NoRecord(), files, files)).toBeInstanceOf(ReviewChanges);
	});
	it('기록을 잃어버린 것과 해석할 수 없는 것을 구분하고 제삼의 HEAD도 막는다', () => {
		expect(decideRecovery(a, new BrokenRecord(), [], [])).toBeInstanceOf(PreserveRecord);
		expect(decideRecovery(foreign, record, [], [])).toBeInstanceOf(PreserveRecord);
	});
	it('바뀐 경로의 모든 부분집합에 대해 한 경로라도 설명할 수 없으면 전체를 보존한다', () => {
		for (let mask = 0; mask < 1 << files.length; mask++) {
			const changed = files.filter((_, i) => mask & (1 << i));
			for (const order of [changed, changed.toReversed()]) {
				const outside = order.includes(files[3]);
				expect(decideRecovery(a, record, order, [])).toBeInstanceOf(outside ? PreserveRecord : CancelWrite);
				expect(decideRecovery(b, record, order, [])).toBeInstanceOf(outside ? PreserveRecord : FinishWrite);
				for (const third of order) {
					expect(decideRecovery(a, record, order, [third])).toBeInstanceOf(PreserveRecord);
					expect(decideRecovery(b, record, order, [third])).toBeInstanceOf(PreserveRecord);
				}
			}
		}
	});
	it('전체 OID와 경로만 왕복하고, 모든 접두사·중복 키·다른 판·경로 이탈은 거절한다', () => {
		const raw = encodeRecord(record);
		expect(decodeRecord(raw, 'sha1')).toEqual(record);
		for (let end = 0; end < raw.length; end++) expect(decodeRecord(raw.slice(0, end), 'sha1')).toBeInstanceOf(BrokenRecord);
		expect(decodeRecord(raw, 'sha256')).toBeInstanceOf(BrokenRecord);
		expect(decodeRecord('{"from":"ignored",' + raw.slice(1), 'sha1')).toBeInstanceOf(BrokenRecord);
		for (const path of ['../bad', 'a//x', '/absolute', '.git/refs', 'a/.GiT/x', 'bad\0name', 'x\\y', '\ud800']) {
			const source = JSON.stringify({ from: a.text, to: b.text, paths: [path] });
			expect(decodeRecord(source, 'sha1')).toBeInstanceOf(BrokenRecord);
		}
	});
});
