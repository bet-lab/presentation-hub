import type { SyncReport } from './sync-status.wire.ts';

/** Describe each stage with local copy so the UI never relays text from Git or the media store. */
export function syncExplanation(report: SyncReport | null | undefined): string {
	if (!report) return '아직 확인한 동기화 결과가 없습니다.';
	if (report.state === 'synced') return '마지막 동기화에서 원격과 이 기기의 라이브가 같은 커밋을 가리켰습니다.';
	if (report.retry === 'recover') return '라이브 작업 트리를 맞추는 중 멈췄습니다. 복구를 마친 뒤 다시 시도할 수 있습니다.';
	switch (report.stage) {
		case 'fetch':
			return 'Git 원격에서 변경을 가져오지 못했습니다.';
		case 'download':
			if (report.problem === 'offline') return '그림·영상 저장소에 연결할 수 없어 원격 변경에 필요한 파일을 가져오지 못했습니다.';
			if (report.problem === 'absent') return '원격 변경에 쓰인 그림이나 영상이 아직 올라오지 않았습니다. 그 파일을 넣은 사람의 허브가 동기화하면 이어서 받습니다.';
			if (report.problem === 'metadata') return '원격 변경의 그림·영상 정보가 올바르지 않습니다.';
			if (report.problem === 'requests') return '원격 변경에 대상을 확인하지 못한 요청이 있어 받지 않았습니다. 허브 서버 로그에서 요청 파일을 확인하세요.';
			return '원격 변경에 필요한 그림·영상을 받거나 무결성을 확인하지 못했습니다.';
		case 'conflict':
			return report.experiment ? '원격 변경을 라이브와 합치는 중 충돌했습니다.' : '원격 변경이 라이브와 충돌했고, 충돌을 풀 실험을 만들지 못했습니다.';
		case 'land':
			if (report.problem === 'prepare' && report.retry === 'next') return '허브가 원격 변경 검사를 마치지 못했습니다.';
			if (report.problem === 'validation' && report.finalTheme) {
				return '최종본 ' + report.finalTheme.id + '에 쓰인 테마 ' + report.finalTheme.theme + '를 찾을 수 없습니다.';
			}
			if (report.problem === 'validation' || report.problem === 'prepare') return '원격 변경이 덱 검사 또는 빌드를 통과하지 못했습니다.';
			return '원격 변경을 라이브에 반영하지 못했습니다.';
		case 'upload':
			if (report.problem === 'offline') return '이 기기의 커밋을 저장했습니다. 그림·영상 저장소에 연결할 수 없어 원격에 올리지 못했습니다.';
			if (report.problem === 'oversize') return '이 기기의 커밋을 저장했습니다. 100 MiB를 넘는 그림이나 영상이 있어 원격에 올리지 못했습니다. 허브 서버 로그에서 어느 파일인지 확인하세요.';
			if (report.problem === 'requests') return '이 기기의 커밋을 저장했습니다. 대상을 확인하지 못한 요청이 있어 원격에 올리지 않았습니다. 허브 서버 로그에서 요청 파일을 확인하세요.';
			return '이 기기의 커밋을 저장했습니다. 필요한 그림·영상을 원격에 올리지 못했습니다.';
		case 'push':
			if (report.problem === 'unknown') return '올리기 결과를 확인하지 못했습니다. 다시 동기화하면 원격부터 확인합니다.';
			if (report.problem === 'ahead' || report.problem === 'changed') return '동기화 중 원격에 새 변경이 생겼습니다. 다음 시도에서 다시 가져옵니다.';
			return '이 기기의 커밋을 저장했습니다. Git 원격에 올리지 못했습니다.';
		default:
			return '동기화하지 못했습니다. 다시 시도해도 같으면 허브 서버 로그를 확인하세요.';
	}
}

export const syncNextStep = {
	none: '',
	next: '다음 자동 동기화에서 다시 시도합니다.',
	manual: '문제를 해결한 뒤 동기화를 다시 시도하세요.',
	land: '그 실험에서 「라이브 변경 가져오기」로 충돌을 풀고 라이브에 합치면 동기화를 다시 시작합니다.',
	recover: ''
};

/** 검사 메시지에는 파일 경로나 원문이 섞일 수 있어 규칙별로 안내한다. */
export const checkReason = {
	'beat-order': '앞 멈춤점보다 진행도를 높이세요.',
	'beat-out-of-range': '멈춤점이 재생 범위를 벗어났습니다.',
	'beat-at-range-start': '멈춤점이 도착 화면과 겹칩니다.',
	'duplicate-segment-id': '앞 슬라이드와 같은 ID를 썼습니다.',
	'prop-field': '장면에 필요한 칸의 이름이나 값이 맞지 않습니다.',
	'deck-version-newer': '더 새 버전의 허브에서 만든 덱입니다.',
	'deck-shape': '덱 파일의 형식이 올바르지 않습니다.',
	'deck-unreadable': '덱 파일을 읽지 못했습니다.',
	'pin-stray': '지정한 컴포넌트 버전이 저장 이력에 없습니다.',
	'theme-missing': '덱에 쓰인 테마를 찾을 수 없습니다.',
	'media-missing': '그림이나 영상에 필요한 파일이 없습니다.',
	'media-format': '그림이나 영상의 형식이 용도에 맞지 않습니다.',
	'media-metadata-invalid': '그림이나 영상의 등록 정보와 파생본 관계를 확인하세요.',
	unknown: '덱 검사를 통과하지 못했습니다.'
};
