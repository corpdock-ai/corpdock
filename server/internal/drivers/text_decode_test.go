package drivers

import (
	"strings"
	"testing"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"
	xunicode "golang.org/x/text/encoding/unicode"
)

func TestDecodeTextBytesToUTF8_GBK_UTF16_And_NUL(t *testing.T) {
	// 1. Windows Excel GB18030/GBK CSV
	src := "部门,城市,2026差旅住宿上限,餐补标准\n研发部,北京,550元/晚,120元/天\n"
	gbkBytes, err := simplifiedchinese.GB18030.NewEncoder().Bytes([]byte(src))
	if err != nil {
		t.Fatalf("encode gb18030: %v", err)
	}
	if utf8.Valid(gbkBytes) {
		t.Fatalf("expected raw GB18030 bytes to be non-UTF8")
	}
	got := DecodeTextBytesToUTF8(gbkBytes)
	if got != src {
		t.Fatalf("GB18030 decode mismatch:\ngot:  %q\nwant: %q", got, src)
	}

	// 2. UTF-8 with BOM + embedded NUL byte (PostgreSQL SQLSTATE 22021 trigger)
	withBomAndNul := append([]byte{0xEF, 0xBB, 0xBF}, []byte("财务\x00报销制度")...)
	got2 := DecodeTextBytesToUTF8(withBomAndNul)
	if got2 != "财务报销制度" {
		t.Fatalf("expected BOM & NUL stripped, got %q", got2)
	}

	// 3. UTF-16 LE with BOM
	u16Bytes, err := xunicode.UTF16(xunicode.LittleEndian, xunicode.UseBOM).NewEncoder().Bytes([]byte("企坞2026预算表"))
	if err != nil {
		t.Fatalf("encode utf16: %v", err)
	}
	got3 := DecodeTextBytesToUTF8(u16Bytes)
	if got3 != "企坞2026预算表" {
		t.Fatalf("UTF-16LE decode mismatch: got %q", got3)
	}

	// 4. Empty input
	if DecodeTextBytesToUTF8(nil) != "" {
		t.Fatalf("expected empty string for nil input")
	}
	if !strings.Contains(DecodeTextBytesToUTF8([]byte("plain utf8 中文")), "中文") {
		t.Fatalf("plain UTF-8 should pass through intact")
	}
}
