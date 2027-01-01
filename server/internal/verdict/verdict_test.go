package verdict

import (
	"slices"
	"testing"

	"github.com/farxC/open-training/server/internal/detect"
)

func TestEveryDetectStateHasAVerdictInTheEnum(t *testing.T) {
	states := []string{
		detect.StateInsufficient, detect.StateProgressing, detect.StateConsolidating, detect.StateStalled,
		detect.StateStalledReserve, detect.StateStalledEffortRise, detect.StateStalledEffortUnkn, detect.StateRegressing,
	}
	seen := map[string]string{}
	for _, st := range states {
		v, ok := ForState(st)
		if !ok || v == "" {
			t.Fatalf("state %q has no verdict", st)
		}
		if !slices.Contains(Verdicts(), v) {
			t.Fatalf("verdict %q of %q is not in the enum", v, st)
		}
		if other, dup := seen[v]; dup {
			t.Fatalf("states %q and %q share the verdict %q", other, st, v)
		}
		seen[v] = st
	}
	if len(seen) != len(Verdicts()) {
		t.Fatalf("the enum has verdicts no state maps to: %v", Verdicts())
	}
	if _, ok := ForState("nope"); ok {
		t.Fatal("an unknown state must not have a verdict")
	}
}

func TestNoEnumOffersADeloadOrSplitChange(t *testing.T) {
	for _, list := range [][]string{SessionActionKinds(), ExplainActionKinds(), AlertKinds(), Verdicts()} {
		for _, k := range list {
			for _, bad := range []string{"deload", "split", "descarga"} {
				if contains(k, bad) {
					t.Fatalf("%q must not appear in the enums", k)
				}
			}
		}
	}
}

func contains(s, sub string) bool {
	for i := 0; i+len(sub) <= len(s); i++ {
		if s[i:i+len(sub)] == sub {
			return true
		}
	}
	return false
}
