package drivers

import (
	"crypto/sha256"
	"fmt"
	"strings"
)

// sandboxSessionKey preserves conventional session identifiers and encodes
// all other identifiers without collapsing punctuation, case, or long suffixes.
func sandboxSessionKey(sessionID string) string {
	if sessionID != "" && sessionID == sanitizeID(sessionID) && sessionID == strings.ToLower(sessionID) {
		return sessionID
	}
	sum := sha256.Sum256([]byte(sessionID))
	// A period separates encoded names from the conventional safe alphabet.
	// The prefix plus 160 bits fits Docker's usual hostname length.
	return fmt.Sprintf("h.%x", sum[:20])
}
