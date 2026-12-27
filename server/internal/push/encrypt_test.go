package push

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"strings"
	"testing"
	"time"
)

func unbase64(t *testing.T, text string) []byte {
	t.Helper()
	b, err := base64.RawURLEncoding.DecodeString(text)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// The example in section 5 and appendix A of RFC 8291.
func TestEncryptsLikeTheStandard(t *testing.T) {
	sender, err := ecdh.P256().NewPrivateKey(unbase64(t, "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"))
	if err != nil {
		t.Fatal(err)
	}
	body, err := encryptWith([]byte("When I grow up, I want to be a watermelon"), 0,
		unbase64(t, "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
		unbase64(t, "BTBZMqHH6r4Tts7J_aSIgg"), sender, unbase64(t, "DGv6ra1nlYgDCS1FRnbzlw"))
	if err != nil {
		t.Fatal(err)
	}
	const want = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
	if got := base64.RawURLEncoding.EncodeToString(body); got != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}
}

// browser is the side that reads messages.
type browser struct {
	key  *ecdh.PrivateKey
	auth []byte
}

func newBrowser(t *testing.T) browser {
	t.Helper()
	key, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	auth := make([]byte, 16)
	rand.Read(auth)
	return browser{key, auth}
}

// read decrypts a message as a browser does, from the header in the body.
func (b browser) read(body []byte) (string, error) {
	salt, from := body[:16], body[21:21+int(body[20])]
	sender, err := ecdh.P256().NewPublicKey(from)
	if err != nil {
		return "", err
	}
	shared, err := b.key.ECDH(sender)
	if err != nil {
		return "", err
	}
	secret, _ := hkdf.Key(sha256.New, shared, b.auth, "WebPush: info\x00"+string(b.key.PublicKey().Bytes())+string(from), 32)
	key, _ := hkdf.Key(sha256.New, secret, salt, "Content-Encoding: aes128gcm\x00", 16)
	nonce, _ := hkdf.Key(sha256.New, secret, salt, "Content-Encoding: nonce\x00", 12)
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	text, err := gcm.Open(nil, nonce, body[21+len(from):], nil)
	if err != nil {
		return "", err
	}
	text = bytes.TrimRight(text, "\x00")
	return string(text[:len(text)-1]), nil // without the mark of the last record
}

func TestOnlyTheBrowserCanRead(t *testing.T) {
	ours, other := newBrowser(t), newBrowser(t)
	short, err := encrypt([]byte("short"), ours.key.PublicKey().Bytes(), ours.auth)
	if err != nil {
		t.Fatal(err)
	}
	long, err := encrypt([]byte(strings.Repeat("long ", 80)), ours.key.PublicKey().Bytes(), ours.auth)
	if err != nil {
		t.Fatal(err)
	}
	if text, err := ours.read(short); text != "short" || err != nil {
		t.Errorf("the browser reads %q, %v", text, err)
	}
	if text, err := other.read(short); err == nil {
		t.Errorf("another browser reads %q", text)
	}
	if len(short) != len(long) {
		t.Errorf("%d and %d bytes tell the push service which message is longer", len(short), len(long))
	}
	if again, _ := encrypt([]byte("short"), ours.key.PublicKey().Bytes(), ours.auth); bytes.Equal(again, short) {
		t.Error("the same message twice looks the same")
	}
	if _, err := encrypt(make([]byte, recordSize), ours.key.PublicKey().Bytes(), ours.auth); err == nil {
		t.Error("a message that is too long was encrypted")
	}
}

type claims struct {
	Audience string `json:"aud"`
	Expires  int64  `json:"exp"`
	Subject  string `json:"sub"`
}

// checkToken checks a header as a push service does.
func checkToken(t *testing.T, header string) claims {
	t.Helper()
	text, key, _ := strings.Cut(strings.TrimPrefix(header, "vapid t="), ", k=")
	parts := strings.Split(text, ".")
	if len(parts) != 3 {
		t.Fatalf("header = %q", header)
	}
	public, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), unbase64(t, key))
	if err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	signature := unbase64(t, parts[2])
	if len(signature) != 64 || !ecdsa.Verify(public, hash[:], new(big.Int).SetBytes(signature[:32]), new(big.Int).SetBytes(signature[32:])) {
		t.Fatalf("the signature is wrong: %s", header)
	}
	var c claims
	if err := json.Unmarshal(unbase64(t, parts[1]), &c); err != nil {
		t.Fatal(err)
	}
	return c
}

func TestSignsLikeTheStandard(t *testing.T) {
	// The example in section 2.4 of RFC 8292 shows that this test checks the right thing.
	example := checkToken(t, "vapid t=eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1haWx0bzpwdXNoQGV4YW1wbGUuY29tIn0.i3CYb7t4xfxCDquptFOepC9GAu_HLGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA, "+
		"k=BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs")
	if example != (claims{"https://push.example.net", 1453523768, "mailto:push@example.com"}) {
		t.Fatalf("the example says %+v", example)
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)
	header, err := authorization(key, "https://web.push.apple.com", "https://trucks.example", now)
	if err != nil {
		t.Fatal(err)
	}
	c := checkToken(t, header)
	if c.Audience != "https://web.push.apple.com" || c.Subject != "https://trucks.example" {
		t.Errorf("claims = %+v", c)
	}
	if left := time.Unix(c.Expires, 0).Sub(now); left <= 0 || left > 24*time.Hour {
		t.Errorf("valid for %v, the standard allows a day at most", left)
	}
}

func TestOnlyKnownPushServices(t *testing.T) {
	for endpoint, want := range map[string]string{
		"https://fcm.googleapis.com/fcm/send/abc:def":                    "https://fcm.googleapis.com",
		"https://FCM.googleapis.com/wp/abc":                              "https://fcm.googleapis.com",
		"https://updates.push.services.mozilla.com/wpush/v2/gAAA":        "https://updates.push.services.mozilla.com",
		"https://web.push.apple.com/QGuQyavXutnMH":                       "https://web.push.apple.com",
		"https://wns2-am3p.notify.windows.com/w/?token=BQYAAAD%2f":       "https://wns2-am3p.notify.windows.com",
		"http://fcm.googleapis.com/fcm/send/abc":                         "",
		"https://fcm.googleapis.com:8080/fcm/send/abc":                   "",
		"https://fcm.googleapis.com.evil.example/fcm/send/abc":           "",
		"https://evilfcm.googleapis.com/x":                               "",
		"https://user@fcm.googleapis.com/x":                              "",
		"https://fcm.googleapis.com@10.0.0.1/x":                          "",
		"https://evil.example/fcm.googleapis.com":                        "",
		"https://evil.example#.push.apple.com":                           "",
		"https://.push.apple.com/x":                                      "",
		"https://localhost/x":                                            "",
		"https://127.0.0.1:5432/":                                        "",
		"https://[::1]/":                                                 "",
		"https://db/":                                                    "",
		"file:///etc/passwd":                                             "",
		"":                                                               "",
		"https://web.push.apple.com/" + strings.Repeat("a", maxEndpoint): "",
	} {
		if got, ok := serviceOf(endpoint); got != want || ok != (want != "") {
			t.Errorf("%.80q: got %q, %v, want %q", endpoint, got, ok, want)
		}
	}
	for origin, want := range map[string]string{
		"https://trucks.example": "https://trucks.example", "https://trucks.example:8443": "https://trucks.example:8443",
		"http://localhost:8080": "", "null": "", "": "",
	} {
		if got := siteOf(origin); got != want {
			t.Errorf("site %q: got %q, want %q", origin, got, want)
		}
	}
}
