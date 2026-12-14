package drivers

import (
	"bytes"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"
	xunicode "golang.org/x/text/encoding/unicode"
)

// DecodeTextBytesToUTF8 converts uploaded plain-text/CSV/HTML bytes into PostgreSQL-safe UTF-8.
// It transparently handles UTF-8 (with or without BOM), UTF-16 LE/BE (with BOM), and Windows Excel's
// default GB18030/GBK Chinese encoding, and strips NUL bytes (\x00) that trigger SQLSTATE 22021.
func DecodeTextBytesToUTF8(data []byte) string {
	if len(data) == 0 {
		return ""
	}
	// Strip UTF-8 BOM
	if bytes.HasPrefix(data, []byte{0xEF, 0xBB, 0xBF}) {
		data = data[3:]
	}
	// Handle UTF-16 LE / BE BOM
	if bytes.HasPrefix(data, []byte{0xFF, 0xFE}) {
		if dec, err := xunicode.UTF16(xunicode.LittleEndian, xunicode.UseBOM).NewDecoder().Bytes(data); err == nil {
			return sanitizePGUTF8(string(dec))
		}
	}
	if bytes.HasPrefix(data, []byte{0xFE, 0xFF}) {
		if dec, err := xunicode.UTF16(xunicode.BigEndian, xunicode.UseBOM).NewDecoder().Bytes(data); err == nil {
			return sanitizePGUTF8(string(dec))
		}
	}
	if utf8.Valid(data) {
		return sanitizePGUTF8(string(data))
	}
	// Fallback to GB18030 (strict superset of GBK / GB2312 — standard for Windows Excel CSV exports in China)
	if dec, err := simplifiedchinese.GB18030.NewDecoder().Bytes(data); err == nil && utf8.Valid(dec) {
		return sanitizePGUTF8(string(dec))
	}
	return sanitizePGUTF8(strings.ToValidUTF8(string(data), ""))
}

func sanitizePGUTF8(s string) string {
	s = strings.ReplaceAll(s, "\x00", "")
	if !utf8.ValidString(s) {
		s = strings.ToValidUTF8(s, "")
	}
	return s
}
