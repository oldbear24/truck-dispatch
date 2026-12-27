package account

// SessionKey is how the database knows the session with this token. What belongs
// to one device refers to it, and is gone when the session ends.
func SessionKey(token string) []byte { return tokenHash(token) }
