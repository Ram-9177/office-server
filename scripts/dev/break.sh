#!/usr/bin/env bash
# Run it from the repository root, e.g.
#   sh scripts/dev/break.sh src/routes/search.ts "withinReach(q, reach);" "" tests/routes/search.test.ts
# "caught" means a test failed, as it should. "NOT CAUGHT" means a test is missing: write it.
# break.sh <file> <python-expr old> <new> <tests...> : break one thing, expect the tests to fail, put it back.
file="$1"; old="$2"; new="$3"; shift 3
cp "$file" /tmp/break.bak
python3 - "$file" "$old" "$new" <<'PY'
import sys
p,old,new=sys.argv[1:4]
s=open(p).read()
if old not in s:
    print("  !! the text to break was not found"); sys.exit(3)
open(p,'w').write(s.replace(old,new,1))
PY
rc=$?
if [ $rc -ne 0 ]; then cp /tmp/break.bak "$file"; exit 3; fi
out=$(timeout 300 npx vitest run "$@" 2>&1)
failed=$(echo "$out" | grep -E "^\s+Tests " | grep -oE "[0-9]+ failed" | head -1)
cp /tmp/break.bak "$file"
if [ -n "$failed" ]; then echo "  caught ($failed): $old"; else echo "  NOT CAUGHT: $old"; echo "$out" | tail -5; fi
