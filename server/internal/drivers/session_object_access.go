package drivers

import "strings"

// SessionObjectPrefix uses the same collision-resistant identity as the sandbox,
// and preserves conventional session object prefixes for existing clients.
func SessionObjectPrefix(namespace, sessionID string) string {
	return namespace + "/" + sandboxSessionKey(sessionID) + "/"
}

// IsSessionObjectKey accepts only a canonical direct child of the session
// prefix. A nested path or alternate separator may identify another session.
func IsSessionObjectKey(namespace, sessionID, key string) bool {
	if sessionID == "" {
		return false
	}
	prefix := SessionObjectPrefix(namespace, sessionID)
	if !strings.HasPrefix(key, prefix) {
		return false
	}
	name := strings.TrimPrefix(key, prefix)
	if name == "" || strings.ContainsAny(name, "/\\\r\n\x00") {
		return false
	}
	clean, err := SanitizeObjectKey(key)
	return err == nil && clean == key
}
