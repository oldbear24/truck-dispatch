package main

import (
	"os"
	"regexp"
	"runtime/debug"
)

// version can be set when the image is built:
//
//	go build -ldflags "-X main.version=0.6.0" ./cmd/game
var version string

var numbered = regexp.MustCompile(`^\d+\.\d+`)

// knownVersion returns the version of this program, or nothing if it does not
// know. Coolify passes the image tag, which can also be "stable". That says
// nothing about the version.
func knownVersion() string {
	if version != "" {
		return version
	}
	if tag := os.Getenv("VERSION"); numbered.MatchString(tag) {
		return tag
	}
	info, _ := debug.ReadBuildInfo()
	if info != nil {
		for _, s := range info.Settings {
			if s.Key == "vcs.revision" {
				return s.Value[:min(len(s.Value), 12)]
			}
		}
	}
	return ""
}
