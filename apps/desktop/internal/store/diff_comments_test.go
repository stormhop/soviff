package store

import "testing"

func TestDiffCommentAnchor(t *testing.T) {
	for _, c := range []struct {
		source, anchor string
		prior, want    int
	}{
		{"a\r\nb\r\nc", "b\nc", 1, 2}, {"x\ny\nx", "x", 3, 3}, {"a\nb\nc", "b\nc", 2, 2}, {"b\nc", "b\nd", 1, 0},
	} {
		if got := anchorLine(c.source, c.anchor, c.prior); got != c.want {
			t.Fatal(got, c)
		}
	}
}
