#!/bin/sh
# `folder tar-options program arguments…`; unpacks what it reads there, by that program and then `tar`. Prints a line for
# each 8 MB that it took, as the connection holds nobody back: `packing.ts`.
mkdir -p -- "$1" && cd -- "$1" || exit 2
options=$2
shift 2
exec 3<&0 5>&1

take() {
  exec 6>&1
  while said=$(dd bs=1048576 count=8 iflag=fullblock 2>&1 >&6 <&3); do
    case $said in
      8+0*) echo >&5 ;;
      *) return 0 ;;
    esac
  done
  return 1
}

taken=2 unpacked=2 written=2
eval "$(
  {
    { take; echo "taken=$?" >&4; } |
      { "$@"; echo "unpacked=$?" >&4; } |
      {
        # One that stops at the end of the archive leaves the last of it unread.
        tar "$options" - && cat > /dev/null
        echo "written=$?" >&4
      }
  } 4>&1
)"

[ "$taken$unpacked$written" = 000 ] || exit 2
