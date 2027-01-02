#!/bin/sh
# `folder`; prints it packed, 8 MB more for each line that it reads, as the connection holds nobody back: `packing.ts`.
#
# Ends as `tar` did, and with 2 if anything after it failed.
exec 3<&0 5>&1

if zstd -T0 -q -c < /dev/null > /dev/null 2>&1; then pack='zstd -T0 -q -c'; else pack='gzip -c'; fi

hand_out() {
  while read -r _ <&3; do
    said=$(dd bs=1048576 count=8 iflag=fullblock 2>&1 >&5) || break
    case $said in
      8+0*) ;;
      *) return 0 ;;
    esac
  done
  echo "$said" >&2
  return 1
}

tarred=2 packed=2 handed=2
eval "$(
  {
    { tar -cf - -C "$1" . < /dev/null; echo "tarred=$?" >&4; } |
      { $pack; echo "packed=$?" >&4; } |
      { hand_out; echo "handed=$?" >&4; }
  } 4>&1
)"

[ "$packed$handed" = 00 ] || [ "$tarred" -gt 1 ] || exit 2
exit "$tarred"
