package security

import "testing"

func TestValidateUploadedFile(t *testing.T) {
	// Safe enterprise office / text / image / zip files must pass
	if err := ValidateUploadedFile("Q1_sales.csv", []byte("dept,amount\nsales,12000\n")); err != nil {
		t.Fatalf("csv should pass: %v", err)
	}
	if err := ValidateUploadedFile("report.pdf", []byte("%PDF-1.7\n...")); err != nil {
		t.Fatalf("pdf should pass: %v", err)
	}
	if err := ValidateUploadedFile("notes.txt", []byte("MZ is just normal text initials without PE header")); err != nil {
		t.Fatalf("plain text starting with MZ should pass: %v", err)
	}

	// Blocked dangerous extensions
	for _, name := range []string{"trojan.exe", "dropper.PS1", "hook.dll", "run.bat"} {
		if err := ValidateUploadedFile(name, []byte("hello")); err == nil {
			t.Fatalf("expected %s to be blocked", name)
		}
	}

	// Spoofed ELF binary disguised as .pdf
	if err := ValidateUploadedFile("invoice.pdf", []byte{0x7f, 'E', 'L', 'F', 2, 1, 1, 0}); err == nil {
		t.Fatalf("expected disguised ELF binary to be blocked")
	}

	// Spoofed Windows PE binary disguised as .png
	pe := make([]byte, 128)
	pe[0], pe[1] = 'M', 'Z'
	pe[0x3c] = 0x40
	copy(pe[0x40:], []byte{'P', 'E', 0, 0})
	if err := ValidateUploadedFile("avatar.png", pe); err == nil {
		t.Fatalf("expected disguised Windows PE binary to be blocked")
	}
}
