#!/bin/sh
# Stand-in for whisper-cli used by the E2E test: checks its inputs and writes an .srt like whisper does.
of=""; wav=""; model=""
while [ $# -gt 0 ]; do
  case "$1" in -of) of="$2"; shift ;; -f) wav="$2"; shift ;; -m) model="$2"; shift ;; esac
  shift
done
[ -s "$wav" ] || { echo "no audio: $wav" >&2; exit 2; }
[ -f "$model" ] || { echo "no model: $model" >&2; exit 3; }
echo "whisper_print_progress_callback: progress =  50%" >&2
printf '1\n00:00:00,500 --> 00:00:01,800\nHello from LumaCut\n\n2\n00:00:02,000 --> 00:00:03,200\nAuto captions work\n' > "$of.srt"
echo "whisper_print_progress_callback: progress = 100%" >&2
