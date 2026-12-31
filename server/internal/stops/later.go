package stops

import (
	_ "embed"
	"strings"
	"sync"
)

//go:embed later.txt
var laterList string

// Later says for each stop that came with a later part of the map which part that is. Nobody may
// change the list.
var Later = sync.OnceValue(func() map[string]string {
	list, part := map[string]string{}, ""
	for line := range strings.Lines(laterList) {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "#") {
			continue
		}
		if name, ok := strings.CutPrefix(line, "["); ok {
			part = strings.TrimSuffix(name, "]")
			continue
		}
		for id := range strings.FieldsSeq(line) {
			list[id] = part
		}
	}
	return list
})
