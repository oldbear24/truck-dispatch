package osm

import (
	"regexp"
	"strings"
)

// IsCompany finds streets that have the name of a company, and not that of a person.
func IsCompany(name string) bool { return companies.MatchString(name) }

var companies = regexp.MustCompile(`(?i)voest|miele|\bspaten|hofbräu|löwenbräu|siemensallee|^lg$|horsch werk|liebherrstr|cafeastr|\bbmw\b|\bmini\b|audi\b|\bvw\b|volkswagen|škoda|\bopel|amazon|\bikea\b|\bdhl\b|\bups\b|\btesla|porsche-?werk|infineon|\baldi\b|\blidl\b|kaufland|bosch-?werk|magna\b|continental|\bbasf\b|linde\b|airbus|siemens(?:werk|city)|tatra\b|synthos|sokolovsk|valmet|metso|valtra|fazer|\bvalio|\batria|hkscan|saarioi|hartwall|sinebrych|\bisku|\basko\b|\bupm|stora ?enso|outokum|ruukki|konecranes|cargotec|kalmar|\bsisu|ponsse|\babb\b|danfoss|vacon|uponor|neste|teboil|finnair|finnlines|schenker|\bposti|kesko|\binex|\bdsv\b|prisma|citymarket|gigantti|wärtsilä|strömberg|wartsila|\boyj?\b|\bab\b|gmbh|\bag\b|\bs\.r\.o|sp\. z`)

var letters = strings.NewReplacer("ä", "ae", "ö", "oe", "ü", "ue", "ß", "ss", "á", "a", "å", "a", "č", "c", "ď", "d", "é", "e", "ě", "e", "í", "i", "ĺ", "l", "ľ", "l", "ň", "n", "ó", "o", "ô", "o", "ř", "r", "ŕ", "r", "š", "s", "ť", "t", "ú", "u", "ů", "u", "ý", "y", "ž", "z",
	"ą", "a", "ć", "c", "ę", "e", "ł", "l", "ń", "n", "ś", "s", "ź", "z", "ż", "z")

var noLetters = regexp.MustCompile(`[^a-z0-9]+`)

// Slug makes a part of an id out of a name, such as "v-hurce".
func Slug(name string) string {
	return strings.Trim(noLetters.ReplaceAllString(letters.Replace(strings.ToLower(name)), "-"), "-")
}
