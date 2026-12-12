// 플레이어 문서의 진입점. 장면을 불러와 무대에 올리는 일은 stage 슬라이스를 잇는 작업에서 더한다.
// 그때까지는 문서가 플레이어로 떴다는 표시만 남긴다. 빈 진입점은 묶는 쪽이 청크와 script 를 지워 세대에 실리지 않는다.
document.documentElement.dataset.player = '';
