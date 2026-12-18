package api

import "testing"

func TestNormalizeKBSourcePath(t *testing.T) {
	cases := []struct {
		path, filename, want string
		valid                bool
	}{
		{"", "a.md", "", true},
		{"a.md", "a.md", "", true},
		{"团队/制度/a.md", "a.md", "团队/制度/a.md", true},
		{`Team\Docs\a.md`, "a.md", "Team/Docs/a.md", true},
		{"A/same.md", "same.md", "A/same.md", true},
		{"B/same.md", "same.md", "B/same.md", true},
		{"../a.md", "a.md", "", false},
		{"A/../a.md", "a.md", "", false},
		{"/a.md", "a.md", "", false},
		{"C:/a.md", "a.md", "", false},
		{"A//a.md", "a.md", "", false},
		{"A/other.md", "a.md", "", false},
		{"A/\x00a.md", "a.md", "", false},
	}
	for _, tc := range cases {
		got, err := normalizeKBSourcePath(tc.path, tc.filename)
		if got != tc.want || (err == nil) != tc.valid {
			t.Errorf("normalizeKBSourcePath(%q, %q) = %q, %v", tc.path, tc.filename, got, err)
		}
	}
}
