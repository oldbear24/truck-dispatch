"""Adds the measurement of an honest player to the simulation of day-plan. Only for the branch poland-balance."""
import shutil
p = "internal/sim/fleet_test.go"; s = open(p, encoding="utf-8", newline="").read()
def sub(a, b):
    global s
    assert s.count(a) == 1, (a, s.count(a)); s = s.replace(a, b)
sub("type firm struct {\n", "type firm struct {\n\tgivesBack, gaveBackOn int\n\tgaveBackAt time.Duration\n")
sub("\nfunc (f *firm) visit(next time.Duration) {\n", "\nfunc (f *firm) visit(next time.Duration) {\n\tf.changeMind()\n")
sub("type log struct {\n", "type log struct {\n\tclicks, soon int // soon: less than 24 real hours after the last one\n")
sub("func (l *log) addAll(o log) {\n", "func (l *log) addAll(o log) {\n\tl.clicks, l.soon = l.clicks+o.clicks, l.soon+o.soon\n")
open(p, "w", encoding="utf-8", newline="").write(s)
shutil.copy("../.github/new/honest_test.go", "internal/sim/honest_test.go")
