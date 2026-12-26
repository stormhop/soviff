package jira

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

// parseDescription converts either a Jira REST v3 ADF JSON object or a REST v2 plain string into readable markdown/plain text.
func parseDescription(raw any) string {
	switch v := raw.(type) {
	case nil:
		return ""
	case string:
		return strings.TrimSpace(v)
	case map[string]any:
		return strings.TrimSpace(renderADFNode(v, 0))
	default:
		data, err := json.Marshal(v)
		if err != nil {
			return ""
		}
		var doc map[string]any
		if json.Unmarshal(data, &doc) == nil {
			return strings.TrimSpace(renderADFNode(doc, 0))
		}
		return ""
	}
}

func renderADFNode(node map[string]any, listDepth int) string {
	typ, _ := node["type"].(string)
	switch typ {
	case "text":
		text, _ := node["text"].(string)
		if marks, ok := node["marks"].([]any); ok {
			for _, m := range marks {
				mark, _ := m.(map[string]any)
				mt, _ := mark["type"].(string)
				switch mt {
				case "code":
					text = "`" + text + "`"
				case "strong":
					text = "**" + text + "**"
				case "em":
					text = "*" + text + "*"
				case "strike":
					text = "~~" + text + "~~"
				case "link":
					if attrs, ok := mark["attrs"].(map[string]any); ok {
						if href, _ := attrs["href"].(string); href != "" {
							text = fmt.Sprintf("[%s](%s)", text, href)
						}
					}
				}
			}
		}
		return text
	case "media", "mediaInline":
		attrs := asMap(node["attrs"])
		if asStr(attrs["type"]) == "file" {
			return jiraImageMarkdown(asStr(attrs["alt"]), asStr(attrs["id"]))
		}
		return ""
	case "mediaSingle", "mediaGroup":
		if images := strings.TrimSpace(renderADFChildren(node, listDepth, "\n\n")); images != "" {
			return images + "\n\n"
		}
		return ""
	case "hardBreak":
		return "\n"
	case "mention":
		if attrs, ok := node["attrs"].(map[string]any); ok {
			if txt, _ := attrs["text"].(string); txt != "" {
				return txt
			}
		}
		return ""
	case "inlineCard":
		if attrs, ok := node["attrs"].(map[string]any); ok {
			if u, _ := attrs["url"].(string); u != "" {
				return u
			}
		}
		return ""
	case "emoji":
		if attrs, ok := node["attrs"].(map[string]any); ok {
			if txt, _ := attrs["text"].(string); txt != "" {
				return txt
			}
			if sn, _ := attrs["shortName"].(string); sn != "" {
				return sn
			}
		}
		return ""
	case "codeBlock":
		lang := ""
		if attrs, ok := node["attrs"].(map[string]any); ok {
			lang, _ = attrs["language"].(string)
		}
		inner := renderADFChildren(node, listDepth, "")
		return "```" + lang + "\n" + strings.TrimRight(inner, "\n") + "\n```\n\n"
	case "heading":
		level := 2
		if attrs, ok := node["attrs"].(map[string]any); ok {
			if l, ok := attrs["level"].(float64); ok && l >= 1 && l <= 6 {
				level = int(l)
			}
		}
		return strings.Repeat("#", level) + " " + renderADFChildren(node, listDepth, "") + "\n\n"
	case "paragraph":
		inner := renderADFChildren(node, listDepth, "")
		if listDepth > 0 {
			return inner
		}
		return inner + "\n\n"
	case "blockquote":
		inner := strings.TrimSpace(renderADFChildren(node, listDepth, ""))
		lines := strings.Split(inner, "\n")
		for i, line := range lines {
			lines[i] = "> " + line
		}
		return strings.Join(lines, "\n") + "\n\n"
	case "bulletList":
		var b strings.Builder
		if content, ok := node["content"].([]any); ok {
			indent := strings.Repeat("  ", listDepth)
			for _, item := range content {
				if m, ok := item.(map[string]any); ok {
					b.WriteString(indent + "- " + strings.TrimSpace(renderADFChildren(m, listDepth+1, "\n")) + "\n")
				}
			}
		}
		if listDepth == 0 {
			b.WriteByte('\n')
		}
		return b.String()
	case "orderedList":
		var b strings.Builder
		if content, ok := node["content"].([]any); ok {
			indent := strings.Repeat("  ", listDepth)
			for idx, item := range content {
				if m, ok := item.(map[string]any); ok {
					b.WriteString(fmt.Sprintf("%s%d. %s\n", indent, idx+1, strings.TrimSpace(renderADFChildren(m, listDepth+1, "\n"))))
				}
			}
		}
		if listDepth == 0 {
			b.WriteByte('\n')
		}
		return b.String()
	case "rule":
		return "---\n\n"
	default:
		return renderADFChildren(node, listDepth, "")
	}
}

func renderADFChildren(node map[string]any, listDepth int, sep string) string {
	content, ok := node["content"].([]any)
	if !ok {
		return ""
	}
	parts := make([]string, 0, len(content))
	for _, child := range content {
		if m, ok := child.(map[string]any); ok {
			parts = append(parts, renderADFNode(m, listDepth))
		}
	}
	return strings.Join(parts, sep)
}

func (c Client) toBodyValue(text string) any {
	if c.AuthType == "server" {
		return text
	}
	paragraphs := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n\n")
	content := make([]any, 0, len(paragraphs))
	for _, para := range paragraphs {
		lines := strings.Split(para, "\n")
		inline := make([]any, 0, len(lines)*2)
		for idx, line := range lines {
			if idx > 0 {
				inline = append(inline, map[string]any{"type": "hardBreak"})
			}
			if line != "" {
				inline = append(inline, map[string]any{"type": "text", "text": line})
			}
		}
		if len(inline) == 0 {
			continue
		}
		content = append(content, map[string]any{
			"type":    "paragraph",
			"content": inline,
		})
	}
	if len(content) == 0 {
		content = append(content, map[string]any{
			"type":    "paragraph",
			"content": []any{map[string]any{"type": "text", "text": ""}},
		})
	}
	return map[string]any{
		"type":    "doc",
		"version": 1,
		"content": content,
	}
}

func (c Client) userRef(accountID string) map[string]any {
	if c.AuthType == "server" {
		if accountID == "" {
			return map[string]any{"name": nil}
		}
		return map[string]any{"name": accountID}
	}
	if accountID == "" {
		return map[string]any{"accountId": nil}
	}
	return map[string]any{"accountId": accountID}
}

func asMap(v any) map[string]any {
	if m, ok := v.(map[string]any); ok && m != nil {
		return m
	}
	return map[string]any{}
}

func asStr(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case float64:
		return strconv.FormatInt(int64(x), 10)
	case int:
		return strconv.Itoa(x)
	case int64:
		return strconv.FormatInt(x, 10)
	default:
		return ""
	}
}

func asFloatPtr(v any) *float64 {
	switch x := v.(type) {
	case float64:
		val := x
		return &val
	case int:
		val := float64(x)
		return &val
	default:
		return nil
	}
}

func asIntPtr(v any) *int {
	switch x := v.(type) {
	case float64:
		val := int(x)
		return &val
	case int:
		val := x
		return &val
	default:
		return nil
	}
}
