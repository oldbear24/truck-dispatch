package push

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"errors"
)

// recordSize is the largest record that every push service has to take.
const recordSize = 4096

// paddedTo hides from the push service how long a message is, and so what kind
// it is.
const paddedTo = 512

// encrypt makes the body of a push message that only one browser can read, as
// RFC 8291 describes. The push service in between cannot.
func encrypt(text, publicKey, auth []byte) ([]byte, error) {
	sender, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	return encryptWith(text, max(0, paddedTo-len(text)), publicKey, auth, sender, salt)
}

// encryptWith uses a given key and salt. Real messages need new ones each time.
func encryptWith(text []byte, padding int, publicKey, auth []byte, sender *ecdh.PrivateKey, salt []byte) ([]byte, error) {
	receiver, err := ecdh.P256().NewPublicKey(publicKey)
	if err != nil {
		return nil, err
	}
	shared, err := sender.ECDH(receiver)
	if err != nil {
		return nil, err
	}
	from := sender.PublicKey().Bytes()
	secret, err := hkdf.Key(sha256.New, shared, auth, "WebPush: info\x00"+string(publicKey)+string(from), 32)
	if err != nil {
		return nil, err
	}
	key, err := hkdf.Key(sha256.New, secret, salt, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		return nil, err
	}
	nonce, err := hkdf.Key(sha256.New, secret, salt, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}

	body := append([]byte{}, salt...)
	body = binary.BigEndian.AppendUint32(body, recordSize)
	body = append(body, byte(len(from)))
	body = append(body, from...)
	record := append(append([]byte{}, text...), 2) // the mark of the last record
	record = append(record, make([]byte, padding)...)
	if len(body)+len(record)+gcm.Overhead() > recordSize {
		return nil, errors.New("the message is too long")
	}
	return gcm.Seal(body, nonce, record, nil), nil
}
