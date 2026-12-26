package jira

import (
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

var (
	wikiBlock     = regexp.MustCompile(`(?s)\{(code|noformat)(?::([^}\n]*))?\}(.*?)\{(?:code|noformat)\}`)
	wikiMono      = regexp.MustCompile(`\{\{(?:\{\})?([^\n]+?)(?:\{\})?\}\}`)
	wikiQuote     = regexp.MustCompile(`(?s)\{quote\}(.*?)\{quote\}`)
	wikiMacro     = regexp.MustCompile(`\{(?:color|panel|anchor|toc|section|column)(?::[^}\n]*)?\}`)
	wikiHeading   = regexp.MustCompile(`^\s*h([1-6])\.\s*(.*)$`)
	wikiList      = regexp.MustCompile(`^\s*([*#]+|-)\s+(.*)$`)
	wikiBold      = regexp.MustCompile(`(^|[\s(\[|.,;:!?"'>-])\*([^\s*](?:[^*\n]*[^\s*])?)\*($|[\s)\]|.,;:!?"'<-])`)
	wikiStrike    = regexp.MustCompile(`(^|[\s(])-([^\s-](?:[^\n-]*[^\s-])?)-($|[\s).,;:!?])`)
	wikiInsert    = regexp.MustCompile(`(^|[\s(])\+([^\s+](?:[^\n+]*[^\s+])?)\+($|[\s).,;:!?])`)
	wikiLink      = regexp.MustCompile(`\[([^\]|\n]+)\|([^\]|\n]+)(?:\|[^\]\n]*)?\]`)
	wikiBareLink  = regexp.MustCompile(`\[((?:https?://|mailto:)[^\]|\s]+)\]`)
	wikiMention   = regexp.MustCompile(`\[~(?:accountid:)?([^\]\n]+)\]`)
	wikiImage     = regexp.MustCompile(`!([^!\s|][^!|\n]*\.(?i:png|jpe?g|gif|webp|svg|bmp|mp4|mov)(?:\?[^!|\n]*)?)(?:\|[^!\n]*)?!`)
	wikiKept      = regexp.MustCompile("\x00(\\d+)\x00")
	wikiBlankRuns = regexp.MustCompile(`\n{3,}`)
)

func (c Client) renderBody(raw any) string {
	text := parseDescription(raw)
	if _, plain := raw.(string); plain && c.AuthType == "server" {
		return c.wikiToMarkdown(text)
	}
	return text
}

func (c Client) wikiToMarkdown(source string) string {
	text := strings.ReplaceAll(source, "\r\n", "\n")
	text = strings.ReplaceAll(text, "\x00", "")
	var kept []string
	keep := func(value string) string {
		kept = append(kept, value)
		return fmt.Sprintf("\x00%d\x00", len(kept)-1)
	}
	text = wikiBlock.ReplaceAllStringFunc(text, func(match string) string {
		parts := wikiBlock.FindStringSubmatch(match)
		language := ""
		if parts[1] == "code" && !strings.Contains(parts[2], "=") {
			language, _, _ = strings.Cut(parts[2], "|")
		}
		body := strings.Trim(parts[3], "\n")
		fence := "```"
		for strings.Contains(body, fence) {
			fence += "`"
		}
		return "\n\n" + keep(fence+language+"\n"+body+"\n"+fence) + "\n\n"
	})
	text = wikiMono.ReplaceAllStringFunc(text, func(match string) string {
		value := strings.TrimSpace(wikiMono.FindStringSubmatch(match)[1])
		mark := "`"
		if strings.Contains(value, "`") {
			mark, value = "``", " "+value+" "
		}
		return keep(mark + value + mark)
	})
	text = wikiImage.ReplaceAllStringFunc(text, func(match string) string {
		return keep(c.wikiMedia(wikiImage.FindStringSubmatch(match)[1]))
	})
	text = wikiMacro.ReplaceAllString(text, "")
	text = wikiQuote.ReplaceAllStringFunc(text, func(match string) string {
		body := strings.TrimSpace(wikiQuote.FindStringSubmatch(match)[1])
		return "\n\n" + "bq. " + strings.ReplaceAll(body, "\n", "\nbq. ") + "\n\n"
	})

	var out []string
	kind := ""
	push := func(next, line string) {
		if kind != "" && kind != next {
			out = append(out, "")
		}
		if next == "text" && kind == "text" {
			out[len(out)-1] += "  "
		}
		kind = next
		out = append(out, line)
	}
	for _, line := range strings.Split(text, "\n") {
		trimmed := strings.TrimSpace(line)
		switch {
		case trimmed == "":
			out, kind = append(out, ""), ""
		case strings.HasPrefix(trimmed, "||"):
			cells := wikiCells(trimmed, "||")
			kind = ""
			out = append(out, "", "| "+strings.Join(cells, " | ")+" |", "|"+strings.Repeat(" --- |", len(cells)))
			kind = "table"
		case strings.HasPrefix(trimmed, "|") && len(trimmed) > 1:
			cells := wikiCells(trimmed, "|")
			if kind != "table" {
				out = append(out, "", "|"+strings.Repeat("  |", len(cells)), "|"+strings.Repeat(" --- |", len(cells)))
				kind = "table"
			}
			out = append(out, "| "+strings.Join(cells, " | ")+" |")
		case len(trimmed) >= 4 && strings.Trim(trimmed, "-") == "":
			push("rule", "---")
		case wikiHeading.MatchString(line):
			parts := wikiHeading.FindStringSubmatch(line)
			push("", strings.Repeat("#", int(parts[1][0]-'0'))+" "+wikiInline(parts[2]))
			out = append(out, "")
		case strings.HasPrefix(trimmed, "bq. "), trimmed == "bq.":
			push("quote", "> "+wikiInline(strings.TrimSpace(strings.TrimPrefix(trimmed, "bq."))))
		case wikiList.MatchString(line):
			parts := wikiList.FindStringSubmatch(line)
			indent := 0
			for _, marker := range parts[1][:len(parts[1])-1] {
				indent += 2
				if marker == '#' {
					indent++
				}
			}
			marker := "- "
			if strings.HasSuffix(parts[1], "#") {
				marker = "1. "
			}
			push("list", strings.Repeat(" ", indent)+marker+wikiInline(parts[2]))
		default:
			push("text", wikiInline(trimmed))
		}
	}
	text = wikiBlankRuns.ReplaceAllString(strings.Join(out, "\n"), "\n\n")
	text = wikiKept.ReplaceAllStringFunc(text, func(match string) string {
		index := 0
		fmt.Sscanf(strings.Trim(match, "\x00"), "%d", &index)
		return kept[index]
	})
	return strings.TrimSpace(text)
}

func wikiCells(line, separator string) []string {
	line = strings.TrimSuffix(strings.TrimPrefix(line, separator), separator)
	var links []string
	line = wikiLink.ReplaceAllStringFunc(line, func(match string) string {
		links = append(links, wikiInline(match))
		return fmt.Sprintf("\x01%d\x01", len(links)-1)
	})
	cells := strings.Split(line, separator)
	for i, cell := range cells {
		cell = wikiInline(strings.TrimSpace(cell))
		for n, link := range links {
			cell = strings.ReplaceAll(cell, fmt.Sprintf("\x01%d\x01", n), link)
		}
		cells[i] = cell
	}
	return cells
}

var numericAttachmentID = regexp.MustCompile(`^[0-9]+$`)

func jiraImageMarkdown(name, id string) string {
	filename := name[strings.LastIndex(name, "/")+1:]
	if imageMIME(filename) == "" {
		return ""
	}
	path := url.PathEscape(filename)
	if numericAttachmentID.MatchString(id) {
		path = id + "/" + path
	}
	return "![Jira attachment](jira-attachment:" + path + ")"
}

func (c Client) wikiMedia(name string) string {
	original := name
	id := ""
	ref, err := url.Parse(name)
	if err == nil {
		parts := strings.Split(ref.Path, "/")
		if len(parts) >= 3 && parts[len(parts)-3] == "attachment" {
			id = parts[len(parts)-2]
			name = parts[len(parts)-1]
		}
		if ref.IsAbs() || ref.Host != "" {
			if _, err := c.attachmentTarget(original, id); err != nil || !numericAttachmentID.MatchString(id) {
				return "[" + original + "](" + original + ")"
			}
		}
	}
	if image := jiraImageMarkdown(name, id); image != "" {
		return image
	}
	return "`" + original + "`"
}

func wikiInline(text string) string {
	text = wikiMention.ReplaceAllString(text, "@$1")
	text = wikiBareLink.ReplaceAllString(text, "[$1]($1)")
	text = wikiLink.ReplaceAllString(text, "[$1]($2)")
	for range 2 {
		text = wikiStrike.ReplaceAllString(text, "$1~~$2~~$3")
		text = wikiInsert.ReplaceAllString(text, "$1$2$3")
		text = wikiBold.ReplaceAllString(text, "$1**$2**$3")
	}
	return strings.ReplaceAll(text, `\\`, "  \n")
}
