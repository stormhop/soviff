package jira

import (
	"strings"
	"testing"
)

func TestWikiToMarkdown(t *testing.T) {
	for _, test := range []struct{ name, source, want string }{
		{"heading", "h3. Проблема/потребность:\nТекст", "### Проблема/потребность:\n\nТекст"},
		{"inline code", "через опцию {{withState}} и {{{}stateInfo{}}}, далее", "через опцию `withState` и `stateInfo`, далее"},
		{"code keeps markup", "{code:java}\n*a* = h1. {{x}}\n{code}", "```java\n*a* = h1. {{x}}\n```"},
		{"code title", "{code:title=a.js|borderStyle=solid}x{code}", "```\nx\n```"},
		{"bold neighbours", "*один* *два*, 2*3*4", "**один** **два**, 2*3*4"},
		{"strike keeps hyphens", "-старое- api-table-data - и - да", "~~старое~~ api-table-data - и - да"},
		{"links", "[Описание|https://a.test/x] [https://b.test] [~ivan]", "[Описание](https://a.test/x) [https://b.test](https://b.test) @ivan"},
		{"lists", "* один\n** два\n# первый\n## второй", "- один\n  - два\n1. первый\n   1. второй"},
		{"table", "||Имя||Тип||\n|a|[b|https://b.test]|", "| Имя | Тип |\n| --- | --- |\n| a | [b](https://b.test) |"},
		{"quote", "{quote}один\nдва{quote}", "> один\n> два"},
		{"line breaks", "один\nдва\n\nтри", "один  \nдва\n\nтри"},
		{"macros", "{color:red}важно{color} !shot.png|thumbnail!", "важно `shot.png`"},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := wikiToMarkdown(test.source); got != test.want {
				t.Errorf("got %q, want %q", got, test.want)
			}
		})
	}
	cloud, server := Client{}, Client{AuthType: "server"}
	if cloud.renderBody("h1. x") != "h1. x" || server.renderBody("h1. x") != "# x" {
		t.Error("only server text uses wiki markup")
	}
	if strings.Contains(wikiToMarkdown("a\x00"+"5\x00"), "\x00") {
		t.Error("placeholder leaked")
	}
}
