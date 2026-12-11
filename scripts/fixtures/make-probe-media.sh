#!/bin/sh
# 시험 매체 둘(영상 하나, 그림 하나)을 만들어 <매체 폴더>/objects/<해시 앞 두 자>/<sha256>.<확장자> 에 두고,
# 매체 목록(manifest.jsonl)에 적을 줄을 찍는다. 목록에는 찍힌 줄을 손으로 옮긴다.
#
#   sh scripts/fixtures/make-probe-media.sh tests/fixtures/content/media
#
# 영상: 320×180, 24fps, 3초, H.264 main, yuv420p, -g 6, +faststart, 소리 없음.
#       0–1초는 0xff0000, 1–2초는 0x00ff00, 2–3초는 0x0000ff.
# 그림: 64×64 PNG. 왼쪽 반은 0xff00ff, 오른쪽 반은 0x00ffff.
# 만든 파일은 커밋한다. CI 는 ffmpeg 없이 그 파일을 쓴다.
set -eu

if [ "$#" -ne 1 ]; then
	echo "쓰는 법: sh $0 <매체 폴더>" >&2
	exit 2
fi
media=$1
command -v ffmpeg >/dev/null 2>&1 || { echo "ffmpeg 가 없다" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "${work:?}"' EXIT INT TERM

# 같은 ffmpeg·x264 판이면 기계와 상관없이 같은 바이트가 나오게 한다(메타데이터를 빼고 x264 는 한 줄로 돈다).
exact='-fflags +bitexact -flags:v +bitexact -map_metadata -1'

# shellcheck disable=SC2086
ffmpeg -hide_banner -loglevel error -nostdin -y \
	-f lavfi -i color=c=0xff0000:s=320x180:r=24:d=1 \
	-f lavfi -i color=c=0x00ff00:s=320x180:r=24:d=1 \
	-f lavfi -i color=c=0x0000ff:s=320x180:r=24:d=1 \
	-filter_complex '[0][1][2]concat=n=3:v=1:a=0,scale=out_color_matrix=bt601:out_range=tv,format=yuv420p' \
	-c:v libx264 -threads 1 -profile:v main -pix_fmt yuv420p -g 6 -r 24 \
	-colorspace smpte170m -color_primaries smpte170m -color_trc smpte170m -color_range tv \
	-movflags +faststart -an $exact \
	"$work/probe-rgb.mp4"

# shellcheck disable=SC2086
ffmpeg -hide_banner -loglevel error -nostdin -y \
	-f lavfi -i 'color=c=0xff00ff:s=32x64,format=rgb24' \
	-f lavfi -i 'color=c=0x00ffff:s=32x64,format=rgb24' \
	-filter_complex '[0][1]hstack=inputs=2' \
	-frames:v 1 -c:v png $exact \
	"$work/probe-texture.png"

sha256_of() {
	if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1
}

at=$(date -u +%Y-%m-%dT%H:%M:%SZ)

# 파일 하나를 해시 이름으로 옮기고 목록의 줄을 찍는다. 같은 이름의 파일이 있으면 내용이 같을 때만 그대로 둔다.
place() {
	file=$1 ext=$2 type=$3 name=$4
	sha=$(sha256_of "$file")
	size=$(wc -c <"$file" | tr -d ' ')
	dir="$media/objects/$(printf '%s' "$sha" | cut -c 1-2)"
	dest="$dir/$sha.$ext"
	mkdir -p "$dir"
	if [ -e "$dest" ]; then
		cmp -s "$file" "$dest" || { echo "다른 내용의 파일이 이미 있다: $dest" >&2; exit 1; }
	else
		cp "$file" "$dest"
	fi
	printf '{"sha256":"%s","size":%s,"type":"%s","name":"%s","at":"%s"}\n' "$sha" "$size" "$type" "$name" "$at"
}

place "$work/probe-rgb.mp4" mp4 video/mp4 'probe-rgb.mp4 — 직접 만듦(scripts/fixtures/make-probe-media.sh, ffmpeg 단색 영상)'
place "$work/probe-texture.png" png image/png 'probe-texture.png — 직접 만듦(scripts/fixtures/make-probe-media.sh, ffmpeg 단색 그림)'
