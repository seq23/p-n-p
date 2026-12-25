"""Undo each part of the groups job change in turn; its tests must go red. Runs on GitHub, on a throwaway branch."""
import pathlib
import subprocess
import sys

RUN = pathlib.Path("scripts/fb-groups/run.sh")
ORIGINAL = RUN.read_text()

MUTATIONS = [
    ("no lines printed at exit", "trap account EXIT\n", "\n"),
    ("unknown before the plan becomes zero", 'owed="OWED unknown posts in groups"', 'owed="OWED 0 posts in groups"'),
    ("dry run owes the planned posts", 'if [ "$mode" != live ]; then owed=', 'if [ "$mode" = never ]; then owed='),
    ("no group due stays unknown", 'owed="NOTHING OWED because no group is due a post this week"; say ', 'say '),
    ("planned count not read", "s/^plan: ([0-9]+) slots.*/\\1/p", "s/^nothing: ([0-9]+) slots.*/\\1/p"),
    ("no zero output when every draft fails", 'owed="OWED $slots posts in groups"; posted=0; fi', 'owed="OWED $slots posts in groups"; fi'),
]


def tests():
    return subprocess.run(["node", "--test", "--test-reporter=dot", "scripts/fb-groups/"], capture_output=True, text=True).returncode


bad = 0
print("BASELINE", "green" if tests() == 0 else "RED")
for name, old, new in MUTATIONS:
    if ORIGINAL.count(old) != 1:
        print(f"NOT APPLIED {name}")
        bad += 1
        continue
    RUN.write_text(ORIGINAL.replace(old, new))
    code = tests()
    RUN.write_text(ORIGINAL)
    print(f"{'RED' if code else 'GREEN'} {name}")
    bad += 0 if code else 1
sys.exit(1 if bad else 0)
