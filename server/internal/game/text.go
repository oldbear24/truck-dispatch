package game

import (
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

// CleanText returns a text that other players may see, with single spaces. The
// name says what it is, for the player who has to correct it.
func CleanText(text, name string, shortest, longest int) (string, error) {
	text = strings.Join(strings.Fields(text), " ")
	if n := utf8.RuneCountInString(text); n < shortest || n > longest {
		return "", Invalid(fmt.Sprintf("the %s needs %d to %d characters", name, shortest, longest))
	}
	if strings.ContainsFunc(text, func(r rune) bool { return !unicode.IsPrint(r) }) {
		return "", Invalid(fmt.Sprintf("the %s contains characters that cannot be shown", name))
	}
	return text, nil
}

func companyName(name string) (string, error) { return CleanText(name, "company name", 3, 40) }
