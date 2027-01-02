package main

import (
	"reflect"
	"testing"
)

func TestPlaceName(t *testing.T) {
	for name, want := range map[string]string{
		"Rasthof Dresdner Tor":                "Rasthof Dresdner Tor",
		"odpočívka Kurovice":                  "Odpočívka Kurovice",
		"Klíčany, D8, km 3.1 (L)":             "Klíčany",
		"Hoyer Autohof Hamburg Süd":           "Autohof Hamburg Süd",
		"Shell Autohof Nossen":                "Autohof Nossen",
		"Aral Autohof":                        "",
		"LKW-Parkplatz 24":                    "",
		"Rastplatz":                           "",
		"Restaurant":                          "",
		"REVIT spol. s r.o.":                  "",
		"":                                    "",
		"Raststätte Magdeburger Börde Süd":    "Raststätte Magdeburger Börde Süd",
		"MOP Racula Wschód":                   "MOP Racula Wschód",
		"MOP (III) Mszana Północ A1":          "MOP Mszana Północ",
		"MOP II":                              "",
		"Port Świecko (Shell)":                "Port Świecko",
		"Port 2000 Mostki":                    "Mostki",
		"Stacja paliw Lotos":                  "",
		"Parking TIR":                         "",
		"PWC Hohe Schrecke West":              "Hohe Schrecke West",
		"Rosis Autohof Lederhose":             "Autohof Lederhose",
		"ASFINAG Parkplatz Klausgraben Ost":   "Parkplatz Klausgraben Ost",
		"ROSI’S Autohof Gersthofen":           "Autohof Gersthofen",
		"Autohof Huter":                       "",
		"Autohof Bergler Neuhaus":             "Neuhaus",
		"Rastplatz Bergler Feld Ost":          "Rastplatz Bergler Feld Ost",
		"Rasthaus Dokl":                       "",
		"Trucker Hof":                         "",
		"Kettenanlegeplatz":                   "",
		"Autohof Hof":                         "Autohof Hof",
		"Raststation Europabrücke":            "Raststation Europabrücke",
		"Kynek Score - Smer BA (R1A - Ľavý)":  "Kynek",
		"ABC Hirvaskangas Äänekoski":          "Hirvaskangas Äänekoski",
		"Lähi-ABC Kausala":                    "Kausala",
		"Neste K Satakunnantie":               "Satakunnantie",
		"Gasum Kanavuori CNG/LNG":             "Kanavuori",
		"Rahkomet - Rahkolan kone ja metalli": "",
		"Pälkäneen Aapiskukko":                "Pälkäneen",
		"Seo":                                 "",
		"Kallenautio 2":                       "Kallenautio 2",
		"Levähdysalue":                        "",
	} {
		if got := placeName(name); got != want {
			t.Errorf("%q becomes %q, want %q", name, got, want)
		}
	}
}

func TestStopOf(t *testing.T) {
	for _, tc := range []struct {
		tags map[string]string
		want stop
		ok   bool
	}{
		{map[string]string{"highway": "rest_area", "name": "Elsteraue"}, stop{kind: "rest_area", trucks: true, name: "Elsteraue"}, true},
		{map[string]string{"highway": "rest_area", "hgv": "no"}, stop{kind: "rest_area"}, true},
		{map[string]string{"highway": "rest_area", "name": "Wanderparkplatz"}, stop{}, false},
		{map[string]string{"highway": "rest_area", "name": "Fahrradrastplatz Görlitz/Hagenwerder"}, stop{}, false},
		{map[string]string{"highway": "services", "access": "no"}, stop{}, false},
		{map[string]string{"amenity": "parking"}, stop{}, false},
		{map[string]string{"amenity": "parking", "hgv": "designated", "name": "TRUCK"}, stop{kind: "parking", trucks: true}, true},
		{map[string]string{"amenity": "parking", "capacity:hgv": "12"}, stop{kind: "parking", trucks: true}, true},
		{map[string]string{"amenity": "fuel", "name": "Shell"}, stop{kind: "fuel", fuel: true}, true},
		{map[string]string{"amenity": "fuel", "fuel:HGV_diesel": "yes"}, stop{kind: "fuel", fuel: true, trucks: true}, true},
		{map[string]string{"highway": "motorway"}, stop{}, false},
		{map[string]string{"highway": "rest_area", "name": "Parking leśny"}, stop{}, false},
		{map[string]string{"highway": "rest_area", "name": "MOR Uraz"}, stop{}, false},
		{map[string]string{"highway": "rest_area", "name": "Lavička"}, stop{}, false},
		{map[string]string{"highway": "rest_area", "name": "Bänke"}, stop{}, false},
		{map[string]string{"highway": "services", "name": "Pneuservis"}, stop{}, false},
		{map[string]string{"highway": "services", "operator": "Slovnaft"}, stop{kind: "fuel", fuel: true}, true},
		{map[string]string{"highway": "services", "operator": "Slovnaft", "name": "Hybe"}, stop{kind: "services", trucks: true, name: "Hybe"}, true},
		{map[string]string{"highway": "rest_area", "operator": "Nadleśnictwo Trzciel"}, stop{}, false},
		{map[string]string{"highway": "rest_area", "police": "checkpoint"}, stop{}, false},
		{map[string]string{"highway": "rest_area", "police": "checkpoint", "toilets": "yes", "name": "Am Heidenholz"}, stop{kind: "rest_area", trucks: true, name: "Am Heidenholz"}, true},
		{map[string]string{"highway": "rest_area", "hiking": "yes"}, stop{}, false},
		{map[string]string{"highway": "rest_area", "bicycle": "designated"}, stop{}, false},
		{map[string]string{"highway": "rest_area", "name": "MOP Mszana"}, stop{kind: "rest_area", trucks: true, name: "MOP Mszana"}, true},
	} {
		if got, ok := stopOf(tc.tags); got != tc.want || ok != tc.ok {
			t.Errorf("%v is %+v, %v", tc.tags, got, ok)
		}
	}
}

func TestChooseMakesOneStopOfItsParts(t *testing.T) {
	list := choose([]stop{
		{id: "n1", kind: "fuel", fuel: true, lat: 51.0005, lon: 13},
		{id: "w2", kind: "parking", trucks: true, lat: 51.0010, lon: 13},
		{id: "w3", kind: "services", trucks: true, name: "Dresdner Tor Süd", lat: 51, lon: 13},
		{id: "w4", kind: "services", trucks: true, name: "Dresdner Tor Nord", lat: 51, lon: 13.002}, // over the motorway
		{id: "w4", kind: "services", trucks: true, name: "Dresdner Tor Nord", lat: 51, lon: 13.002}, // from the next file
		{id: "n5", kind: "fuel", fuel: true, lat: 51.1, lon: 13},
		{id: "n6", kind: "parking", trucks: true, lat: 51.101, lon: 13},
		{id: "w7", kind: "rest_area", trucks: true}, // without a position
	}, []town{{"Wilsdruff", 51.01, 13.01}, {"Meißen", 51.12, 13.01}})
	want := []stop{
		{id: "w3", kind: "services", trucks: true, fuel: true, name: "Dresdner Tor Süd", near: "Wilsdruff", lat: 51, lon: 13},
		{id: "w4", kind: "services", trucks: true, name: "Dresdner Tor Nord", near: "Wilsdruff", lat: 51, lon: 13.002},
		{id: "n6", kind: "parking", trucks: true, fuel: true, near: "Meißen", lat: 51.101, lon: 13},
	}
	if !reflect.DeepEqual(list, want) {
		t.Errorf("got  %+v\nwant %+v", list, want)
	}
}

func TestBehindTheMap(t *testing.T) {
	for country, want := range map[string]bool{"AT": false, "DE": false, "HU": false, "": false, "SI": true, "IT": true, "CH": true, "BY": true, "LT": true, "RU": true, "UA": true} {
		if isBehindTheMap(country) != want {
			t.Errorf("a stop in %q is left out: %v", country, !want)
		}
	}
}
