package main

import (
	"fmt"
	"io"
	"slices"
	"strings"
)

func printValue(out io.Writer, v any, indent string) {
	switch x := v.(type) {
	case []any:
		if len(x) == 0 {
			fmt.Fprintln(out, indent+"No entries.")
			return
		}
		for i, item := range x {
			if i != 0 {
				fmt.Fprintln(out)
			}
			printValue(out, item, indent)
		}
	case map[string]any:
		keys := make([]string, 0, len(x))
		for k := range x {
			keys = append(keys, k)
		}
		slices.Sort(keys)
		for _, k := range keys {
			switch value := x[k].(type) {
			case map[string]any, []any:
				fmt.Fprintln(out, indent+k+":")
				printValue(out, value, indent+"  ")
			case nil:
			default:
				fmt.Fprintf(out, "%s%s: %s\n", indent, k, safeText(fmt.Sprint(value)))
			}
		}
	case string:
		fmt.Fprintln(out, indent+safeText(x))
	default:
		fmt.Fprintln(out, indent+fmt.Sprint(v))
	}
}
func safeText(value string) string {
	return strings.Map(func(r rune) rune {
		if r == '\n' || r == '\t' || (r >= 32 && r != 127) {
			return r
		}
		return -1
	}, value)
}
