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
		{"macros", "{color:red}важно{color} !shot.png|thumbnail!", "важно ![Jira attachment](jira-attachment:shot.png)"},
		{"encoded attachment", "!secure/attachment/12/shot%20one.jpg!", "![Jira attachment](jira-attachment:12/shot%20one.jpg)"},
		{"attachment image", "!secure/attachment/12/shot one.jpg!", "![Jira attachment](jira-attachment:12/shot%20one.jpg)"},
		{"unsupported media", "!clip.mov!", "`clip.mov`"},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := (Client{}).wikiToMarkdown(test.source); got != test.want {
				t.Errorf("got %q, want %q", got, test.want)
			}
		})
	}
	cloud, server := Client{}, Client{AuthType: "server"}
	if cloud.renderBody("h1. x") != "h1. x" || server.renderBody("h1. x") != "# x" {
		t.Error("only server text uses wiki markup")
	}
	if strings.Contains(Client{}.wikiToMarkdown("a\x00"+"5\x00"), "\x00") {
		t.Error("placeholder leaked")
	}
}

func TestServerWikiAttachmentLocations(t *testing.T) {
	server := Client{AuthType: "server", BrowseURL: "https://issues.example.test/jira"}
	for _, ref := range []string{
		"https://issues.example.test/jira/secure/attachment/12/shot%20one.jpg?preview=true",
		"//issues.example.test/jira/secure/attachment/12/shot%20one.jpg",
		"/jira/secure/attachment/12/shot one.jpg",
	} {
		got := server.renderBody("||Photo||\n|!" + ref + "|thumbnail!|")
		if want := "| Photo |\n| --- |\n| ![Jira attachment](jira-attachment:12/shot%20one.jpg) |"; got != want {
			t.Errorf("wrong table for %s: %s", ref, got)
		}
	}
	for _, ref := range []string{
		"https://other.example.test/jira/secure/attachment/12/shot.jpg",
		"https://issues.example.test/jira/other/avatar/shot.jpg",
		"//other.example.test/jira/secure/attachment/12/shot.jpg",
	} {
		if got := server.renderBody("!" + ref + "!"); got != "["+ref+"]("+ref+")" {
			t.Errorf("unexpected image for %s: %s", ref, got)
		}
	}
	if got := server.renderBody("{{!shot.png!}}"); got != "`!shot.png!`" {
		t.Errorf("image replaced inside code: %s", got)
	}
}
