package main

import "testing"

func TestKnownVersion(t *testing.T) {
	version = ""
	for tag, want := range map[string]string{"0.6.0": "0.6.0", "0.6": "0.6"} {
		t.Setenv("VERSION", tag)
		if got := knownVersion(); got != want {
			t.Errorf("image %q is version %q, want %q", tag, got, want)
		}
	}
	for _, tag := range []string{"stable", "", ".", "sha-1.2"} {
		t.Setenv("VERSION", tag)
		if got := knownVersion(); got == tag && tag != "" {
			t.Errorf("the tag %q is not a version", tag)
		}
	}
	version = "0.7.0" // as built
	defer func() { version = "" }()
	t.Setenv("VERSION", "0.6.0")
	if got := knownVersion(); got != "0.7.0" {
		t.Errorf("version %q, want what the image was built with", got)
	}
}
