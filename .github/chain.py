"""Adds the player who books chains only to look. Only for the branch poland-balance."""
import shutil
def sub(p, a, b):
    s = open(p, encoding="utf-8", newline="").read(); assert s.count(a) == 1, (p, a, s.count(a)); open(p, "w", encoding="utf-8", newline="").write(s.replace(a, b))
F = "internal/sim/fleet_test.go"
sub(F, "type firm struct {\n", "type firm struct {\n\ttrick   trick\n\ttricked time.Duration // the last time that he gave something back\n")
sub(F, "\tif f.peeks > 1 {\n", "\tif f.trick.loads > 0 {\n\t\tlist = f.lookByTrick(a, list)\n\t}\n\tif f.peeks > 1 {\n")
sub(F, "type log struct {\n", "type log struct {\n\ttricks tricks\n")
sub(F, "func (l *log) addAll(o log) {\n", "func (l *log) addAll(o log) {\n\tl.tricks = tricks{l.tricks.looks + o.tricks.looks, l.tricks.loads + o.tricks.loads, l.tricks.today + o.tricks.today, l.tricks.each + o.tricks.each, l.tricks.once + o.tricks.once}\n")
sub("internal/sim/dispatcher_test.go", "\tfor seed := range uint64(worlds) {\n", "\tfor n := range uint64(worlds) {\n\t\tseed := n + 2000 // fixed before the first run\n")
shutil.copy("../.github/new/chain_test.go", "internal/sim/chain_test.go")
