"""Rules against booking only to look. step-N: giving a load back costs 50 EUR the first time on a real day, and N each further time.
once-N: a clever player looks only before the first load of each real day, for N EUR.
one-ahead: the honest player books only one next load, which is about what a market that shows its loads later would do to him.
Only for the branch poland-balance."""
import sys
v = sys.argv[1]
def sub(p, a, b):
    s = open(p, encoding="utf-8", newline="").read(); assert s.count(a) == 1, (p, a, s.count(a)); open(p, "w", encoding="utf-8", newline="").write(s.replace(a, b))
F, D = "internal/sim/fleet_test.go", "internal/sim/dispatcher_test.go"
if v.startswith("step-"):
    sub(F, "\tf.cash -= f.fee * sim.Money(max(len(list)-1, 0))\n", """\tfor range max(len(list)-1, 0) {
\t\tif day := int(f.now/(24*sim.DefaultSpeed*time.Hour)) + 1; f.fee == 0 {
\t\t} else if day != f.gaveBack {
\t\t\tf.cash, f.gaveBack = f.cash-f.fee, day
\t\t} else {
\t\t\tf.cash -= %s * sim.Euro
\t\t}
\t}
""" % v[5:])
    sub(F, "type firm struct {\n", "type firm struct {\n\tgaveBack int // real day of the last time, in the measurement\n")
elif v in ("step24-75", "step3-each", "step3-click"):
    # The rule that the user has chosen: 50 EUR, and 75 for each further load within the last 24 real hours. step3 looks into two more
    # markets before each load and gives both back. With click, both count as one time.
    sub(F, "\tf.cash -= f.fee * sim.Money(max(len(list)-1, 0))\n", """\tisFirst := f.gaveBack == 0 || f.now-f.gaveBack >= 24*sim.DefaultSpeed*time.Hour
\tfor range max(len(list)-1, 0) {
\t\tif f.fee > 0 && isFirst {
\t\t\tf.cash -= f.fee
\t\t} else if f.fee > 0 {
\t\t\tf.cash -= 75 * sim.Euro
\t\t}
\t\tf.gaveBack, isFirst = f.now, isFirst && %s
\t}
""" % ("true" if v == "step3-click" else "false"))
    sub(F, "type firm struct {\n", "type firm struct {\n\tgaveBack time.Duration // the last time, in the measurement\n")
    if v != "step24-75": sub(D, "peeks(2, 0), peeks(2, sim.CancelFee)", "peeks(3, 0), peeks(3, sim.CancelFee)")
elif v.startswith("once-"):
    sub(F, "\tif f.peeks > 1 {\n", """\tif day := int(f.now/(24*sim.DefaultSpeed*time.Hour)) + 1; f.peeks > 1 && f.gaveBack != day {
\t\tf.gaveBack = day
""")
    sub(F, "type firm struct {\n", "type firm struct {\n\tgaveBack int // real day of the last look, in the measurement\n")
    sub("internal/sim/dispatcher.go", "CancelFee = 50 * Euro", "CancelFee = %s * Euro" % v[5:]) if v != "once-50" else None
elif v == "one-ahead":
    sub(D, "\thonest, free, paid := perTruck(average.with(wise), 1)", "\tfew := wise\n\tfew.ahead = 1\n\thonest, free, paid := perTruck(average.with(few), 1)")
else: sys.exit("unknown")
